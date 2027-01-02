/** 隘口兩端的管制紅綠燈：車多的時候兩個方向輪流放行，車少時不亮（純計算，燈與車流讀同一份） */
export type PassColor = 'off' | 'green' | 'yellow' | 'red';

const GREEN = 28;
const YELLOW = 3;
/** 每公里每方向的車數到這個程度才啟用；已經啟用的要降到 OFF 以下才關 */
const ON = 8;
const OFF = 7;

/** 中間的車清空要多久：以 25 km/h 開完再多 2 秒 */
export const clearance = (length: number) => length / (25 / 3.6) + 2;

export const passOn = (density: number, was: boolean): boolean => density >= (was ? OFF : ON);

/** dir 方向現在的燈；length 是兩個停止線之間的距離 */
export function passLight(time: number, dir: 1 | -1, length: number): PassColor {
  const half = GREEN + YELLOW + clearance(length);
  const t = (((time + (dir > 0 ? 0 : half)) % (half * 2)) + half * 2) % (half * 2);
  return t < GREEN ? 'green' : t < GREEN + YELLOW ? 'yellow' : 'red';
}
