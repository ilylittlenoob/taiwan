import { clamp } from '../core/math';
import { amount, type Look } from './look';

/**
 * 體型與五官的變形（純計算）。
 * 整個空間一起連續地變形：身體、衣服、頭髮、骨架的關節全部經過同一個函數，
 * 原本在外面的衣服變形後還是在外面，所以不會穿模，也不用替每件衣服另外做一份形狀。
 * 座標是建模姿勢（T 字、x 往左、y 往上、z 往前，公尺）。
 */
type P3 = [number, number, number];

/** 骨架上的參考點（建模姿勢） */
export interface Frame {
  tall: number;
  foot: number;
  knee: number;
  /** 髖關節 */
  hip: number;
  chest: number;
  neck: number;
  head: P3;
  shoulder: P3;
  elbow: P3;
  wrist: P3;
}

/** 臉上的參考點；每張臉量一次（公尺，建模座標） */
export interface FaceMarks {
  eye: P3;
  brow: number;
  nose: P3;
  mouth: P3;
  chin: number;
}
export const FACE_MARKS: Record<string, FaceMarks> = {
  a: { eye: [0.043, 1.506, 0.09], brow: 1.55, nose: [0, 1.469, 0.12], mouth: [0, 1.4445, 0.103], chin: 1.414 },
  b: { eye: [0.043, 1.503, 0.09], brow: 1.55, nose: [0, 1.469, 0.12], mouth: [0, 1.4435, 0.103], chin: 1.414 },
  c: { eye: [0.045, 1.615, 0.1], brow: 1.66, nose: [0, 1.575, 0.133], mouth: [0, 1.546, 0.109], chin: 1.512 },
};

const ss = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** 中間高、兩邊平滑降到 0 */
const hump = (v: number, lo: number, a: number, b: number, hi: number) => ss(lo, a, v) * (1 - ss(b, hi, v));
/** 球形範圍：中心 1、邊緣 0 */
const ball = (x: number, y: number, z: number, c: P3, rx: number, ry: number, rz: number) => {
  const d = Math.hypot((x - c[0]) / rx, (y - c[1]) / ry, (z - c[2]) / rz);
  return d >= 1 ? 0 : (1 - d * d) ** 2;
};

export type Warp = (x: number, y: number, z: number, out: P3) => P3;

/** 由角色設定建立變形函數 */
export function warpOf(look: Look, f: Frame, face: FaceMarks): Warp {
  const v = (k: string) => amount(look, k);
  const [weight, muscle, shoulder, arm, leg, head] = ['weight', 'muscle', 'shoulder', 'arm', 'leg', 'head'].map(v);
  const [chest, waist, hip, arms, thigh, shank, throat] = ['chest', 'waist', 'hips', 'arms', 'thigh', 'calf', 'neck'].map(v);
  const [wide, jaw, chin, eye, gap, eyeY, tilt, nose, mouth, mouthY] = ['wide', 'jaw', 'chin', 'eye', 'gap', 'eyeY', 'tilt', 'nose', 'mouth', 'mouthY'].map(v);
  const sh = f.shoulder[0];
  const reach = f.wrist[0] - sh;
  const mid = f.elbow[0];
  /** 手臂的中心線（肩膀、手肘、手腕連起來）：粗細繞著它變，關節不會偏掉 */
  const core = (ax: number, i: 1 | 2) => {
    const [a, b] = ax < mid ? [f.shoulder, f.elbow] : [f.elbow, f.wrist];
    return a[i] + (b[i] - a[i]) * clamp((ax - a[0]) / (b[0] - a[0]), 0, 1);
  };
  const armK = 1 + arm * (arm < 0 ? 0.075 : 0.06);
  const legK = 1 + leg * (leg < 0 ? 0.07 : 0.055);
  const size = 1 + head * 0.08;
  const calf = f.knee - (f.knee - f.foot) * 0.3;
  const belly = f.hip + (f.chest - f.hip) * 0.45;

  return (x0, y0, z0, out) => {
    let [x, y, z] = [x0, y0, z0];
    const side = x < 0 ? -1 : 1;

    // ── 五官（只有臉的前面）──
    if (y > face.chin - 0.05) {
      const front = ss(f.head[2], f.head[2] + 0.07, z);
      let [dx, dy, dz] = [0, 0, 0];
      const ax = Math.abs(x);
      if (front > 0) {
        const w = ball(ax, y, z, [face.eye[0], face.eye[1] + 0.006, face.eye[2]], 0.075, 0.075, 0.09) * front;
        if (w > 0) {
          // 靠近中線時往左右的移動要收掉，兩邊才接得起來
          const mid = ss(0, 0.02, ax);
          const [u, t] = [ax - face.eye[0], y - face.eye[1]];
          const s = eye * 0.11;
          dx += side * (u * s + gap * 0.0042 - t * tilt * 0.1) * w * mid;
          dy += (t * s + eyeY * 0.0055 + u * tilt * 0.16) * w;
        }
        const n = ball(x, y, z, face.nose, 0.03, 0.032, 0.05) * front;
        dz += nose * 0.0048 * n;
        dy += nose * 0.0012 * n;
        const m = ball(x, y, z, face.mouth, 0.05, 0.026, 0.06) * front;
        dx += x * mouth * 0.2 * m;
        dy += mouthY * 0.0038 * m;
      }
      // 下顎與下巴：耳朵以下，越靠下越明顯
      const low = ss(face.nose[1] + 0.02, face.chin + 0.008, y) * ss(f.head[2] - 0.03, f.head[2] + 0.05, z) * ss(face.chin - 0.05, face.chin - 0.01, y);
      dx += x * jaw * 0.1 * low;
      dy -= chin * 0.007 * ss(face.mouth[1] + 0.008, face.chin, y) * ss(f.head[2] + 0.02, f.head[2] + 0.08, z) * ss(face.chin - 0.05, face.chin - 0.012, y);
      const skull = ss(face.chin - 0.045, face.chin + 0.02, y);
      dx += x * wide * 0.055 * skull;
      x += dx;
      y += dy;
      z += dz;
      // 整顆頭（連頭髮）一起放大，脖子逐漸接上
      const g = (size - 1) * skull;
      x += (x - f.head[0]) * g;
      y += (y - (face.chin - 0.01)) * g;
      z += (z - f.head[2]) * g;
    }

    // ── 手臂：肩膀以外、手腕以內 ──
    const ax = Math.abs(x0);
    const level = hump(y0, f.shoulder[1] - 0.17, f.shoulder[1] - 0.1, f.shoulder[1] + 0.1, f.shoulder[1] + 0.17);
    const limb = ss(sh - 0.01, sh + 0.07, ax) * level;
    if (limb > 0) {
      const t = (ax - sh) / reach;
      const upper = hump(t, -0.05, 0.12, 0.36, 0.56);
      const fore = hump(t, 0.42, 0.56, 0.68, 0.93);
      const fat = 1 - ss(0.72, 0.96, t);
      // 離手臂越遠動得越少，旁邊的衣服與頭髮才不會擠在一起
      const [cy, cz] = [core(ax, 1), core(ax, 2)];
      const r2 = ((y0 - cy) ** 2 + (z0 - cz) ** 2) / 0.0081;
      const s = 1 + (limb / (1 + r2)) * (weight * 0.15 * fat + arms * 0.17 * fat + muscle * (0.14 * upper + 0.1 * fore));
      y = cy + (y - cy) * s;
      z = cz + (z - cz) * s;
    }

    // ── 軀幹與腿：左右對中線、前後對自己的軸放大 ──
    const trunk = 1 - limb;
    if (y0 < f.neck + 0.02 && trunk > 0) {
      const round = hump(y0, f.hip - 0.02, belly, belly + 0.02, f.neck - 0.04);
      const hips = hump(y0, f.knee + 0.08, f.hip - 0.08, f.hip + 0.03, belly + 0.06);
      const legs = hump(y0, f.foot + 0.02, calf - 0.04, f.hip - 0.12, f.hip - 0.02);
      const bust = hump(y0, belly, f.chest, f.shoulder[1] - 0.02, f.neck + 0.01);
      const shin = hump(y0, f.foot + 0.05, calf - 0.04, calf + 0.04, f.knee - 0.02);
      const tummy = hump(y0, f.hip + 0.03, belly + 0.01, belly + 0.03, f.chest - 0.01);
      const seat = hump(y0, f.hip - 0.17, f.hip - 0.05, f.hip, f.hip + 0.11);
      const upleg = hump(y0, f.knee + 0.03, f.knee + 0.16, f.hip - 0.13, f.hip - 0.03);
      const low = hump(y0, f.foot + 0.05, calf - 0.05, calf + 0.06, f.knee);
      const own = waist * 0.15 * tummy + hip * 0.12 * seat + shank * 0.1 * low;
      const front = 0.35 + 0.65 * ss(f.shoulder[2] - 0.03, f.shoulder[2] + 0.07, z); // 胸圍主要往前
      const sx = (own + thigh * 0.085 * upleg + chest * 0.05 * bust + weight * (0.14 * round + 0.13 * hips + 0.075 * legs + 0.04 * bust) + muscle * (0.08 * bust - 0.03 * round + 0.02 * hips)) * trunk;
      const sz = (own * 1.1 + thigh * 0.17 * upleg + shank * 0.06 * low + chest * 0.14 * front * bust + weight * (0.2 * round + 0.14 * hips + 0.15 * legs + 0.06 * bust) + muscle * (0.08 * bust + 0.03 * hips + 0.07 * shin)) * trunk;
      x += x * sx;
      z += (z - f.shoulder[2]) * sz;
    }

    // ── 骨架長度：肩寬、手臂、腿 ──
    const high = ss(f.chest - 0.12, f.shoulder[1] - 0.06, y0) * (1 - ss(f.shoulder[1] + 0.06, f.shoulder[1] + 0.15, y0));
    x += side * shoulder * 0.022 * ss(0, sh + 0.04, ax) * high;
    x += side * (armK - 1) * clamp(ax - sh, 0, reach) * level;
    const stretch = (legK - 1) * (clamp(y0, f.foot + 0.03, f.hip - 0.03) - (f.foot + 0.03));
    // 脖子拉長：下巴以上整個往上
    const longer = throat * 0.012 * ss(f.neck - 0.005, face.chin + 0.01, y0) * (1 - ss(sh, sh + 0.05, ax));
    out[0] = x;
    out[1] = y + stretch + longer;
    out[2] = z;
    return out;
  };
}

/** 變形對法線的影響：用前後左右一點點的位移量出來 */
export function turnNormal(warp: Warp, x: number, y: number, z: number, n: P3, out: P3): P3 {
  const h = 0.0015;
  const [a, b, c, d]: P3[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  warp(x, y, z, a);
  warp(x + h, y, z, b);
  warp(x, y + h, z, c);
  warp(x, y, z + h, d);
  for (const q of [b, c, d]) for (let i = 0; i < 3; i++) q[i] = (q[i] - a[i]) / h;
  // 餘因子矩陣乘上法線
  const cross = (p: P3, q: P3): P3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const [i, j, k] = [cross(c, d), cross(d, b), cross(b, c)];
  for (let m = 0; m < 3; m++) out[m] = i[m] * n[0] + j[m] * n[1] + k[m] * n[2];
  const l = Math.hypot(...out);
  if (!(l > 1e-9)) return ((out[0] = n[0]), (out[1] = n[1]), (out[2] = n[2]), out);
  for (let m = 0; m < 3; m++) out[m] /= l;
  return out;
}
