import { clamp } from '../core/math';
import type { Bend, City, Edge, Run } from './CityData';
import { bendShape, KERB_H, rim, rise, widthOf } from './walks';

/** 在人行道上走的位置（純計算）：在一段人行道 run 上，或在路口的接續 bend 上。永遠不會走到車道，除了巷口的行人穿越線 */
export interface Stroll {
  run: Run;
  bend: Bend | null;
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

export function locate(city: City, p: Stroll): Spot {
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
  p.s += d * p.dir;
  for (let n = 0; n < 4; n++) {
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
