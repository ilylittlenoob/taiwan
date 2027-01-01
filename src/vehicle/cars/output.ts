import type { CarSpec } from './types';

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
