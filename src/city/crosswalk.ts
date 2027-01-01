import { clamp } from '../core/math';
import type { City, Edge, Run } from './CityData';
import type { Junction, Leg } from './junctions';
import { marked } from './lanePath';
import { clearance } from './tile';
import { rim, widthOf } from './walks';

/** 號誌路口的行人穿越線：兩側都有人行道才可以走（純計算）。位置和 tile.ts 畫的斑馬線一致 */
export interface Zebra {
  junction: Junction;
  leg: Leg;
  /** 右側與左側的人行道，從里程 sa、sb 走下來 */
  a: Run;
  b: Run;
  sa: number;
  sb: number;
  /** 斑馬線中央的里程 */
  s: number;
  /** 兩側路緣之間幾公尺 */
  span: number;
}

const cache = new WeakMap<City, Map<Run, Zebra[]>>();

/** 每段人行道可以走上哪些斑馬線 */
export function zebras(city: City): Map<Run, Zebra[]> {
  let out = cache.get(city);
  if (out) return out;
  cache.set(city, (out = new Map()));
  const near = (e: Edge, k: number, s: number) => {
    let best: { run: Run; s: number } | null = null;
    for (const run of city.walks.get(e.id) ?? []) {
      if (run.k !== k) continue;
      const q = clamp(s, run.at[0] + 0.3, run.at[run.at.length - 2] - 0.3);
      if (Math.abs(q - s) < 4 && (!best || Math.abs(q - s) < Math.abs(best.s - s))) best = { run, s: q };
    }
    return best;
  };
  for (const junction of new Set(city.junctions))
    for (const leg of junction.legs) {
      const { edge: e, node } = leg;
      if (leg.walk < 0 || !marked(city, e, node)) continue;
      const c = clearance(city, e, node) + 1.65;
      const s = e.b === node ? e.length - c : c;
      const [a, b] = [near(e, 1, s), near(e, -1, s)];
      if (!a || !b || widthOf(a.run, a.s) < 0.9 || widthOf(b.run, b.s) < 0.9) continue;
      const [p, q] = [rim(city, e, 1, s, 0), rim(city, e, -1, s, 0)];
      const z: Zebra = { junction, leg, a: a.run, b: b.run, sa: a.s, sb: b.s, s, span: Math.hypot(p[0] - q[0], p[2] - q[2]) };
      for (const r of [z.a, z.b]) {
        const l = out.get(r);
        if (l) l.push(z);
        else out.set(r, [z]);
      }
    }
  return out;
}
