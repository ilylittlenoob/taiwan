import { Matrix4, Vector3 } from 'three';
import { tunnelBores, tunnelRoof } from '../tunnelShape';
import { pierPlan } from '../Bridges';
import { edgeGeometries, embankmentGeometries, roadSurface } from '../RoadMesh';
import { RoadPath } from '../RoadPath';
import { barrierBoxes, roadColliderMesh } from '../RoadCollision';
import { planEdges, planProps, type EdgePlan, type Side } from '../roadside';
import { propKey, propPlacement } from '../Props';
import { Corridor } from '../Corridor';
import { shadedIce, TerrainField } from '../TerrainField';
import { terrainGeometries } from '../TerrainMesh';
import type { LevelDefinition } from '../types';
import { SurfaceIndex } from './SurfaceIndex';

/**
 * 關卡品質掃描：用和畫面、物理完全相同的網格，檢查穿模與地形問題。
 * 純計算，Node（npm run scan）與遊戲內（F4）共用。
 */

export type IssueType = 'terrain' | 'grade' | 'tilt' | 'radius' | 'float' | 'buried' | 'intrude' | 'seam' | 'collision' | 'fall' | 'stuck' | 'bounce' | 'hit';
export type Severity = 'red' | 'yellow';

export interface Issue {
  type: IssueType;
  severity: Severity;
  /** 里程（公尺，從關卡起點） */
  s: number;
  /** 影響的長度（公尺）；單點問題為 0 */
  length: number;
  x: number;
  y: number;
  z: number;
  /** 數值，單位見 unit */
  value: number;
  unit: 'm' | '%' | '°' | 's' | 'm/s';
  detail: string;
  /** --fix 用：路邊設施的鍵與要移動的高度 */
  fix?: { key: string; dy: number };
}

export const ISSUE_NAMES: Record<IssueType, string> = {
  terrain: '地形穿出路面',
  grade: '路面坡度突變',
  tilt: '路面傾斜過大',
  radius: '彎道半徑過小',
  float: '物件浮空',
  buried: '物件埋入地面',
  intrude: '物件擋路',
  seam: '地形區塊接縫',
  collision: '碰撞與畫面不一致',
  fall: '車子掉出世界',
  stuck: '車子卡住',
  bounce: '車子被彈起',
  hit: '撞到護欄或物件',
};

export interface ScanResult {
  level: string;
  name: string;
  route?: string;
  kmStart?: number;
  /** 里程對照（國道、全程） */
  roads?: LevelDefinition['roads'];
  kms?: [number, number][];
  length: number;
  issues: Issue[];
  /** 俯視圖與剖面圖用：每 8 m 一點 [x, z, y, s] */
  path: [number, number, number, number][];
  stats: { samples: number; triangles: number; props: number; ms: number };
}

/** 掃描的門檻（公尺、比例） */
export const LIMITS = {
  /** 地形高於路面 −0.05 m 就算穿出 */
  terrain: -0.05,
  grade: 0.03,
  tilt: 8,
  radius: 10,
  float: 0.1,
  buried: 0.2,
  seam: 0.05,
  collision: 0.1,
} as const;

const GROUND = new Set(['tile', 'far', 'verge', 'flat']);
const SOLID = new Set(['road', 'pad', 'tile', 'far', 'verge', 'flat', 'wall', 'concrete', 'gutter']);

export interface ScanOptions {
  /** 遊戲內掃描時直接用已建好的資料 */
  road?: RoadPath;
  terrain?: TerrainField | null;
  edges?: Record<Side, EdgePlan>;
  corridor?: Corridor | null;
}

export function scanLevel(def: LevelDefinition, opts: ScanOptions = {}): ScanResult {
  const t0 = performance.now();
  const road = opts.road ?? new RoadPath(def.points, def.closed);
  const terrain = opts.terrain !== undefined ? opts.terrain : def.macro ? new TerrainField(road, def) : null;
  const edges = opts.edges ?? ({ [-1]: planEdges(road, terrain, -1, def.highway), 1: planEdges(road, terrain, 1, def.highway) } as Record<Side, EdgePlan>);
  const corridor = opts.corridor !== undefined ? opts.corridor : terrain ? new Corridor(road, terrain, edges, def.fixes) : null;
  const near = nearRoad(road, 60);
  const index = new SurfaceIndex((x, z) => near.has(x, z));

  index.addGeometry(roadSurface(road), 'road');
  const edge = edgeGeometries(road, edges, !!def.highway);
  for (const g of edge.walls) index.addGeometry(g, 'wall');
  for (const g of edge.concrete) index.addGeometry(g, 'concrete');
  for (const g of edge.gutters) index.addGeometry(g, 'gutter');
  const tiles: { part: number; box: [number, number, number]; segments: number }[] = [];
  if (corridor) {
    for (const p of terrainGeometries(def, corridor, { viewDistance: 3000, terrainCell: 1, shadowFar: 0 })) {
      const part = index.addGeometry(p.geometry, p.tag);
      if (p.box) tiles.push({ part, box: p.box, segments: p.segments! });
      p.geometry.dispose();
    }
  } else for (const g of embankmentGeometries(road)) index.addGeometry(g, 'flat');
  const sites = terrain?.sites;
  const surface = (x: number, z: number) => corridor!.height(x, z);
  if (sites && corridor)
    for (const s of sites.list)
      for (const f of sites.solids(s, surface).faces) index.addMesh(new Float32Array(f.pos), new Uint32Array(f.idx), 'pad');
  debug.index = index;
  debug.corridor = corridor;
  debug.road = road;
  const collider = roadColliderMesh(road);
  const physics = new SurfaceIndex((x, z) => near.has(x, z));
  physics.addMesh(collider.verts, collider.idx, 'collider');

  const issues: Issue[] = [];
  const found = new Found(issues);
  const km = (s: number) => s;
  const flatGround = terrain ? null : 0; // 沒有地形的關卡，地面是 y = 0 的平面

  // ── 1. 地形穿出路面、8. 碰撞不一致：沿路每 1 m，左路肩到右路肩至少 9 點（間距不超過 1.4 m） ──
  const half = road.w.edge - 0.1;
  const count = Math.max(9, Math.ceil((2 * half) / 1.4) + 1);
  const offsets = Array.from({ length: count }, (_, k) => -half + (2 * half * k) / (count - 1));
  const ds = road.length / road.segments;
  let samples = 0;
  for (let i = 0; i < road.segments; i++)
    for (const t of [0, 0.5]) {
      const s = (i + t) * ds;
      // 接著下一段的路：斷頭的幾公尺在換段點一公里外，車子到不了，旁邊的山坡不為它整地
      if ((def.leg?.prev && s < 6) || (def.leg?.next && s > road.length - 6)) continue;
      for (const off of offsets) {
        const a = road.point(i, off);
        const b = road.point(i + 1, off);
        const [x, y, z] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        samples++;
        if (inTunnel(def, s)) continue;
        let high = flatGround !== null ? flatGround : -Infinity;
        for (const h of index.query(x, z, GROUND)) high = Math.max(high, h.y);
        if (high > y + LIMITS.terrain) found.add('terrain', 'red', km(s), x, high, z, high - y, 'm', `橫向 ${off.toFixed(1)} m，地形高出路面 ${(high - y).toFixed(2)} m`);
        // 路面的畫面與碰撞體
        const seen = nearestTo(index.query(x, z, ROAD_TAG), y);
        const felt = nearestTo(physics.query(x, z), y);
        if (seen !== null && felt !== null && Math.abs(seen - felt) > LIMITS.collision)
          found.add('collision', 'red', km(s), x, y, z, Math.abs(seen - felt), 'm', `路面畫面與碰撞體差 ${Math.abs(seen - felt).toFixed(2)} m`);
        else if (seen !== null && felt === null) found.add('collision', 'red', km(s), x, y, z, 1, 'm', '路面這裡沒有碰撞體');
      }
    }

  // ── 2. 坡度突變、3. 傾斜、4. 急彎 ──
  for (let i = 1; i < road.segments; i++) {
    const p = road.at(i);
    const g0 = (p.y - road.at(i - 1).y) / ds;
    const g1 = (road.at(i + 1).y - p.y) / ds;
    if (!road.closed && (i < 3 || i > road.segments - 3)) continue;
    if (Math.abs(g1 - g0) > LIMITS.grade) found.add('grade', 'yellow', km(p.s), p.x, p.y, p.z, Math.abs(g1 - g0) * 100, '%', `前後坡度 ${(g0 * 100).toFixed(1)}% → ${(g1 * 100).toFixed(1)}%`);
    const l = road.point(i, -road.w.edge)[1];
    const r = road.point(i, road.w.edge)[1];
    const tilt = (Math.atan2(Math.abs(r - l), road.w.edge * 2) * 180) / Math.PI;
    if (tilt > LIMITS.tilt) found.add('tilt', 'red', km(p.s), p.x, p.y, p.z, tilt, '°', `左右傾角 ${tilt.toFixed(1)}°`);
    if (Math.abs(p.k) > 1 / LIMITS.radius) found.add('radius', 'yellow', km(p.s), p.x, p.y, p.z, 1 / Math.abs(p.k), 'm', `半徑約 ${(1 / Math.abs(p.k)).toFixed(1)} m（可能是 OSM 資料錯誤）`);
  }

  // ── 5. 物件浮空或埋入、6. 物件擋路 ──
  const ice = shadedIce(road, terrain, def.glaze);
  const props = planProps(road, def, { edges, ice });
  const lanes = new LaneIndex(road);
  // 物件底部有一點面積，取周圍幾點中最高的面
  // 隧道裡只看物件附近的面（上方的山不算地面）
  const ground = (x: number, z: number, near?: number) => {
    let best: number | null = null;
    for (const [dx, dz] of [[0, 0], [0.06, 0], [-0.06, 0], [0, 0.06], [0, -0.06]]) {
      const hits = near === undefined ? [index.top(x + dx, z + dz, SOLID)] : index.query(x + dx, z + dz, SOLID).filter((h) => h.y < near + 3);
      for (const h of hits) if (h && (best === null || h.y > best)) best = h.y;
    }
    return best ?? flatGround;
  };
  for (const p of props) {
    const { position: [x, y, z] } = propPlacement(road, p, { edges, corridor, fixes: def.fixes?.props });
    const s = road.at(p.index).s;
    const g = ground(x, z, corridor?.field.tunnel[p.index] ? y : undefined);
    const name = PROP_NAMES[p.kind] ?? p.kind;
    if (g === null) continue;
    if (y - g > LIMITS.float) found.add('float', 'red', s, x, y, z, y - g, 'm', `${name}浮空 ${(y - g).toFixed(2)} m`, true, { key: propKey(p), dy: g - y });
    if (g - y > LIMITS.buried) found.add('buried', 'red', s, x, y, z, g - y, 'm', `${name}埋進地裡 ${(g - y).toFixed(2)} m`, true, { key: propKey(p), dy: g - y });
    if (lanes.inLane(x, y, z, p.index)) found.add('intrude', 'red', s, x, y, z, 0, 'm', `${name}在車道上`, true);
  }
  // 景點的鋪面：地形不可以穿出來；設施要站在鋪面上，不可以伸進車道
  if (sites && corridor)
    for (const site of sites.list) {
      for (const p of site.pads)
        for (let x = p.box[0]; x < p.box[2]; x += 0.7)
          for (let z = p.box[1]; z < p.box[3]; z += 0.7) {
            const at = sites.at(x, z);
            const high = at?.pad === p && index.top(x, z, GROUND);
            if (high && high.y > at.y + 0.02) found.add('terrain', 'red', road.nearest(x, z).sample.s, x, high.y, z, high.y - at.y, 'm', `${site.name}（${p.id}）地形穿出鋪面 ${(high.y - at.y).toFixed(2)} m`);
          }
      for (const t of site.stairs)
        for (const s of t.steps) {
          const high = index.top(s.x, s.z, GROUND);
          if (high && high.y > s.y) found.add('terrain', 'red', road.nearest(s.x, s.z).sample.s, s.x, high.y, s.z, high.y - s.y, 'm', `${site.name}地形穿出階梯`);
        }
      // 模型的柱腳、基座都往地下多做了一截
      for (const o of [...site.spots.map((v) => (v.kind === 'model' ? { ...v, free: 0.4 } : v)), ...site.blocks.map((b) => ({ ...b, free: b.foot }))]) {
        const [x, y, z] = o.at;
        const g = index.top(x, z, SOLID)?.y;
        const s = road.nearest(x, z).sample.s;
        if (g === undefined) continue;
        if (y - g > ('free' in o ? o.free : LIMITS.float)) found.add('float', 'red', s, x, y, z, y - g, 'm', `${site.name}${o.name}浮空 ${(y - g).toFixed(2)} m`);
        if (g - y > LIMITS.buried) found.add('buried', 'red', s, x, y, z, g - y, 'm', `${site.name}${o.name}埋進地裡 ${(g - y).toFixed(2)} m`);
      }
      for (const b of sites.solids(site, surface).boxes) {
        const [x, y, z] = b.center;
        // 管制點的柱子立在分向線上：車流會往外讓，兩邊各要留 3 m 以上
        const q = road.nearest(x, z);
        if (def.island !== undefined && Math.abs(q.sample.s - def.island) < 1 && Math.abs(q.offset) + b.half[0] < road.w.rail - 4.7) continue;
        if (lanes.inLane(x, y - b.half[1], z, road.nearest(x, z).index)) found.add('intrude', 'red', road.nearest(x, z).sample.s, x, y, z, 0, 'm', `${site.name}的設施在車道上`);
      }
    }
  // 隧道：洞身裡與洞口前 15 m，拱圈內不能有地形或路緣坡面
  const per = road.length / road.segments;
  for (const [a, b] of def.tunnels ?? []) {
    if (!corridor) break;
    for (let s = Math.max(0, a - 15); s <= Math.min(road.length, b); s += 5) {
      const i = Math.min(road.segments, Math.round(s / per));
      for (const bore of tunnelBores(road.w))
        for (const k of [-0.7, 0, 0.7]) {
          const off = bore.center + k * bore.half;
          const [x, y, z] = road.point(i, off);
          const roof = y + tunnelRoof(k * bore.half, bore.half);
          const hit = index.query(x, z, GROUND).find((h) => h.y > y + 0.3 && h.y < roof - 0.2);
          if (hit) found.add('terrain', 'red', s, x, hit.y, z, hit.y - y, 'm', s < a ? '地形擋住隧道洞口' : '地形侵入隧道');
        }
    }
  }
  // 高架橋的橋墩：柱腳要埋在地面下（地形不能低於柱腳）
  if (corridor)
    for (const p of pierPlan(corridor, road.all))
      for (const side of [-1, 1]) {
        const [x, , z] = road.point(p.i, side * road.w.rail * 0.5);
        const g = index.top(x, z, GROUND)?.y;
        if (g !== undefined && g < p.ground - 1) found.add('float', 'red', road.at(p.i).s, x, g, z, p.ground - 1 - g, 'm', `橋墩浮空 ${(p.ground - 1 - g).toFixed(2)} m`);
        if (g !== undefined && g > p.deck - 0.5) found.add('buried', 'red', road.at(p.i).s, x, g, z, g - p.deck, 'm', '地形穿出橋面下的帽梁');
      }
  const post = new Vector3();
  const m = new Matrix4();
  for (const mat of edge.posts) {
    post.setFromMatrixPosition(m.copy(mat));
    const base = post.y - 0.6;
    const g = ground(post.x, post.z);
    if (g !== null && base - g > LIMITS.float) {
      const q = road.nearest(post.x, post.z);
      found.add('float', 'red', q.sample.s, post.x, base, post.z, base - g, 'm', `護欄支柱浮空 ${(base - g).toFixed(2)} m`);
    }
  }
  for (const b of barrierBoxes(road, road.all, edges)) {
    const [cx, cy, cz] = b.center;
    const [hx, , hz] = b.half;
    const c = Math.cos(b.yaw);
    const sn = Math.sin(b.yaw);
    const own = road.nearest(cx, cz).index;
    for (const [u, v] of [[-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz]]) {
      const x = cx + u * c + v * sn;
      const z = cz - u * sn + v * c;
      if (lanes.inLane(x, cy - 1, z, own)) {
        found.add('intrude', 'red', road.at(own).s, x, cy - 1, z, 0, 'm', '護欄碰撞體伸進車道');
        break;
      }
    }
  }

  // ── 7. 地形區塊接縫：相鄰兩塊在共同邊上的高度差 ──
  const byCorner = new Map(tiles.map((t) => [`${Math.round(t.box[0])},${Math.round(t.box[1])}`, t]));
  for (const t of tiles) {
    const [x0, z0, size] = t.box;
    for (const [dx, dz] of [[1, 0], [0, 1]]) {
      const other = byCorner.get(`${Math.round(x0 + dx * size)},${Math.round(z0 + dz * size)}`);
      if (!other) continue;
      let worst = 0;
      let at: [number, number] = [0, 0];
      for (let k = 0; k <= size; k += 1) {
        const x = dx ? x0 + size : x0 + k;
        const z = dz ? z0 + size : z0 + k;
        if (!near.has(x, z)) continue;
        const hits = index.query(x, z, TILE_TAG);
        const a = hits.find((h) => h.part === t.part)?.y;
        const b = hits.find((h) => h.part === other.part)?.y;
        if (a === undefined || b === undefined) continue;
        if (Math.abs(a - b) > worst) {
          worst = Math.abs(a - b);
          at = [x, z];
        }
      }
      if (worst > LIMITS.seam) {
        const q = road.nearest(at[0], at[1]);
        const y = ground(at[0], at[1]) ?? 0;
        found.add('seam', worst > 0.25 ? 'red' : 'yellow', q.sample.s, at[0], y, at[1], worst, 'm', `相鄰地形塊高度差 ${worst.toFixed(2)} m（${t.segments}／${other.segments} 格）`, true);
      }
    }
  }

  const path: ScanResult['path'] = road.samples.filter((_, i) => i % 4 === 0).map((p) => [round(p.x), round(p.z), round(p.y), round(p.s)]);
  return {
    level: def.id,
    name: def.name,
    route: def.route,
    kmStart: def.kmStart,
    kms: def.kms,
    roads: def.roads,
    length: road.length,
    issues: found.list(),
    path,
    stats: { samples, triangles: index.triangles, props: props.length, ms: Math.round(performance.now() - t0) },
  };
}

/** 除錯用：最近一次掃描的索引 */
export const debug: { index?: SurfaceIndex; corridor?: Corridor | null; road?: RoadPath } = {};

const ROAD_TAG = new Set(['road']);
const TILE_TAG = new Set(['tile']);
const round = (v: number) => Math.round(v * 10) / 10;

const PROP_NAMES: Record<string, string> = {
  mirror: '反光鏡', curve: '彎道標誌', route: '省道標誌', altitude: '海拔牌', speed: '速限牌', summit: '終點地標',
  km: '里程牌', winding: '連續彎路牌', rockfall: '落石牌', ice: '路面結冰牌', trail: '登山口牌',
  exit: '出口預告牌', service: '服務區預告牌', mkm: '國道里程牌', hm: '百公尺牌', gantry: 'ETC 門架', camera: '測速照相', camwarn: '測速預告牌',
};

/** 最接近 y 的高度（髮夾彎上下層的路面會重疊） */
function nearestTo(hits: { y: number }[], y: number): number | null {
  let best: number | null = null;
  for (const h of hits) if (Math.abs(h.y - y) < 3 && (best === null || Math.abs(h.y - y) < Math.abs(best - y))) best = h.y;
  return best;
}

function inTunnel(def: LevelDefinition, s: number): boolean {
  return (def.tunnels ?? []).some(([a, b]) => s > a - 2 && s < b + 2);
}

/** 道路附近的範圍（10 m 一格），只掃描這裡 */
function nearRoad(road: RoadPath, reach: number) {
  const cells = new Set<number>();
  const C = 10;
  const r = Math.ceil(reach / C);
  for (const p of road.samples) {
    const [i, j] = [Math.floor(p.x / C), Math.floor(p.z / C)];
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) cells.add((i + di + 32768) * 65536 + (j + dj + 32768));
  }
  return { has: (x: number, z: number) => cells.has((Math.floor(x / C) + 32768) * 65536 + (Math.floor(z / C) + 32768)) };
}

/** 判斷一個點是否在任何一段路的車道上（含髮夾彎的另一段） */
class LaneIndex {
  private readonly bins = new Map<number, number[]>();
  private readonly ds: number;

  constructor(private readonly road: RoadPath) {
    this.ds = road.length / road.segments;
    road.samples.forEach((p, i) => {
      const key = (Math.floor(p.x / 10) + 32768) * 65536 + (Math.floor(p.z / 10) + 32768);
      const list = this.bins.get(key);
      if (list) list.push(i);
      else this.bins.set(key, [i]);
    });
  }

  /** 雙向分隔的道路：中央分隔與內側路肩不算車道 */
  private get inner(): number {
    const l = this.road.w.lanes;
    return l && l.length > 1 ? l[0] - (l[1] - l[0]) / 2 : -1;
  }

  inLane(x: number, y: number, z: number, _own: number): boolean {
    const [ci, cj] = [Math.floor(x / 10), Math.floor(z / 10)];
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++)
        for (const i of this.bins.get((ci + di + 32768) * 65536 + (cj + dj + 32768)) ?? []) {
          const p = this.road.samples[i];
          const along = (x - p.x) * p.fx + (z - p.z) * p.fz;
          if (Math.abs(along) > this.ds / 2 + 0.05) continue;
          const off = (x - p.x) * p.rx + (z - p.z) * p.rz;
          if (Math.abs(off) < this.road.w.lane && Math.abs(off) > this.inner && Math.abs(y - (p.y + p.bank * off)) < 2.5) return true;
        }
    return false;
  }
}

/** 收集問題；同類型、相距 8 m 內的點合併成一筆 */
class Found {
  private readonly open = new Map<string, Issue>();

  constructor(private readonly out: Issue[]) {}

  add(type: IssueType, severity: Severity, s: number, x: number, y: number, z: number, value: number, unit: Issue['unit'], detail: string, single = false, fix?: Issue['fix']): void {
    const key = type;
    const last = this.open.get(key);
    if (!single && last && s - (last.s + last.length) < 8 && s >= last.s) {
      last.length = s - last.s;
      if (value > last.value) Object.assign(last, { value, x, y, z, detail, severity: last.severity === 'red' ? 'red' : severity });
      return;
    }
    const issue: Issue = { type, severity, s, length: 0, x, y, z, value, unit, detail, ...(fix ? { fix } : {}) };
    this.out.push(issue);
    if (!single) this.open.set(key, issue);
  }

  list(): Issue[] {
    return this.out.sort((a, b) => a.s - b.s);
  }
}
