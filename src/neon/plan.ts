import { rng } from '../core/math';
import { type City, type Edge } from '../city/CityData';
import { building, GROUND, wires } from './buildings';
import { Kit, NEON, type Box, type Lamp } from './kit';
import { corner, CURB, EAST_END, GATE, inside, junction, MOAT, neonCity, planBarriers, planLots, RING, RoadField, SETBACK, type Barrier, type Lot } from './layout';
import { at, hex, LAYER, Mesh, shift, WORLD, type Frame, type V3 } from './mesh';
import { megatower } from './megatower';
import { lanterns } from './modules';
import { gate, hologram, holoFrame, skybridge, tower, viaduct } from './structures';

/** 一段街（約 45 m）的零件，各自合併成一份網格 */
const CHUNK = 45;
export interface Spot {
  x: number;
  y: number;
  z: number;
  yaw: number;
}
/** 行人走的線段：來回走，umbrella 是在雨裡（撐傘） */
export interface Walk {
  a: V3;
  b: V3;
  umbrella: boolean;
}
export interface NeonPlan {
  city: City;
  field: RoadField;
  lots: Lot[];
  chunks: Map<string, Kit>;
  /** 路面與人行道（含標線） */
  ground: Mesh;
  /** 全息投影（加法混色） */
  holo: Mesh;
  lamps: Lamp[];
  solids: Box[];
  steam: V3[];
  barriers: Barrier[];
  scooters: Spot[];
  walks: Walk[];
  signals: { x: number; y: number; z: number; yaw: number; dx: number; dz: number }[];
  /** 高架道路的中心線（空中的車流） */
  flights: V3[][];
  used: Map<string, number>;
  /** 各棟的高度 */
  tops: Map<number, number>;
}

/** 整個關卡的配置與幾何。純計算：同樣的 detail 每次結果相同 */
export function planNeon(detail: number): NeonPlan {
  const city = neonCity();
  const field = new RoadField(city);
  const lots = planLots(city, field);
  const lamps: Lamp[] = [];
  const solids: Box[] = [];
  const steam: V3[] = [];
  const used = new Map<string, number>();
  const chunks = new Map<string, Kit>();
  const recent: number[] = [];
  const holo = new Mesh();
  const shops: string[] = [];
  const kitAt = (x: number, z: number, detailed = detail): Kit => {
    const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let k = chunks.get(key);
    if (!k) {
      chunks.set(key, (k = new Kit(lamps, solids, steam, used, detailed, recent, holo, shops)));
      k.r = rng(chunks.size * 131 + 7);
    }
    return k;
  };
  const plan: NeonPlan = { city, field, lots, chunks, ground: new Mesh(), holo, lamps, solids, steam, barriers: planBarriers(city), scooters: [], walks: [], signals: [], flights: [], used, tops: new Map() };

  const last = new Map<string, string>();
  for (const lot of lots) {
    const [x, z] = corner(lot, lot.w / 2, 0);
    const side = `${lot.street}${Math.round(Math.atan2(lot.wx, lot.wz))}`;
    const k = kitAt(x, z);
    const from = solids.length;
    if (lot.mega) {
      k.r = rng(lot.seed);
      megatower(k, lot);
    } else last.set(side, building(k, lot, last.get(side) ?? null));
    plan.tops.set(lot.id, Math.max(...solids.slice(from).map((s) => s.y + s.hy)));
  }
  wires(kitAt(0, -13), lots);
  street(plan, kitAt);
  gate(kitAt(GATE.x, GATE.z), plan.holo, { x: GATE.x, y: CURB, z: GATE.z, wx: 1, wz: 0 });
  // 圓環四周的巨型全息廣告，浮在屋頂上空，正面朝城門
  for (const [a, mode, hue] of [[2.5, 1, NEON.cyan], [3.75, 4, NEON.magenta], [1.35, 6, NEON.amber], [4.95, 3, NEON.cyan]] as const) {
    const [sx, sz] = [Math.sin(a), Math.cos(a)];
    const g: Frame = { x: -72 - sx * -56, y: 0, z: -17 + sz * 46, wx: -sx, wz: -sz };
    hologram(plan.holo, [at(g, -8, 27, 0), at(g, 8, 27, 0), at(g, 8, 51, 0), at(g, -8, 51, 0)], hue, 1.0, mode, 0.66);
  }
  sidewalks(plan);
  markings(plan);
  towers(plan, kitAt);
  return plan;
}

/** 沿街的設施：路燈、電線桿、機車、攤販、號誌、管制點、空橋、高架 */
function street(plan: NeonPlan, kitAt: (x: number, z: number) => Kit): void {
  const { city, field, lots, steam } = plan;
  const j = junction();
  const r = rng(411);
  const main = city.edges.filter((e) => (e.name === '東門街' && e.cls === 4) || e.name === RING);
  const free = (x: number, z: number, gap = 1) => field.distance(x, z) > gap && !lots.some((l) => inside(l, x, z, 0.2));
  /** 路緣外 d 公尺的點，朝向路面 */
  const verge = (e: Edge, s: number, side: 1 | -1, d: number): Frame => {
    const p = city.at(e, s);
    const o = (e.half + d) * side;
    return { x: p.x - p.dz * o, y: CURB, z: p.z + p.dx * o, wx: (p.dz * side), wz: -p.dx * side };
  };

  for (const e of main) {
    const ring = e.name === RING;
    const reach = Math.min(e.length, 1e9);
    for (const side of [1, -1] as const) {
      // 路燈：兩側錯開
      for (let s = side > 0 ? 6 : 20; s < reach; s += 28) {
        const f = verge(e, s, side, 0.45);
        if (f.x > EAST_END + 40 || !free(f.x, f.z, 0.3) || Math.hypot(f.x - j.x, f.z - j.z) < 13) continue;
        post(kitAt(f.x, f.z), f, ring ? 0xa8d8ff : side > 0 ? 0xffc890 : 0xb8dcff);
      }
      if (ring && side < 0) continue;
      let pole: V3 | null = null;
      for (let s = 13; s < reach - 6; s += 1) {
        const f = verge(e, s, side, 0);
        if (f.x > EAST_END + 20 || Math.hypot(f.x - j.x, f.z - j.z) < 17) {
          pole = null;
          continue;
        }
        const k = kitAt(f.x, f.z);
        k.r = r;
        const q = r();
        // 街的南側有電線桿；北側是機車與攤販
        if (side < 0 && !ring && s % 31 === 0) {
          const g = shift(f, 0, 0, -0.4);
          const p = utility(k, g);
          if (pole) k.cable(pole, p, 0.8, 4, 0.016);
          pole = p;
          s += 2;
        } else if (q < 0.055 && room(plan, f, 4)) {
          scooters(plan, f, 3 + Math.floor(r() * 4), r);
          s += 5;
        } else if (q < 0.085 && room(plan, f, 2.6)) {
          stall(k, shift(f, 0, 0, -1.15), r);
          s += 4;
        } else if (q < 0.115 && free(f.x - f.wx, f.z - f.wz, 0.4)) {
          cabinet(k, shift(f, 0, 0, -0.6));
          s += 2;
        }
      }
    }
    // 人孔蓋冒出來的蒸氣
    for (let s = 9; s < e.length - 5; s += 24 + r() * 14) {
      const p = city.at(e, s);
      if (p.x < EAST_END) steam.push([p.x - p.dz * (r() - 0.5) * 6, 0.02, p.z + p.dx * (r() - 0.5) * 6]);
    }
  }

  // 行人：騎樓裡來回走，外面的撐傘
  const by = lots.filter((l) => l.main && l.w > 4.5);
  for (const l of by) {
    const span = (d: number): [V3, V3] => [[...corner(l, 0.9, d)] as unknown as V3, [...corner(l, l.w - 0.9, d)] as unknown as V3].map(([x, z]) => [x, CURB, z]) as [V3, V3];
    const [a, b] = span(-1.35);
    plan.walks.push({ a, b, umbrella: false });
    const [c, d] = span(1.55);
    if (!plan.scooters.some((s) => Math.hypot(s.x - (c[0] + d[0]) / 2, s.z - (c[2] + d[2]) / 2) < l.w * 0.8)) plan.walks.push({ a: c, b: d, umbrella: true });
  }
  for (let i = 0; i < 10; i++) {
    const [p, q] = [i, i + 1].map((n) => (n / 10) * Math.PI * 2);
    const at2 = (g: number): V3 => [GATE.x + Math.cos(g) * 10.5, CURB, GATE.z + Math.sin(g) * 13];
    plan.walks.push({ a: at2(p), b: at2(q), umbrella: true });
  }

  // 號誌：十字路口四個角
  for (const id of city.links[j.node]) {
    const e = city.edges[id];
    const end = e.a === j.node;
    const s = end ? 9.5 : e.length - 9.5;
    const p = city.at(e, s);
    // 進路口方向的右側
    const way = end ? -1 : 1;
    const o = (e.half + 0.45) * way;
    const [x, z] = [p.x - p.dz * o, p.z + p.dx * o];
    const f: Frame = { x, y: CURB, z, wx: -p.dx * way, wz: -p.dz * way };
    signalPole(kitAt(x, z), f, e.half);
    plan.signals.push({ x, y: CURB, z, yaw: Math.atan2(f.wx, f.wz), dx: -f.wx, dz: -f.wz });
  }

  for (const b of plan.barriers) {
    const f: Frame = { x: b.x, y: 0, z: b.z, wx: Math.sin(b.yaw + Math.PI), wz: Math.cos(b.yaw + Math.PI) };
    holoFrame(kitAt(b.x, b.z), plan.holo, f, b.half);
    // 玩家到這裡為止；車流是運動學，不受影響
    plan.solids.push({ x: b.x, y: 3, z: b.z, hx: b.half + SETBACK + 0.4, hy: 3.2, hz: 0.25, yaw: b.yaw });
  }

  // 空橋：兩側都夠高的地方
  for (const x of [40, 150]) {
    const pair = ([1, -1] as const).map((s) =>
      lots.filter((l) => l.main && l.street === '東門街' && Math.sign(l.wz) === s && plan.tops.get(l.id)! > 14.5).map((l) => ({ l, x: corner(l, l.w / 2, 0)[0] })).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0]);
    if (!pair[0] || !pair[1]) continue;
    const mid = (pair[0].x + pair[1].x) / 2;
    const e = main.find((q) => Math.min(city.at(q, 0).x, city.at(q, q.length).x) < mid && Math.max(city.at(q, 0).x, city.at(q, q.length).x) > mid && q.name !== RING)!;
    const z = city.nearest(mid, -12)!.z;
    skybridge(kitAt(mid, z), { x: mid, y: 0, z, wx: 0, wz: 1 }, (e.half + SETBACK) * 2, x < 60 ? NEON.magenta : NEON.cyan);
  }

  // 高架快速道路：沿民族路跨過主街
  const lines = city.links[j.node].map((id) => city.edges[id]).filter((e) => e.name === '民族路');
  const path: V3[] = [];
  const [north, south] = [lines.find((e) => e.b === j.node)!, lines.find((e) => e.a === j.node)!];
  for (let s = Math.max(0, north.length - 130); s < north.length; s += 6) push(north, s);
  for (let s = 0; s < Math.min(south.length, 130); s += 6) push(south, s);
  function push(e: Edge, s: number): void {
    const p = city.at(e, s);
    path.push([p.x, 13.5, p.z]);
  }
  viaduct(kitAt, path, j, plan.holo);
  plan.flights.push(path.map(([x, , z]) => [x, 14.1, z]));
  // 空中交通：沿著街道的中心線，從兩排超高大樓中間穿過
  plan.flights.push([[330, 46, -7], [120, 46, -11.5], [-20, 48, -14.7], [-110, 54, -20], [-330, 56, -30]]);
  plan.flights.push([[-330, 66, 10], [-110, 64, -12], [-20, 62, -14.7], [120, 60, -11.5], [330, 60, -7]]);
  plan.flights.push([[-60, 72, 330], [-80, 70, 60], [-40, 74, -90], [40, 78, -330]]);
}

/** 沿路緣 w 公尺內沒有房子以外的東西擋住 */
const room = (plan: NeonPlan, f: Frame, w: number): boolean =>
  [0, w].every((a) => {
    const [x, , z] = at(f, a, 0, -1);
    return plan.field.distance(x, z) > 0.5 && !plan.lots.some((l) => inside(l, x, z, 0.4)) && plan.lots.some((l) => l.main && inside(l, x, z, 3));
  });

function scooters(plan: NeonPlan, f: Frame, n: number, r: () => number): void {
  for (let i = 0; i < n; i++) {
    const [x, y, z] = at(f, 0.3 + i * 0.72, 0, -1.15);
    plan.scooters.push({ x, y, z, yaw: Math.atan2(f.wx, f.wz) + (r() - 0.5) * 0.22 });
  }
  const [x, y, z] = at(f, 0.3 + (n - 1) * 0.36, 0.55, -1.15);
  plan.solids.push({ x, y, z, hx: n * 0.36, hy: 0.55, hz: 0.75, yaw: Math.atan2(f.wx, f.wz) });
}

/** 路燈：彎臂伸到車道上方，燈頭是一條光 */
function post(k: Kit, f: Frame, hue: number): void {
  k.use('路燈');
  k.wall.paint(hex(0x2c3238, 0.9), 'smooth');
  k.wall.lathe(f, 0, 0, [[0.16, 0], [0.16, 0.5], [0.09, 0.6], [0.07, 6.4]], 8);
  k.wall.tube([at(f, 0, 6.2, 0), at(f, 0, 7.1, 0.25), at(f, 0, 7.5, 0.9), at(f, 0, 7.55, 2.7)], 0.06, 6);
  k.wall.slab(f, -0.16, 0.16, 7.44, 7.58, 1.5, 3.1, 0.03);
  k.strip(f, -0.1, 0.1, 7.42, 7.44, 1.6, 3.0, hue, 4);
  k.strip(f, -0.02, 0.02, 1.2, 5.6, 0.085, 0.1, hue === 0xffc890 ? NEON.magenta : NEON.cyan, 1.1);
  k.solid(f, -0.12, 0.12, 0, 6, -0.12, 0.12);
  k.lamp(at(f, 0, 7.35, 1.6), at(f, 0, 7.35, 3.0), [0, -1, 0], hue, 62, 17, 0, true);
}

/** 電線桿：變壓器、橫擔、第四台的箱子。回傳接線的位置 */
function utility(k: Kit, f: Frame): V3 {
  k.use('電線桿');
  k.wall.paint(hex(0x8a8780, 0.7), 'concrete');
  k.wall.lathe(f, 0, 0, [[0.17, 0], [0.12, 9.5]], 10);
  k.wall.paint(hex(0x5a6064), 'smooth');
  k.wall.box(f, -0.8, 0.8, 8.4, 8.5, -0.06, 0.06, 'flrtub');
  k.wall.box(f, -0.6, 0.6, 7.4, 7.48, -0.05, 0.05, 'flrtub');
  k.wall.lathe(shift(f, 0, 6.1, 0), 0.42, 0, [[0.26, 0], [0.28, 0.1], [0.28, 0.75], [0.2, 0.85]], 10);
  k.fine.paint(hex(0xb8b4a8, 0.6), 'smooth');
  k.fine.slab(f, -0.25, 0.25, 1.5, 2.2, 0.1, 0.32, 0.02);
  // 黃黑相間的警示
  for (let i = 0; i < 4; i++) {
    k.fine.paint(hex(i % 2 ? 0x15161a : 0xe0b020, 0.8), 'smooth');
    k.fine.lathe(f, 0, 0, [[0.175, 0.3 + i * 0.25], [0.173, 0.55 + i * 0.25]], 10, false);
  }
  k.solid(f, -0.15, 0.15, 0, 8, -0.15, 0.15);
  return at(f, 0, 8.6, 0);
}

function cabinet(k: Kit, f: Frame): void {
  k.use('配電箱');
  k.wall.paint(hex(k.pick([0x5a7a68, 0x7a8084, 0x4a5a6a]), 0.6), 'panel');
  k.wall.slab(f, -0.5, 0.5, 0, 1.15, -0.25, 0.25, 0.03);
  k.wall.box(f, -0.5, 0.5, 0, 1.15, -0.26, -0.25, 'b');
  k.strip(f, -0.42, -0.36, 0.95, 1.01, 0.25, 0.26, NEON.green, 2.5);
  k.solid(f, -0.5, 0.5, 0, 1.15, -0.25, 0.25);
}

/** 懸浮餐車：底盤浮在光上，頂棚的邊緣是燈條，鍋子冒著蒸氣 */
function stall(k: Kit, f: Frame, r: () => number): void {
  k.use('懸浮餐車');
  const hue = k.pick([NEON.amber, NEON.magenta, NEON.cyan, NEON.green]);
  k.wall.paint(hex(k.pick([0x30363e, 0x4a2620, 0x1e3440]), 0.9), 'smooth');
  k.wall.slab(f, 0, 2.2, 0.34, 0.98, -0.4, 0.4, 0.09);
  k.wall.box(f, 0.02, 2.18, 0.36, 0.95, -0.42, -0.4, 'b');
  // 底盤的光
  k.strip(f, 0.12, 2.08, 0.29, 0.33, -0.34, 0.34, hue, 1.8);
  k.lamp(at(f, 0.4, 0.2, 0), at(f, 1.8, 0.2, 0), [0, 0, 0], hue, 4, 4);
  // 兩支往前彎的支架與切角的頂棚
  k.wall.paint(hex(0x8a929a, 0.7), 'smooth');
  for (const a of [0.12, 2.08]) k.wall.tube([at(f, a, 0.9, -0.34), at(f, a, 1.7, -0.36), at(f, a, 2.3, -0.2), at(f, a, 2.42, 0.1)], 0.035, 6);
  k.wall.paint(hex(0x20252d), 'smooth');
  k.wall.slab(f, -0.2, 2.4, 2.4, 2.52, -0.5, 0.75, 0.04);
  k.neon([at(f, -0.2, 2.4, -0.45), at(f, -0.2, 2.4, 0.76), at(f, 2.4, 2.4, 0.76), at(f, 2.4, 2.4, -0.45)], hue, 2.4, 0.022);
  k.strip(f, 0.2, 2.0, 2.37, 2.4, 0.05, 0.15, 0xffd8a0, 2.6);
  const s = k.sign4('food');
  k.face([at(f, 0.08, 0.44, 0.412), at(f, 2.12, 0.44, 0.412), at(f, 2.12, 0.9, 0.412), at(f, 0.08, 0.9, 0.412)], s, false, 0.8);
  for (const a of [0.55, 1.4]) {
    k.fine.paint(hex(0x9aa0a4, 0.7), 'smooth');
    k.fine.lathe(shift(f, 0, 0.98, 0), a, 0, [[0.2, 0], [0.25, 0.1], [0.24, 0.26]], 14, false);
    k.neon(Array.from({ length: 15 }, (_, i) => at(f, a + Math.cos((i / 14) * 6.2832) * 0.23, 1.0, Math.sin((i / 14) * 6.2832) * 0.23)), NEON.amber, 2.2, 0.012);
    k.steam.push(at(f, a, 1.25, 0));
  }
  // 浮在檯面上的菜單
  hologram(k.holo!, [at(f, 1.72, 1.35, 0.3), at(f, 2.3, 1.35, 0.3), at(f, 2.3, 2.15, 0.3), at(f, 1.72, 2.15, 0.3)], hue, 0.9, 13, 0.72);
  if (r() < 0.4) lanterns(k, shift(f, -0.2, 2.35, 0.72), 2.6, 0.6);
  k.lamp(at(f, 0.4, 2, 0.2), at(f, 1.8, 2, 0.2), [0, 0, 0], NEON.warm, 13, 8);
  k.solid(f, 0, 2.2, 0, 2.3, -0.4, 0.4);
}

function signalPole(k: Kit, f: Frame, half: number): void {
  k.use('號誌');
  const reach = Math.min(half + 0.6, 5.4);
  k.wall.paint(hex(0x3a4046, 0.9), 'smooth');
  k.wall.lathe(f, 0, 0, [[0.14, 0], [0.09, 6.2]], 10);
  // 面對來車：往左伸到車道上方
  k.wall.tube([at(f, 0, 6, 0), at(f, reach, 6.1, 0)], 0.06, 6);
  k.wall.paint(hex(0x101214), 'smooth');
  k.wall.slab(f, reach - 1.35, reach, 5.75, 6.2, -0.05, 0.12, 0.03);
  k.solid(f, -0.12, 0.12, 0, 5, -0.12, 0.12);
}
/** 號誌燈面的位置：[左右, 高度, 前後]，紅黃綠 */
export const signalLamps = (half: number): [number, number, number][] => [0, 1, 2].map((i) => [Math.min(half + 0.6, 5.4) - 0.24 - i * 0.43, 5.97, 0.135]);

/** 人行道：由路面邊緣的等高線切出來，轉角自然是圓的；水圳從廣場上穿過 */
function sidewalks(plan: NeonPlan): void {
  const { field, ground: m, lots } = plan;
  const [X0, X1, Z0, Z1] = [-250, 270, -170, 170];
  const nx = X1 - X0 + 1;
  const canal = MOAT[1];
  const moat = (x: number, z: number) => {
    const [[ax, az], [bx, bz]] = canal;
    const [dx, dz] = [bx - ax, bz - az];
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(x - ax - dx * t, z - az - dz * t) - 3.4;
  };
  const island = (x: number, z: number) => ((x + 72) / 46) ** 2 + ((z + 17) / 27) ** 2 < 1;
  const value = new Float32Array(nx * (Z1 - Z0 + 1));
  for (let j = 0; j <= Z1 - Z0; j++)
    for (let i = 0; i < nx; i++) {
      const [x, z] = [X0 + i, Z0 + j];
      let d = field.soft(x, z);
      if (d > 0 && island(x, z)) d = Math.min(d, moat(x, z));
      value[j * nx + i] = d;
    }
  const v = (i: number, j: number) => value[j * nx + i];
  // 路面：整片在下面
  m.paint([1, 1, 1], 'asphalt');
  m.extra = [LAYER.asphalt, 0, 0, 0];
  for (let x = -400; x < 400; x += 50) for (let z = -400; z < 400; z += 50) flat(m, x, x + 50, z, z + 50, 0);
  const pave = () => {
    m.color = [1, 1, 1];
    m.extra = [LAYER.paving, 0, 0, 0];
  };
  pave();
  const FAR = 22;
  for (let j = 0; j < Z1 - Z0; j++) {
    let run = -1;
    for (let i = 0; i <= nx - 1; i++) {
      const cs = i < nx - 1 ? [v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j + 1)] : [-1, -1, -1, -1];
      const full = cs.every((c) => c > 0 && c < FAR);
      if (full && run < 0) run = i;
      if (!full && run >= 0) {
        flat(m, X0 + run, X0 + i, Z0 + j, Z0 + j + 1, CURB);
        run = -1;
      }
      if (full || cs.every((c) => c <= 0) || cs.some((c) => c >= FAR)) continue;
      // 邊界的格子：沿等高線切開，補上路緣石的立面
      const corners: [number, number][] = [[X0 + i, Z0 + j], [X0 + i + 1, Z0 + j], [X0 + i + 1, Z0 + j + 1], [X0 + i, Z0 + j + 1]];
      const poly: [number, number, boolean][] = [];
      for (let c = 0; c < 4; c++) {
        const [a, b] = [cs[c], cs[(c + 1) % 4]];
        if (a > 0) poly.push([...corners[c], false]);
        if (a > 0 !== b > 0) {
          const t = a / (a - b);
          poly.push([corners[c][0] + (corners[(c + 1) % 4][0] - corners[c][0]) * t, corners[c][1] + (corners[(c + 1) % 4][1] - corners[c][1]) * t, true]);
        }
      }
      if (poly.length < 3) continue;
      const first = m.vertices;
      for (const [x, z] of poly) m.vertex([x, CURB, z], [0, 1, 0], x, z);
      for (let q = 1; q < poly.length - 1; q++) m.tri(first, first + q + 1, first + q);
      for (let q = 0; q < poly.length; q++) {
        const [p, o] = [poly[q], poly[(q + 1) % poly.length]];
        if (!p[2] || !o[2]) continue;
        m.color = [1.5, 1.5, 1.5];
        m.extra = [LAYER.granite, 0, 0, 0];
        const quad: [V3, V3, V3, V3] = [[p[0], 0, p[1]], [o[0], 0, o[1]], [o[0], CURB, o[1]], [p[0], CURB, p[1]]];
        m.quad([quad[1], quad[0], quad[3], quad[2]]);
        pave();
      }
    }
  }
  // 水圳：兩岸的光條與玻璃欄杆，水面用同一個路面材質（全部是積水）
  const [[ax, az], [bx, bz]] = canal;
  const l = Math.hypot(bx - ax, bz - az);
  const f: Frame = { x: (ax + bx) / 2, y: 0, z: (az + bz) / 2, wx: (bz - az) / l, wz: -(bx - ax) / l };
  const lit = (a: number, d: number) => {
    const [x, , z] = at(f, a, 0, d);
    return field.soft(x, z) > 0.8 && island(x, z) && !lots.some((q) => inside(q, x, z));
  };
  const k = [...plan.chunks.values()][0];
  m.extra = [LAYER.asphalt, 0, 2, 0];
  for (let a = -l / 2; a < l / 2; a += 1) {
    if (!lit(a, 0) || !lit(a + 1, 0)) continue;
    m.quad([at(f, a, 0.03, 3.4), at(f, a + 1, 0.03, 3.4), at(f, a + 1, 0.03, -3.4), at(f, a, 0.03, -3.4)]);
    const bridge = Math.abs(at(f, a, 0, 0)[2] - GATE.z) < 2.6;
    for (const side of [1, -1]) {
      if (!lit(a, 3.6 * side) || !lit(a + 1, 3.6 * side)) continue;
      k.strip(f, a, a + 1, 0.05, 0.1, side * 3.36 - 0.02, side * 3.36 + 0.02, NEON.cyan, 2);
      if (bridge) continue;
      // 欄杆：立柱、三道橫桿，看得到後面的水面
      k.fine.paint(hex(0x5a646c, 0.8), 'smooth');
      if (Math.round(a) % 2 === 0) k.fine.box(f, a - 0.03, a + 0.03, CURB, 1.05, side * 3.6 - 0.03, side * 3.6 + 0.03, 'flrb');
      for (const y of [0.38, 0.62, 0.84]) k.fine.box(f, a, a + 1, y, y + 0.025, side * 3.6 - 0.012, side * 3.6 + 0.012, 'ftub');
      k.fine.box(f, a, a + 1, 1.05, 1.1, side * 3.6 - 0.03, side * 3.6 + 0.03, 'flrtub');
      k.solid(f, a, a + 1, 0, 1.1, side * 3.6 - 0.05, side * 3.6 + 0.05);
    }
    if (Math.round(a) % 6 === 0) k.lamp(at(f, a - 1.5, 0.3, 0), at(f, a + 1.5, 0.3, 0), [0, 1, 0], NEON.cyan, 9, 8);
    if (bridge) {
      m.extra = [LAYER.paving, 0, 0, 0];
      m.quad([at(f, a, CURB, 3.45), at(f, a + 1, CURB, 3.45), at(f, a + 1, CURB, -3.45), at(f, a, CURB, -3.45)]);
      m.extra = [LAYER.asphalt, 0, 2, 0];
    }
  }
}
function flat(m: Mesh, x0: number, x1: number, z0: number, z1: number, y: number): void {
  m.quad([[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], [x0, z1, x1, z0]);
}

/** 標線：車道線、邊線、行人穿越道、停止線、機車待轉區 */
function markings(plan: NeonPlan): void {
  const { city, ground: m } = plan;
  const j = junction();
  const white: [number, number, number] = [0.62, 0.64, 0.66];
  const yellow: [number, number, number] = [0.72, 0.42, 0.05];
  const bar = (e: Edge, s0: number, s1: number, d0: number, d1: number, color: [number, number, number]) => {
    m.color = color;
    m.extra = [LAYER.asphalt, 0, 1, 0];
    const p = (s: number, d: number): V3 => {
      const q = city.at(e, s);
      return [q.x - q.dz * d, 0.007, q.z + q.dx * d];
    };
    for (let s = s0; s < s1 - 1e-3; s = Math.min(s1, s + 3)) m.quad([p(s, d1), p(Math.min(s1, s + 3), d1), p(Math.min(s1, s + 3), d0), p(s, d0)]);
  };
  for (const e of city.edges) {
    const ring = e.name === RING;
    const near = (n: number) => n === j.node;
    const hub = (n: number) => city.links[n].some((id) => city.edges[id].name === RING);
    const from = near(e.a) ? 15.5 : hub(e.a) && !ring ? 11.5 : 0;
    const to = e.length - (near(e.b) ? 15.5 : hub(e.b) && !ring ? 11.5 : 0);
    if (to < from + 4) continue;
    if (ring) {
      for (let s = 0; s + 3 < e.length; s += 7) for (const d of [-2.3, 2.3]) bar(e, s, s + 3, d - 0.06, d + 0.06, white);
      continue;
    }
    if (e.oneway) {
      for (let s = from; s + 3 < to; s += 8) bar(e, s, s + 3, -0.06, 0.06, white);
    } else {
      bar(e, from, to, -0.17, -0.07, yellow);
      bar(e, from, to, 0.07, 0.17, yellow);
      if (e.half > 6) for (const d of [-3.6, 3.6]) for (let s = from + 2; s + 3 < to; s += 8) bar(e, s, s + 3, d - 0.06, d + 0.06, white);
    }
    for (const d of [-e.half + 0.35, e.half - 0.35]) bar(e, from, to, d - 0.05, d + 0.05, white);
    // 路口：停止線與斑馬線
    for (const [n, s, dir] of [[e.a, from, 1], [e.b, to, -1]] as const) {
      if (!near(n) && !hub(n)) continue;
      const base = s - dir * 1.2;
      const lanes: [number, number] = e.oneway ? [-e.half + 0.4, e.half - 0.4] : dir > 0 ? [-e.half + 0.4, -0.2] : [0.2, e.half - 0.4];
      if (!(e.oneway && dir > 0)) bar(e, Math.min(base, base - dir * 0.4), Math.max(base, base - dir * 0.4), ...lanes, white);
      const z0 = base - dir * 1.4;
      for (let d = -e.half + 0.5; d < e.half - 0.6; d += 0.95) bar(e, Math.min(z0, z0 - dir * 3), Math.max(z0, z0 - dir * 3), d, d + 0.45, white);
    }
  }
}

/** 街區後面的巨型高樓 */
function towers(plan: NeonPlan, kitAt: (x: number, z: number) => Kit): void {
  const { field, lots } = plan;
  const r = rng(90210);
  const done: { x: number; z: number; w: number }[] = [];
  for (let n = 0; n < 900 && done.length < 84; n++) {
    const [x, z] = [-330 + r() * 700, -300 + r() * 600];
    const w = 13 + r() * 17;
    const reach = w * 0.75;
    if (field.distance(x, z) < reach + 9) continue;
    if (done.some((o) => Math.hypot(o.x - x, o.z - z) < o.w * 0.8 + reach)) continue;
    if (lots.some((l) => [0, 0.5, 1].some((a) => [0, 1].some((d) => {
      const [px, pz] = corner(l, a * l.w, -d * l.depth);
      return Math.hypot(px - x, pz - z) < reach + 1.5;
    })))) continue;
    done.push({ x, z, w });
    const away = Math.hypot(x - 30, z + 14);
    const h = 38 + r() ** 1.7 * 190 + (away > 200 ? 30 : 0);
    const k = kitAt(x, z);
    k.r = rng(n * 77 + 5);
    tower(k, { ...WORLD, x, z, ...facing(x, z) }, w, w * (0.7 + r() * 0.3), h, plan.holo, Math.hypot(x - GATE.x, z - GATE.z) < 115);
  }
}
/** 高樓的正面朝向主街或圓環 */
function facing(x: number, z: number): { wx: number; wz: number } {
  const [dx, dz] = x < -20 ? [GATE.x + 28 - x, GATE.z - z] : [0, -12 - z];
  const l = Math.hypot(dx, dz) || 1;
  return { wx: dx / l, wz: dz / l };
}
export { GROUND };
