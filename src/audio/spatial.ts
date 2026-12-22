import { clamp } from '../core/math';

/** 空間音效的純計算，不碰 Web Audio，測試可以在 Node 執行。 */

export const SPEED_OF_SOUND = 343;

export interface Point {
  x: number;
  y: number;
  z: number;
}

/** 喇叭方位（度，右邊為正）與所在聲道。聲道順序：左、右、中、重低音、左後、右後、左側、右側 */
const LAYOUT: Record<6 | 8, [azimuth: number, channel: number][]> = {
  6: [[-110, 4], [-30, 0], [0, 2], [30, 1], [110, 5]],
  8: [[-145, 4], [-90, 6], [-30, 0], [0, 2], [30, 1], [90, 7], [145, 5]],
};
export const LFE = 3;

/** 鏡頭座標（x 右、y 上、-z 前）的方位角，度 */
export const azimuthOf = (p: Point) => (Math.atan2(p.x, -p.z) * 180) / Math.PI;

/** 把聲源分配到夾住它的兩支喇叭，總功率不變。貼近聽者時平均散開，方位才不會亂跳。 */
export function speakerGains(p: Point, channels: 6 | 8): number[] {
  const out = new Array<number>(channels).fill(0);
  const ring = LAYOUT[channels];
  const az = azimuthOf(p);
  for (let i = 0; i < ring.length; i++) {
    const [a, ca] = ring[i];
    const [b, cb] = ring[(i + 1) % ring.length];
    const span = (b - a + 360) % 360;
    const at = (az - a + 720) % 360;
    if (at > span) continue;
    const k = (at / span) * (Math.PI / 2);
    out[ca] = Math.cos(k);
    out[cb] = Math.sin(k);
    break;
  }
  const near = clamp(1 - Math.hypot(p.x, p.y, p.z) / 0.8, 0, 1) * 0.7;
  if (near > 0) for (const [, c] of ring) out[c] = Math.sqrt(out[c] ** 2 * (1 - near) + near / ring.length);
  return out;
}

/** 距離衰減，與 PannerNode 的 inverse 模型相同 */
export const attenuation = (distance: number, ref: number, rolloff = 1) => ref / (ref + rolloff * (Math.max(distance, ref) - ref));

/** 都卜勒效應的音高倍率。靠近時大於 1，遠離時小於 1。 */
export function dopplerRatio(listener: Point, listenerVelocity: Point, source: Point, sourceVelocity: Point): number {
  const d = { x: source.x - listener.x, y: source.y - listener.y, z: source.z - listener.z };
  const r = Math.hypot(d.x, d.y, d.z);
  if (r < 0.01) return 1;
  const along = (v: Point) => clamp((v.x * d.x + v.y * d.y + v.z * d.z) / r, -SPEED_OF_SOUND * 0.5, SPEED_OF_SOUND * 0.5);
  return (SPEED_OF_SOUND + along(listenerVelocity)) / (SPEED_OF_SOUND + along(sourceVelocity));
}

/** 閃電到雷聲的秒數 */
export const thunderDelay = (distance: number) => distance / SPEED_OF_SOUND;

/** 同時發聲的數量有限：回傳最響的 cap 個，聽不見的直接略過 */
export function audible(loudness: readonly number[], cap: number): Set<number> {
  return new Set(
    loudness
      .map((v, i) => [v, i] as const)
      .filter(([v]) => v > 0.0015)
      .sort((a, b) => b[0] - a[0])
      .slice(0, cap)
      .map(([, i]) => i),
  );
}

export type OutputMode = 'headphones' | 'stereo' | 'surround';
export const OUTPUT_MODES: readonly OutputMode[] = ['headphones', 'stereo', 'surround'];

/** 實際使用的聲道數：環繞需要音效卡支援，否則退回立體聲 */
export const outputChannels = (mode: OutputMode, max: number): 2 | 6 | 8 => (mode !== 'surround' || max < 6 ? 2 : max >= 8 ? 8 : 6);
