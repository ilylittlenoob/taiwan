import { clamp } from '../core/math';

const RAD = Math.PI / 180;

/** 右類比視角的範圍與速度（弧度、弧度／秒） */
export const LOOK = {
  /** 追尾鏡頭的仰角範圍 */
  low: -10 * RAD,
  high: 60 * RAD,
  /** 車內轉頭：左右、上下 */
  headX: 120 * RAD,
  headY: 40 * RAD,
  rateX: 3.4,
  rateY: 1.7,
} as const;

export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** 圓形死區加曲線：小推動時轉得慢、推到底才全速。方向不變。 */
export function lookCurve(x: number, y: number, deadzone: number): { x: number; y: number } {
  const m = Math.hypot(x, y);
  if (m <= deadzone) return { x: 0, y: 0 };
  const k = clamp((m - deadzone) / (1 - deadzone), 0, 1) ** 2 / m;
  return { x: x * k, y: y * k };
}

/**
 * 從車子中心往某方向，要多遠才會離開車身。
 * x、z 為車身座標的水平分量，y 為向上分量，三者合為單位向量。
 */
export function leaveCar(x: number, y: number, z: number): number {
  const out = (d: number, half: number) => half / Math.max(1e-4, Math.abs(d));
  return Math.min(out(x, 1.15), out(z, 2.55), y > 0 ? out(y, 0.75) : Infinity);
}
