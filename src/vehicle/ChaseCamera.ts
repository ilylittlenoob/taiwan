import { PerspectiveCamera, Vector3, type Quaternion } from 'three';
import { clamp, damp, smoothstep } from '../core/math';
import type { LookSettings } from '../input/bindings';
import type { LookInput } from '../input/InputManager';
import { leaveCar, LOOK, wrap } from './lookMath';

interface View {
  distance: number;
  height: number;
  lookHeight: number;
  fov: number;
  /** 固定在車上（引擎蓋視角） */
  attached?: boolean;
  /** 駕駛座視角 */
  inside?: boolean;
}

const VIEWS: View[] = [
  { distance: 5.3, height: 1.55, lookHeight: 0.75, fov: 56 },
  { distance: 8, height: 2.7, lookHeight: 0.7, fov: 54 },
  { distance: 0, height: 0.72, lookHeight: 0.75, fov: 66, attached: true },
  { distance: 0, height: 0, lookHeight: 0, fov: 72, attached: true, inside: true },
];

/** 每幀交給鏡頭的視角操作與環境 */
export interface CameraContext {
  input: LookInput;
  settings: LookSettings;
  /** 甩尾程度 0~1 */
  sliding: number;
  /** 從車子到鏡頭的路上，前面多少比例沒有東西擋住（0~1） */
  clear(from: Vector3, to: Vector3): number;
}

/** 追尾鏡頭：方向延遲跟隨，讓車子在畫面中有重量感。 */
export class ChaseCamera {
  readonly camera = new PerspectiveCamera(58, 1, 0.12, 16000);
  /** 駕駛的眼睛位置（車身座標） */
  readonly eye = new Vector3(0.36, 0.5, 0);
  /** 引擎蓋視角的鏡頭位置（車身座標）：前方與看後方，依每台車的外型（buildCar.ts 的 hoodPosition） */
  readonly hood = { front: new Vector3(0, 0.72, 0.3), back: new Vector3(0, 0.84, -1.3) };
  private view = 0;
  private readonly sway = new Vector3();
  private yaw = 0;
  private lastYaw = 0;
  private look = 0;
  private height = 0;
  private pull = 0;
  private lastSpeed = 0;
  private shake = 0;
  private time = 0;

  /** 右類比轉出的角度：目標與緩動後的現況。x 往右、y 往上（弧度） */
  private readonly aim = { x: 0, y: 0 };
  private readonly turn = { x: 0, y: 0 };
  private idle = 0;
  private back = false;
  /** 被擋住時多抬高的仰角，以及縮短的距離 */
  private lift = 0;
  private short = 0;

  /** 目前是不是車內視角 */
  get cockpit(): boolean {
    return !!VIEWS[this.view].inside;
  }

  next(): void {
    this.view = (this.view + 1) % VIEWS.length;
    this.center();
  }

  /** 視角立刻回到正前方 */
  private center(): void {
    this.aim.x = this.aim.y = this.turn.x = this.turn.y = 0;
    this.lift = this.short = 0;
  }

  /** 撞擊時晃動，0~1 */
  addShake(amount: number): void {
    this.shake = Math.max(this.shake, amount);
  }

  /** 浮動原點換座標時整個鏡頭跟著平移，不重設跟隨的延遲 */
  shift(dx: number, dy: number, dz: number): void {
    this.camera.position.x += dx;
    this.camera.position.y += dy;
    this.camera.position.z += dz;
    this.height += dy;
  }

  snap(pos: Vector3, rot: Quaternion): void {
    this.yaw = yawOf(rot);
    this.height = pos.y;
    this.pull = 0;
    this.lastSpeed = 0;
    this.center();
  }

  /** 車庫：站在前方路面上看展示台，車子偏畫面右側，左邊留給選單 */
  showcase(pos: Vector3, eye: Vector3, zoom = 1): void {
    const cam = this.camera;
    cam.position.copy(eye);
    const d = Math.hypot(pos.x - eye.x, pos.z - eye.z);
    // 視野高度依寬高比調整，窄視窗也看得到整台車
    const width = Math.max(8.6, 5.8 + 2.4 * cam.aspect) * zoom;
    const shift = width * 0.19;
    const [fx, fz] = [(pos.x - eye.x) / d, (pos.z - eye.z) / d];
    cam.up.set(0, 1, 0);
    cam.lookAt(pos.x + fz * shift, pos.y + 0.2, pos.z - fx * shift);
    cam.fov = (2 * Math.atan(width / 2 / cam.aspect / eye.distanceTo(pos)) * 180) / Math.PI;
    cam.updateProjectionMatrix();
  }

  /** 標題畫面：繞著車子慢慢轉 */
  orbit(pos: Vector3, rot: Quaternion, angle: number): void {
    const a = yawOf(rot) + 0.7 + Math.sin(angle) * 1.1;
    const cam = this.camera;
    cam.position.set(pos.x + Math.sin(a) * 5.6, pos.y + 0.75, pos.z + Math.cos(a) * 5.6);
    cam.up.set(0, 1, 0);
    // 車子偏向畫面右側，左邊留給選單
    const side = new Vector3(Math.cos(a), 0, -Math.sin(a)).multiplyScalar(-1.5);
    cam.lookAt(pos.x + side.x, pos.y + 0.55, pos.z + side.z);
    cam.fov = 42;
    cam.updateProjectionMatrix();
  }

  update(dt: number, pos: Vector3, rot: Quaternion, velocity: Vector3, speed: number, c: CameraContext): void {
    const v = VIEWS[this.view];
    const cam = this.camera;
    this.time += dt;

    // 看向車頭與行進方向之間，甩尾時才看得到要去的地方
    const heading = yawOf(rot);
    let target = heading;
    if (speed > 4) {
      const drift = wrap(Math.atan2(velocity.x, velocity.z) - heading);
      target += clamp(drift, -0.6, 0.6) * 0.5;
    }
    // 高速與甩尾時跟得慢一點，車身會先轉出去，速度感較強
    const follow = 7 / (1 + 0.3 * smoothstep(15, 45, speed) + 0.45 * c.sliding);
    this.lastYaw = this.yaw;
    this.yaw += wrap(target - this.yaw) * (1 - Math.exp(-follow * dt));
    this.height = damp(this.height, pos.y, 14, dt);

    // 加速時鏡頭被拉遠，煞車時靠近
    const accel = dt > 0 ? clamp((speed - this.lastSpeed) / dt, -12, 12) : 0;
    this.lastSpeed = speed;
    this.pull = damp(this.pull, accel * 0.06, 3, dt);

    if (this.back && !c.input.back) this.center(); // 放開看後方，直接回到前方
    this.back = c.input.back;
    if (v.attached) this.turnHead(dt, c);
    const [headX, headY] = this.back ? [Math.PI, 0] : [this.turn.x, this.turn.y];
    /** 車身座標的視線方向；down 是平常略往下看的角度 */
    const gaze = (x: number, y: number, down: number) => new Vector3(-Math.sin(x) * Math.cos(y - down), Math.sin(y - down), Math.cos(x) * Math.cos(y - down));

    if (v.inside) {
      // 頭部受加減速與側向力影響，略微移動
      const right = new Vector3(-1, 0, 0).applyQuaternion(rot);
      const lateral = clamp(((this.yaw - this.lastYaw) / Math.max(dt, 0.001)) * speed, -12, 12);
      this.sway.x = damp(this.sway.x, lateral * 0.0035, 5, dt);
      this.sway.z = damp(this.sway.z, -accel * 0.004, 5, dt);
      const slide = right.dot(velocity) / Math.max(6, Math.abs(speed));
      this.look = damp(this.look, c.settings.apex ? clamp(slide, -0.6, 0.6) * 0.8 : 0, 4, dt);
      const head = this.eye.clone().add(this.sway);
      cam.position.copy(head).applyQuaternion(rot).add(pos);
      // 人的頭會自己保持水平：車身側傾只帶一半，不然壓到路緣石就像要翻車
      cam.up.set(0, 1, 0).applyQuaternion(rot);
      cam.up.y += 0.9;
      cam.up.normalize();
      // 自己轉頭時就不再自動看彎內
      const apex = this.back ? 0 : this.look * (1 - smoothstep(0.05, 0.5, Math.hypot(headX, headY)));
      cam.lookAt(gaze(headX + apex, headY, 0.075).multiplyScalar(10).add(head).applyQuaternion(rot).add(pos));
    } else if (v.attached) {
      const eye = this.back ? this.hood.back : this.hood.front;
      cam.position.copy(eye).applyQuaternion(rot).add(pos);
      cam.up.set(0, 1, 0).applyQuaternion(rot);
      cam.up.y += 1; // 只帶一半側傾，避免暈眩
      cam.up.normalize();
      cam.lookAt(gaze(headX, headY, 0.031).multiplyScalar(12).add(eye).applyQuaternion(rot).add(pos));
    } else {
      const d = v.distance + this.pull + clamp(speed, 0, 40) * 0.02;
      this.orbitCar(dt, pos, heading, d, v, c);
    }

    if (this.shake > 0.001) {
      cam.position.y += Math.sin(this.time * 71) * this.shake * 0.12;
      cam.rotateZ(Math.sin(this.time * 53) * this.shake * 0.02);
      this.shake = damp(this.shake, 0, 7, dt);
    }

    cam.fov = v.fov + clamp(Math.abs(speed) / 40, 0, 1) * 12;
    // 車內：比 16:9 窄的螢幕（16:10、4:3）保持 16:9 的左右視野，中控台螢幕才不會被切掉
    if (v.inside && cam.aspect < 16 / 9) cam.fov = (2 * Math.atan((Math.tan((cam.fov * Math.PI) / 360) * 16) / 9 / cam.aspect) * 180) / Math.PI;
    cam.updateProjectionMatrix();
  }

  /** 車內與引擎蓋視角：類比的位置就是轉頭的角度，放開便回正 */
  private turnHead(dt: number, { input, settings }: CameraContext): void {
    const { aim, turn } = this;
    if (input.by === 'stick') {
      aim.x = input.x * LOOK.headX;
      aim.y = input.y * LOOK.headY;
    } else if (input.by === 'drag') {
      aim.x += input.x * LOOK.rateX * settings.x * dt;
      aim.y += input.y * LOOK.rateY * settings.y * dt;
    } else aim.x = aim.y = 0;
    aim.x = clamp(aim.x, -LOOK.headX, LOOK.headX);
    aim.y = clamp(aim.y, -LOOK.headY, LOOK.headY);
    const drag = input.by === 'drag';
    turn.x = damp(turn.x, aim.x, drag ? 16 : 7 * settings.x, dt);
    turn.y = damp(turn.y, aim.y, drag ? 16 : 7 * settings.y, dt);
  }

  /** 追尾視角：繞著車子轉，被擋住時先抬高、再靠近 */
  private orbitCar(dt: number, pos: Vector3, heading: number, distance: number, v: View, { input, settings, clear }: CameraContext): void {
    const { aim, turn } = this;
    const reach = Math.hypot(distance, v.height - v.lookHeight);
    const base = Math.atan2(v.height - v.lookHeight, distance);
    if (input.by) {
      this.idle = 0;
      aim.x += input.x * LOOK.rateX * settings.x * dt;
      aim.y += input.y * LOOK.rateY * settings.y * dt;
    } else this.idle += dt;
    if (settings.returnDelay > 0 && this.idle > settings.returnDelay) {
      // 轉了好幾圈也走最短的方向回去；開始時慢慢加速
      const turns = Math.round(turn.x / (2 * Math.PI)) * 2 * Math.PI;
      aim.x -= turns;
      turn.x -= turns;
      const k = Math.exp(-3 * smoothstep(0, 0.7, this.idle - settings.returnDelay) * dt);
      aim.x *= k;
      aim.y *= k;
    }
    // 往上看＝鏡頭降低
    aim.y = clamp(aim.y, base - LOOK.high, base - LOOK.low);
    turn.x = damp(turn.x, aim.x, 12, dt);
    turn.y = damp(turn.y, aim.y, 12, dt);

    const yaw = this.yaw - (this.back ? Math.PI : turn.x);
    const tilt = this.back ? base : base - turn.y;
    const pivot = new Vector3(pos.x, this.height + v.lookHeight, pos.z);
    const place = (el: number, r: number) =>
      new Vector3(-Math.sin(yaw) * Math.cos(el), Math.sin(el), -Math.cos(yaw) * Math.cos(el)).multiplyScalar(r).add(pivot);
    const free = (el: number) => clear(pivot, place(el, reach)) * reach;
    /** 至少要多遠鏡頭才不會跑進車身 */
    const need = (el: number) => {
      const a = yaw - heading;
      return Math.min(reach, leaveCar(-Math.sin(a) * Math.cos(el), Math.sin(el), -Math.cos(a) * Math.cos(el)) + 0.6);
    };
    let lift = 0;
    if (free(tilt) < need(tilt)) {
      let best = -Infinity;
      for (let e = tilt; e < 1.48; e += 0.1) {
        const spare = free(e) - need(e);
        if (spare > best) [best, lift] = [spare, e - tilt];
        if (spare >= 0) break;
      }
    }
    this.lift = damp(this.lift, lift, lift > this.lift ? 12 : 2.5, dt);
    let room = free(tilt + this.lift);
    if (room < need(tilt + this.lift) && lift > this.lift) {
      this.lift = lift; // 來不及慢慢抬，直接到位才不會穿進車裡
      room = free(tilt + this.lift);
    }
    // 被擋住要馬上靠近，離開後再慢慢退回去
    const short = reach - room;
    this.short = short > this.short ? short : damp(this.short, short, 3, dt);

    const el = tilt + this.lift;
    const r = reach - this.short;
    const cam = this.camera;
    const ahead = 2.5 * Math.cos(el) * (r / reach);
    cam.position.copy(place(el, r));
    cam.up.set(0, 1, 0);
    cam.lookAt(pivot.x + Math.sin(yaw) * ahead, pivot.y, pivot.z + Math.cos(yaw) * ahead);
  }
}

const yawOf = (q: Quaternion) => {
  const f = new Vector3(0, 0, 1).applyQuaternion(q);
  return Math.atan2(f.x, f.z);
};
