import { clamp, lerp } from '../core/math';
import { type RoadPath } from './RoadPath';
import type { EdgePlan, Side } from './roadside';
import type { Corridor } from './Corridor';
import { portalTop, TUNNEL, tunnelBores, tunnelReach, tunnelRoof, type Bore } from './tunnelShape';

interface Point {
  x: number;
  y: number;
  z: number;
}

/** 鏡頭與任何表面至少保持的距離（公尺） */
const GAP = 0.3;
const STEP = 0.3;
const RAIL_TOP = { rail: 0.86, concrete: 0.88, noise: 4, open: -9 };

/**
 * 追尾鏡頭的遮擋判斷：路面、山坡、護欄、駁坎與隧道。
 * 由道路資料直接計算，不做網格射線，所以每幀都能用，也能在 Node 測試。
 */
export class CameraBlock {
  private readonly bores: Bore[];
  private readonly reach: number;

  constructor(
    private readonly road: RoadPath,
    private readonly corridor: Corridor | null,
    private readonly edges: Record<Side, EdgePlan>,
    private readonly tunnels: [number, number][] = [],
  ) {
    this.bores = tunnelBores(road.w);
    this.reach = tunnelReach(road.w);
  }

  /** 從 from 往 to 看，前面多少比例沒有東西擋住（0~1）。hint 是車子所在的道路取樣點。 */
  clear(from: Point, to: Point, hint: number): number {
    const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    const n = Math.max(1, Math.ceil(length / STEP));
    const at = (t: number) => ({ x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, t), z: lerp(from.z, to.z, t) });
    let last = this.road.nearest(from.x, from.z, hint).offset;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const p = at(t);
      if (!this.solid(p, hint) && !this.crosses(last, p, hint)) {
        last = this.road.nearest(p.x, p.z, hint).offset;
        continue;
      }
      // 二分逼近，距離才不會一格一格跳
      let [lo, hi] = [(i - 1) / n, t];
      for (let k = 0; k < 6; k++) {
        const mid = (lo + hi) / 2;
        const m = at(mid);
        if (this.solid(m, hint) || this.crosses(last, m, hint)) hi = mid;
        else lo = mid;
      }
      return lo;
    }
    return 1;
  }

  /** 護欄很薄，要看有沒有跨過去 */
  private crosses(a: number, p: Point, hint: number): boolean {
    const { index, offset: b } = this.road.nearest(p.x, p.z, hint);
    const edge = this.road.w.rail - GAP;
    if (Math.abs(a) >= edge || Math.abs(b) < edge) return false;
    const side: Side = b > 0 ? 1 : -1;
    const kind = this.edges[side].kinds[index];
    const top = kind === 'wall' ? this.edges[side].wall[index] : RAIL_TOP[kind];
    return p.y < this.road.point(index, side * this.road.w.rail)[1] + top + GAP;
  }

  private solid(p: Point, hint: number): boolean {
    const { index, offset, sample } = this.road.nearest(p.x, p.z, hint);
    const out = Math.abs(offset);
    const side: Side = offset > 0 ? 1 : -1;
    const surface = this.road.point(index, clamp(offset, -this.road.w.edge, this.road.w.edge))[1];
    if (p.y < this.ground(p, out, side, index, surface) + GAP) return true;

    const s = sample.s + (p.x - sample.x) * sample.fx + (p.z - sample.z) * sample.fz;
    for (const [a, b] of this.tunnels) {
      if (s < a - TUNNEL.face || s > b + TUNNEL.face) continue;
      const above = p.y - surface;
      // 隧道內只有拱圈裡面是空的；洞口牆面以外才又是開闊的
      if (out > this.reach || above > portalTop(this.road.w) + GAP) continue;
      const bore = this.bores.find((o) => Math.abs(offset - o.center) < o.half - GAP);
      if (!bore || above > tunnelRoof(Math.abs(offset - bore.center) + GAP, bore.half) - GAP) return true;
    }
    return false;
  }

  private ground(p: Point, out: number, side: Side, index: number, surface: number): number {
    if (out < this.road.w.rail - 0.05) return surface;
    const wall = this.edges[side].wall[index];
    const top = surface + wall;
    if (out < this.road.w.edge) return top;
    // 與畫面上的路緣坡面相同：整地後的地表
    return this.corridor ? this.corridor.height(p.x, p.z) : -Infinity;
  }
}
