import { derive } from '../custom/derive';
import { defaultBuild } from '../custom/parts';
import type { CarSpec } from './types';
import ZERO_BASE from './zeroCustom';

export * from './types';

/** 這個資料夾裡每個車輛檔案都會自動加入 */
const files = import.meta.glob<{ default: CarSpec }>(['./*.ts', '!./index.ts', '!./types.ts', '!./parts.ts', '!./output.ts'], { eager: true });

export const CARS: CarSpec[] = Object.values(files)
  // 改裝車的規格由改裝內容算出來（玩家的改裝由 custom/store.ts 換上）
  .map((f) => (f.default === ZERO_BASE ? derive(defaultBuild()) : f.default))
  .sort((a, b) => a.order - b.order);

export const DEFAULT_CAR = 'kaze86';
export const carById = (id: string): CarSpec => CARS.find((c) => c.id === id) ?? CARS.find((c) => c.id === DEFAULT_CAR)!;

export { peakOutput } from './output';

/** 懸吊上支點的本地高度與自然長度，所有車共用 */
export const MOUNT_Y = 0.1;
export const SPRING_REST = 0.32;
/** 靜止時地面相對車身原點的高度 */
export const groundOf = (c: CarSpec) => MOUNT_Y - (SPRING_REST - c.suspension.sag) - c.wheelRadius;
/** 車身模型的高度：可調車高的改裝車整個車身往上或往下移，輪子不動 */
export const bodyBase = (c: CarSpec) => groundOf(c) + (c.ride ?? 0);
