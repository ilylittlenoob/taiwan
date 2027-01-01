import { clamp } from '../core/math';
import type { Bend, City, Edge, Run } from './CityData';
import { zebras, type Zebra } from './crosswalk';
import { bendShape, KERB_H, rim, rise, widthOf } from './walks';

/** 在人行道上走的位置（純計算）：在一段人行道 run 上，或在路口的接續 bend 上。永遠不會走到車道，除了巷口與號誌路口的行人穿越線 */
export interface Stroll {
  run: Run;
  bend: Bend | null;
  /** 正在過斑馬線（a 側往 b 側里程增加） */
  zebra?: Zebra | null;
  /** 沿 run 的里程，或沿 bend 由甲段往乙段幾公尺 */
  s: number;
  dir: 1 | -1;
  /** 靠路緣 0 ～ 靠房子 1 */
  lane: number;
}
export interface Spot {
  x: number;
  y: number;
  z: number;
  /** 沿著人行道的方向（里程增加的方向） */
  dx: number;
  dz: number;
  /** 路緣外幾公尺、人行道多寬 */
  out: number;
  w: number;
}

interface Path { inner: number[][]; outer: number[][]; s: number[] }
const paths = new WeakMap<Bend, Path>();
function pathOf(city: City, b: Bend): Path {
  let p = paths.get(b);
  if (!p) {
    const { inner, outer } = bendShape(city, b);
    const mid = inner.map((a, i) => [(a[0] + outer[i][0]) / 2, (a[2] + outer[i][2]) / 2]);
    const s = [0];
    for (let i = 1; i < mid.length; i++) s.push(s[i - 1] + Math.hypot(mid[i][0] - mid[i - 1][0], mid[i][1] - mid[i - 1][1]));
    paths.set(b, (p = { inner, outer, s }));
  }
  return p;
}

/** 走在離路緣多遠：避開緣石旁的桿子，也不貼著牆 */
export function lateral(w: number, lane: number): number {
  const lo = w < 1.5 ? Math.min(0.72, w - 0.3) : 0.8;
  return lo + Math.max(0, w - 0.35 - lo) * lane;
}

/** 過斑馬線的路徑：人行道 → 路緣 → 對面路緣 → 人行道，[x, y, z, 里程] */
function across(city: City, z: Zebra, lane: number): number[][] {
  const { e } = z.a;
  const s = z.s + (lane - 0.5) * 1.8;
  const side = (run: Run, k: number, at: number) => {
    const c = locate(city, { run, bend: null, s: at, dir: 1, lane });
    return [[c.x, c.y, c.z], rim(city, e, k, s, -0.15)];
  };
  const [[a, b], [d, c]] = [side(z.a, 1, z.sa), side(z.b, -1, z.sb)];
  let l = 0;
  return [a, b, c, d].map((q, i, all) => [q[0], q[1] + (i === 1 || i === 2 ? 0.02 : 0), q[2], (l += i ? Math.hypot(q[0] - all[i - 1][0], q[2] - all[i - 1][2]) : 0)]);
}

/** 走斑馬線時，起點到路緣、到對面路緣、到終點各幾公尺（依行走方向） */
export function crossing(city: City, p: Stroll): { at: number; kerb: number; far: number; end: number } | null {
  if (!p.zebra) return null;
  const q = across(city, p.zebra, p.lane);
  const end = q[3][3];
  return p.dir > 0 ? { at: p.s, kerb: q[1][3], far: q[2][3], end } : { at: end - p.s, kerb: end - q[2][3], far: end - q[1][3], end };
}

export function locate(city: City, p: Stroll): Spot {
  if (p.zebra) {
    const q = across(city, p.zebra, p.lane);
    let i = 0;
    while (i < 2 && q[i + 1][3] < p.s) i++;
    const [a, b] = [q[i], q[i + 1]];
    const l = b[3] - a[3] || 1;
    const t = clamp((p.s - a[3]) / l, 0, 1);
    return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, z: a[2] + (b[2] - a[2]) * t, dx: (b[0] - a[0]) / l, dz: (b[2] - a[2]) / l, out: 0, w: 1.8 };
  }
  if (!p.bend) {
    const w = widthOf(p.run, p.s);
    const out = lateral(w, p.lane);
    const [x, y, z] = rim(city, p.run.e, p.run.k, p.s, out);
    const c = city.at(p.run.e, p.s);
    return { x, y: y + rise(p.run, p.s), z, dx: c.dx, dz: c.dz, out, w };
  }
  const { inner, outer, s } = pathOf(city, p.bend);
  let i = 0;
  while (i < s.length - 2 && s[i + 1] < p.s) i++;
  const t = clamp((p.s - s[i]) / (s[i + 1] - s[i] || 1), 0, 1);
  const at = (j: number) => {
    const [a, b] = [inner[j], outer[j]];
    const w = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    const f = lateral(Math.max(w, 0.9), p.lane) / Math.max(w, 0.9);
    return { q: a.map((v, k) => v + (b[k] - v) * f), w, f };
  };
  const [a, b] = [at(i), at(i + 1)];
  const [dx, dz] = [b.q[0] - a.q[0], b.q[2] - a.q[2]];
  const l = Math.hypot(dx, dz) || 1;
  const w = a.w + (b.w - a.w) * t;
  return { x: a.q[0] + dx * t, y: a.q[1] + (b.q[1] - a.q[1]) * t + (p.bend.kind === 2 ? 0.02 : KERB_H), z: a.q[2] + dz * t, dx: dx / l, dz: dz / l, out: w * a.f, w };
}

/** 往前走 d 公尺；到了盡頭就轉到接續的人行道，沒有接續就回頭。r：0～1 的亂數 */
export function stroll(city: City, p: Stroll, d: number, r: () => number): void {
  const from = p.s;
  p.s += d * p.dir;
  if (!p.zebra && !p.bend && d > 0) {
    // 經過斑馬線：有時候過馬路
    for (const z of zebras(city).get(p.run) ?? []) {
      const at = z.a === p.run ? z.sa : z.sb;
      if ((at - from) * p.dir < 0 || (p.s - at) * p.dir < 0 || r() < 0.6) continue;
      const over = Math.abs(p.s - at);
      p.zebra = z;
      p.dir = z.a === p.run ? 1 : -1;
      p.s = p.dir > 0 ? over : across(city, z, p.lane)[3][3] - over;
      return;
    }
  }
  for (let n = 0; n < 4; n++) {
    if (p.zebra) {
      const z = p.zebra;
      const end = across(city, z, p.lane)[3][3];
      if (p.s >= 0 && p.s <= end) return;
      const to = p.s > end;
      p.run = to ? z.b : z.a;
      const at = to ? z.sb : z.sa;
      // 過了馬路往離開路口的方向走，不會馬上又走回斑馬線
      p.dir = z.leg.edge.b === z.leg.node ? -1 : 1;
      p.s = at + p.dir * 0.05;
      p.zebra = null;
      return;
    }
    if (p.bend) {
      const b = p.bend;
      const l = pathOf(city, b).s.at(-1)!;
      if (p.s >= 0 && p.s <= l) return;
      const over = p.s < 0 ? -p.s : p.s - l;
      const { run, end } = p.s < 0 ? b.a : b.b;
      const { at } = run;
      p.bend = null;
      p.run = run;
      p.dir = end ? -1 : 1;
      p.s = end ? at[at.length - 2] - over : at[0] + over;
      continue;
    }
    const { at, ends } = p.run;
    const [lo, hi] = [at[0], at[at.length - 2]];
    if (p.s >= lo && p.s <= hi) return;
    const end = p.s < lo ? 0 : 1;
    const over = end ? p.s - hi : lo - p.s;
    const list = ends[end];
    if (!list.length) {
      p.s = end ? hi : lo;
      p.dir = -p.dir as 1 | -1;
      return;
    }
    const b = list[Math.min(list.length - 1, Math.floor(r() * list.length))];
    const first = b.a.run === p.run && b.a.end === end;
    p.bend = b;
    p.dir = first ? 1 : -1;
    p.s = first ? over : pathOf(city, b).s.at(-1)! - over;
  }
}

/** 在街道 e 的里程 s 附近上人行道；沒有人行道是 null */
export function board(city: City, e: Edge, s: number, r: () => number): Stroll | null {
  const list = (city.walks.get(e.id) ?? []).filter((q) => q.at[q.at.length - 2] - q.at[0] > 6);
  if (!list.length) return null;
  const run = list[Math.min(list.length - 1, Math.floor(r() * list.length))];
  return { run, bend: null, s: clamp(s, run.at[0] + 2, run.at[run.at.length - 2] - 2), dir: r() < 0.5 ? 1 : -1, lane: r() };
}
