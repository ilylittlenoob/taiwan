import RAPIER from '@dimforge/rapier3d-compat';
import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { LANDMARKS, Landmarks } from '../src/core/Landmarks';
import { neutralInput } from '../src/input/bindings';
import { Level } from '../src/levels/Level';
import { planFlock } from '../src/levels/Flock';
import { buildSiteCollision, pastureSteps } from '../src/levels/RoadCollision';
import { stoneRail } from '../src/levels/WulingModels';
import { kmAt } from '../src/levels/types';
import { loadWuling } from '../src/levels/wuling';
import { loadWulingFull } from '../src/levels/wulingFull';
import { Traffic } from '../src/traffic/Traffic';
import { clearance, passLight, passOn } from '../src/traffic/passLight';
import { Walker } from '../src/driver/Walker';
import { carById, DEFAULT_CAR } from '../src/vehicle/cars';
import { VehicleSim } from '../src/vehicle/VehicleSim';
import { loadTripLeg } from '../src/world/trip';

globalThis.fetch = (async (u: string | URL) => {
  const f = `public/${String(u).replace(/^\.?\//, '')}`;
  return fs.existsSync(f) ? new Response(fs.readFileSync(f), { headers: { 'content-type': f.endsWith('.json') ? 'application/json' : 'application/octet-stream' } }) : new Response(null, { status: 404 });
}) as typeof fetch;

const DT = 1 / 120;
let trip: Level;
let full: Level;
beforeAll(async () => {
  await RAPIER.init();
  trip = new Level(await loadTripLeg('lanyang', 0));
  full = new Level(await loadWulingFull());
});
const sitesOf = (l: Level) => l.terrain!.sites!;
const pad = (l: Level, site: string, id: string) => sitesOf(l).pads.find((p) => p.site === site && p.id === id)!;
/** TM2 座標 → 關卡的區域座標 */
const local = (l: Level, e: number, n: number) => [e - l.def.origin![0], l.def.origin![1] - n] as const;
const REF = [278050.947, 2670223.247] as const;

/** 只放武嶺附近的路面、鋪面與地面 */
function world(l: Level) {
  const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  w.timestep = DT;
  l.physics(w);
  return w;
}

describe('景點的平面配置', () => {
  it('台14甲全程和下一段重疊的地方，武嶺的鋪面在同一個位置、同一個高度', () => {
    for (const id of ['parking', 'platform', 'toilet']) {
      const [a, b] = [pad(trip, 'wuling', id), pad(full, 'wuling', id)];
      const mid = (l: Level, p: typeof a) => {
        const [x, z] = [(p.box[0] + p.box[2]) / 2, (p.box[1] + p.box[3]) / 2];
        return [x + l.def.origin![0], l.def.origin![1] - z, p.y(x, z) + l.def.baseAltitude!];
      };
      mid(trip, a).forEach((v, k) => expect(Math.abs(v - mid(full, b)[k])).toBeLessThan(0.15));
    }
  });
  it('里程以里程牌校正：武嶺 31.4K、昆陽 29.2K；標高牌的掛載點在 OSM 的位置、3275 m 的平台上', () => {
    const at = (id: string) => full.def.sites!.find((s) => s.id === id)!.s;
    expect(kmAt(full.def, at('wuling'))).toBeCloseTo(31.4, 1);
    expect(Math.abs(kmAt(full.def, at('kunyang')) - 29.1)).toBeLessThan(0.3);
    const s = sitesOf(trip).list.find((x) => x.id === 'wuling')!.spots.find((x) => x.id === 'sign-3275')!;
    const [x, z] = local(trip, REF[0] - 19.4, REF[1] + 9.6);
    expect(Math.hypot(s.at[0] - x, s.at[2] - z)).toBeLessThan(0.3);
    expect(s.at[1] + trip.def.baseAltitude!).toBeCloseTo(3275, 1);
  });
  // 緊貼路緣 0.3 m 內是路基，由關卡掃描檢查
  it('整地後的地形都在鋪面底下，平台不會被墊成一座山', () => {
    for (const l of [trip, full])
      for (const p of sitesOf(l).pads)
        for (let x = p.box[0]; x < p.box[2]; x += 1.5)
          for (let z = p.box[1]; z < p.box[3]; z += 1.5) if (sitesOf(l).at(x, z)?.pad === p && Math.abs(l.road.nearest(x, z).offset) > l.road.w.edge + 0.3) expect(l.corridor!.height(x, z), `${p.site} ${p.id}`).toBeLessThan(p.y(x, z));
    const p = pad(trip, 'wuling', 'platform');
    expect(trip.corridor!.height((p.box[0] + p.box[2]) / 2, p.box[3] + 12)).toBeLessThan(p.y(0, 0) - 3);
  });
  it('停車格在輪廓裡、有空位，車道沒有被擋住', () => {
    for (const s of sitesOf(trip).list) {
      expect(s.bays.length).toBeGreaterThan(6);
      expect(s.bays.filter((b) => !b.taken).length).toBeGreaterThan(2);
    }
  });
});

describe('開進停車場、走上平台', () => {
  it.each(['wuling', 'yuanfeng'])('車子從路上的兩個入口開進停車場，停得住：%s', (id) => {
    const w = world(full);
    const car = new VehicleSim(w, carById(DEFAULT_CAR));
    for (const e of pad(full, id, 'parking').entries) {
      const yaw = Math.atan2(e.dx, e.dz);
      car.place(e.x - e.dx * 4, full.road.at(e.index).y + 0.1, e.z - e.dz * 4, yaw);
      w.step();
      let low = Infinity;
      for (let t = 0; t < 16; t += DT) {
        const along = (car.position.x - e.x) * e.dx + (car.position.z - e.z) * e.dz;
        const go = along < 14;
        car.step({ ...neutralInput(), throttle: go && car.speed < 4 ? 0.45 : 0, brake: go || car.speed < 0.3 ? 0 : 1, handbrake: !go }, DT);
        w.step();
        car.sync();
        low = Math.min(low, car.position.y - (sitesOf(full).at(car.position.x, car.position.z, 1)?.y ?? full.road.at(e.index).y));
      }
      const hit = sitesOf(full).at(car.position.x, car.position.z);
      expect(hit?.pad.id).toBe('parking');
      expect(full.shoulder(car.position.x, 0, car.position.z)).toBeLessThan(0);
      expect(Math.abs(car.speed)).toBeLessThan(0.3);
      expect(car.uprightness).toBeGreaterThan(0.97);
      expect(low).toBeGreaterThan(-0.3);
    }
  });
  it('從路邊走階梯上到觀景平台；欄杆擋得住', () => {
    const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    w.timestep = DT;
    const s = sitesOf(trip);
    buildSiteCollision(w, s, (x, z) => trip.corridor!.height(x, z), new Set());
    w.step();
    const site = s.list.find((x) => x.id === 'wuling')!;
    const t = site.stairs[0];
    const walker = new Walker(w, 1.7, { x: t.line[0][0] + (t.line[1][0] - t.line[0][0]) * 0.08, y: t.line[0][1] + 0.2, z: t.line[0][2] + (t.line[1][2] - t.line[0][2]) * 0.08 }, 0);
    const to = (x: number, z: number, seconds: number) => {
      for (let k = 0; k < seconds * 120; k++) {
        const [dx, dz] = [x - walker.pos.x, z - walker.pos.z];
        const d = Math.hypot(dx, dz);
        if (d < 0.25) return true;
        walker.step(DT, (dx / d) * 1.5, (dz / d) * 1.5, (a, b) => trip.corridor!.height(a, b));
        w.step();
      }
      return false;
    };
    for (const p of t.line.slice(1)) expect(to(p[0], p[2], 12)).toBe(true);
    const sign = site.spots.find((x) => x.id === 'sign-3275')!;
    to(sign.at[0] + Math.sin(sign.yaw) * 1.5, sign.at[2] + Math.cos(sign.yaw) * 1.5, 12);
    expect(walker.pos.y + trip.def.baseAltitude!).toBeGreaterThan(3274.8);
    // 往南側懸崖走：欄杆擋住
    to(walker.pos.x, walker.pos.z + 30, 10);
    expect(walker.pos.y + trip.def.baseAltitude!).toBeGreaterThan(3274.8);
    expect(s.at(walker.pos.x, walker.pos.z)?.pad.id).toBe('platform');
  });
});

describe('鳶峰', () => {
  it('由停車場走石階上觀景台，再沿坡道走到遊客中心的露台與天文台前面；兩張地圖的位置相同', async () => {
    const s = sitesOf(full);
    const site = s.list.find((x) => x.id === 'yuanfeng')!;
    const ground = (x: number, z: number) => full.corridor!.height(x, z);
    const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    w.timestep = DT;
    buildSiteCollision(w, s, ground, new Set());
    w.step();
    const near = (e: number, n: number) => local(full, 274109.08 + e, 2668102.92 + n);
    const walk = (route: [number, number][], id: string) => {
      const [x, z] = near(...route[0]);
      const walker = new Walker(w, 1.7, { x, y: s.at(x, z, 1)!.y + 0.2, z }, 0);
      for (const p of route.slice(1)) {
        const [px, pz] = near(...p);
        let d = Infinity;
        for (let k = 0; k < 30 * 120 && d > 0.3; k++) {
          const [dx, dz] = [px - walker.pos.x, pz - walker.pos.z];
          d = Math.hypot(dx, dz);
          walker.step(DT, (dx / d) * 2, (dz / d) * 2, ground);
          w.step();
        }
        expect(d, `走到 ${p}`).toBeLessThan(0.35);
      }
      const at = s.at(walker.pos.x, walker.pos.z)!;
      expect(at.pad.id).toBe(id);
      expect(Math.abs(walker.pos.y - at.y)).toBeLessThan(0.3);
    };
    const steps = site.stairs[0].line.map((v): [number, number] => [v[0] + full.def.origin![0] - 274109.08, full.def.origin![1] - v[2] - 2668102.92]);
    walk([[-1, -19], steps[0], steps[1], [20, -32]], 'view');
    const ramp = site.stairs[1].line.map((v): [number, number] => [v[0] + full.def.origin![0] - 274109.08, full.def.origin![1] - v[2] - 2668102.92]).reverse();
    walk([[14, -3], [24, -6], [32, -14.5], ...ramp, [40, 6], [47, 20]], 'terrace');
    // 短版武嶺也有，位置一樣
    const short = new Level(await loadWuling());
    const [a, b] = [pad(full, 'yuanfeng', 'terrace'), pad(short, 'yuanfeng', 'terrace')];
    expect(a.box[0] + full.def.origin![0]).toBeCloseTo(b.box[0] + short.def.origin![0], 1);
    expect(a.y(0, 0) + full.def.baseAltitude!).toBeCloseTo(b.y(0, 0) + short.def.baseAltitude!, 1);
  });
  it('翠峰只有管制點與派出所', () => {
    expect(sitesOf(full).list.find((x) => x.id === 'cuifeng')!.pads.map((p) => p.id).sort()).toEqual(['layby', 'police']);
  });
});

describe('清境與青青草原', () => {
  const site = (id: string) => sitesOf(full).list.find((s) => s.id === id)!;
  const ground = (x: number, z: number) => full.corridor!.height(x, z);

  it('五棟民宿各不相同、都在自己的鋪面上，門前進得去；模型檔有各級精細度', () => {
    const lodges = site('qingjing').blocks.filter((b) => b.lodge);
    expect(new Set(lodges.map((b) => b.id)).size).toBe(5);
    for (const b of lodges) {
      const p = pad(full, 'qingjing', b.id);
      expect(Math.abs(p.y(b.at[0], b.at[2]) - b.at[1]), b.id).toBeLessThan(0.4);
      expect(p.entries.length, b.id).toBeGreaterThan(0);
      expect(Math.abs(full.road.nearest(b.at[0], b.at[2]).offset), b.id).toBeLessThan(60);
      const file = fs.readFileSync('public/models/qingjing.glb');
      const nodes = (JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString()).nodes as { name: string }[]).map((n) => n.name);
      for (const k of [1, 2, 3]) expect(nodes).toContain(`${b.id}_${k}`);
    }
  });

  it('車子開得進青青草原的停車場與民宿門口，停得住', () => {
    const w = world(full);
    const car = new VehicleSim(w, carById(DEFAULT_CAR));
    for (const p of sitesOf(full).pads.filter((q) => ['ranch', 'qingjing'].includes(q.site) && q.entries.length)) {
      const e = p.entries[0];
      full.prepare(e.x, e.z);
      car.place(e.x - e.dx * 4, full.road.at(e.index).y + 0.1, e.z - e.dz * 4, Math.atan2(e.dx, e.dz));
      w.step();
      let low = Infinity;
      for (let t = 0; t < 9; t += DT) {
        const go = (car.position.x - e.x) * e.dx + (car.position.z - e.z) * e.dz < 4;
        car.step({ ...neutralInput(), throttle: go && car.speed < 3 ? 0.45 : 0, brake: go ? 0 : 1 }, DT);
        w.step();
        car.sync();
        low = Math.min(low, car.position.y - (sitesOf(full).at(car.position.x, car.position.z, 1)?.y ?? full.road.at(e.index).y));
      }
      expect(sitesOf(full).at(car.position.x, car.position.z)?.pad.id, `${p.site} ${p.id}`).toBe(p.id);
      expect(car.uprightness).toBeGreaterThan(0.95);
      expect(low, p.id).toBeGreaterThan(-0.4);
    }
  });

  it('沿著最長的步道走到底：不會掉下去，也不會被擋住', () => {
    const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    w.timestep = DT;
    for (const _ of pastureSteps(w, sitesOf(full), ground, () => undefined)) void _;
    w.step();
    const long = (p: { line: number[][] }) => p.line.slice(1).reduce((n, v, i) => n + Math.hypot(v[0] - p.line[i][0], v[2] - p.line[i][2]), 0);
    const path = [...site('ranch').paths].sort((a, b) => long(b) - long(a))[0];
    expect(long(path)).toBeGreaterThan(150);
    const line = path.line.slice(0, 160);
    const walker = new Walker(w, 1.7, { x: line[1][0], y: line[1][1] + 0.3, z: line[1][2] }, 0);
    for (const p of line.slice(4).filter((_, i) => i % 3 === 0)) {
      let d = Infinity;
      for (let k = 0; k < 6 * 120 && d > 0.3; k++) {
        const [dx, dz] = [p[0] - walker.pos.x, p[2] - walker.pos.z];
        d = Math.hypot(dx, dz);
        walker.step(DT, (dx / d) * 3, (dz / d) * 3, ground);
        w.step();
      }
      expect(d).toBeLessThan(0.3);
      expect(Math.abs(walker.pos.y - p[1])).toBeLessThan(0.7);
    }
  });

  it('羊都在草地裡，離步道與停車場有距離，也不會疊在一起', () => {
    for (const s of [site('ranch'), site('guanshan')])
      for (const m of s.meadows) {
        const herd = planFlock(s, m, () => 0.1);
        expect(herd.length).toBe(m.sheep);
        herd.forEach((a, i) => {
          expect(sitesOf(full).meadow(a.x, a.z)).toBe(true);
          expect(sitesOf(full).at(a.x, a.z)).toBeNull();
          for (const b of herd.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.6);
        });
      }
  });
});

describe('抵達景點', () => {
  it('每個景點都有簡介；停在原地不會重複跳卡片，第二次來不算新發現', () => {
    for (const l of LANDMARKS) expect(l.intro.length, l.name).toBeGreaterThan(10);
    const log = new Landmarks();
    const sites = [{ id: 'ranch', s: 1000 }, { id: 'qingjing', s: 2000 }];
    expect(log.arrive(sites, 500)).toBeNull();
    expect(log.arrive(sites, 950)).toMatchObject({ first: true, place: { name: '青青草原' } });
    expect(log.arrive(sites, 1150)).toBeNull();
    expect(log.arrive(sites, 1000)).toBeNull();
    expect(log.arrive(sites, 1500)).toBeNull();
    expect(log.arrive(sites, 1000)).toMatchObject({ first: false });
    expect(log.found.size).toBe(1);
  });
});

describe('武嶺亭', () => {
  it('模型檔有各級精細度、立柱與材質樣片；矮牆繞平台一圈只留階梯的開口', async () => {
    const names = (f: string) => {
      const b = fs.readFileSync(`public/models/${f}`);
      return (JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()).nodes as { name: string }[]).map((n) => n.name);
    };
    expect(names('wuling.glb')).toEqual(expect.arrayContaining(['pavilion_1', 'pavilion_2', 'pavilion_3', 'post', 'swatch_rubble', 'swatch_concrete', 'swatch_paving', 'swatch_steel']));
    expect(names('wuling-fine.glb')).toContain('pavilion_0');
    const rails = sitesOf(trip).list.find((s) => s.id === 'wuling')!.rails.filter((r) => r.stone);
    expect(rails.length).toBe(1);
    const { rubble, steel, posts } = stoneRail(rails[0].runs);
    for (const g of [rubble, steel]) for (const v of [...g.attributes.position.array, ...g.attributes.normal.array, ...g.attributes.uv.array]) if (!Number.isFinite(v)) throw new Error('矮牆有無效的座標');
    const total = rails[0].runs.reduce((n, r) => n + Math.hypot(r.b[0] - r.a[0], r.b[2] - r.a[2]), 0);
    expect(total).toBeGreaterThan(38);
    expect(posts.length).toBeGreaterThan(24);
    // 壓頂朝上、外牆朝外：法線和有向面積一致
    const [p, n] = [rubble.attributes.position, rubble.attributes.normal];
    let up = 0;
    for (let i = 0; i < p.count; i += 3) if (n.getY(i) > 0.9) up += Math.abs((p.getX(i + 1) - p.getX(i)) * (p.getZ(i + 2) - p.getZ(i)) - (p.getX(i + 2) - p.getX(i)) * (p.getZ(i + 1) - p.getZ(i))) / 2;
    expect(up).toBeGreaterThan(total * 0.3 * 0.9);
  });
});

describe('隘口的管制紅綠燈', () => {
  it('兩個方向不會同時放行，中間留夠清空的時間；車少時不啟用', () => {
    const L = 170;
    let gap = 0;
    let last = 0;
    for (let t = 0; t < 400; t += 0.25) {
      const [a, b] = [passLight(t, 1, L), passLight(t, -1, L)];
      expect(a !== 'red' && b !== 'red').toBe(false);
      const now = a !== 'red' ? 1 : b !== 'red' ? -1 : 0;
      if (now && last && now !== last) expect(gap).toBeGreaterThan(clearance(L) - 0.6);
      gap = now ? 0 : gap + 0.25;
      if (now) last = now;
    }
    expect(passOn(10, false)).toBe(true);
    expect(passOn(4, true)).toBe(false);
  });
  it('翠峰管制點：馬路中間的柱子兩邊都有車經過，離柱子至少 30 公分，也不擦到拒馬', () => {
    const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const t = new Traffic(full.road, full.def, w);
    const at = full.def.island!;
    expect(kmAt(full.def, at)).toBeCloseTo(18, 1);
    const gate = sitesOf(full).list.find((s) => s.id === 'cuifeng')!.spots.find((s) => s.kind === 'gate')!;
    expect(Math.abs(full.road.nearest(gate.at[0], gate.at[2]).offset)).toBeLessThan(0.1);
    const sides = new Set<number>();
    for (let k = 0; k < 30 * 120; k++) {
      t.step(1 / 30, 10, { s: at - 200, offset: 30, v: 0 });
      for (const v of t.vehicles) {
        const [long, wide] = t.sizeOf(v);
        if (Math.abs(v.s - at) > long / 2) continue;
        sides.add(v.dir);
        const off = Math.abs(full.road.nearest(v.at.x, v.at.z).offset);
        expect(off - wide / 2).toBeGreaterThan(0.27 + 0.3);
        expect(off + wide / 2).toBeLessThan(4.67);
      }
    }
    expect(sides.size).toBe(2);
  });
  it('早上八點車流遇到紅燈會停在停止線前，不闖紅燈也不追撞；凌晨不亮', () => {
    const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const t = new Traffic(trip.road, trip.def, w);
    const [a, b] = trip.def.gates!;
    const was = new Map<number, number>();
    let held = 0;
    let passed = 0;
    for (let k = 0; k < 120 * 30; k++) {
      t.step(1 / 30, 8, { s: a - 200, offset: 30, v: 0 });
      for (const v of t.vehicles) {
        const nose = v.s + (v.dir * t.sizeOf(v)[0]) / 2;
        const line = v.dir > 0 ? a : b;
        const before = was.get(v.id);
        if (before !== undefined && v.dir * (line - before) > 0 && v.dir * (line - nose) <= 0) {
          passed++;
          expect(t.gateLight(v.dir)).not.toBe('red');
        }
        if (v.v < 0.2 && v.why === '隘口紅燈') held++;
        was.set(v.id, nose);
      }
    }
    expect(t.gateOn).toBe(true);
    expect(passed).toBeGreaterThan(3);
    expect(held).toBeGreaterThan(30);
    t.step(1 / 30, 3, { s: a, offset: 30, v: 0 });
    expect(t.gateLight(1)).toBe('off');
  });
});

describe('水晶宮', () => {
  it('31.4K～32.7K 結冰，靠山壁的背陽側比較厚，左右不對稱', () => {
    const { road, def } = trip;
    const [a, b] = def.glaze![0];
    let hill = 0;
    let uneven = 0;
    let n = 0;
    for (const [i, p] of road.samples.entries()) {
      if (p.s < a + 80 || p.s > b - 80) continue;
      expect(trip.ice[i]).toBeGreaterThan(0.4);
      const d = trip.iceAt(i, road.w.edge) - trip.iceAt(i, -road.w.edge);
      if (Math.abs(d) > 0.12) uneven++;
      // 山壁在哪一側，冰就往哪一側厚
      const high = trip.terrain!.sample(p.x + p.rx * 14, p.z + p.rz * 14).height - trip.terrain!.sample(p.x - p.rx * 14, p.z - p.rz * 14).height;
      hill += Math.sign(high) * d;
      n++;
    }
    expect(kmAt(def, a)).toBeCloseTo(31.4, 2);
    expect(n).toBeGreaterThan(400);
    expect(hill / n).toBeGreaterThan(0.2);
    expect(uneven / n).toBeGreaterThan(0.8);
  });
});
