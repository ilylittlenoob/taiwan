import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { clamp } from '../core/math';
import { neutralInput, type DriveInput } from '../input/bindings';
import { planRoute, type CityWorld } from '../levels/cities';
import { BARRIER_GROUP, CAR_GROUP, groups, ROAD_GROUP } from '../levels/RoadCollision';
import { RoadPath } from '../levels/RoadPath';
import type { DriveRun } from '../levels/scan/drive';
import type { Issue, ScanResult } from '../levels/scan/scan';
import { SurfaceIndex } from '../levels/scan/SurfaceIndex';
import { carById, DEFAULT_CAR } from '../vehicle/cars';
import { VehicleSim } from '../vehicle/VehicleSim';
import { cityTitle, type CityId } from './landmarks';
import type { City, CityTileData, Edge } from './CityData';
import { HOUSE } from './home';
import { rim, walkUnder, widthOf } from './walks';
import { CHUNK, lanesOf, owned, plants, type Chunk } from './tile';

/** 車輪壓得過去的高低差（公尺） */
const KERB = 0.24;

/**
 * 城市的品質掃描（純計算，Node 與遊戲裡都能跑）。
 * 靜態檢查：每條街道每 4 m 五個橫向點，對真正的碰撞網格往下看，找地面穿出路面、路面缺口、牆壁伸進路面、太陡。
 * 里程 s 是「整個路網依序接起來」的位置，不是導航路線的里程。
 */
export type TileLoader = (i: number, j: number) => Promise<CityTileData | null>;

export function networkStarts(city: City): Float64Array {
  const out = new Float64Array(city.edges.length + 1);
  city.edges.forEach((e, k) => (out[k + 1] = out[k] + e.length));
  return out;
}

/** 路網里程 → 位置（掃描報告與 F4 的「移過去」） */
export function networkAt(city: City, s: number): { x: number; y: number; z: number; yaw: number } {
  let left = Math.max(0, s);
  let e = city.edges[0];
  for (e of city.edges) {
    if (left <= e.length) break;
    left -= e.length;
  }
  const p = city.at(e, left);
  const d = e.oneway ? 0 : Math.min(e.half * 0.5, 1.8);
  return { x: p.x - p.dz * d, y: p.y, z: p.z + p.dx * d, yaw: Math.atan2(p.dx, p.dz) };
}

const STEEP = [8, 9, 14, 16, 22, 28, 32, 14];

export async function scanCity(world: Pick<CityWorld, 'city' | 'build'>, load: TileLoader, tiles: { i: number; j: number }[]): Promise<ScanResult> {
  const t0 = Date.now();
  const { city } = world;
  const starts = networkStarts(city);
  const issues: Issue[] = [];
  let samples = 0;
  let triangles = 0;
  const cache = new Map<string, { index: SurfaceIndex; walls: Chunk[]; trees: ReturnType<typeof plants> }>();
  const tile = async (i: number, j: number) => {
    const key = `${i}_${j}`;
    let t = cache.get(key);
    if (t) return t;
    const data = await load(i, j);
    const index = new SurfaceIndex();
    const walls: Chunk[] = [];
    let trees: ReturnType<typeof plants> = [];
    if (data)
      {
        const { meshes, chunks } = world.build(city, i, j, data, owned(city, i, j), 'base');
        if (meshes.ground) index.addMesh(meshes.ground.position, meshes.ground.index, '地面');
        if (meshes.road) index.addMesh(meshes.road.position, meshes.road.index, '其他車道');
        if (meshes.walk) index.addMesh(meshes.walk.position, meshes.walk.index, '人行道');
        walls.push(...chunks.filter((c) => c.kind === 'wall'));
        trees = plants(city, { i, j, data });
      }
    cache.set(key, (t = { index, walls, trees }));
    triangles += index.triangles;
    return t;
  };
  const where = (e: Edge, x: number, z: number) => `${e.name || '巷道'}（${x.toFixed(0)}, ${z.toFixed(0)}）`;
  const add = (type: Issue['type'], severity: Issue['severity'], e: Edge, s: number, p: { x: number; y: number; z: number }, value: number, unit: Issue['unit'], detail: string) => {
    const at = starts[city.edges.indexOf(e)] + s;
    // 20 m 內同一種問題只留一個；紅的不可以被旁邊的黃的蓋掉
    const near = issues.findIndex((i) => i.type === type && Math.hypot(i.x - p.x, i.z - p.z) < 20);
    if (near >= 0 && (severity !== 'red' || issues[near].severity === 'red')) return;
    if (near >= 0) issues.splice(near, 1);
    issues.push({ type, severity, s: at, length: 0, x: p.x, y: p.y, z: p.z, value, unit, detail: `${where(e, p.x, p.z)} ${detail}` });
  };
  const b = city.info.bounds;
  // 一次掃 6 格寬的長條，只留附近三列：整個城市的網格放不進記憶體
  const STRIP = 6;
  const sorted = [...tiles].sort((p, q) => Math.floor(p.i / STRIP) - Math.floor(q.i / STRIP) || p.j - q.j || p.i - q.i);
  for (const { i, j } of sorted) {
    const left = Math.floor(i / STRIP) * STRIP;
    for (const k of [...cache.keys()]) {
      const [a, c] = k.split('_').map(Number);
      if (c < j - 1 || c > j + 1 || a < left - 1 || a > left + STRIP) cache.delete(k);
    }
    const own = owned(city, i, j);
    const { walls, trees } = await tile(i, j);
    if (own.length) {
      const near: SurfaceIndex[] = [];
      for (let y = j - 1; y <= j + 1; y++) for (let x = i - 1; x <= i + 1; x++) near.push((await tile(x, y)).index);
      const hits = (x: number, z: number) => near.flatMap((n) => n.query(x, z));
      /** 從 (x, z) 往前後與外側各 2.4 m（或回到自己的車道為止），最上層的路面有沒有直的台階（每 0.15 m 高低不超過一塊路緣石） */
      const gentle = (e: Edge, s: number, x: number, z: number, p: { y: number; bank: number; half: number; dx: number; dz: number }, side: number): boolean => {
        const top = (a: number, b: number) => Math.max(...hits(x + a, z + b).map((h) => h.y).filter((y) => y < p.y + 1.6 && y > p.y - 1.6), -9);
        const k = side > 0 ? 1 : -1;
        for (const [a, b, along] of [[p.dx, p.dz, 1], [-p.dx, -p.dz, -1], [p.dz * k, -p.dx * k, 0]]) {
          let last = top(0, 0);
          // 往外側只看到自己的車道邊
          for (let d = 0.15; d < (along ? 2.4 : p.half * (1 - Math.abs(side))); d += 0.15) {
            const y = top(a * d, b * d);
            if (y === -9) break;
            if (Math.abs(y - last) > KERB) return false;
            last = y;
            const own = city.at(e, clamp(s + along * d, 0, e.length));
            if (Math.abs(y - own.y - own.bank * own.half * side) < 0.1) break;
          }
        }
        return true;
      };
      for (const e of own) {
        for (let s = 2; s < e.length; s += 4) {
          const p = city.at(e, s);
          // 很陡的急彎，內外側的高度本來就不同
          const [u, w] = [city.at(e, s - p.half), city.at(e, s + p.half)];
          const slack = 0.35 + Math.min(1, 0.2 + 2 * Math.acos(clamp(u.dx * w.dx + u.dz * w.dz, -1, 1))) * Math.max(Math.abs(u.y - p.y), Math.abs(w.y - p.y), Math.abs(u.y - w.y));
          for (const k of [-0.9, -0.45, 0, 0.45, 0.9]) {
            const [x, z] = [p.x - p.dz * p.half * k, p.z + p.dx * p.half * k];
            // 地圖邊緣外沒有網格
            if (x < b[0] || x > b[2] || z < b[1] || z > b[3]) continue;
            samples++;
            const found = hits(x, z).map((h) => ({ tag: h.tag, y: h.y - p.y - p.bank * p.half * k }));
            const ys = found.map((h) => h.y);
            const at = { x, y: p.y, z };
            // 斜坡、橫坡與相鄰車道的高低差：0.35 m 內視為路面
            if (!ys.some((h) => Math.abs(h) < slack)) add('collision', 'red', e, s, at, ys.length ? Math.min(...ys.map(Math.abs)) : 9, 'm', '沒有路面');
            const bump = Math.max(0, ...ys.filter((h) => h < 3));
            // 並排的車道高度不同：中間有緩坡（tile.ts 的 step）開得過去，只有直的台階才算擋路
            const tag = found.find((h) => h.y === bump)?.tag;
            const ramp = bump > slack && bump < 1.5 && tag === '其他車道' && gentle(e, s, x, z, p, k);
            if (ramp && Math.abs(k) > 0.8) continue;
            if (bump > slack) add('terrain', Math.abs(k) < 0.8 && !ramp ? 'red' : 'yellow', e, s, at, bump, 'm', `${tag}高出路面 ${bump.toFixed(2)} m${ramp ? '（緩坡相接）' : ''}`);
          }
        }
        // 人行道不可以伸進車道
        for (const run of city.walks.get(e.id) ?? [])
          for (let s = run.at[0]; s <= run.at[run.at.length - 2]; s += 4)
            for (const t of [0.3, 0.95]) {
              const [x, y, z] = rim(city, e, run.k, s, widthOf(run, s) * t);
              samples++;
              const q = city.nearest(x, z, y, 14, (o) => !o.tunnel, 1.5);
              const into = q ? q.half - q.distance : 0;
              if (into > 0.35) add('intrude', into > 0.8 ? 'red' : 'yellow', e, s, { x, y, z }, into, 'm', `人行道伸進車道 ${into.toFixed(1)} m`);
            }
        for (let s = 0; s + 20 <= e.length; s += 10) {
          const g = (Math.abs(city.at(e, s + 20).y - city.at(e, s).y) / 20) * 100;
          if (g > STEEP[e.cls]) add('grade', g > STEEP[e.cls] * 1.6 ? 'red' : 'yellow', e, s + 10, city.at(e, s + 10), g, '%', `坡度 ${g.toFixed(0)}%`);
        }
      }
    }
    // 樹冠不可以伸進車道，也不可以從橋面穿出來
    for (const { crown, at } of trees)
      for (let o = 0; o < at.length; o += 5) {
        const [x, y, z, , size] = at.subarray(o, o + 5);
        const q = city.nearest(x, z, null, 16, (e) => !e.tunnel);
        samples++;
        if (!q || (q.edge.bridge && y + crown.top * size < q.y - 1)) continue;
        const into = q.half + crown.r * size - q.distance;
        if (into > 0) add('intrude', 'red', q.edge, q.s, { x, y: q.y, z }, into, 'm', `樹${q.edge.bridge ? '從橋面穿出' : '伸進路面'} ${into.toFixed(1)} m`);
      }
    // 外牆與護欄不可以在路面裡
    for (const c of walls)
      for (let t = 0; t < c.idx.length; t += 3) {
        const v = [0, 1, 2].map((k) => c.idx[t + k] * 3).map((o) => [c.verts[o], c.verts[o + 1], c.verts[o + 2]]);
        const lo = Math.min(v[0][1], v[1][1], v[2][1]);
        const hi = Math.max(v[0][1], v[1][1], v[2][1]);
        for (const [m, n] of [[0, 1], [1, 2], [2, 0]]) {
          const [x, z] = [(v[m][0] + v[n][0]) / 2, (v[m][2] + v[n][2]) / 2];
          const walk = walkUnder(city, x, z);
          if (walk && walk.w - walk.out > 0.3 && hi > walk.y + 0.4 && lo < walk.y + 1.9) add('intrude', 'red', walk.run.e, 0, { x, y: walk.y, z }, walk.w - walk.out, 'm', `牆擋住人行道 ${(walk.w - walk.out).toFixed(1)} m`);
          for (const q of [city.nearest(x, z, (lo + hi) / 2, 12)]) {
            samples++;
            if (!q || q.distance > q.half - 0.4 || hi < q.y + 0.25 || lo > q.y + 3) continue;
            add('intrude', q.distance < q.half - 1 ? 'red' : 'yellow', q.edge, q.s, { x, y: q.y, z }, q.half - q.distance, 'm', `牆或護欄伸進路面 ${(q.half - q.distance).toFixed(1)} m`);
          }
        }
      }
  }
  issues.sort((p, q) => p.s - q.s);
  return { level: city.info.id, name: cityTitle(city.info.id as CityId), length: starts.at(-1)!, issues, path: [], stats: { samples, triangles, props: 0, ms: Date.now() - t0 } };
}

export function allTiles(city: City): { i: number; j: number }[] {
  const { bounds: b, tile } = city.info;
  const out: { i: number; j: number }[] = [];
  for (let j = 0; j < (b[3] - b[1]) / tile; j++) for (let i = 0; i < (b[2] - b[0]) / tile; i++) out.push({ i, j });
  return out;
}

export interface DriveHow {
  /** 不找路線，直接沿這條線開 */
  path?: [number, number, number][];
  /** 開在路面的哪裡：-1 左緣、0 中央、1 右緣；不填就走平常的車道 */
  side?: number;
  car?: string;
  /** 離地超過幾秒算飛起來 */
  air?: number;
  /** 每一步都會呼叫（找原因用） */
  trace?: (car: VehicleSim, t: number) => void;
  /** 連續開很多條時共用已經建好的街道 */
  cache?: Map<string, Chunk[]>;
  /** 彎道容許的橫向加速度 */
  grip?: number;
}

/** 只在車子附近放街道的碰撞體（不用畫面） */
export function streetBodies({ city, home, build }: CityWorld, load: TileLoader, world: RAPIER.World, cache?: Map<string, Chunk[]>): { walls: Set<number>; around(x: number, z: number): Promise<void> } {
  const walls = new Set<number>();
  const bodies = new Map<string, RAPIER.Collider[]>();
  const tiles = cache ?? new Map<string, Chunk[]>();
  while (tiles.size > 90) tiles.delete(tiles.keys().next().value!);
  const { bounds: b, tile: T } = city.info;
  const pad = home.pad;
  const [hx, hz] = [(pad.x0 + pad.x1) / 2, (pad.z0 + pad.z1) / 2];
  world.createCollider(RAPIER.ColliderDesc.cuboid(HOUSE.width / 2 + 0.6, 0.3, (HOUSE.depth + HOUSE.yard) / 2).setTranslation(hx, home.y - 0.3, hz).setRotation({ x: 0, y: Math.sin(home.yaw / 2), z: 0, w: Math.cos(home.yaw / 2) }).setFriction(0.6).setCollisionGroups(groups(ROAD_GROUP, CAR_GROUP)));
  const around = async (x: number, z: number) => {
    const R = 60;
    const want = new Set<string>();
    for (let a = Math.floor((x - R) / CHUNK); a <= Math.floor((x + R) / CHUNK); a++) for (let c = Math.floor((z - R) / CHUNK); c <= Math.floor((z + R) / CHUNK); c++) want.add(`${a},${c}`);
    for (const [k, list] of bodies) if (!want.has(k)) {
      for (const c of list) {
        walls.delete(c.handle);
        world.removeCollider(c, false);
      }
      bodies.delete(k);
    }
    for (const k of want) {
      if (bodies.has(k)) continue;
      const made: RAPIER.Collider[] = [];
      const [cx, cz] = k.split(',').map((v) => (Number(v) + 0.5) * CHUNK);
      for (let j = Math.floor((cz - 260 - b[1]) / T); j <= Math.floor((cz + 260 - b[1]) / T); j++)
        for (let i = Math.floor((cx - 260 - b[0]) / T); i <= Math.floor((cx + 260 - b[0]) / T); i++) {
          const key = `${i}_${j}`;
          if (!tiles.has(key)) {
            const data = await load(i, j);
            tiles.set(key, data ? build(city, i, j, data, owned(city, i, j), 'base').chunks : []);
          }
          for (const c of tiles.get(key)!) {
            if (c.key !== k) continue;
            const col = world.createCollider(RAPIER.ColliderDesc.trimesh(c.verts, c.idx).setFriction(c.kind === 'wall' ? 0.15 : 0.6).setCollisionGroups(groups(c.kind === 'wall' ? BARRIER_GROUP : ROAD_GROUP, CAR_GROUP)));
            if (c.kind === 'wall') walls.add(col.handle);
            made.push(col);
          }
        }
      bodies.set(k, made);
    }
  };
  return { walls, around };
}

/** 用真正的車輛物理沿導航路線開：from、to 是地點座標；from 為 null 從車庫出發，to 為 null 開到國道 */
export async function driveCity(w: CityWorld, load: TileLoader, from: [number, number] | null, to: [number, number] | null, speedKmh: number, name: string, how: DriveHow = {}): Promise<{ run: DriveRun; issues: Issue[]; gate: boolean }> {
  await RAPIER.init();
  const { city, home } = w;
  const start = !how.path && from && city.nearest(from[0], from[1], null, 600, (e) => e.cls >= 2 && !e.bridge && !e.tunnel);
  const road = new RoadPath(how.path ?? planRoute(city, home, start || null, to).points, false);
  const starts = networkStarts(city);
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 120;
  const { walls, around } = streetBodies(w, load, world, how.cache);
  const car = new VehicleSim(world, carById(how.car ?? DEFAULT_CAR));
  const events = new RAPIER.EventQueue(true);
  const issues: Issue[] = [];
  const add = (type: Issue['type'], value: number, unit: Issue['unit'], detail: string) => {
    const p = car.position;
    if (issues.some((i) => i.type === type && Math.hypot(i.x - p.x, i.z - p.z) < 25)) return;
    const q = city.nearest(p.x, p.z, null, 100);
    issues.push({ type, severity: 'red', s: q ? starts[city.edges.indexOf(q.edge)] + q.s : 0, length: 0, x: p.x, y: p.y, z: p.z, value, unit, detail: `${name} ${speedKmh} km/h（${p.x.toFixed(0)}, ${p.z.toFixed(0)}）${detail}` });
  };
  // 開在固定的橫向位置：岔路口最近的路會突然換一條，前後 24 m 取平均才不會猛打方向盤
  const drift = new Float32Array(road.samples.length);
  if (how.side !== undefined) {
    const raw = Float32Array.from(road.samples, (_, i) => {
      const p = road.at(i);
      const q = city.nearest(p.x, p.z, p.y, 6);
      return q ? how.side! * Math.max(0, q.half - 1.5) - ((p.x - q.x) * -p.fz + (p.z - q.z) * p.fx) : 0;
    });
    const w = Math.round(24 / (road.length / road.segments));
    raw.forEach((_, i) => {
      const part = raw.subarray(Math.max(0, i - w), i + w + 1);
      drift[i] = part.reduce((a, v) => a + v, 0) / part.length;
      // 平均會把寬的路上的偏移帶進窄的匝道：照樣開的話是自己開出車道，不是路的問題
      const c = road.at(i);
      const q = city.nearest(c.x, c.z, c.y, 6);
      if (q) {
        const off = (c.x - q.x) * -c.fz + (c.z - q.z) * c.fx;
        const most = Math.max(0, q.half - 1.2);
        drift[i] = clamp(drift[i] + off, -most, most) - off;
      }
      // 窄巷的直角彎要靠外側轉，照樣貼著內側的話是駕駛切彎去撞護欄，不是路的問題
      const span = [Math.max(0, i - w / 3 | 0), i, Math.min(road.segments, i + w / 3 | 0)].map((k) => road.at(k));
      const [u, , v] = span;
      const sharp = clamp((Math.acos(clamp(u.fx * v.fx + u.fz * v.fz, -1, 1)) - 0.4) / 0.5, 0, 1);
      if (sharp && span.some((o) => (city.nearest(o.x, o.z, o.y, 6)?.half ?? 9) < 3)) drift[i] += (Math.sign(u.fx * v.fz - u.fz * v.fx) * -0.7 - drift[i]) * sharp;
    });
  }
  /** 路線上的行車位置：雙向道靠右，單行道走中央；車庫裡走正中 */
  const lane = (i: number): [number, number, number] => {
    const p = road.at(i);
    const q = city.nearest(p.x, p.z, p.y, 6);
    if (how.side !== undefined) {
      const d = drift[i];
      return [p.x - p.fz * d, p.y, p.z + p.fx * d];
    }
    const garage = !how.path && from === null && p.s < 14;
    const d = garage || !q || q.edge.oneway ? 0 : q.half < 3.4 ? q.half * 0.35 : Math.min(q.half / 2, (q.half - 0.4) / lanesOf(q.edge) / 2 + (lanesOf(q.edge) > 1 ? 0 : 0.1));
    return [p.x - p.fz * d, p.y, p.z + p.fx * d];
  };
  let gate = false;
  let alley = false;
  let hint = from ? 4 : 0;
  const place = async (i: number) => {
    const [x, y, z] = lane(i);
    const p = road.at(i);
    await around(x, z);
    world.step();
    car.place(x, y, z, Math.atan2(p.fx, p.fz));
    for (let k = 0; k < 40; k++) {
      car.step({ ...neutralInput(), handbrake: true }, 1 / 120);
      world.step(events);
      car.sync();
    }
    events.drainContactForceEvents(() => {});
    hint = i;
  };
  await place(hint);
  const n = road.samples.length;
  let [t, travelled, slow, top, resets, lastVy, hit, step, air, flying] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const limit = (road.length / (speedKmh / 3.6)) * 6 + 90;
  while (hint < n - 8 && t < limit) {
    if (step++ % 30 === 0) {
      await around(car.position.x, car.position.z);
      // 開上國道主線：遊戲在這裡換到國道關卡
      const g = to ? null : city.nearest(car.position.x, car.position.z, car.position.y, 12, (e) => !!e.gate);
      if (g && g.distance < g.half && g.s > 20) {
        gate = true;
        break;
      }
    }
    const q = road.nearest(car.position.x, car.position.z, hint);
    const d = q.index - hint;
    if (d > 0 && d < 15) {
      travelled += d * (road.length / road.segments);
      hint = q.index;
    }
    const [ax, , az] = lane(Math.min(n - 1, hint + Math.round((3.6 + car.speed * 0.3) / (road.length / road.segments))));
    const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation);
    const [dx, dz] = [ax - car.position.x, az - car.position.z];
    const err = Math.atan2(dx * -f.z + dz * f.x, dx * f.x + dz * f.z);
    // 巷弄照速限 30 km/h 開
    if (step % 12 === 0) alley = [0, 6, 12, 18].some((k) => (city.nearest(road.at(Math.min(n - 1, hint + k)).x, road.at(Math.min(n - 1, hint + k)).z, road.at(Math.min(n - 1, hint + k)).y, 6)?.edge.cls ?? 0) === 6);
    let want = (alley ? Math.min(30, speedKmh) : speedKmh) / 3.6;
    for (let k = 0; k < 40 && hint + k < n; k++) want = Math.min(want, Math.sqrt((how.grip ?? 3.2) / Math.max(Math.abs(road.at(hint + k).k), 1e-4) + 5 * Math.max(0, k * (road.length / road.segments) - 5)));
    want = Math.max(want, 2.4);
    const e = want - car.speed;
    const input: Partial<DriveInput> = { steer: clamp(err * 3, -1, 1), throttle: clamp(e * 0.4, 0, 1), brake: clamp(-e * 0.3, 0, 1) };
    car.step({ ...neutralInput(), ...input }, 1 / 120);
    world.step(events);
    car.sync();
    t += 1 / 120;
    how.trace?.(car, t);
    top = Math.max(top, car.speed * 3.6);
    events.drainContactForceEvents((ev) => {
      if (walls.has(ev.collider1()) || walls.has(ev.collider2())) hit = Math.max(hit, ev.totalForceMagnitude());
    });
    if (hit > 2500) add('hit', hit / 1000, 'm', `撞到牆或護欄（${(hit / 1000).toFixed(1)} kN）`);
    hit = 0;
    const vy = car.velocity.y;
    const y = road.at(hint).y;
    if (car.position.y < y - 4 || Math.hypot(car.position.x - road.at(hint).x, car.position.z - road.at(hint).z) > 22) {
      add('fall', y - car.position.y, 'm', `離開路面（低於路面 ${(y - car.position.y).toFixed(1)} m）`);
      await place(Math.min(n - 1, hint + 8));
      resets++;
      lastVy = 0;
      continue;
    }
    if (vy > Math.max(4, car.speed * 0.09) || (vy - lastVy) * 120 > 90) add('bounce', vy, 'm/s', `垂直速度 ${vy.toFixed(1)} m/s`);
    lastVy = vy;
    air = car.wheels.some((w) => w.grounded) ? 0 : air + 1 / 120;
    if (how.air && air > how.air) add('bounce', air, 's', `四輪離地（${(car.speed * 3.6).toFixed(0)} km/h）`);
    flying = Math.max(flying, air);
    slow = car.speed < 0.6 ? slow + 1 / 120 : 0;
    if (slow > 4) {
      add('stuck', 4, 's', '卡住超過 4 秒');
      await place(Math.min(n - 1, hint + 10));
      resets++;
      slow = 0;
    }
  }
  if (!gate && hint < n - 8) add('stuck', t, 's', `時間到了還沒開到終點（${(road.at(hint).s / 1000).toFixed(2)}／${(road.length / 1000).toFixed(2)} km）`);
  world.free();
  return { run: { speed: speedKmh, distance: travelled, time: t, top, resets, air: flying }, issues, gate };
}
