import type { BufferGeometry } from 'three';
import { geometryOf } from './life';
import { cross, hex, Mesh, sub, WORLD, type V3 } from './mesh';

/** 斷面：沿路徑一段一段的半寬、半高（車頭朝 +Z、右側 -X） */
type Ring = [y: number, z: number, hw: number, hh: number];

/** 平滑的外殼：斷面是圓角矩形。upright 時沿著 y 往上疊，否則沿著 z */
function loft(m: Mesh, rings: Ring[], upright = false, nu = 12, x = 0, power = 0.62): void {
  const last = rings.length - 1;
  const at = (v: number): Ring => {
    const t = Math.min(last - 1e-6, Math.max(0, v * last));
    const i = Math.floor(t);
    const k = t - i;
    const g = (j: number) => rings[Math.min(last, Math.max(0, j))];
    return [0, 1, 2, 3].map((c) => {
      const [a, b, d, e] = [g(i - 1)[c], g(i)[c], g(i + 1)[c], g(i + 2)[c]];
      return b + 0.5 * k * (d - a + k * (2 * a - 5 * b + 4 * d - e + k * (3 * (b - d) + e - a)));
    }) as Ring;
  };
  const bend = (v: number) => Math.sign(v) * Math.abs(v) ** power;
  const fn = (u: number, v: number): V3 => {
    const a = u * Math.PI * 2;
    const [y, z, hw, hh] = at(v);
    const [c, s] = [bend(Math.cos(a)) * Math.max(hw, 0.002), bend(Math.sin(a)) * Math.max(hh, 0.002)];
    return upright ? [x + c, y, z + s] : [x + c, y + s, z];
  };
  // 面要朝外：取一點比較法線和離開中心的方向
  const p = fn(0.12, 0.5);
  const n = cross(sub(fn(0.13, 0.5), p), sub(fn(0.12, 0.51), p));
  const [y, z] = at(0.5);
  const out = n[0] * (p[0] - x) + n[1] * (upright ? 0 : p[1] - y) + n[2] * (upright ? p[2] - z : 0);
  m.surface(fn, nu, nu > 11 ? last * 2 : last, [1, 1], out < 0);
}
const ball = (m: Mesh, x: number, y: number, z: number, rx: number, ry: number, rz: number, nu = 8): void => {
  const rings: Ring[] = [];
  for (let i = 0; i <= 5; i++) {
    const a = (i / 5) * Math.PI;
    rings.push([y, z - Math.cos(a) * rz, Math.sin(a) * rx, Math.sin(a) * ry]);
  }
  loft(m, rings, false, nu, x, 1);
};
const FRONT = 0.62;
const REAR = -0.58;

/** 速克達：body 是車身色（實例顏色），其餘固定色 */
export function scooterBody(fine: boolean): BufferGeometry {
  const m = new Mesh();
  const nu = fine ? 12 : 8;
  m.paint([1, 1, 1], 'smooth');
  // 後車身：由踏板後方收到尾燈，尾端上翹
  loft(m, [[0.5, 0.0, 0.05, 0.16], [0.52, -0.05, 0.14, 0.2], [0.56, -0.3, 0.17, 0.2], [0.63, -0.6, 0.155, 0.13], [0.71, -0.84, 0.09, 0.055], [0.73, -0.9, 0.03, 0.02]], false, nu);
  // 前擋板：下寬上窄，往後傾
  loft(m, [[0.27, 0.36, 0.1, 0.05], [0.3, 0.37, 0.17, 0.06], [0.52, 0.42, 0.2, 0.07], [0.76, 0.38, 0.19, 0.075], [0.92, 0.33, 0.13, 0.07], [0.97, 0.31, 0.05, 0.04]], true, nu);
  // 前土除
  const arc = (r: number, from: number, to: number, w: number): Ring[] => Array.from({ length: 5 }, (_, i) => {
    const a = from + ((to - from) * i) / 4;
    return [0.245 + Math.sin(a) * r, FRONT + Math.cos(a) * r, w * (i === 0 || i === 4 ? 0.7 : 1), 0.022];
  });
  loft(m, arc(0.285, 0.35, 2.5, 0.075), false, nu);
  // 龍頭罩
  loft(m, [[1.03, 0.2, 0.04, 0.02], [1.04, 0.24, 0.13, 0.05], [1.03, 0.34, 0.155, 0.075], [0.99, 0.43, 0.1, 0.06], [0.97, 0.46, 0.03, 0.02]], false, nu);
  return geometryOf(m);
}

export function scooterTrim(fine: boolean): BufferGeometry {
  const m = new Mesh();
  const seg = fine ? 11 : 8;
  const round = fine ? 18 : 10;
  // 輪胎、輪圈、煞車碟
  for (const z of [FRONT, REAR]) {
    m.paint(hex(0x121315), 'smooth');
    m.surface((u, v) => {
      const [a, b] = [u * Math.PI * 2, v * Math.PI * 2];
      const r = 0.19 + 0.055 * Math.cos(b);
      return [Math.sin(b) * 0.05, 0.245 + Math.sin(a) * r, z + Math.cos(a) * r];
    }, round, fine ? 6 : 4, [1, 1], true);
    m.paint(hex(0x7d838a), 'smooth');
    for (const s of [1, -1]) for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      m.tube([[0.015 * s, 0.245, z], [0.02 * s, 0.245 + Math.sin(a) * 0.145, z + Math.cos(a) * 0.145]], 0.014, 4);
    }
    ball(m, 0, 0.245, z, 0.045, 0.045, 0.045, 8);
  }
  m.paint(hex(0x1c1e21), 'smooth');
  // 踏板與底盤
  loft(m, [[0.3, -0.12, 0.13, 0.05], [0.29, 0.05, 0.17, 0.045], [0.3, 0.34, 0.15, 0.045]], false, seg);
  loft(m, [[0.34, -0.7, 0.05, 0.05], [0.34, -0.55, 0.12, 0.1], [0.37, -0.2, 0.11, 0.09], [0.32, 0, 0.1, 0.04]], false, seg);
  // 坐墊：兩段式
  loft(m, [[0.74, 0.0, 0.05, 0.02], [0.76, -0.05, 0.12, 0.045], [0.77, -0.3, 0.145, 0.055], [0.81, -0.45, 0.14, 0.06], [0.83, -0.7, 0.11, 0.05], [0.82, -0.8, 0.04, 0.02]], false, seg);
  // 前叉、握把、後照鏡、後扶手
  for (const s of [1, -1]) {
    m.paint(hex(0x5a6066), 'smooth');
    m.tube([[0.075 * s, 0.245, FRONT], [0.08 * s, 0.5, 0.52]], 0.018, 5);
    m.tube([[0.12 * s, 1.03, 0.3], [0.24 * s, 1.05, 0.27]], 0.013, 5);
    m.tube([[0.13 * s, 0.78, -0.62], [0.13 * s, 0.86, -0.82], [0, 0.87, -0.9]], 0.013, 5);
    m.paint(hex(0x101113), 'smooth');
    m.tube([[0.23 * s, 1.05, 0.272], [0.34 * s, 1.04, 0.24]], 0.02, 6);
    m.tube([[0.2 * s, 1.05, 0.29], [0.25 * s, 1.17, 0.29], [0.29 * s, 1.24, 0.3]], 0.007, 4);
    ball(m, 0.31 * s, 1.27, 0.3, 0.065, 0.045, 0.018, 8);
  }
  // 排氣管與防燙蓋、側柱
  m.paint(hex(0x6c7076), 'smooth');
  loft(m, [[0.3, -0.3, 0.02, 0.02], [0.31, -0.42, 0.035, 0.045], [0.36, -0.75, 0.045, 0.055], [0.38, -0.86, 0.03, 0.035]], false, 8, -0.17);
  m.tube([[0.12, 0.3, -0.1], [0.23, 0.02, -0.02]], 0.011, 4);
  // 車牌
  m.paint(hex(0xe8e8e2), 'smooth');
  m.slab({ ...WORLD, y: 0.47, z: -0.86, wz: -1 }, -0.12, 0.12, 0, 0.13, 0, 0.01, 0.003);
  // 頭燈、日行燈、尾燈：微微發亮的塑膠
  m.paint([1.5, 1.6, 1.7], 'smooth');
  ball(m, 0, 0.985, 0.44, 0.075, 0.032, 0.03, 10);
  m.paint([0.9, 0.04, 0.03], 'smooth');
  loft(m, [[0.7, -0.905, 0.03, 0.012], [0.695, -0.88, 0.085, 0.022], [0.69, -0.86, 0.09, 0.022]], false, 10);
  return geometryOf(m);
}

/** 騎士：穿雨衣、戴安全帽。上身用實例顏色 */
export function scooterRider(fine: boolean): BufferGeometry {
  const m = new Mesh();
  const nu = fine ? 14 : 8;
  m.paint([1, 1, 1], 'smooth');
  // 雨衣：肩膀到膝蓋一整片，下襬被風吹開
  loft(m, [[0.62, -0.28, 0.27, 0.3], [0.8, -0.27, 0.23, 0.25], [1.0, -0.32, 0.185, 0.15], [1.22, -0.29, 0.205, 0.13], [1.38, -0.25, 0.17, 0.1], [1.45, -0.23, 0.07, 0.06]], true, nu, 0, 0.85);
  for (const s of [1, -1]) {
    m.tube([[0.17 * s, 1.34, -0.24], [0.26 * s, 1.14, -0.08], [0.28 * s, 1.07, 0.18]], 0.055, 7, true);
    loft(m, [[0.84, -0.2, 0.09, 0.09], [0.83, 0.02, 0.095, 0.085], [0.78, 0.16, 0.08, 0.075], [0.74, 0.2, 0.02, 0.03]], false, 8, 0.11 * s, 0.9);
  }
  m.paint(hex(0x20262e), 'smooth');
  for (const s of [1, -1]) {
    m.tube([[0.11 * s, 0.78, 0.14], [0.11 * s, 0.55, 0.12], [0.11 * s, 0.38, 0.1]], 0.055, 7);
    loft(m, [[0.385, 0.0, 0.03, 0.02], [0.39, 0.03, 0.045, 0.045], [0.375, 0.16, 0.045, 0.035], [0.365, 0.25, 0.02, 0.015]], false, 8, 0.11 * s);
  }
  m.paint(hex(0xb98a68), 'smooth');
  for (const s of [1, -1]) ball(m, 0.285 * s, 1.06, 0.22, 0.035, 0.03, 0.045, 7);
  ball(m, 0, 1.53, -0.19, 0.085, 0.11, 0.09, 9);
  // 安全帽與鏡片
  m.paint(hex(0xd8dade), 'smooth');
  ball(m, 0, 1.63, -0.21, 0.135, 0.135, 0.15, nu);
  m.paint(hex(0x0c1016), 'smooth');
  ball(m, 0, 1.59, -0.125, 0.112, 0.07, 0.085, 10);
  return geometryOf(m);
}
