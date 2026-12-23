import type { City } from './CityData';

/** 鐵軌和上下方的路面至少隔幾公尺 */
const OVER = 6.4;
const UNDER = 5.4;

/**
 * 高架鐵路的軌面高度（純計算）。pts 每點約 25 m：[x, _, z]，高度寫進中間那一格。
 * 平面道路一律跨過去；遇到道路的橋，下方夠高就從橋下穿過，不然整段抬到橋的上面。
 */
export function railHeights(city: City, pts: [number, number, number][]): void {
  const low = pts.map(([x, , z]) => {
    const g = city.ground(x, z);
    return g.y + (g.road < 4 ? OVER : 0.7);
  });
  /** 和鐵路交錯的橋面：第幾點、最低與最高的高度 */
  const decks: { i: number; lo: number; hi: number }[] = [];
  pts.forEach(([x, , z], i) => {
    const [bx, , bz] = pts[Math.min(i + 1, pts.length - 1)];
    let [lo, hi] = [Infinity, -Infinity];
    if (Math.hypot(bx - x, bz - z) > 60) return;
    for (let t = 0; t < 1; t += 0.2) {
      const [px, pz] = [x + (bx - x) * t, z + (bz - z) * t];
      const list = city.around(px, pz);
      for (let q = 0; q < list.length; q += 2) {
        const e = city.edges[list[q]];
        const n = e.bridge ? city.nearest(px, pz, null, e.half + 2.8, (o) => o === e) : null;
        if (!n) continue;
        lo = Math.min(lo, n.y);
        hi = Math.max(hi, n.y);
      }
    }
    if (hi > -Infinity) for (const k of [i, i + 1]) if (pts[k]) decks.push({ i: k, lo, hi });
  });
  const W = 6;
  const profile = () => {
    // 取附近 150 m 的最大值再平滑，坡度才緩
    const top = low.map((_, i) => Math.max(...low.slice(Math.max(0, i - W), i + W + 1)));
    return top.map((_, i) => {
      const w = top.slice(Math.max(0, i - W), i + W + 1);
      return w.reduce((a, b) => a + b, 0) / w.length;
    });
  };
  let y = profile();
  for (let round = 0; round < 12; round++) {
    let again = false;
    for (const d of decks)
      if (y[d.i] > d.lo - UNDER && y[d.i] < d.hi + OVER - 0.05) {
        low[d.i] = d.hi + OVER;
        again = true;
      }
    if (!again) break;
    y = profile();
  }
  pts.forEach((p, i) => (p[1] = y[i]));
}
