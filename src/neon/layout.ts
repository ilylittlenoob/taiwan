import { City, type CityInfo, type CityRoads, type Edge, type RawEdge } from '../city/CityData';
import { clamp, rng } from '../core/math';
import type { Hue } from './kit';
import type { Frame } from './mesh';
import OSM from './roads.json';

/**
 * 「新竹 2087」的配置：真實的 OSM 道路骨架、加寬後的街道、每棟建築的基地。純計算。
 * 座標：原點在東門圓環東側，x 向東、z 向南（公尺），路面 y = 0。
 */
/** 人行道比路面高 */
export const CURB = 0.15;
/** 路緣到建築牆面：設施帶（機車、燈桿、攤販） */
export const SETBACK = 2.3;
/** 玩家能開的範圍：主街東端與各條支路的管制點 */
export const EAST_END = 190;
const STUB = 26;
/** 圓環是第一圈（這條街與圓環）的中心 */
export const RING = '東門圓環';
/** 東門（迎曦門）的中心 */
export const GATE = { x: -100.5, z: -17.5 };

interface OsmEdge {
  name: string;
  cls: number;
  oneway: boolean;
  p: number[][];
  a: number;
  b: number;
}
const EDGES = OSM.edges as OsmEdge[];

/** 重新設計過的半寬（公尺） */
const halfOf = (e: OsmEdge): number => (e.name === RING ? 7.5 : e.name === '東門街' && e.cls === 4 ? 7 : e.cls === 4 ? 5.5 : e.cls === 5 ? 4.2 : 3.6);

/** Catmull-Rom 補點；closed 是整圈 */
function smooth(p: number[][], step: number, closed: boolean): number[][] {
  const out: number[][] = [];
  const n = p.length;
  const get = (i: number) => (closed ? p[(i + n) % n] : p[clamp(i, 0, n - 1)]);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b, c, d] = [get(i - 1), get(i), get(i + 1), get(i + 2)];
    const m = Math.max(1, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / step));
    for (let k = 0; k < m; k++) {
      const t = k / m;
      out.push([0, 1].map((q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t ** 3)));
    }
  }
  if (!closed) out.push(p[n - 1]);
  return out;
}

/** 路網：沿用城市關卡的 City，車流、號誌、找路都能直接用 */
export function neonCity(): City {
  const names = [...new Set(EDGES.map((e) => e.name))];
  // 圓環接成一圈再做成平滑曲線，節點位置不變
  const ring = EDGES.filter((e) => e.name === RING);
  const loop = smooth(ring.flatMap((e) => e.p.slice(0, -1)), 3, true);
  const same = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.01;
  const edges: RawEdge[] = EDGES.map((e) => {
    let p = e.p;
    if (e.name === RING) {
      const from = loop.findIndex((q) => same(q, e.p[0]));
      p = [];
      for (let i = from; ; i = (i + 1) % loop.length) {
        p.push(loop[i]);
        if (p.length > 1 && same(loop[i], e.p.at(-1)!)) break;
      }
    } else p = smooth(e.p, 6, false);
    return [e.a, e.b, e.cls, e.oneway ? 1 : 0, names.indexOf(e.name), p.flatMap(([x, z]) => [x * 10, z * 10, 0])];
  });
  const roads: CityRoads = { classes: [], half: [], names, nodes: OSM.nodes, signals: [junction().node], edges, halves: EDGES.map((e) => halfOf(e) * 100) };
  const info: CityInfo = {
    id: 'neon', source: [OSM.source], base: 0, origin: { x: 247000, y: 2744000 }, bounds: [-400, -400, 400, 400], tile: 500, classCell: 10, flat: true,
    heights: { x: -2000, z: -2000, cell: 1000, nx: 5, nz: 5, unit: 0.01 }, far: { x: 0, z: 0, cell: 1, nx: 1, nz: 1 }, home: [150, -10], places: [],
  };
  return new City(info, roads, new Uint16Array(25));
}

/** 主街與民族路的十字路口 */
export function junction(): { node: number; x: number; z: number } {
  const e = EDGES.find((q) => q.name === '東門街' && Math.abs(q.p[0][0] - 88.8) < 0.2)!;
  return { node: e.a, x: e.p[0][0], z: e.p[0][1] };
}

/** 帶號距離：路面上為負。fillet > 0 時路口的轉角磨圓 */
export class RoadField {
  private readonly parts: { edge: Edge; s: number }[] = [];

  constructor(readonly city: City) {
    for (const edge of city.edges) this.parts.push({ edge, s: 0 });
  }

  /** 到最近路緣的距離（路面上為負） */
  distance(x: number, z: number): number {
    const q = this.city.nearest(x, z, null, 60);
    return q ? q.distance - q.half : 60;
  }

  /** 轉角磨圓的距離：各條路分開算，再平滑取最小值 */
  soft(x: number, z: number, k = 5): number {
    const best = new Map<string, number>();
    const list = this.city.around(x, z);
    for (let q = 0; q < list.length; q += 2) {
      const e = this.city.edges[list[q]];
      const i = list[q + 1] * 3;
      const [ax, az, bx, bz] = [e.p[i], e.p[i + 1], e.p[i + 3], e.p[i + 4]];
      const [dx, dz] = [bx - ax, bz - az];
      const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      const d = Math.hypot(x - ax - dx * t, z - az - dz * t) - e.half;
      if (d < (best.get(e.name) ?? 1e9)) best.set(e.name, d);
    }
    let out = 60;
    for (const d of [...best.values()].sort((a, b) => a - b).slice(0, 3)) {
      const h = Math.max(k - Math.abs(out - d), 0) / k;
      out = Math.min(out, d) - h * h * k * 0.25;
    }
    return out;
  }
}

export interface Lot extends Frame {
  id: number;
  /** 面寬、深度（公尺） */
  w: number;
  depth: number;
  /** 在哪條街、主街才是最精細的 */
  street: string;
  main: boolean;
  /** 轉角：左右兩側牆露出來 */
  bare: [boolean, boolean];
  seed: number;
  /** 大馬路旁的超高大樓 */
  mega?: { height: number; kind: string };
  /** 這一帶的主色；省略時依主街的位置 */
  hues?: Hue[];
}

/** 沿街切出一塊一塊的基地：不壓到路面、不互相重疊 */
export function planLots(city: City, field: RoadField): Lot[] {
  const lots: Lot[] = [];
  const r = rng(2087);
  const find = (name: string, near: [number, number]) => city.edges.filter((e) => e.name === name).sort((a, b) => far(a, near) - far(b, near))[0];
  const far = (e: Edge, p: [number, number]) => Math.min(...[0, e.length / 2, e.length].map((s) => {
    const q = city.at(e, s);
    return Math.hypot(q.x - p[0], q.z - p[1]);
  }));
  const j = junction();
  const runs: { edge: Edge; side: 1 | -1; from: number; to: number; main: boolean }[] = [];
  const both = (edge: Edge, from: number, to: number, main: boolean) => {
    for (const side of [1, -1] as const) runs.push({ edge, side, from: Math.max(0, from), to: Math.min(edge.length, to), main });
  };
  const west = find('東門街', [30, -13]);
  const east = find('東門街', [160, -11]);
  both(west, 0, west.length, true);
  // 這一段的起點在最東邊；管制點以東還看得到一段街景
  both(east, east.length - (EAST_END + 62 - j.x), east.length, true);
  for (const e of city.edges) if (e.name === RING) runs.push({ edge: e, side: 1, from: 0, to: e.length, main: true });
  // 支路：靠圓環或主街的這一頭
  for (const e of city.edges) {
    if (e === west || e === east || e.name === RING) continue;
    const [a, b] = [city.at(e, 0), city.at(e, e.length)];
    const hub = (p: { x: number; z: number }) => Math.hypot(p.x - j.x, p.z - j.z) < 1 || EDGES.some((q) => q.name === RING && Math.hypot(q.p[0][0] - p.x, q.p[0][1] - p.z) < 1);
    if (hub(a)) both(e, 0, 78, false);
    else if (hub(b)) both(e, e.length - 78, e.length, false);
  }
  landmarks(city, field, lots, runs);
  for (const run of runs) {
    let s = run.from;
    while (s < run.to - 3) {
      let made = false;
      const want = run.main ? 6 + r() * 6.5 : 8 + r() * 7;
      for (const w of [want, want * 0.72, 4.2]) {
        for (const depth of run.main ? [16, 12, 8, 5] : [12, 8, 5]) {
          const lot = place(city, run, s, w, depth);
          if (!lot || !fits(lot, field, lots)) continue;
          lots.push({ ...lot, id: lots.length, street: run.edge.name, main: run.main, bare: [false, false], seed: Math.floor(r() * 1e6) });
          s += w;
          made = true;
          break;
        }
        if (made) break;
      }
      if (!made) s += 0.6;
    }
  }
  // 旁邊沒有緊鄰的房子：側牆會露出來
  for (const l of lots)
    for (const side of [0, 1] as const) {
      const p = corner(l, side ? l.w + 0.7 : -0.7, -2.5);
      l.bare[side] = !lots.some((o) => o !== l && inside(o, p[0], p[1], 0.3));
    }
  return lots;
}

const TOWERS = ['螺旋塔', '水晶塔', '骨架塔', '雙子塔', '月門塔'];
/** 先在大條的路旁留出超高大樓的基地：每隔一段一座，兩側錯開，相鄰的造型不同 */
function landmarks(city: City, field: RoadField, lots: Lot[], runs: { edge: Edge; side: 1 | -1; from: number; to: number; main: boolean }[]): void {
  const r = rng(420);
  const wide = runs.filter((q) => q.edge.half >= 5.4);
  for (const run of wide) {
    let s = run.from + 6 + (run.side > 0 ? 0 : 24);
    while (s < run.to - 18) {
      const w = 21 + r() * 7;
      const lot = [22, 19, 17].map((depth) => place(city, run, s, w, depth, run.edge.name === RING ? 2.2 : 0.5)).find((l) => l && fits(l, field, lots));
      // 兩座之間留一段原本的街屋，天空才看得到
      if (lot && !lots.some((o) => Math.hypot(o.x - lot.x, o.z - lot.z) < 46)) {
        const n = lots.length;
        const near = lots.filter((o) => Math.hypot(o.x - lot.x, o.z - lot.z) < 130).map((o) => o.mega!.kind);
        const kinds = TOWERS.filter((k) => !near.includes(k));
        lots.push({ ...lot, id: n, street: run.edge.name, main: run.main, bare: [false, false], seed: Math.floor(r() * 1e6), mega: { height: Math.round(210 + r() ** 1.3 * 230), kind: kinds.length ? kinds[Math.floor(r() * kinds.length)] : TOWERS[n % TOWERS.length] } });
        s += w + 42;
      } else s += 3;
    }
  }
}

function place(city: City, run: { edge: Edge; side: 1 | -1 }, s: number, w: number, depth: number, back = 0): Omit<Lot, 'id' | 'street' | 'main' | 'bare' | 'seed'> | null {
  const { edge, side } = run;
  if (s + w > edge.length + 2) return null;
  const point = (q: number) => {
    const p = city.at(edge, clamp(q, 0, edge.length));
    const d = (edge.half + SETBACK + back) * side;
    return [p.x - p.dz * d, p.z + p.dx * d];
  };
  let [a, b] = [point(s), point(s + w)];
  // 從街上看，左邊的角是原點：右側的房子面向左，所以頭尾對調
  if (side > 0) [a, b] = [b, a];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (l < 2.5) return null;
  const [ux, uz] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  return { x: a[0], y: CURB, z: a[1], wx: -uz, wz: ux, w: l, depth };
}

/** 基地上的點（沿面寬 a、往街道 d）的世界座標 [x, z] */
export const corner = (l: Frame, a: number, d: number): [number, number] => [l.x + l.wz * a + l.wx * d, l.z - l.wx * a + l.wz * d];
export function inside(l: Lot, x: number, z: number, margin = 0): boolean {
  const [dx, dz] = [x - l.x, z - l.z];
  const [a, d] = [dx * l.wz - dz * l.wx, dx * l.wx + dz * l.wz];
  return a > -margin && a < l.w + margin && d < margin && d > -l.depth - margin;
}

function fits(l: { x: number; y: number; z: number; wx: number; wz: number; w: number; depth: number }, field: RoadField, lots: Lot[]): boolean {
  for (const a of [0, 0.25, 0.5, 0.75, 1])
    for (const d of [0, 0.5, 1]) {
      const [x, z] = corner(l, a * l.w, -d * l.depth);
      if (field.distance(x, z) < SETBACK - 0.45) return false;
    }
  // 兩個矩形的分離軸測試，留 3 cm
  for (const o of lots) {
    if (Math.hypot(o.x - l.x, o.z - l.z) > 60) continue;
    let apart = false;
    for (const f of [l, o]) {
      for (const [ax, az] of [[f.wx, f.wz], [f.wz, -f.wx]]) {
        const span = (q: typeof l) => {
          const v = [[0, 0], [q.w, 0], [0, -q.depth], [q.w, -q.depth]].map(([a, d]) => corner(q, a, d)).map(([x, z]) => x * ax + z * az);
          return [Math.min(...v), Math.max(...v)];
        };
        const [p, q] = [span(l), span(o)];
        if (p[1] < q[0] + 0.03 || q[1] < p[0] + 0.03) apart = true;
      }
    }
    if (!apart) return false;
  }
  return true;
}

/** 管制點：玩家開到這裡為止，外面只有通行證的車能走 */
export interface Barrier {
  x: number;
  z: number;
  /** 面向可以開的這一側 */
  yaw: number;
  half: number;
  name: string;
}
export function planBarriers(city: City): Barrier[] {
  const j = junction();
  const out: Barrier[] = [];
  const add = (e: Edge, s: number, dir: 1 | -1) => {
    const p = city.at(e, s);
    out.push({ x: p.x, z: p.z, yaw: Math.atan2(p.dx * dir, p.dz * dir), half: e.half, name: e.name });
  };
  const ring = city.edges.filter((e) => e.name === RING).map((e) => e.a);
  for (const e of city.edges) {
    if (e.name === RING) continue;
    if (e.b === j.node && e.name === '東門街') {
      let s = 0;
      while (city.at(e, s).x > EAST_END) s += 1;
      add(e, s, 1);
    } else if (e.a === j.node && e.name === '東門街') continue;
    else if (e.a === j.node || ring.includes(e.a)) add(e, STUB + (e.a === j.node ? 8 : 0), -1);
    else if (e.b === j.node || ring.includes(e.b)) add(e, e.length - STUB - (e.b === j.node ? 8 : 0), 1);
  }
  return out;
}

/** 給計時、起點與車機地圖用的路線：從東端開到圓環繞一圈 */
export function neonRoute(city: City): [number, number, number][] {
  const out: [number, number, number][] = [];
  const j = junction();
  const push = (e: Edge, from: number, to: number) => {
    for (let s = from; from < to ? s < to : s > to; s += from < to ? 10 : -10) {
      const p = city.at(e, s);
      out.push([p.x, 0, p.z]);
    }
  };
  const east = city.edges.find((e) => e.name === '東門街' && e.b === j.node)!;
  const west = city.edges.find((e) => e.name === '東門街' && e.a === j.node)!;
  let s = 0;
  while (city.at(east, s).x > EAST_END - 1) s += 1;
  push(east, s, east.length);
  push(west, 0, west.length - 12);
  const ring = city.edges.filter((e) => e.name === RING);
  let node = west.b;
  for (let k = 0; k < ring.length; k++) {
    const e = ring.find((q) => q.a === node)!;
    push(e, k ? 0 : 6, e.length - (k === ring.length - 1 ? 14 : 0));
    node = e.b;
  }
  return out;
}

export const MOAT = OSM.moat as number[][][];
