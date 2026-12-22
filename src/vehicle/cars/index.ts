import type { CarSpec } from './types';

export * from './types';

/** 這個資料夾裡每個車輛檔案都會自動加入 */
const files = import.meta.glob<{ default: CarSpec }>(['./*.ts', '!./index.ts', '!./types.ts', '!./parts.ts'], { eager: true });

export const CARS: CarSpec[] = Object.values(files)
  .map((f) => f.default)
  .sort((a, b) => a.order - b.order);

export const DEFAULT_CAR = 'kaze86';
export const carById = (id: string): CarSpec => CARS.find((c) => c.id === id) ?? CARS.find((c) => c.id === DEFAULT_CAR)!;

/** 最大馬力（公制匹）與最大扭力，由扭力曲線算出 */
export function peakOutput(c: CarSpec): { ps: number; nm: number } {
  let ps = 0;
  let nm = 0;
  const curve = c.engine.curve;
  for (let i = 1; i < curve.length; i++)
    for (let t = 0; t <= 1; t += 0.05) {
      const rpm = curve[i - 1][0] + (curve[i][0] - curve[i - 1][0]) * t;
      const m = curve[i - 1][1] + (curve[i][1] - curve[i - 1][1]) * t;
      if (rpm > c.engine.redline) continue;
      nm = Math.max(nm, m);
      ps = Math.max(ps, (m * rpm) / 7023.5);
    }
  return { ps: Math.round(ps), nm: Math.round(nm) };
}

/** 懸吊上支點的本地高度與自然長度，所有車共用 */
export const MOUNT_Y = 0.1;
export const SPRING_REST = 0.32;
/** 靜止時地面相對車身原點的高度 */
export const groundOf = (c: CarSpec) => MOUNT_Y - (SPRING_REST - c.suspension.sag) - c.wheelRadius;
