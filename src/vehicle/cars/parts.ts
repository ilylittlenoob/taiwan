import type { Graphic, GraphicMat } from './types';

/** 車輛外型共用的小工具（不是車，index.ts 不會收集） */

type P2 = [number, number];
type On = Graphic['on'];

/** 一圈外框加一片燈面：外框 gloss 黑、內縮 inset */
export function lamp(on: On, pts: P2[], mat: GraphicMat, o: { round?: number; inset?: number; frame?: GraphicMat; out?: number; mirror?: boolean } = {}): Graphic[] {
  const inset = o.inset ?? 0.012;
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const inner = pts.map(([u, y]): P2 => {
    const du = u - cx;
    const dy = y - cy;
    const l = Math.hypot(du, dy) || 1;
    return [u - (du / l) * inset, y - (dy / l) * inset];
  });
  const out = o.out ?? 0.003;
  return [
    { on, pts, mat: o.frame ?? 'gloss', round: o.round, out, mirror: o.mirror },
    { on, pts: inner, mat, round: o.round !== undefined ? Math.max(0, o.round - inset / 2) : undefined, out: out + 0.004, mirror: o.mirror },
  ];
}

/** 圓燈：黑框、燈面、中心 */
export function round(on: On, u: number, y: number, r: number, mat: GraphicMat, o: { ring?: GraphicMat; core?: GraphicMat; out?: number } = {}): Graphic[] {
  const out = o.out ?? 0.004;
  const list: Graphic[] = [
    { on, circle: [u, y, r * 1.18], mat: o.ring ?? 'black', out },
    { on, circle: [u, y, r], mat, out: out + 0.006 },
  ];
  if (o.core) list.push({ on, circle: [u, y, r * 0.45], mat: o.core, out: out + 0.009 });
  return list;
}

/** 矩形（可指定圓角） */
export const rect = (u0: number, y0: number, u1: number, y1: number): P2[] => [[u0, y0], [u1, y0], [u1, y1], [u0, y1]];

/** 橫向格柵：在範圍內畫幾條橫條 */
export function slats(on: On, u: number, y0: number, y1: number, count: number, mat: GraphicMat, out = 0.01, mirror = false): Graphic[] {
  const step = (y1 - y0) / count;
  return Array.from({ length: count }, (_, i) => ({ on, pts: rect(-u, y0 + step * (i + 0.3), u, y0 + step * (i + 0.6)), mat, out, mirror }));
}

/** 橢圓 */
export const ellipse = (cu: number, cy: number, ru: number, ry: number, n = 28): P2[] =>
  Array.from({ length: n }, (_, i): P2 => [cu + Math.cos((i / n) * Math.PI * 2) * ru, cy + Math.sin((i / n) * Math.PI * 2) * ry]);
