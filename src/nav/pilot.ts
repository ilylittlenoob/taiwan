import { clamp } from '../core/math';
import { neutralInput, type DriveInput } from '../input/bindings';
import { idm, overlaps, type Box } from '../traffic/drive';

/**
 * 輔助駕駛（純計算）：
 * - Hands：照著一條路徑開，把「要的加速度」換成油門、煞車、方向盤。路徑與加速度由車流那邊算（CityTraffic、Traffic 的 pilot）。
 * - leadOf、cruise：定速跟車，方向盤還是玩家的。
 * - guard：自動緊急煞車。
 */

export const PILOT_STYLES = { calm: { label: '保守', nerve: 0.88, gap: 2 }, normal: { label: '一般', nerve: 1, gap: 1.5 }, brisk: { label: '積極', nerve: 1.15, gap: 1.1 } } as const;
export type PilotStyle = keyof typeof PILOT_STYLES;

/** 車子現在的樣子，VehicleSim 就符合 */
export interface PilotCar {
  position: { x: number; z: number };
  velocity: { x: number; z: number };
  speed: number;
  yawRate: number;
  car: { wheelBase: number; steer: { max: number } };
}
/** 路徑 [x, y, z, yaw, 距離]… */
const STRIDE = 5;

export class Hands {
  private pedal = 0;
  private trim = 0;
  private last = 0;
  private felt = 0;
  private hold = true;

  /** accel：要的加速度（m/s²）；yaw：車頭方向 */
  drive(car: PilotCar, yaw: number, path: Float32Array, points: number, accel: number, dt: number): DriveInput {
    const out = neutralInput();
    out.direct = true;
    const v = car.speed;
    const k = this.bend(car, yaw, path, points);
    // 照曲率算前輪角度，再用實際轉得夠不夠修正（轉向不足、四輪轉向、路面滑）
    if (v > 3) this.trim = clamp(this.trim + (k * v - car.yawRate) * dt * 0.35, -0.1, 0.1);
    else this.trim *= 1 - dt;
    out.steer = clamp((Math.atan(car.car.wheelBase * k) + this.trim) / car.car.steer.max, -1, 1);

    this.felt += ((v - this.last) / dt - this.felt) * Math.min(1, dt * 8);
    this.last = v;
    // 停著就拉住手煞車：自排停下後再踩煞車會變成倒車
    if (this.hold ? accel < 0.15 : v < 0.35 && accel < 0.05) {
      this.hold = true;
      this.pedal = 0;
      out.handbrake = true;
      return out;
    }
    if (this.hold) this.felt = 0;
    this.hold = false;
    this.pedal = clamp(this.pedal + (accel - this.felt) * dt * (accel < this.felt ? 0.7 : 0.35), -1, 1);
    const u = clamp(this.pedal + accel * (accel < 0 ? 0.1 : 0.06), -1, 1);
    out.throttle = Math.max(0, u);
    out.brake = v > 0.3 ? Math.max(0, -u) : 0;
    // 幾乎停住又要減速：不踩煞車了，交給手煞車
    if (v < 0.35 && u < 0) out.handbrake = true;
    return out;
  }

  /** 瞄準前方一點的曲率（pure pursuit），右彎是正的 */
  private bend(car: PilotCar, yaw: number, path: Float32Array, points: number): number {
    if (points < 2) return 0;
    const { x, z } = car.position;
    let near = 0;
    let best = Infinity;
    for (let i = 0; i < points; i++) {
      const d = (path[i * STRIDE] - x) ** 2 + (path[i * STRIDE + 2] - z) ** 2;
      if (d > best + 30) break;
      if (d < best) [best, near] = [d, i];
    }
    const aim = path[near * STRIDE + 4] + 2.9 + Math.max(0, car.speed) * 0.45;
    let i = near;
    while (i < points - 2 && path[(i + 1) * STRIDE + 4] < aim) i++;
    const a = i * STRIDE;
    const b = a + STRIDE;
    const t = clamp((aim - path[a + 4]) / Math.max(0.1, path[b + 4] - path[a + 4]), 0, 3);
    const dx = path[a] + (path[b] - path[a]) * t - x;
    const dz = path[a + 2] + (path[b + 2] - path[a + 2]) * t - z;
    const right = dz * Math.sin(yaw) - dx * Math.cos(yaw);
    return clamp((2 * right) / Math.max(6, dx * dx + dz * dz), -0.3, 0.3);
  }

  reset(speed: number): void {
    this.pedal = this.trim = this.felt = 0;
    this.last = speed;
    this.hold = Math.abs(speed) < 0.35;
  }
}

/** 路上會擋到我的東西 */
export interface Obstacle extends Box {
  y: number;
  vx: number;
  vz: number;
}
export interface Me extends Box {
  y: number;
  v: number;
  /** 右轉為正 */
  yawRate: number;
}
export interface Lead {
  gap: number;
  /** 前車沿我的方向的速度 */
  v: number;
}

/** 照現在的方向盤開下去，前面最先碰到誰。pad 是左右多留幾公尺 */
export function leadOf(me: Me, list: Iterable<Obstacle>, reach: number, pad = 0.15, predict = false): Lead | null {
  let out: Lead | null = null;
  const k = clamp(me.yawRate / Math.max(3, me.v), -0.15, 0.15);
  for (const o of list) {
    const [dx, dz] = [o.x - me.x, o.z - me.z];
    if (Math.abs(o.y - me.y) > 3 || dx * dx + dz * dz > (reach + 20) ** 2 || dx * Math.sin(me.yaw) + dz * Math.cos(me.yaw) < 0) continue;
    for (let d = 0; d < (out?.gap ?? reach); d += 0.8) {
      const yaw = me.yaw - k * d;
      const mid = me.yaw - (k * d) / 2;
      const t = predict ? d / Math.max(1, me.v) : 0;
      if (!overlaps({ ...me, x: me.x + Math.sin(mid) * d, z: me.z + Math.cos(mid) * d, yaw }, { ...o, x: o.x + o.vx * t, z: o.z + o.vz * t }, pad)) continue;
      out = { gap: d, v: predict ? 0 : Math.max(0, o.vx * Math.sin(yaw) + o.vz * Math.cos(yaw)) };
      break;
    }
  }
  return out;
}

/** 定速跟車要的加速度 */
export function cruise(v: number, set: number, lead: Lead | null, gap: number): number {
  const dv = v - (lead?.v ?? v);
  let a = idm(v, set, lead?.gap ?? 400, dv, 2, 2.6, 3, gap);
  if (v > set) a = Math.max(a, -1.6);
  if (lead && dv > 0) {
    const need = (dv * dv) / (2 * Math.max(0.5, lead.gap - 2));
    if (need > 2) a = Math.min(a, -need);
  }
  return clamp(a, -8, 2.2);
}

/** 自動緊急煞車：不踩就會撞上，而且再晚就來不及了。grip 是路面抓地力 */
export function guard(me: Me, list: Iterable<Obstacle>, grip: number): boolean {
  if (me.v < 2.5) return false;
  const best = 8.5 * grip;
  const reach = (me.v * me.v) / (2 * best) + me.v * 0.35 + 1;
  const hit = leadOf(me, list, reach, -0.1, true);
  return !!hit;
}
