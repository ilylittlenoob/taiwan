import { clamp } from '../core/math';
import type { Bend, City, Edge, Run, RunEnd } from './CityData';
import { drape, offsets } from './tile';

/**
 * 人行道的形狀（純計算）。街道網格、路人、掃描與測試都由這裡決定位置，不可各算各的。
 * 哪一段街道有、多寬，由 tools/build-walks.mjs 依房子與路邊的空地先算好，存在 roads.json 的 walks。
 */
/** 比路面高多少、緣石的寬度 */
export const KERB_H = 0.13;
export const KERB_W = 0.18;
/** 沒有接到別段人行道的那一端：這麼長的斜坡降到路面 */
export const DROP = 1.2;

const cache = new WeakMap<Edge, Float32Array>();
function sides(city: City, e: Edge): Float32Array {
  let o = cache.get(e);
  if (!o) cache.set(e, (o = offsets(city, e)));
  return o;
}

/** 路緣外 x 公尺的點 [x, y, z]，y 是路緣的路面高度；k：1 右側、-1 左側 */
export function rim(city: City, e: Edge, k: number, s: number, x: number): [number, number, number] {
  const off = sides(city, e);
  let i = 0;
  while (i < e.s.length - 2 && e.s[i + 1] < s) i++;
  const t = clamp((s - e.s[i]) / (e.s[i + 1] - e.s[i] || 1), 0, 1);
  const at = (j: number, o: number) => e.p[j * 3 + o] + off[j * 2 + o] * k * (e.half + (e.half / e.w[j]) * x);
  const w = e.w[i] + (e.w[i + 1] - e.w[i]) * t;
  return [
    at(i, 0) + (at(i + 1, 0) - at(i, 0)) * t,
    e.p[i * 3 + 2] + (e.p[i * 3 + 5] - e.p[i * 3 + 2]) * t + (e.bank[i] + (e.bank[i + 1] - e.bank[i]) * t) * w * k,
    at(i, 1) + (at(i + 1, 1) - at(i, 1)) * t,
  ];
}

/** 這一段人行道在里程 s 的寬度；不在範圍內是 0 */
export function widthOf(run: Run, s: number): number {
  const { at } = run;
  if (s < at[0] - 0.01 || s > at[at.length - 2] + 0.01) return 0;
  let i = 0;
  while (i < at.length - 4 && at[i + 2] < s) i += 2;
  return at[i + 1] + (at[i + 3] - at[i + 1]) * clamp((s - at[i]) / (at[i + 2] - at[i] || 1), 0, 1);
}

/** 街道某一側在里程 s 的人行道 */
export function walkAt(city: City, e: Edge, k: number, s: number): { run: Run; w: number } | null {
  for (const run of city.walks.get(e.id) ?? []) {
    const w = run.k === k ? widthOf(run, s) : 0;
    if (w) return { run, w };
  }
  return null;
}

/** 人行道面比路緣高多少（沒接續的兩端是斜坡） */
export function rise(run: Run, s: number): number {
  const { at, ends } = run;
  const a = ends[0].some((b) => b.kind < 2) ? 1 : (s - at[0]) / DROP;
  const b = ends[1].some((q) => q.kind < 2) ? 1 : (at[at.length - 2] - s) / DROP;
  return 0.01 + (KERB_H - 0.01) * clamp(Math.min(a, b), 0, 1);
}

/** (x, z) 踩在哪一段人行道上；y 是人行道面的高度 */
export function walkUnder(city: City, x: number, z: number): { run: Run; w: number; y: number; out: number } | null {
  const q = city.nearest(x, z, null, 14, (e) => city.walks.has(e.id));
  // 在路段端點外面的，不算它旁邊
  if (!q || Math.abs((x - q.x) * q.dx + (z - q.z) * q.dz) > 0.5) return null;
  const k = (x - q.x) * -q.dz + (z - q.z) * q.dx > 0 ? 1 : -1;
  const out = q.distance - q.half;
  const at = walkAt(city, q.edge, k, q.s);
  return at && out > 0 && out < at.w ? { ...at, y: rim(city, q.edge, k, q.s, 0)[1] + rise(at.run, q.s), out } : null;
}

export interface Elbow {
  /** 兩條路靠內側的路緣線交會處，離節點多遠 */
  s: number;
  t: number;
  sin: number;
  /** 由交會處沿 p 走 u、沿 q 走 v */
  at(u: number, v: number): [number, number];
}
/** 路口轉角：p、q 是依角度相鄰的兩條路（往 q 的方向轉過去），dir 是由節點往外的方向 */
export function elbow(city: City, node: number, p: { dx: number; dz: number; w: number }, q: { dx: number; dz: number; w: number }): Elbow | null {
  const [x, z] = [city.node[node * 3], city.node[node * 3 + 1]];
  const sin = p.dx * q.dz - p.dz * q.dx;
  if (sin < 0.35) return null;
  const cos = p.dx * q.dx + p.dz * q.dz;
  const s = (q.w + p.w * cos) / sin;
  const t = (p.w + q.w * cos) / sin;
  return { s, t, sin, at: (u, v) => [x + p.dx * (s + u) - p.dz * p.w + q.dx * v, z + p.dz * (s + u) + p.dx * p.w + q.dz * v] };
}

/** 由節點往外的方向（看前 4 m）與節點處的半寬 */
export function spoke(city: City, node: number, e: Edge, forward = e.a === node): { dx: number; dz: number; w: number } {
  const [x, z] = [city.node[node * 3], city.node[node * 3 + 1]];
  const p = city.at(e, forward ? Math.min(4, e.length) : Math.max(0, e.length - 4));
  const l = Math.hypot(p.x - x, p.z - z) || 1;
  return { dx: (p.x - x) / l, dz: (p.z - z) / l, w: e.w[forward ? 0 : e.w.length - 1] };
}

/** 轉角人行道離兩條路緣交會處多遠開始轉 */
export const elbowStart = (c: number, wp: number, wq: number, sin: number): number => Math.max(c, wp / sin, wq / sin) + 0.15;

/** 這一片有沒有折疊（街道一離開路口就轉彎，兩端對不起來） */
export function folded({ inner, outer }: { inner: number[][]; outer: number[][] }): boolean {
  const area = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
  const all = inner.slice(1).flatMap((b, i) => [area(inner[i], b, outer[i + 1]), area(inner[i], outer[i + 1], outer[i])]);
  return Math.min(...all) < -0.004 && Math.max(...all) > 0.004;
}

/** 接續兩段人行道的一小片：內緣（緣石）與外緣各一串點 [x, y, z]，y 是路面高度 */
export function bendShape(city: City, b: Bend): { inner: number[][]; outer: number[][] } {
  const end = ({ run, end }: RunEnd) => {
    const s = end ? run.at[run.at.length - 2] : run.at[0];
    const w = widthOf(run, s);
    return { w, inner: rim(city, run.e, run.k, s, 0), outer: rim(city, run.e, run.k, s, w) };
  };
  const [p, q] = [end(b.a), end(b.b)];
  if (b.kind === 0) {
    const f = elbow(city, b.node, spoke(city, b.node, b.a.run.e, b.a.end === 0), spoke(city, b.node, b.b.run.e, b.b.end === 0));
    if (f) {
      const height = drape(city, city.links[b.node].map((id) => city.edges[id]));
      const y0 = city.node[b.node * 3 + 2];
      const pt = (u: number, v: number) => {
        const [x, z] = f.at(u, v);
        return [x, height(x, z, y0), z];
      };
      const { c } = b;
      const [wp, wq] = [p.w / f.sin, q.w / f.sin];
      const arc = [1, 2, 3].map((k) => (k * Math.PI) / 8).map((a) => pt(c - c * Math.sin(a), c - c * Math.cos(a)));
      const corner = pt(wq, wp);
      const half = (o: number[]) => o.map((v, k) => (v + corner[k]) / 2);
      return {
        inner: [p.inner, pt(c, 0), ...arc, pt(0, c), q.inner],
        outer: [p.outer, half(p.outer), corner, corner, corner, half(q.outer), q.outer],
      };
    }
  }
  return { inner: [p.inner, q.inner], outer: [p.outer, q.outer] };
}
