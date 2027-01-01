import * as THREE from 'three';
import { frameTurn, Rig, twoBone } from '../driver/rig';
import { CYCLE } from './bicycle';

const V = THREE.Vector3;
const Q = THREE.Quaternion;
type V3 = THREE.Vector3;

/**
 * 路人與機車騎士的動作（純計算，不需要畫面）：每一格算出全部骨頭的矩陣，寫進一張貼圖，
 * 顯示卡依每個人的進度查表。角色座標：x 往左、y 往上、z 往前，公尺。
 */
export const CLIPS = { walk: 24, umbrella: 24, stand: 16, phone: 16, ride: 1, pillion: 1, fall: 1, cycle: 24 } as const;
export type Clip = keyof typeof CLIPS;
export const ROWS = Object.values(CLIPS).reduce((a, b) => a + b, 0);
/** 每種動作從第幾列開始 */
export const START = Object.fromEntries(Object.keys(CLIPS).map((k, i) => [k, Object.values(CLIPS).slice(0, i).reduce((a, b) => a + b, 0)])) as Record<Clip, number>;

/** 走一個循環（左右各一步）前進幾公尺：身高 1.62 m 的人；其他人依腿長 */
export const strideOf = (joints: readonly number[][], bones: readonly string[]): number => (joints[bones.indexOf('upperleg01.L')][1] - joints[bones.indexOf('foot.L')][1]) * 1.24;

/** 坐在機車上的位置（機車座標，公尺），和 tools/blender/traffic_scooter.py 的造型一致 */
export const SEAT = { hip: new V(0, 0.905, -0.25), grip: new V(0.262, 1.022, 0.285), sole: new V(0.1, 0.342, 0.05), back: new V(0, 0.955, -0.6), peg: new V(0.17, 0.36, -0.28) };

const parentOf = (n: string): string | null => {
  const s = n.slice(-2);
  const up: Record<string, string> = {
    spine04: 'root', spine03: 'spine04', spine01: 'spine03', neck02: 'spine01', head: 'neck02',
    clavicle: 'spine01', upperarm01: 'clavicle', upperarm02: 'upperarm01', lowerarm01: 'upperarm02', lowerarm02: 'lowerarm01', wrist: 'lowerarm02', fingers: 'wrist',
    upperleg01: 'root', upperleg02: 'upperleg01', lowerleg01: 'upperleg02', lowerleg02: 'lowerleg01', foot: 'lowerleg02', 'toe1-1': 'foot',
  };
  const side = /\.[LR]$/.test(n);
  const p = up[side ? n.slice(0, -2) : n];
  return p ? (side && !/^(spine|root)/.test(p) ? p + s : p) : null;
};

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const turnX = (a: number) => new Q().setFromAxisAngle(new V(1, 0, 0), a);
const euler = (x: number, y: number, z: number) => new Q().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));

export class Mover {
  readonly rig: Rig;
  private readonly rest: Record<string, V3> = {};
  /** 站著時手往外多放多少（公尺）：身材較寬的人手才不會插進大腿 */
  spread = 0;

  constructor(private readonly names: readonly string[], joints: readonly number[][]) {
    const space = new THREE.Object3D();
    const bones = names.map((n) => Object.assign(new THREE.Bone(), { name: n }));
    names.forEach((n, i) => {
      const p = parentOf(n);
      const at = new V(...(joints[i] as [number, number, number]));
      this.rest[n] = at.clone();
      const k = p ? names.indexOf(p) : -1;
      (k < 0 ? space : bones[k]).add(bones[i]);
      bones[i].position.copy(k < 0 ? at : at.sub(new V(...(joints[k] as [number, number, number]))));
    });
    this.rig = new Rig(bones, space);
  }

  /** 腿：腳踝在 at，pole 是膝蓋朝哪邊，pitch 是腳尖往下的角度 */
  private leg(s: 'L' | 'R', at: V3, pole: V3, foot: THREE.Quaternion): void {
    const { rig, rest } = this;
    const [h, k, a] = [`upperleg01.${s}`, `lowerleg01.${s}`, `foot.${s}`];
    rig.solve();
    const hip = rig.pos(h).clone();
    const [d0, d1] = [rest[k].clone().sub(rest[h]), rest[a].clone().sub(rest[k])];
    const { mid, end } = twoBone(hip, at, d0.length(), d1.length(), pole);
    const side = new V(1, 0, 0);
    // 膝蓋的軸：大腿、小腿共用，彎的方向才一致
    const u = mid.clone().sub(hip);
    const axis = new V().crossVectors(u, pole).normalize().negate();
    if (axis.x < 0) axis.negate();
    rig.set(h, frameTurn(d0, side, u, axis));
    rig.set(k, frameTurn(d1, side, end.clone().sub(mid), axis));
    rig.set(a, foot);
  }

  /** 手臂：手腕在 at，pole 是手肘朝哪邊；hand 給手掌的方向（手指、手心），沒給就順著前臂 */
  private arm(s: 'L' | 'R', at: V3, pole: V3, hand?: [V3, V3], curl = 0): void {
    const { rig, rest } = this;
    const k = s === 'L' ? 1 : -1;
    const [sh, el, wr] = [`upperarm01.${s}`, `lowerarm01.${s}`, `wrist.${s}`];
    rig.solve();
    const from = rig.pos(sh).clone();
    const [d0, d1] = [rest[el].clone().sub(rest[sh]), rest[wr].clone().sub(rest[el])];
    const { mid, end } = twoBone(from, at, d0.length(), d1.length(), pole);
    const u = mid.clone().sub(from);
    const f = end.clone().sub(mid);
    const hinge = new V().crossVectors(u, pole).negate().normalize();
    const h0 = new V(0, -k, 0);
    rig.set(sh, frameTurn(d0, h0, u, hinge));
    const fore = frameTurn(d1, h0, f, hinge);
    rig.set(el, fore);
    const palm = hand ? frameTurn(new V(k, 0, 0), new V(0, -1, 0), hand[0], hand[1]) : fore;
    if (hand) {
      // 前臂跟著手掌轉一半，手腕才不會擰
      const mix = fore.clone().slerp(palm.clone().multiply(new Q().setFromUnitVectors(f.clone().normalize(), hand[0].clone().normalize()).invert()), 0);
      rig.set(`lowerarm02.${s}`, mix);
    }
    rig.set(wr, palm);
    rig.set(`fingers.${s}`, palm.clone().multiply(new Q().setFromAxisAngle(new V(0, 0, 1), -k * curl)));
  }

  /** 身體：骨盆位置、骨盆與胸口的旋轉、頭 */
  private trunk(at: V3, hip: THREE.Quaternion, chest: THREE.Quaternion, head: THREE.Quaternion): void {
    const { rig } = this;
    rig.origin.copy(at);
    rig.set('root', hip);
    rig.set('spine04', hip.clone().slerp(chest, 0.35));
    rig.set('spine03', hip.clone().slerp(chest, 0.7));
    rig.set('spine01', chest);
    rig.set('neck02', chest.clone().slerp(head, 0.5));
    rig.set('head', head);
  }

  /** 跑步一個循環（左右各一步）前進幾公尺 */
  get runStride(): number {
    return (this.rest['upperleg01.L'].y - this.rest['foot.L'].y) * 2.5;
  }

  get walkStride(): number {
    return (this.rest['upperleg01.L'].y - this.rest['foot.L'].y) * 1.24;
  }

  /** 跑步：腳只有三成多的時間著地，手肘彎著前後擺。只給下車走動的主角用，不進路人的貼圖 */
  private run(t: number, legs: number, arms: number): void {
    const { rest } = this;
    const w = t * Math.PI * 2;
    const DOWN = 0.36;
    const travel = this.runStride;
    this.trunk(new V(Math.sin(w) * 0.01, rest.root.y - legs * 0.05 - Math.cos(w * 2 - 0.9) * legs * 0.035, rest.root.z), euler(0.1, Math.cos(w) * 0.14, 0), euler(0.2, -Math.cos(w) * 0.16, 0), euler(0.08, 0, 0));
    for (const s of ['L', 'R'] as const) {
      const k = s === 'L' ? 1 : -1;
      const p = (t + (s === 'L' ? 0 : 0.5)) % 1;
      const a = rest[`foot.${s}`];
      const at = new V(a.x * 0.6, a.y, 0);
      let pitch: number;
      const reach = (travel * DOWN) / 2;
      if (p <= DOWN) {
        const u = p / DOWN;
        pitch = u < 0.15 ? -0.12 * (1 - u / 0.15) : 0.9 * clamp01((u - 0.35) / 0.65) ** 1.5;
        at.z = a.z + reach * (1 - 2 * u) + 0.02;
        const toe = rest[`toe1-1.${s}`].clone().sub(a);
        const pivot = pitch > 0 ? toe : new V(0, -a.y, -0.05);
        at.add(pivot.clone().sub(pivot.clone().applyQuaternion(turnX(pitch))));
      } else {
        // 腳收到臀部後面，再往前跨
        const u = (p - DOWN) / (1 - DOWN);
        const e = u * u * (3 - 2 * u);
        pitch = 0.9 + Math.sin(Math.PI * Math.min(1, u * 1.5)) * 0.55 - e * 1.02;
        at.z = a.z - reach + e * reach * 2 - Math.sin(Math.PI * Math.min(1, u * 1.6)) * 0.09;
        at.y += 0.09 * (1 - u) + Math.sin(Math.PI * u ** 0.8) * legs * 0.36;
      }
      this.leg(s, at, new V(k * 0.05, 0.1, 1), turnX(pitch));
      const b = -Math.cos(p * Math.PI * 2 - 0.3) * 0.75 - 0.12;
      this.rig.solve();
      const sh = this.rig.pos(`upperarm01.${s}`).clone();
      // 手肘約 90°：上臂擺 b，前臂往前抬
      const up = arms * 0.5;
      const el = new V(sh.x + k * 0.05, sh.y - Math.cos(b) * up, sh.z + Math.sin(b) * up);
      const f = b + 1.45;
      this.arm(s, new V(el.x - k * 0.05, el.y - Math.cos(f) * up * 0.92, el.z + Math.sin(f) * up * 0.92), new V(k * 0.25, -0.5, -1), undefined, 0.9);
    }
  }

  pose(clip: Clip | 'run', t: number): void {
    const { rest } = this;
    const w = t * Math.PI * 2;
    const root = rest.root;
    const legs = rest['upperleg01.L'].y - rest['foot.L'].y;
    const arms = rest['upperarm01.L'].distanceTo(rest['wrist.L']);
    if (clip === 'run') return this.run(t, legs, arms);
    if (clip === 'walk' || clip === 'umbrella') {
      const travel = legs * 1.24;
      const sway = Math.sin(w);
      this.trunk(new V(sway * 0.012, root.y - legs * 0.024 - Math.cos(w * 2 - 0.35) * legs * 0.019, root.z), euler(0.03, Math.cos(w) * 0.1, sway * 0.025), euler(0.02, -Math.cos(w) * 0.09, -sway * 0.02), euler(0.02, 0, 0));
      for (const s of ['L', 'R'] as const) {
        const k = s === 'L' ? 1 : -1;
        const { ankle, pitch } = this.step(s, (t + (s === 'L' ? 0 : 0.5)) % 1, travel);
        this.leg(s, ankle, new V(k * 0.06, 0, 1), turnX(pitch));
        if (clip === 'umbrella' && s === 'L') this.hold();
        else {
          // 手和同一邊的腳反向擺
          const a = -Math.cos((t + (s === 'L' ? 0 : 0.5)) * Math.PI * 2 - 0.25) * 0.36 + 0.04;
          this.rig.solve();
          const sh = this.rig.pos(`upperarm01.${s}`);
          const r = arms * (0.985 - Math.max(0, a) * 0.10);
          this.arm(s, new V(sh.x + k * (0.055 + Math.max(0, -a) * 0.03), sh.y - Math.cos(a) * r, sh.z + Math.sin(a) * r), new V(k * 0.35, 0.05, -1), undefined, 0.12);
        }
      }
      return;
    }
    if (clip === 'stand' || clip === 'phone') {
      const b = Math.sin(w);
      this.trunk(new V(0.022, root.y - legs * 0.012 + b * 0.0015, root.z), euler(0, 0.05, 0.03), euler(0.01 - b * 0.012, 0.02, -0.02), clip === 'phone' ? euler(0.36, 0.06, 0) : euler(0.02, b * 0.12, 0));
      this.leg('L', new V(rest['foot.L'].x + 0.035, rest['foot.L'].y, rest['foot.L'].z - 0.01), new V(0.1, 0, 1), euler(0, 0.14, 0));
      this.leg('R', new V(rest['foot.R'].x - 0.05, rest['foot.R'].y, rest['foot.R'].z + 0.05), new V(-0.2, 0, 1), euler(0, -0.26, 0));
      this.rig.solve();
      for (const s of ['L', 'R'] as const) {
        const k = s === 'L' ? 1 : -1;
        const sh = this.rig.pos(`upperarm01.${s}`);
        if (clip === 'phone' && s === 'R') this.arm(s, new V(sh.x + 0.03, sh.y - arms * 0.44, sh.z + arms * 0.60), new V(-0.35, -1, -0.1), [new V(0.35, 0.62, 0.7).normalize(), new V(0.35, 0.6, -0.72).normalize()], 0.35);
        else this.arm(s, new V(sh.x + k * (0.06 + this.spread), sh.y - arms * (0.985 - this.spread * 0.6), sh.z + 0.02), new V(k * 0.35, 0, -1), undefined, 0.15);
      }
      return;
    }
    if (clip === 'cycle') {
      // 騎公路車：上身前傾、手握煞車握把，兩腳輪流踩（左腳在 t = 0 時在最前面，順著車輪的方向轉）
      const [, y, z] = CYCLE.saddle;
      const rock = Math.sin(w) * 0.025;
      this.trunk(new V(0, y + root.y - rest['upperleg01.L'].y + 0.045, z + 0.045), euler(0.5, 0, rock), euler(1.0, 0, -rock * 0.6), euler(0.3, 0, 0));
      for (const s of ['L', 'R'] as const) {
        const k = s === 'L' ? 1 : -1;
        const a = w + (s === 'L' ? 0 : Math.PI);
        // 踩到底時腳跟略低，往上收時腳跟抬起
        const pitch = 0.22 + Math.sin(a - 0.5) * 0.16;
        const toe = rest[`toe1-1.${s}`].clone().sub(rest[`foot.${s}`]);
        const sole = new V(CYCLE.pedal * k, CYCLE.crank[1] - Math.sin(a) * CYCLE.arm + 0.012, CYCLE.crank[2] + Math.cos(a) * CYCLE.arm);
        // 前腳掌踩在踏板軸上
        const ball = new V(0, -rest[`foot.${s}`].y, toe.z * 0.9).applyQuaternion(turnX(pitch));
        this.leg(s, sole.sub(ball), new V(k * 0.06, 0.4, 1), turnX(pitch));
        const dir = new V(-k * 0.05, 0.1, 1).normalize();
        const palm = new V(-k * 0.25, -1, 0.1).normalize();
        this.arm(s, new V(CYCLE.hood[0] * k, CYCLE.hood[1] + 0.012, CYCLE.hood[2]).addScaledVector(dir, -0.075).addScaledVector(palm, -0.022), new V(k * 0.55, -0.8, -0.2), [dir, palm], 0.9);
      }
      return;
    }
    if (clip === 'fall') {
      this.trunk(new V(0, SEAT.hip.y, SEAT.hip.z), euler(0.2, 0, 0.1), euler(0.5, 0.2, 0.15), euler(0.3, 0.3, 0));
      for (const s of ['L', 'R'] as const) {
        const k = s === 'L' ? 1 : -1;
        this.rig.solve();
        const h = this.rig.pos(`upperleg01.${s}`);
        this.leg(s, new V(h.x + k * 0.22, h.y - legs * (k > 0 ? 0.7 : 0.55), h.z + (k > 0 ? 0.25 : -0.25)), new V(k * 0.5, 0.2, 1), turnX(0.5));
        const sh = this.rig.pos(`upperarm01.${s}`);
        this.arm(s, new V(sh.x + k * arms * 0.7, sh.y + arms * (k > 0 ? 0.3 : -0.2), sh.z + arms * 0.5), new V(k * 0.2, -1, -0.3), undefined, 0.2);
      }
      return;
    }
    // 坐在機車上：腳踩踏板，前座握把手、後座手放腿上
    const front = clip === 'ride';
    const lean = front ? 0.2 : 0.05;
    this.trunk(front ? SEAT.hip : SEAT.back, turnX(front ? -0.05 : -0.12), turnX(lean), turnX(front ? 0.03 : 0));
    for (const s of ['L', 'R'] as const) {
      const k = s === 'L' ? 1 : -1;
      const f = front ? SEAT.sole : SEAT.peg;
      this.leg(s, new V(f.x * k, f.y + rest['foot.L'].y, f.z), new V(k * (front ? 0.3 : 0.75), 0.75, 1), euler(0, k * 0.12, 0));
      this.rig.solve();
      if (front) {
        const dir = new V(-k * 0.12, -0.32, 1).normalize();
        const palm = new V(0, -1, -0.32).normalize();
        this.arm(s, new V(SEAT.grip.x * k, SEAT.grip.y, SEAT.grip.z).addScaledVector(dir, -0.072).addScaledVector(palm, -0.022), new V(k * 0.7, -0.75, -0.3), [dir, palm], 1.35);
      } else {
        const sh = this.rig.pos(`upperarm01.${s}`);
        this.arm(s, new V(k * 0.15, sh.y - arms * 0.66, sh.z + arms * 0.62), new V(k, -0.5, -0.4), [new V(-k * 0.25, -0.35, 1).normalize(), new V(-k * 0.2, -1, -0.3).normalize()], 0.35);
      }
    }
  }

  /** 左手撐傘：傘柄在身體前方 */
  private hold(): void {
    this.rig.solve();
    const c = this.rig.pos('spine01');
    this.arm('L', new V(HANDLE.x + 0.035, c.y - 0.02, c.z + HANDLE.z - 0.055), new V(0.7, -1, 0), [new V(-0.25, 0.05, 1).normalize(), new V(-1, 0, -0.25).normalize()], 1.3);
  }

  /** 一隻腳在循環裡的位置：前 0.6 踩在地上（跟著地面往後退），之後往前跨。踩地時繞腳跟、腳尖滾動 */
  private step(s: 'L' | 'R', p: number, travel: number): { ankle: V3; pitch: number } {
    const a = this.rest[`foot.${s}`];
    const toe = this.rest[`toe1-1.${s}`].clone().sub(a);
    const DOWN = 0.6;
    const place = (q: number) => {
      const pitch = q < 0.1 ? -0.3 * (1 - q / 0.1) : q < 0.34 ? 0 : 0.85 * ((q - 0.34) / (DOWN - 0.34)) ** 1.6;
      const at = new V(a.x * 0.75, a.y, a.z + travel * (DOWN / 2 - q) - 0.01);
      // 腳尖著地、腳跟抬起：繞腳尖轉；剛落地：繞腳跟轉
      const pivot = pitch > 0 ? toe : new V(0, -a.y, -0.05);
      return { ankle: at.add(pivot.clone().sub(pivot.clone().applyQuaternion(turnX(pitch)))), pitch };
    };
    if (p <= DOWN) return place(p);
    const u = (p - DOWN) / (1 - DOWN);
    const [m, n] = [place(DOWN), place(0)];
    const e = u * u * (3 - 2 * u);
    const at = m.ankle.lerp(n.ankle, u * 0.35 + e * 0.65);
    at.y += Math.sin(Math.PI * u) * 0.055;
    return { ankle: at, pitch: THREE.MathUtils.lerp(m.pitch, n.pitch, Math.min(1, u * 1.35)) };
  }

  /** 每根骨頭的矩陣（3 列 × 4），依序寫進 out */
  write(out: Float32Array, at: number): void {
    const m = new THREE.Matrix4();
    const t = new THREE.Matrix4();
    this.rig.solve();
    this.names.forEach((n, i) => {
      const p = this.rig.pos(n);
      m.makeRotationFromQuaternion(this.rig.turn(n)).setPosition(p).multiply(t.makeTranslation(-this.rest[n].x, -this.rest[n].y, -this.rest[n].z));
      const e = m.elements;
      out.set([e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]], at + i * 12);
    });
    this.rig.apply(); // 清掉指定，準備下一格
  }
}

/** 傘柄在胸口前面多遠（公尺，角色座標） */
const HANDLE = new V(0.1, 0, 0.27);

/** 一個人的全部動作：ROWS 列、每列（骨頭數 × 3）個 RGBA */
export function bakeClips(names: readonly string[], joints: readonly number[][]): Float32Array<ArrayBuffer> {
  const mover = new Mover(names, joints);
  const row = names.length * 12;
  const out = new Float32Array(ROWS * row);
  for (const [clip, n] of Object.entries(CLIPS) as [Clip, number][])
    for (let i = 0; i < n; i++) {
      mover.pose(clip, i / n);
      mover.write(out, (START[clip] + i) * row);
    }
  return out;
}
