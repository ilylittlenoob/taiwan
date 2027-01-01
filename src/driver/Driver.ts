import * as THREE from 'three';
import { approach, clamp, damp, lerp, smoothstep } from '../core/math';
import { barShape, HandModel, knobShape, mixCurl, rimShape, type Curl } from './hands';
import { frameTurn, twistOf, twoBone, type Rig } from './rig';
import type { DriverMounts } from './types';

const V = THREE.Vector3;
const Q = THREE.Quaternion;
type V3 = THREE.Vector3;
type Quat = THREE.Quaternion;
const X = new V(1, 0, 0);
const Y = new V(0, 1, 0);
const Z = new V(0, 0, 1);
const rot = (axis: V3, a: number) => new Q().setFromAxisAngle(axis, a);
const vec = (p: readonly [number, number, number]) => new V(...p);

/** 每一幀的駕駛操作與車子狀態。全部由物理決定，人物只是跟著做，不會反過來拖慢操作 */
export interface DriverInput {
  /** 方向盤轉角（弧度，正為順時針＝右轉） */
  wheel: number;
  throttle: number;
  brake: number;
  /** 離合器踏板；沒有踏板的玩家是 null，由換檔與起步推算 */
  clutch: number | null;
  handbrake: boolean;
  gear: number;
  /** 變速箱這次換檔的時間（秒） */
  shiftTime: number;
  /** 車速（公尺／秒）、側向與縱向加速度（公尺／秒平方，右與前為正） */
  speed: number;
  lateral: number;
  accel: number;
}

/** 踏板踩到底的角度、方向盤與各操作桿，給畫面轉動零件 */
export interface Controls {
  clutch: number;
  brake: number;
  throttle: number;
  /** 排檔桿的傾斜（弧度）：左右、前後 */
  lever: { x: number; z: number };
  handbrake: number;
  /** 座椅往前、往上移動多少公尺 */
  seat: number;
  lift: number;
  /** 方向盤調高多少公尺 */
  column: number;
}

/** 踏板踩到底轉幾弧度 */
export const PEDAL = { clutch: 0.27, brake: 0.13, throttle: 0.17 };
/** 踏板軸心相對於踏板面（car.py 的 pedals） */
const PEDAL_PIVOT = new V(0, 0.24, 0.16);
const HANDBRAKE = 0.42;
/** 轉向柱最多調高多少公尺 */
const COLUMN = 0.075;
/** 握著的手跟著轉到幾度就要換手；讓盤滑過手心的上限 */
export const REGRIP = (118 * Math.PI) / 180;
const SLIP = (150 * Math.PI) / 180;
/** 換完檔手停在排檔桿上的時間（連續換檔時不用一直回方向盤） */
const LINGER = 0.7;

type Hold = 'rim' | 'shift' | 'handbrake';
interface HandPose {
  /** 手腕的位置與手的旋轉 */
  wrist: V3;
  turn: Quat;
  curl: Curl;
  /** 手肘要往哪邊凸 */
  pole: V3;
}

class Hand {
  hold: Hold = 'rim';
  /** 握住方向盤的位置：相對於盤面的角度 */
  grip = 0;
  t = 1;
  duration = 0.2;
  /** 移動時離開表面的高度 */
  arc = 0.05;
  from: HandPose | null = null;
  pose!: HandPose;
  readonly curls = {} as Record<Hold | 'open', Curl>;
  short = 0;
  twist = 0;
  /** 手繞著握住的東西轉多少，讓手腕不要折太多 */
  ease = 0;
  constructor(
    readonly model: HandModel,
    readonly s: 'L' | 'R',
    readonly sign: 1 | -1,
    /** 9 點或 3 點鐘 */
    readonly base: number,
  ) {}
  get busy(): boolean {
    return this.t < 1;
  }
}

/** 角色的量測值：由模型的網格算（measure.ts） */
export interface BodySize {
  radius: Record<'L' | 'R', number[][]>;
  /** 手指根部關節到掌心皮膚的距離 */
  palm: number;
}

/**
 * 駕駛的動作：雙手握方向盤與換手、換檔、手煞車、踩踏板、身體隨 G 力傾斜（純計算，測試可在 Node 執行）。
 * 座標：和車子的掛載點相同（y = 0 是地面）。
 */
export class Driver {
  readonly hands: { L: Hand; R: Hand };
  readonly controls: Controls = { clutch: 0, brake: 0, throttle: 0, lever: { x: 0, z: 0 }, handbrake: 0, seat: 0, lift: 0, column: 0 };
  private readonly wheelTurn: Quat;
  /** 方向盤的中心（可調式轉向柱：高的人會調高一點，膝蓋才過得去） */
  readonly wheelAt: V3;
  /** 用哪隻手排檔 */
  readonly shiftHand: 'L' | 'R';
  /** 髖關節的位置（座椅調整後） */
  readonly hip = new V();
  recline = 0;
  /** 座椅調好、坐正時眼睛的位置 */
  readonly eye = new V();
  private readonly leg: { a: number; b: number };
  private wheel = 0;
  private wheelSpeed = 0;
  private gear = 0;
  /** 換檔進行中：排檔桿還要做的事；busy 時離合器踩著 */
  private shifting = 0;
  private linger = 0;
  private lever = { x: 0, z: 0 };
  private roll = 0;
  private pitch = 0;
  private stretch = 0;
  private headYaw = 0;
  private headRoll = 0;
  private time = 0;
  private blink = 0;
  private nextBlink = 2.5;
  /** 右腳在油門（0）還是煞車（1）；左腳在休息踏板（0）還是離合器（1） */
  private foot = 0;
  private left = 0;
  private readonly rest: { heel: V3; ball: V3; D: V3; sole: number };

  constructor(
    readonly rig: Rig,
    readonly car: DriverMounts,
    readonly size: BodySize,
  ) {
    this.controls.column = clamp(0.014 + (rig.tall * rig.scale - 1.75) * 0.17, 0, 0.048);
    this.wheelAt = vec(car.wheel.at).add(new V(0, this.controls.column, 0));
    this.wheelTurn = rot(X, (car.wheel.lean * Math.PI) / 180);
    const lift = ((car.wheel.grip ?? 6) * Math.PI) / 180;
    this.hands = {
      L: new Hand(new HandModel(rig, 'L', size.radius.L), 'L', 1, lift),
      R: new Hand(new HandModel(rig, 'R', size.radius.R), 'R', -1, Math.PI - lift),
    };
    this.shiftHand = (car.shift?.pivot[0] ?? 0) < car.hip[0] ? 'R' : 'L';

    const ankle = rig.restAt('footL');
    const toe = rig.restAt('toe1-1L');
    const k = rig.scale;
    const heel = new V(ankle.x, 0, ankle.z - 0.05 * k);
    const ball = new V(ankle.x, 0, toe.z - 0.012 * k);
    this.rest = { heel, ball, D: ball.clone().sub(heel).normalize(), sole: ball.z - heel.z };
    this.leg = {
      a: rig.restAt('upperleg01L').distanceTo(rig.restAt('lowerleg01L')),
      b: rig.restAt('lowerleg01L').distanceTo(ankle),
    };
    this.sit();
    this.grips();
    this.reachTop();
    // 膝蓋張開還是碰到方向盤（底盤低、踏板相對高的車）：把轉向柱再調高
    while (this.spreadKnees() > 0.005 && this.controls.column < COLUMN) {
      this.controls.column += 0.006;
      this.wheelAt.y += 0.006;
    }
    this.eye.copy(rig.pos('eyeL')).add(rig.pos('eyeR')).multiplyScalar(0.5);
  }

  /** 調座椅：離合器（或煞車）踩到底時膝蓋還微彎；頭頂快碰到車頂就把椅背放低。高的人把座墊降低、矮的人升高 */
  private sit(): void {
    const { car, rig } = this;
    this.controls.lift = clamp((1 - rig.scale) * 0.26, -0.03, 0.03);
    const seatY = car.hip[1] + this.controls.lift;
    const far = car.pedals.clutch ? 'clutch' : 'brake';
    const side = car.pedals.clutch ? 1 : -1;
    const hipX = rig.restAt('upperleg01L').x;
    let lo = car.slide[0];
    let hi = car.slide[1];
    const reach = (slide: number) => {
      const hip = new V(car.hip[0] + side * hipX, seatY, car.hip[2] + slide);
      return hip.distanceTo(this.ankle(this.pedalAt(far, 1), 0).at) / (this.leg.a + this.leg.b);
    };
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (reach(mid) > 0.955) lo = mid;
      else hi = mid;
    }
    this.controls.seat = hi;
    this.hip.set(car.hip[0], seatY, car.hip[2] + hi);
    const trunk = rig.tall * rig.scale - rig.restAt('upperleg01L').y;
    this.recline = (car.recline * Math.PI) / 180;
    while (this.hip.y + trunk * Math.cos(this.recline * 0.8) > car.roof - 0.015 && this.recline < (car.recline + 7) * 0.01745) this.recline += 0.01;
  }

  /** 再往前調到手搆得到方向盤的頂端：真人調座椅的標準做法（手腕放得到盤的最上緣） */
  private reachTop(): void {
    const { car, controls } = this;
    const { L, R } = this.hands;
    for (;;) {
      L.grip = Math.PI / 2;
      R.grip = Math.PI / 2;
      for (let i = 0; i < 8; i++) this.solve();
      if (Math.max(L.short, R.short) < 0.03 + Math.max(0, this.rig.scale - 1) * 0.35 || controls.seat + 0.01 > car.slide[1]) break;
      controls.seat += 0.01;
      this.hip.z += 0.01;
    }
    // 座椅已經推到最前面還是太遠（個子矮、手臂短）：把椅背扶正，排檔桿最遠的檔位也要搆得到
    const gates = Object.values(car.shift?.kind === 'manual' ? car.shift.gate : {});
    const s = this.shiftHand;
    const arm = this.rig.restAt(`upperarm01${s}`).distanceTo(this.rig.restAt(`wrist${s}`)) - 0.01 * this.rig.scale;
    const far = () => Math.max(0, ...gates.map((g) => this.knobAt(g).distanceTo(this.rig.pos(`upperarm01${s}`)) - arm));
    for (let i = 0; i < 21 && (Math.max(L.short, R.short) > 0.02 || far() > 0); i++) {
      this.recline -= 0.0175;
      for (let k = 0; k < 8; k++) this.solve();
    }
    L.grip = L.base;
    R.grip = R.base;
    for (let i = 0; i < 12; i++) this.solve();
  }

  /** 膝蓋往外張多少（左右各一）：張到大腿不碰方向盤下緣為止 */
  private readonly splay = { L: 0.16, R: 0.22 };

  private spreadKnees(): number {
    Object.assign(this.splay, { L: 0.16, R: 0.22 });
    const { rig, car } = this;
    const { r, tube } = car.wheel;
    const seg = new THREE.Line3();
    const rim = Array.from({ length: 40 }, (_, i) => new V(Math.cos((i / 40) * 6.2832) * r, Math.sin((i / 40) * 6.2832) * r, 0).applyQuaternion(this.wheelTurn).add(this.wheelAt));
    // 腳在另一個踏板上時也不能碰到，取比較差的那個
    const hit = (s: 'L' | 'R') => Math.max(...[0, 1].map((k) => {
      this.foot = this.left = k;
      this.solve();
      const [hip, knee, foot] = [rig.pos('upperleg01' + s), rig.pos('lowerleg01' + s), rig.pos('foot' + s)];
      // 大腿與小腿都要看：座椅低的車，小腿會先碰到盤的下緣
      return Math.max(...([[hip, knee, 0.078, 0.058], [knee, foot, 0.058, 0.044]] as const).flatMap(([a, b, wide, narrow]) => {
        seg.set(a, b);
        return rim.map((p) => {
          const t = seg.closestPointToPointParameter(p, true);
          return (wide + (narrow - wide) * t) * rig.scale + tube - seg.at(t, new V()).distanceTo(p);
        });
      }));
    }));
    for (const s of ['L', 'R'] as const)
      for (let i = 0; i < 24 && hit(s) > 0; i++) this.splay[s] += 0.05;
    const left = Math.max(hit('L'), hit('R'));
    this.foot = this.left = 0;
    this.solve();
    return left;
  }

  /** 踏板面的中心，k 是踩下的程度 */
  pedalAt(name: 'clutch' | 'brake' | 'throttle', k: number): V3 {
    const p = vec(this.car.pedals[name] ?? this.car.pedals.brake);
    return p.sub(PEDAL_PIVOT.clone().add(p)).applyAxisAngle(X, -PEDAL[name] * k).add(vec(this.car.pedals[name] ?? this.car.pedals.brake)).add(PEDAL_PIVOT);
  }

  /** 腳掌貼著 pad、腳跟靠在地板上時腳踝的位置與腳的旋轉；lift 是離開踏板的距離 */
  private ankle(pad: V3, lift: number): { at: V3; turn: Quat } {
    const { rest, car } = this;
    const pitch = Math.asin(clamp((pad.y - 0.008 - car.floor) / rest.sole, 0.05, 0.85));
    const turn = rot(X, -pitch);
    const n = new V(0, Math.cos(pitch), -Math.sin(pitch));
    const at = this.rig.restAt('footL').clone().sub(rest.ball);
    at.x = 0;
    return { at: at.applyQuaternion(turn).add(pad).addScaledVector(n, 0.005 + lift), turn };
  }

  // ── 手 ──────────────────────────────────────────

  private readonly gripAt = {} as Record<'L' | 'R', Record<Hold, V3>>;

  /** 各種握法的手指彎曲：方向盤、排檔桿頭、手煞車 */
  private grips(): void {
    const { car } = this;
    for (const h of [this.hands.L, this.hands.R]) {
      const { palm } = h.model;
      const at = (r: number, up: number) => palm.knuckle.clone().addScaledVector(palm.N, r + this.size.palm).addScaledVector(palm.D, up);
      const pads = (this.gripAt[h.s] = {
        rim: at(car.wheel.tube, -0.006 * this.rig.scale),
        shift: at((car.shift?.r ?? 0.023) - 0.004, 0.008 * this.rig.scale).addScaledVector(palm.A, 0.01 * this.rig.scale),
        handbrake: at(car.handbrake?.r ?? 0.015, 0),
      });
      // 物體的表面換到手的座標（建模姿勢，手掌不動）
      const local = (hold: Hold, shape: (p: V3) => number, frame: Quat) => {
        const inv = this.handTurn(h, hold, h.base).invert();
        const back = inv.clone().invert();
        const f = frame.clone().invert();
        return (p: V3) => shape(p.clone().sub(pads[hold]).applyQuaternion(back).applyQuaternion(f));
      };
      const rimC = new V(Math.cos(h.base) * car.wheel.r, Math.sin(h.base) * car.wheel.r, 0);
      const rim = rimShape(car.wheel.r, car.wheel.tube);
      h.curls.rim = h.model.grasp(local('rim', (p) => rim(p.clone().add(rimC)), this.wheelTurn));
      h.curls.open = h.curls.rim.map((v, i) => (i < 4 ? v * 0.6 : v * 0.42));
      if (car.shift) h.curls.shift = h.model.grasp(local('shift', knobShape(car.shift.r), new Q()), [1.25, 1.5, 1.0]);
      if (car.handbrake) {
        const d = vec(car.handbrake.tip).sub(vec(car.handbrake.pivot)).normalize();
        h.curls.handbrake = h.model.grasp(local('handbrake', barShape(d, car.handbrake.r, 0.09), new Q()));
      }
    }
  }

  /** 檢查用：握住某樣東西時每個指節離表面多遠 */
  gaps(s: 'L' | 'R', hold: Hold): number[][] {
    const h = this.hands[s];
    const { car } = this;
    const back = this.handTurn(h, hold, h.base);
    const f = (hold === 'rim' ? this.wheelTurn : new Q()).clone().invert();
    const rimC = new V(Math.cos(h.base) * car.wheel.r, Math.sin(h.base) * car.wheel.r, 0);
    const rim = rimShape(car.wheel.r, car.wheel.tube);
    const hb = car.handbrake;
    const shape = hold === 'rim' ? (p: V3) => rim(p.add(rimC)) : hold === 'shift' ? knobShape(car.shift!.r) : barShape(vec(hb!.tip).sub(vec(hb!.pivot)).normalize(), hb!.r, 0.09);
    return h.model.gaps((p) => shape(p.clone().sub(this.gripAt[s][hold]).applyQuaternion(back).applyQuaternion(f)), h.curls[hold]);
  }

  /** 手在某個握點的方向（相對於建模姿勢的旋轉）。angle 是方向盤上的位置 */
  private handTurn(h: Hand, hold: Hold, angle: number): Quat {
    const { palm } = h.model;
    if (hold === 'rim') {
      const out = new V(Math.cos(angle), Math.sin(angle), 0);
      const up = new V(-Math.sin(angle), Math.cos(angle), 0).multiplyScalar(h.sign);
      // 掌心貼著盤的外側、指尖往前繞過去；手略微斜握，手腕才不會折
      const D = new V(0, 0, 1).multiplyScalar(0.9).addScaledVector(out, -0.42).addScaledVector(up, 0.12).normalize();
      return frameTurn(palm.D, palm.A, D.applyQuaternion(this.wheelTurn), up.applyQuaternion(this.wheelTurn));
    }
    if (hold === 'shift') return frameTurn(palm.D, palm.A, new V(h.sign * -0.22, -0.55, 0.8).normalize(), new V(-h.sign, -0.22, 0));
    const hb = this.car.handbrake!;
    const d = vec(hb.tip).sub(vec(hb.pivot)).normalize().applyAxisAngle(X, 0);
    return frameTurn(palm.D, palm.A, new V(h.sign * 0.86, -0.42, 0.28).lerp(new V(h.sign * 0.3, -0.1, 0.95), smoothstep(0.55, 0.85, d.y)).normalize(), d);
  }

  /** 排檔桿頭目前的位置 */
  knobAt(gate?: readonly [number, number]): V3 {
    if (gate) {
      const now = this.lever;
      this.lever = { x: gate[0], z: gate[1] };
      const p = this.knobAt();
      this.lever = now;
      this.leverTurn();
      return p;
    }
    const s = this.car.shift!;
    const p = vec(s.pivot);
    return vec(s.knob).sub(p).applyQuaternion(this.leverTurn()).add(p);
  }

  leverTurn(): Quat {
    const s = this.car.shift!;
    const len = s.knob[1] - s.pivot[1];
    this.controls.lever.x = (this.lever.x * s.throw[0]) / len;
    this.controls.lever.z = (this.lever.z * s.throw[1]) / len;
    return new Q().setFromEuler(new THREE.Euler(this.controls.lever.z, 0, this.controls.lever.x));
  }

  /** 手現在該在哪裡（不含移動中的過渡） */
  private target(h: Hand): HandPose {
    const { car } = this;
    let at: V3;
    let turn: Quat;
    let pole = new V(h.sign * 0.55, -1, -0.25);
    if (h.hold === 'rim') {
      const a = h.grip + this.wheel;
      at = new V(Math.cos(a) * car.wheel.r, Math.sin(a) * car.wheel.r, 0).applyQuaternion(this.wheelTurn).add(this.wheelAt);
      const o = a - h.base;
      // 手離原位越遠，手腕只跟一部分，盤在手心裡稍微轉，手臂才不會扭起來
      const follow = o * (1 - 0.42 * smoothstep(0.3, 1.8, Math.abs(o)));
      turn = this.handTurn(h, 'rim', h.base + follow);
      // 手越過中線到另一側時手肘抬高，讓兩隻手臂一上一下錯開
      const cross = smoothstep(0.05, 0.14, -h.sign * (at.x - this.wheelAt.x));
      pole = pole.add(new V(h.sign * 0.7, 0.55, -0.1).multiplyScalar(cross * (at.y > this.wheelAt.y ? 1 : 0.2)));
    } else if (h.hold === 'shift') {
      at = this.knobAt();
      turn = this.leverTurn().slerp(new Q(), 0.5).multiply(this.handTurn(h, 'shift', 0));
      pole.set(h.sign * 0.5, -0.8, -0.7);
    } else {
      const hb = car.handbrake!;
      const p = vec(hb.pivot);
      const up = rot(X, -this.controls.handbrake * HANDBRAKE);
      at = vec(hb.grip).sub(p).applyQuaternion(up).add(p);
      turn = up.multiply(this.handTurn(h, 'handbrake', 0));
      pole.set(h.sign * 0.7, -0.5, -0.7);
    }
    // 繞著握把轉到手腕最順的角度（方向盤是圓管，手本來就能這樣轉）
    const palm = h.model.palm;
    const axis = palm.A.clone().applyQuaternion(turn);
    const D = palm.D.clone().applyQuaternion(turn);
    const elbow = this.rig.pos('lowerarm01' + h.s);
    const F = at.clone().sub(elbow).addScaledVector(D, -0.09 * this.rig.scale);
    F.addScaledVector(axis, -F.dot(axis)).normalize();
    D.addScaledVector(axis, -D.dot(axis)).normalize();
    const off = Math.atan2(new V().crossVectors(D, F).dot(axis), D.dot(F));
    const room = h.hold === 'shift' ? 0.16 : 0.95;
    h.ease = lerp(h.ease, clamp(off * 0.8, -room, room), 0.3);
    turn.premultiply(rot(axis, h.ease));
    const wrist = palm.wrist.clone().sub(this.gripAt[h.s][h.hold]).applyQuaternion(turn).add(at);
    return { wrist, turn, curl: h.curls[h.hold], pole: pole.normalize() };
  }

  private move(h: Hand, hold: Hold, duration: number, arc = 0.05): void {
    h.from = { ...h.pose, wrist: h.pose.wrist.clone(), turn: h.pose.turn.clone() };
    Object.assign(h, { hold, duration, t: 0, arc });
  }

  /** 兩手在方向盤上：跟著轉、換手、回正時讓盤滑過手心 */
  private steering(dt: number, inp: DriverInput): void {
    const last = this.wheel;
    this.wheel = inp.wheel;
    const d = this.wheel - last;
    this.wheelSpeed = damp(this.wheelSpeed, dt > 0 ? d / dt : 0, 18, dt);
    const quick = smoothstep(3, 14, Math.abs(this.wheelSpeed));
    const { L, R } = this.hands;
    const homing = Math.abs(this.wheel) < Math.abs(last) && this.wheel * last > 0;
    for (const h of [L, R]) {
      if (h.hold !== 'rim') continue;
      const other = h === L ? R : L;
      const o = h.grip + this.wheel - h.base;
      if (homing && Math.abs(o) > 0.02) {
        // 回正：手放鬆留在原處，盤自己轉回去；手慢慢回到 9 點與 3 點
        const slip = clamp(-o, -Math.abs(d) - dt * 1.2, Math.abs(d) + dt * 1.2);
        h.grip += Math.sign(d) === Math.sign(o) || Math.abs(o) > 0.6 ? slip : slip * 0.4;
        continue;
      }
      const dir = Math.sign(o);
      // 往下走的那隻手（右轉時是右手）先放，越過另一隻手的上方去抓
      const under = dir * h.sign < 0;
      if (Math.abs(o) > (under ? REGRIP - 0.06 : REGRIP + 0.12) && !h.busy && other.hold === 'rim' && !other.busy) {
        const to = under ? -dir * 1.62 : -dir * 0.3;
        this.move(h, 'rim', lerp(0.26, 0.13, quick), under ? 0.085 : 0.06);
        h.grip = h.base + to - this.wheel;
      }
      const now = h.grip + this.wheel - h.base;
      if (Math.abs(now) > SLIP) h.grip -= now - Math.sign(now) * SLIP; // 來不及換手就讓盤滑過去
    }
  }

  /** 換檔與手煞車 */
  private reach(dt: number, inp: DriverInput): void {
    const { car, controls } = this;
    const h = this.hands[this.shiftHand];
    const T = Math.max(inp.shiftTime, 0.12);
    const manual = car.shift?.kind === 'manual';
    if (inp.gear !== this.gear) {
      const auto = car.shift?.kind === 'auto' && Math.sign(inp.gear) !== Math.sign(this.gear);
      this.gear = inp.gear;
      if (manual || auto) this.shifting = 1;
    }
    const gate = car.shift?.gate[this.gear] ?? [0, 0];
    const inGear = this.lever.x === gate[0] && this.lever.z === gate[1];
    if (inp.handbrake && car.handbrake) {
      if (h.hold !== 'handbrake') this.move(h, 'handbrake', 0.17, 0.05);
      this.linger = 0.25;
    } else if (this.shifting > 0) {
      if (h.hold !== 'shift') this.move(h, 'shift', clamp(T * 0.7, 0.13, 0.24), 0.045);
      this.linger = LINGER;
      if (h.hold === 'shift' && h.t > 0.88 && (!car.pedals.clutch || controls.clutch > 0.85)) {
        // 退出目前的檔位 → 在空檔橫移 → 推進下一檔
        const step = (dt / T) * 6.5;
        const l = this.lever;
        if (l.x !== gate[0] && l.z !== 0) l.z = approach(l.z, 0, step);
        else if (l.x !== gate[0]) l.x = approach(l.x, gate[0], step);
        else l.z = approach(l.z, gate[1], step);
      }
      if (inGear) this.shifting = 0;
    } else if (h.hold !== 'rim') {
      this.linger -= dt;
      // 方向盤打得多時早點回來幫忙
      if (this.linger <= 0 || (Math.abs(this.wheel) > 1.3 && this.linger < LINGER - 0.15)) {
        const other = this.hands[h.s === 'L' ? 'R' : 'L'];
        const o = other.grip + this.wheel - other.base;
        this.move(h, 'rim', 0.26, 0.045);
        // 另一隻手佔住的位置要讓開
        h.grip = h.base - this.wheel + (Math.abs(o) > 1.8 ? -Math.sign(o) * 0.35 : 0);
      }
    }
    const pulling = h.hold === 'handbrake' && h.t > 0.85 && inp.handbrake;
    controls.handbrake = approach(controls.handbrake, pulling ? 1 : 0, dt / 0.12);
  }

  /** 踏板與雙腳要去的地方 */
  private pedals(dt: number, inp: DriverInput): void {
    const { controls, car } = this;
    const stopped = Math.abs(inp.speed) < 1.5 && this.gear !== 0 && inp.throttle < 0.05;
    const auto = car.shift?.kind === 'manual' && (this.shifting > 0 || stopped) ? 1 : 0;
    const press = Math.max(inp.clutch ?? 0, auto);
    this.left = approach(this.left, car.pedals.clutch && press > 0.02 ? 1 : this.left > 0 && controls.clutch > 0.05 ? 1 : 0, dt / 0.06);
    controls.clutch = approach(controls.clutch, this.left > 0.75 ? press : 0, dt / (press > controls.clutch ? 0.05 : 0.16));
    // 煞車優先；踩著煞車時右腳離開油門
    const want = inp.brake > 0.02 || stopped ? 1 : inp.throttle > 0.02 ? 0 : this.foot > 0.5 ? 1 : 0;
    this.foot = approach(this.foot, want, dt / 0.13);
    controls.brake = damp(controls.brake, this.foot > 0.8 ? Math.max(inp.brake, stopped ? 0.35 : 0) : 0, 30, dt);
    controls.throttle = damp(controls.throttle, this.foot < 0.2 ? inp.throttle : 0, 30, dt);
  }

  update(dt: number, inp: DriverInput): void {
    this.time += dt;
    this.steering(dt, inp);
    this.reach(dt, inp);
    this.pedals(dt, inp);
    for (const h of [this.hands.L, this.hands.R]) h.t = Math.min(1, h.t + dt / h.duration);

    this.roll = damp(this.roll, clamp(inp.lateral * 0.0085, -0.09, 0.09), 5, dt);
    // 手搆不到時上身離開椅背往前
    this.stretch = damp(this.stretch, clamp(Math.max(this.hands.L.short, this.hands.R.short) * 6 + this.stretch * 0.9, 0, 0.42), 22, dt);
    this.pitch = damp(this.pitch, clamp(-inp.accel * 0.006, -0.03, 0.06), 5, dt);
    // 看向彎內；頭比身體直，抵抗側傾
    const corner = clamp(this.wheel * 0.16, -0.42, 0.42) * smoothstep(1, 6, Math.abs(inp.speed));
    this.headYaw = damp(this.headYaw, corner, 4.5, dt);
    this.headRoll = damp(this.headRoll, -this.roll * 0.7, 6, dt);
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) {
      this.blink = 1;
      // 間隔由時間推算，不用亂數，每次播放都一樣
      this.nextBlink = 2.2 + 2.6 * (0.5 + 0.5 * Math.sin(this.time * 7.3));
    }
    this.blink = Math.max(0, this.blink - dt / 0.17);
    this.solve();
  }

  // ── 全身 ────────────────────────────────────────

  private solve(): void {
    const { rig } = this;
    // 身體往彎外倒（右轉時離心力往左）
    const sway = rot(Z, -this.roll);
    const lean = this.recline;
    const breath = Math.sin((this.time * Math.PI * 2) / 3.9);
    const back = (k: number, extra = 0) => rot(X, -lean * k + (this.pitch + this.stretch) * extra);
    const pelvis = back(1.1);
    rig.set('root', pelvis);
    const mid = rig.restAt('upperleg01L').clone().add(rig.restAt('upperleg01R')).multiplyScalar(0.5);
    rig.origin.copy(this.hip).add(rig.restAt('root').clone().sub(mid).applyQuaternion(pelvis));
    ([['spine05', 1.12, 0.1, 0.1], ['spine04', 1.08, 0.3, 0.3], ['spine03', 1, 0.5, 0.5], ['spine02', 0.82, 0.8, 0.75], ['spine01', 0.6, 1, 1]] as const).forEach(([n, k, p, r]) =>
      rig.set(n, new Q().slerp(sway, r).multiply(back(k, p)).multiply(rot(X, n === 'spine01' ? -breath * 0.007 : 0))),
    );
    const head = (yaw: number, k: number) => new Q().slerp(sway, k).multiply(rot(Y, -this.headYaw * yaw)).multiply(rot(Z, -this.headRoll * yaw)).multiply(rot(X, -lean * 0.45 * (1 - yaw) + 0.05 * yaw));
    rig.set('neck01', head(0.15, 0.9));
    rig.set('neck02', head(0.35, 0.8));
    rig.set('neck03', head(0.6, 0.7));
    rig.set('head', head(1, 0.45));
    const gaze = head(1, 0.45).multiply(rot(Y, -this.headYaw * 0.35));
    for (const s of ['L', 'R']) {
      rig.set('eye' + s, gaze);
    }
    rig.solve();
    this.legs();
    this.arms(breath);
    rig.solve();
  }

  private legs(): void {
    const { rig, car, controls, leg } = this;
    const right = this.pedalAt('throttle', controls.throttle);
    const brake = this.pedalAt('brake', controls.brake);
    const f = smoothstep(0, 1, this.foot);
    const l = smoothstep(0, 1, this.left);
    const rest = vec(car.footrest);
    const clutch = car.pedals.clutch ? this.pedalAt('clutch', controls.clutch) : rest;
    // 油門踏板小，腳掌偏內側踩；換踏板時腳先往後收
    const goals = { R: right.lerp(brake, f), L: rest.lerp(clutch, l) };
    const lift = { R: Math.sin(f * Math.PI) * 0.035, L: Math.sin(l * Math.PI) * 0.03 };
    for (const s of ['L', 'R'] as const) {
      const sign = s === 'L' ? 1 : -1;
      const foot = this.ankle(goals[s], lift[s]);
      const hip = rig.pos('upperleg01' + s);
      const knee0 = rig.restAt('lowerleg01' + s);
      const k = twoBone(hip, foot.at, leg.a, leg.b, new V(sign * this.splay[s], 1, 0.25));
      this.kneeBend[s] = Math.PI - k.mid.clone().sub(hip).angleTo(foot.at.clone().sub(k.mid));
      const up0 = knee0.clone().sub(rig.restAt('upperleg01' + s));
      const lo0 = rig.restAt('foot' + s).clone().sub(knee0);
      const up1 = k.mid.clone().sub(hip);
      const lo1 = foot.at.clone().sub(k.mid);
      const hinge = new V().crossVectors(lo1, up1).normalize();
      const thigh = frameTurn(up0, X, up1, hinge);
      this.spread(['upperleg01' + s, 'upperleg02' + s], thigh, up1, rig.turn('pelvis' + s), 0.45);
      const shin = frameTurn(lo0, X, lo1, hinge);
      rig.set('lowerleg01' + s, shin);
      rig.set('lowerleg02' + s, shin);
      rig.set('foot' + s, foot.turn);
    }
  }

  readonly kneeBend = { L: 0, R: 0 };

  /** 靠近根部的那一節只分到一部分扭轉，皮膚才不會擰在一起 */
  private spread(names: [string, string], full: Quat, axis: V3, parent: Quat, share: number): void {
    const d = axis.clone().normalize();
    const t = twistOf(full.clone().multiply(parent.clone().invert()), d);
    this.rig.set(names[0], rot(d, -t * (1 - share)).multiply(full));
    this.rig.set(names[1], full);
  }

  private arms(breath: number): void {
    const { rig } = this;
    for (const h of [this.hands.L, this.hands.R]) {
      const goal = this.target(h);
      const k = smoothstep(0, 1, h.t);
      let pose = goal;
      if (h.from && h.t < 1) {
        const w = h.from.wrist.clone().lerp(goal.wrist, k);
        const off = Math.sin(k * Math.PI) * h.arc;
        w.add(new V(0, 0.35, -0.94).multiplyScalar(off));
        const open = Math.min(smoothstep(0, 0.25, h.t), 1 - smoothstep(0.7, 1, h.t));
        pose = { wrist: w, turn: h.from.turn.clone().slerp(goal.turn, k), curl: mixCurl(mixCurl(h.from.curl, goal.curl, k), h.curls.open, open), pole: h.from.pole.clone().lerp(goal.pole, k).normalize() };
      }
      h.pose = pose;
      const s = h.s;
      const names = { clav: 'clavicle' + s, sh: 'shoulder01' + s, u: 'upperarm01' + s, f: 'lowerarm01' + s };
      const chest = rig.turn('spine01');
      const a0 = rig.restAt(names.f).clone().sub(rig.restAt(names.u));
      const b0 = rig.restAt('wrist' + s).clone().sub(rig.restAt(names.f));
      const [a, b] = [a0.length(), b0.length()];
      const clavAt = rig.pos(names.clav);
      const uRest = rig.restAt(names.u).clone().sub(rig.restAt(names.clav));
      // 搆遠的時候肩胛往前送
      const plain = uRest.clone().applyQuaternion(chest).add(clavAt);
      const need = smoothstep(0.88, 1.06, plain.distanceTo(pose.wrist) / (a + b));
      const to = pose.wrist.clone().sub(clavAt).normalize();
      const arm = uRest.clone().applyQuaternion(chest).normalize();
      const axis = new V().crossVectors(arm, to).normalize();
      const clav = rot(axis, Math.min(arm.angleTo(to), 0.05 + need * 0.36)).multiply(rot(Z, h.sign * breath * 0.006)).multiply(chest);
      rig.set(names.clav, clav);
      rig.set(names.sh, clav);
      const root = uRest.clone().applyQuaternion(clav).add(clavAt);
      const ik = twoBone(root, pose.wrist, a, b, pose.pole);
      h.short = ik.short;
      const u1 = ik.mid.clone().sub(root);
      const f1 = ik.end.clone().sub(ik.mid);
      // 上臂與前臂繞著手肘的轉軸轉：建模姿勢本來就微彎，兩邊的轉軸都由彎曲平面決定
      const h0 = new V().crossVectors(a0, b0);
      const h1 = new V().crossVectors(u1, f1);
      const upper = frameTurn(a0, h0, u1, h1);
      this.spread([names.u, 'upperarm02' + s], upper, u1, clav, 0.4);
      const fore = frameTurn(b0, h0, f1, h1);
      const d = f1.clone().normalize();
      const t = twistOf(pose.turn.clone().multiply(fore.clone().invert()), d);
      h.twist = t;
      rig.set(names.f, rot(d, t * 0.16).multiply(fore));
      rig.set('lowerarm02' + s, rot(d, t * 0.66).multiply(fore));
      rig.set('wrist' + s, pose.turn);
      h.model.bones.forEach((bones, f) => h.model.turns(f, pose.curl).forEach((q, i) => rig.set(bones[i], pose.turn.clone().multiply(q))));
    }
  }

  /** 手腕折了多少（弧度），檢查用 */
  bend(s: 'L' | 'R'): number {
    const { rig } = this;
    const p = this.hands[s].model.palm;
    const f = rig.pos('wrist' + s).clone().sub(rig.pos('lowerarm01' + s));
    return f.angleTo(p.D.clone().applyQuaternion(this.hands[s].pose.turn));
  }

  /** 眼睛現在的位置（身體傾斜、前傾時跟著動） */
  get eyeNow(): THREE.Vector3 {
    return this.rig.pos('eyeL').clone().add(this.rig.pos('eyeR')).multiplyScalar(0.5);
  }

  /** 眼睛閉上多少（0～1），畫面用混合形狀做出來 */
  get lid(): number {
    return Math.sin(Math.min(1, this.blink) * Math.PI);
  }

  get wheelShown(): number {
    return this.wheel;
  }

  /** 現在在做什麼（檢視模式顯示） */
  get state(): string {
    const h = this.hands[this.shiftHand];
    return h.hold === 'shift' ? (this.shifting ? '換檔' : '手停在排檔桿') : h.hold === 'handbrake' ? '手煞車' : this.hands.L.busy || this.hands.R.busy ? '換手' : '握方向盤';
  }
}

/** 拉起手煞車桿的角度（弧度） */
export const HANDBRAKE_PULL = HANDBRAKE;
export type { Hold };
