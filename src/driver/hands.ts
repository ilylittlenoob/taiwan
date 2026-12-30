import * as THREE from 'three';
import { clamp } from '../core/math';
import type { Rig } from './rig';

const V = THREE.Vector3;
const Q = THREE.Quaternion;
type V3 = THREE.Vector3;
type Quat = THREE.Quaternion;

/** 某一點離物體表面多遠（公尺，裡面是負的）：手指照它彎到剛好貼上 */
export type Shape = (p: V3) => number;

/** 方向盤：環的中心在原點、軸是 z */
export const rimShape = (r: number, tube: number): Shape => (p) => Math.hypot(Math.hypot(p.x, p.y) - r, p.z) - tube;
/** 排檔桿頭：球加上往下的桿子（球心在原點） */
export const knobShape = (r: number): Shape => (p) => Math.min(p.length() - r, Math.max(Math.hypot(p.x, p.z) - 0.008, p.y));
/** 握把：沿著 d 的圓棒 */
export const barShape = (d: V3, r: number, half: number): Shape => {
  const q = new V();
  return (p) => {
    const t = clamp(p.dot(d), -half, half);
    return q.copy(p).addScaledVector(d, -t).length() - r;
  };
};

/** 手指彎曲：四指各三節、拇指（外展、根部、中節、末節），弧度 */
export type Curl = number[];
export const FINGERS = 5;

/** 手掌的座標：D 指尖方向、A 拇指側、N 掌心朝外 */
export interface Palm {
  wrist: V3;
  /** 四指根部的中間 */
  knuckle: V3;
  D: V3;
  A: V3;
  N: V3;
}

/** 一隻手的量測與手指解算。側邊 side：1 左手、-1 右手 */
export class HandModel {
  readonly palm: Palm;
  /** 每根手指三個關節加指尖的位置（建模姿勢） */
  private readonly joint: V3[][] = [];
  private readonly axis: V3[] = [];
  private readonly thumbOut: V3;
  readonly bones: string[][] = [];

  constructor(
    rig: Rig,
    readonly s: 'L' | 'R',
    /** 每根手指每節的半徑（公尺） */
    readonly radius: number[][],
  ) {
    const at = (n: string) => rig.restAt(n + s).clone();
    const k = [2, 3, 4, 5].map((i) => at(`finger${i}-1`));
    const wrist = at('wrist');
    const knuckle = k.reduce((a, b) => a.add(b), new V()).multiplyScalar(0.25);
    const D = knuckle.clone().sub(wrist).normalize();
    const A = at('finger2-1').sub(at('finger5-1'));
    A.addScaledVector(D, -A.dot(D)).normalize();
    const N = new V().crossVectors(D, A).multiplyScalar(s === 'L' ? 1 : -1);
    this.palm = { wrist, knuckle, D, A, N };
    for (let f = 1; f <= FINGERS; f++) {
      const j = [1, 2, 3].map((n) => at(`finger${f}-${n}`));
      j.push(j[2].clone().add(j[2].clone().sub(j[1]).multiplyScalar(f === 1 ? 0.95 : 0.86)));
      this.joint.push(j);
      this.bones.push([1, 2, 3].map((n) => `finger${f}-${n}${s}`));
      // 往掌心彎的軸：四指一起朝掌心，拇指朝掌心與食指之間
      const seg = j[f === 1 ? 2 : 1].clone().sub(j[0]).normalize();
      const into = f === 1 ? N.clone().multiplyScalar(0.62).addScaledVector(A, -0.78) : N;
      this.axis.push(new V().crossVectors(seg, into).normalize());
    }
    this.thumbOut = D.clone();
  }

  /** 各節的旋轉（建模座標），依序是第 1、2、3 節 */
  turns(f: number, curl: Curl): Quat[] {
    const c = f === 0 ? curl.slice(0, 4) : curl.slice(4 + (f - 1) * 3, 7 + (f - 1) * 3);
    const out: Quat[] = [];
    let q = new Q();
    if (f === 0) q = new Q().setFromAxisAngle(this.thumbOut, c[0] * (this.s === 'L' ? 1 : -1));
    const bend = f === 0 ? c.slice(1) : c;
    // 四指先攤平：建模姿勢本來就微彎，量測時已含在關節位置裡
    for (const a of bend) out.push((q = q.clone().multiply(new Q().setFromAxisAngle(this.axis[f], a))));
    return out;
  }

  /** 手指彎了以後的關節位置（手掌不動，建模座標） */
  chain(f: number, curl: Curl): V3[] {
    const j = this.joint[f];
    const t = this.turns(f, curl);
    const out = [j[0].clone()];
    for (let i = 0; i < 3; i++) out.push(out[i].clone().add(j[i + 1].clone().sub(j[i]).applyQuaternion(t[i])));
    return out;
  }

  /**
   * 照物體的形狀握住：由根部往指尖，一節一節彎到表面貼上為止。
   * shape 用建模座標（手掌不動，物體搬到手上）。
   */
  grasp(shape: Shape, limit = [1.45, 1.75, 1.2], press = 0): Curl {
    const curl: Curl = new Array(16).fill(0);
    const gap = (f: number, i: number, c: Curl) => {
      const p = this.chain(f, c);
      let g = Infinity;
      for (let t = 0.12; t <= 1; t += 0.125) g = Math.min(g, shape(p[i].clone().lerp(p[i + 1], t)) - this.radius[f][i]);
      return g;
    };
    for (let f = 1; f < FINGERS; f++)
      for (let i = 0; i < 3; i++) {
        const k = 4 + (f - 1) * 3 + i;
        let best = -0.5;
        // 找第一個碰到的角度：從張開往內掃
        for (let a = -0.5; a <= limit[i]; a += 0.05) {
          curl[k] = a;
          if (gap(f, i, curl) < -press) break;
          best = a;
        }
        curl[k] = best;
      }
    // 拇指：找貼得最近、又不穿進去的組合
    let score = Infinity;
    const best = [0, 0, 0, 0];
    for (let o = -0.9; o <= 0.91; o += 0.15)
      for (let a = -0.6; a <= 0.91; a += 0.15)
        for (let b = -0.2; b <= 1.01; b += 0.2)
          for (let c = -0.1; c <= 1.01; c += 0.22) {
            curl[0] = o; curl[1] = a; curl[2] = b; curl[3] = c;
            const g = [0, 1, 2].map((i) => gap(0, i, curl));
            if (Math.min(...g) < -0.001 - press) continue;
            const k = g[1] * 1.0 + g[2] * 1.6 + 0.0016 * (o * o + a * a + b * b + c * c);
            if (k < score) {
              score = k;
              best.splice(0, 4, o, a, b, c);
            }
          }
    curl.splice(0, 4, ...best);
    return curl;
  }

  /** 指節與物體的距離：給檢查用。負的是穿進去 */
  gaps(shape: Shape, curl: Curl): number[][] {
    return this.joint.map((_, f) => {
      const p = this.chain(f, curl);
      return [0, 1, 2].map((i) => {
        let g = Infinity;
        for (let t = 0.12; t <= 1; t += 0.125) g = Math.min(g, shape(p[i].clone().lerp(p[i + 1], t)) - this.radius[f][i]);
        return g;
      });
    });
  }
}

export const mixCurl = (a: Curl, b: Curl, t: number): Curl => a.map((v, i) => v + (b[i] - v) * t);
