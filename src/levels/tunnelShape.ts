import type { RoadWidth } from './RoadPath';

/** 隧道斷面（公尺），畫面、鏡頭碰撞與整地共用 */
export const TUNNEL = {
  /** 側牆高度，以上是拱頂 */
  wall: 2.6,
  /** 拱頂高度與半寬的比例 */
  rise: 0.62,
  /** 洞口牆往外延伸的寬度、頂端高度與厚度 */
  wing: 3,
  face: 0.6,
  /** 拱頂上方至少要有的覆土 */
  cover: 2,
} as const;

/** 一個隧道孔：中心離道路中心線的位置與內側半寬 */
export interface Bore {
  center: number;
  half: number;
}

/** 山路是一個孔；國道兩個方向各一個孔 */
export function tunnelBores(w: RoadWidth): Bore[] {
  if (!w.median) return [{ center: 0, half: w.edge + 0.5 }];
  const center = (w.median + w.rail) / 2;
  const half = (w.rail - w.median) / 2 + 0.6;
  return [{ center: -center, half }, { center, half }];
}

/** 所有孔加上洞口牆，離中心線最遠的距離 */
export const tunnelReach = (w: RoadWidth) => Math.max(...tunnelBores(w).map((b) => Math.abs(b.center) + b.half)) + TUNNEL.wing;

/** 孔內離孔中心 out 公尺處的頂高 */
export function tunnelRoof(out: number, half: number): number {
  const k = Math.min(1, Math.abs(out) / half);
  return TUNNEL.wall + half * TUNNEL.rise * Math.sqrt(1 - k * k);
}

/** 拱頂最高處離路面的高度 */
export const roofTop = (w: RoadWidth) => Math.max(...tunnelBores(w).map((b) => tunnelRoof(0, b.half)));

/** 洞口牆的頂高：和隧道上方的覆土一樣高 */
export const portalTop = (w: RoadWidth) => roofTop(w) + TUNNEL.cover;
