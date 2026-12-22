import { ROAD } from './RoadPath';

/** 隧道斷面（公尺），畫面與鏡頭碰撞共用 */
export const TUNNEL = {
  /** 內側半寬 */
  half: ROAD.edge + 0.5,
  /** 側牆高度，以上是拱頂 */
  wall: 2.6,
  /** 拱頂高度與半寬的比例 */
  rise: 0.62,
  /** 洞口牆往外延伸的寬度、頂端高度與厚度 */
  wing: 3,
  top: 7.4,
  face: 0.6,
} as const;

/** 離中心線 out 公尺處的頂高 */
export function tunnelRoof(out: number): number {
  const k = Math.min(1, Math.abs(out) / TUNNEL.half);
  return TUNNEL.wall + TUNNEL.half * TUNNEL.rise * Math.sqrt(1 - k * k);
}
