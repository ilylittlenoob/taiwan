/** 導航指引（純計算）：HUD 小地圖、車機導航頁、中控台螢幕共用 */
import type { TurnKind } from '../city/CityData';

/** 方向圖示：24×24 的線條，SVG 與 Path2D 都能用 */
export const TURN_ICON: Record<TurnKind, string> = {
  straight: 'M12 21V4M6 10l6-6 6 6',
  left: 'M17 21v-8a4 4 0 0 0-4-4H5M10 4L5 9l5 5',
  right: 'M7 21v-8a4 4 0 0 1 4-4h8M14 4l5 5-5 5',
  uturn: 'M18 21V9a5 5 0 0 0-10 0v8M4 13l4 4 4-4',
  ramp: 'M7 21V4M7 15l9-8M10.5 6.5H17V13',
  arrive: 'M12 22s-7-6.5-7-12.5a7 7 0 0 1 14 0c0 6-7 12.5-7 12.5zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5',
};

export interface Guidance {
  kind: TurnKind;
  /** 「右轉 進入中華路」 */
  text: string;
  /** 到下一個動作的距離、到目的地的距離（公尺） */
  distance: number;
  goal: string;
  remain: number;
  /** 大約還要幾分鐘 */
  minutes: number;
}

/** at：目前的里程；length：路線全長；kmh：這種路大約的平均車速 */
export function guidance(turns: readonly { s: number; text: string; kind: TurnKind }[], at: number, length: number, goal: string, kmh: number): Guidance {
  const remain = Math.max(0, length - at);
  const next = turns.find((t) => t.s > at + 5) ?? { s: length, text: `抵達${goal}`, kind: 'arrive' as const };
  const distance = Math.max(0, next.s - at);
  // 還很遠的時候先告訴你沿路直走
  return { kind: next.kind, text: next.text, distance, goal, remain, minutes: Math.max(1, Math.round(remain / 1000 / kmh * 60)) };
}

/** 國道與山路只有一條路：直行到目的地，最後 2 km 提示 */
export function straightTo(goal: { name: string; s: number }, at: number, kmh: number): Guidance {
  const remain = Math.max(0, goal.s - at);
  const close = remain < 2000;
  return { kind: close ? 'ramp' : 'straight', text: close ? `準備靠右　${goal.name}` : '沿著這條路直行', distance: remain, goal: goal.name, remain, minutes: Math.max(1, Math.round(remain / 1000 / kmh * 60)) };
}

/** 國道與山路接到別張地圖：via 是交流道名稱或下一條路；back 是往回開 */
export function towards(goal: { name: string; s: number; via: string; rest: number; back?: boolean }, at: number, kmh: number): Guidance {
  const distance = Math.abs(goal.s - at);
  const remain = distance + goal.rest;
  const close = distance < 2000;
  const text = goal.back ? `往回開，${goal.via}` : close ? `準備靠右　${goal.via}` : `直行　${goal.via}`;
  return { kind: goal.back ? 'uturn' : close ? 'ramp' : 'straight', text, distance, goal: goal.name, remain, minutes: Math.max(1, Math.round((distance / kmh + goal.rest / 70) / 1000 * 60)) };
}
