import { approach, clamp, lerp, smoothstep } from '../core/math';
import type { CarSpec, Gearbox } from './cars';

const RPM = 60 / (2 * Math.PI);
/** 傳動效率；四驅多一組差速器，損耗較大 */
const EFFICIENCY = { FWD: 0.9, RWD: 0.9, AWD: 0.88 };
const SEA_LEVEL = 1.225;
/** 斷油一次的時間 */
const FUEL_CUT = 0.055;

/** 標準大氣的空氣密度（kg/m³）。3275 m 約為平地的 72%。 */
export const airDensity = (altitude: number) => SEA_LEVEL * Math.pow(1 - 2.25577e-5 * clamp(altitude, -200, 9000), 4.2559);

/** 空氣變稀薄後剩下的扭力比例。渦輪會多轉一點補回大部分進氣量。 */
export const airFactor = (car: CarSpec, density: number) => {
  const thin = density / SEA_LEVEL;
  return car.engine.turbos ? 1 - 0.3 * (1 - thin) : thin;
};

/** 全油門、增壓全開時的飛輪扭力（查表，中間內插） */
export function engineTorque(car: CarSpec, rpm: number): number {
  const c = car.engine.curve;
  if (rpm <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++)
    if (rpm <= c[i][0]) return lerp(c[i - 1][1], c[i][1], (rpm - c[i - 1][0]) / (c[i][0] - c[i - 1][0]));
  return c[c.length - 1][1];
}

export type ClutchState = '分離' | '滑動' | '接合';

export interface PowertrainInput {
  throttle: number;
  brake: number;
  /** 手動離合踏板，1 為踩到底 */
  clutch: number;
  /** 驅動輪平均角速度，前進為正 */
  driven: number;
  /** 車速 m/s，前進為正 */
  speed: number;
  /** 循跡輔助允許的動力 0~1 */
  traction: number;
  /** 拉手煞車時自動分離離合器 */
  handbrake: boolean;
  /** 空氣密度 */
  density: number;
  /** 甩尾中：自排維持檔位，不會突然降檔讓後輪空轉 */
  hold?: boolean;
}

/**
 * 引擎、離合器、變速箱。引擎是有慣量的獨立轉子，轉速由扭力積分而來；
 * 只有離合器完全接合時才和變速箱同速。
 */
export class Powertrain {
  /** 引擎角速度 rad/s */
  private omega: number;
  /** -1 倒車、0 空檔 */
  gear = 1;
  automatic = true;
  /** 手排時離合器是否由玩家控制 */
  manualClutch = false;
  /** 實際油門 × 動力，換檔或斷油時為 0 */
  load = 0;
  boost = 0;
  /** 引擎發熱：超過 1 開始掉馬力 */
  hot = 0;
  /** 輪速換算的轉速 */
  wheelRpm = 0;
  /** 飛輪淨扭力 */
  engineNm = 0;
  /** 輪上總扭力 */
  wheelNm = 0;
  clutch: ClutchState = '分離';
  onShift?: (gear: number) => void;
  /** 碰到紅線斷油 */
  onLimiter?: () => void;

  private readonly spools: number[];
  /** 離合器能傳遞的最大扭力 */
  private readonly capacity: number;
  private readonly friction: number;
  private locked = false;
  private engage = 0;
  private launch = 0;
  private shiftTimer = 0;
  private sinceShift = 1;
  private cutTimer = 0;
  /** 平滑後的油門需求；收油後緩慢下降，彎中才不會亂升檔 */
  private demand = 0;

  constructor(private readonly car: CarSpec) {
    this.spools = (car.engine.turbos ?? []).map(() => 0);
    this.capacity = Math.max(...car.engine.curve.map((p) => p[1])) * 2.2;
    this.friction = (car.engine.curve[2][1] / 122) ** 0.5;
    this.omega = car.engine.idle / RPM;
  }

  get rpm(): number {
    return this.omega * RPM;
  }

  get shifting(): boolean {
    return this.shiftTimer > 0;
  }

  reset(): void {
    this.gear = 1;
    this.omega = this.car.engine.idle / RPM;
    this.spools.fill(0);
    this.hot = 0;
    this.locked = false;
    this.engage = this.launch = this.shiftTimer = this.cutTimer = this.demand = this.boost = this.load = 0;
  }

  ratio(gear: number): number {
    if (gear === 0) return 0;
    const box = this.box;
    return (gear < 0 ? this.car.reverse : box.gears[Math.min(gear, box.gears.length) - 1]) * box.finalDrive;
  }

  /** 以車速換算某檔位的轉速 */
  private rpmAt(gear: number, speed: number): number {
    return (Math.abs(speed) / this.car.wheelRadius) * this.ratio(gear) * RPM;
  }

  /** 目前使用的變速箱：自排時若車輛有另一組自排變速箱就用它 */
  get box(): Gearbox {
    const c = this.car;
    return this.automatic && c.auto ? c.auto : c;
  }

  /** 手排換檔，順序為 R、N、1、2…。回傳 false 代表被拒絕。 */
  requestShift(direction: 1 | -1, speed: number, pedal: number): boolean {
    if (this.automatic || this.shifting) return false;
    if (this.manualClutch && pedal < 0.5) return false;
    return this.into(this.gear + direction, speed);
  }

  /** H 檔把：退到空檔不用踩離合器，排進檔位要 */
  selectGear(gear: number, speed: number, pedal: number): boolean {
    if (this.automatic) return false;
    if (gear === this.gear) return true;
    if (this.manualClutch && gear !== 0 && pedal < 0.5) return false;
    return this.into(gear, speed);
  }

  private into(next: number, speed: number): boolean {
    if (next > this.box.gears.length || next < -1) return false;
    if (next === -1 && speed > 1) return false;
    if (next === 1 && speed < -1) return false;
    if (next > 0 && this.rpmAt(next, speed) > this.car.engine.limiter) return false; // 會超轉
    this.shiftTo(next);
    return true;
  }

  private shiftTo(gear: number): void {
    this.gear = gear;
    this.shiftTimer = this.box.shiftTime;
    this.sinceShift = 0;
    this.locked = false;
    // 雙離合：下一檔的離合器早已預備，接合只剩一點滑動
    this.engage = this.box.dct ? 0.7 : 0;
    this.onShift?.(gear);
  }

  private autoShift(i: PowertrainInput): void {
    if (this.gear === 0) this.gear = 1;
    if (this.gear > 0 && i.speed < 0.6 && i.brake > 0.1 && i.throttle < 0.1) return this.engageGear(-1);
    if (this.gear < 0 && i.throttle > 0.1 && i.speed > -1) return this.engageGear(1);
    if (this.gear < 0 || this.shifting) return;

    const { redline } = this.car.engine;
    const depth = smoothstep(0.1, 0.9, this.demand);
    // 輕油門提早升檔，全油門拉到接近紅線
    const upAt = redline * lerp(0.4, 0.985, depth);
    const downAt = redline * Math.max(lerp(0.2, 0.5, depth), i.brake * 0.46);
    const rpm = this.rpmAt(this.gear, i.speed);
    // 打滑空轉時看引擎轉速會誤判，要車速也接近才升檔
    const high = rpm > upAt || (this.rpm > redline * 0.985 && rpm > upAt * 0.88);
    const settled = this.sinceShift > 0.45;
    const lifting = i.throttle < this.demand - 0.15;
    if (settled && !lifting && i.brake < 0.1 && this.gear < this.box.gears.length && high && this.rpmAt(this.gear + 1, i.speed) > downAt * 1.05)
      this.shiftTo(this.gear + 1);
    else if (this.gear > 1 && !i.hold && rpm < downAt && this.rpmAt(this.gear - 1, i.speed) < redline * 0.9) this.shiftTo(this.gear - 1);
  }

  private engageGear(gear: number): void {
    if (this.gear !== gear) this.shiftTo(gear);
  }

  /** 渦輪建壓，回傳目前可用的扭力比例。 */
  private spool(rpm: number, throttle: number, dt: number): number {
    const turbos = this.car.engine.turbos;
    if (!turbos) return 1;
    let k = 1;
    let sum = 0;
    let total = 0;
    turbos.forEach((t, i) => {
      const target = throttle * smoothstep(t.from, t.full, rpm);
      const lag = target > this.spools[i] ? t.lag : 0.12;
      this.spools[i] += (target - this.spools[i]) * (1 - Math.exp(-dt / lag));
      k -= t.share * (1 - this.spools[i]);
      sum += t.share * this.spools[i];
      total += t.share;
    });
    this.boost = sum / total;
    return k;
  }

  /** 電動車：馬達和輪子直接相連，沒有離合器、換檔與增壓；放開油門時回充 */
  private motor(i: PowertrainInput): { torque: number; inertia: number } {
    const e = this.car.engine;
    const ratio = this.ratio(this.gear);
    const sign = Math.sign(this.gear);
    const turning = i.driven * sign * ratio;
    this.wheelRpm = turning * RPM;
    this.omega = Math.max(0, turning);
    const swap = this.automatic && this.gear < 0;
    const throttle = (swap ? i.brake : i.throttle) * i.traction * (swap && i.speed < -8 ? 0 : 1);
    this.load = this.gear === 0 ? 0 : throttle;
    this.clutch = this.gear === 0 ? '分離' : '接合';
    if (this.gear === 0) {
      this.engineNm = this.wheelNm = 0;
      return { torque: 0, inertia: 0 };
    }
    const peak = e.curve[0][1];
    // 到達最高轉速時平順地收掉動力；快停下時回充逐漸歸零
    const drive = throttle * engineTorque(this.car, this.rpm) * (1 - smoothstep(e.redline, e.limiter, this.rpm));
    const regen = (1 - smoothstep(0, 0.12, throttle)) * peak * this.car.electric!.regen * smoothstep(60, 700, this.rpm);
    this.engineNm = drive - regen;
    this.wheelNm = this.engineNm * ratio * EFFICIENCY[this.car.drive.type] * sign;
    return { torque: this.wheelNm, inertia: e.inertia * ratio * ratio };
  }

  /** 回傳輪上扭力，以及離合器鎖住時要加到驅動輪的引擎慣量。 */
  step(i: PowertrainInput, dt: number): { torque: number; inertia: number } {
    const e = this.car.engine;
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    this.sinceShift += dt;
    this.demand = i.throttle > this.demand ? i.throttle : approach(this.demand, i.throttle, dt * 0.55);
    if (this.automatic) this.autoShift(i);
    if (this.car.electric) return this.motor(i);

    const ratio = this.ratio(this.gear);
    const sign = Math.sign(this.gear);
    const gearbox = i.driven * sign * ratio;
    this.wheelRpm = gearbox * RPM;
    const swap = this.automatic && this.gear < 0;
    const pedal = swap ? i.brake : i.throttle; // 自排倒車時油門與煞車對調
    const idle = e.idle / RPM;

    // ── 引擎 ─────────────────────────────
    if (this.rpm > e.limiter && this.cutTimer <= 0) {
      this.cutTimer = FUEL_CUT;
      if (pedal > 0.3) this.onLimiter?.();
    }
    this.cutTimer = Math.max(0, this.cutTimer - dt);
    let throttle = pedal * i.traction;
    if (this.cutTimer > 0 || (swap && i.speed < -8)) throttle = 0;
    const box = this.box;
    if (this.gear > box.gears.length) this.gear = box.gears.length; // 換成檔數較少的變速箱
    const phase = this.shifting ? 1 - this.shiftTimer / box.shiftTime : 1;
    // 油電混合：放開油門時馬達回充，像更強的引擎煞車
    const regen = this.car.hybrid ? this.capacity / 2.2 * this.car.hybrid.regen * smoothstep(1200, 2400, this.rpm) : 0;
    const drag = (10 + this.rpm * 0.0048) * this.friction + regen;
    const cooling = this.car.cooling;
    if (cooling) {
      // 負載越大越熱，迎風越快散得越快；約半分鐘到達平衡
      const target = (cooling.load * this.load * (this.rpm / e.redline)) / (0.6 + clamp(Math.abs(i.speed), 0, 60) / 45);
      this.hot += (target - this.hot) * (dt / 22);
    }
    const full = engineTorque(this.car, this.rpm) * airFactor(this.car, i.density) * (1 - 0.4 * smoothstep(1, 1.7, this.hot));
    let torque: number;
    if (phase < 1 && this.gear !== 0 && !box.dct) {
      // 換檔中：動力中斷，同時把轉速對到新檔位（降檔補油、升檔收油）
      const target = clamp(gearbox, idle, e.limiter / RPM);
      torque = clamp((target - this.omega) * e.inertia * 22, -drag * 2.2, full * 0.8);
      this.spool(this.rpm, 0.4 * pedal, dt); // 渦輪轉速不會立刻掉光
      this.load = 0;
    } else {
      torque = throttle * full * this.spool(this.rpm, throttle, dt) - (1 - throttle) * drag;
      this.load = throttle;
    }
    // 怠速控制
    if (this.omega < idle * 1.05) torque += clamp((idle - this.omega) * e.inertia * 30 + drag, 0, 90 * this.friction);
    this.engineNm = torque;

    // ── 離合器 ───────────────────────────
    const byHand = this.manualClutch && !this.automatic;
    let grip: number; // 這一刻能傳遞的扭力
    const open = ratio === 0 || (!box.dct && phase < 0.65) || (i.handbrake && !byHand) || (byHand && i.clutch > 0.95);
    if (open) {
      this.engage = 0;
      this.launch = 0;
      grip = 0;
    } else if (byHand) {
      this.engage = clamp((1 - i.clutch) * 1.15, 0, 1);
      // 沒有熄火：轉速太低時自動放鬆
      grip = this.capacity * this.engage ** 1.6 * smoothstep(idle * 0.45, idle * 0.95, Math.max(this.omega, gearbox));
    } else {
      this.engage = approach(this.engage, 1, dt / (box.shiftTime * 0.35 + 0.02));
      grip = this.capacity * this.engage;
      // 起步：控制打滑量，讓引擎維持在起步轉速，並在一秒多內逐漸接合
      this.launch = pedal > 0.05 ? this.launch + dt : 0;
      const first = Math.abs(this.gear) === 1;
      const hold = idle * 1.12 + (first ? pedal * e.redline * (e.turbos ? 0.62 : 0.4) * Math.max(0.5, 1 - this.launch / 2.2) : 0) / RPM;
      if (gearbox < hold) {
        // 一檔慢速時重踩油門：讓離合器再滑一點，引擎才不會卡在怠速附近、渦輪沒有增壓
        const lug = first && pedal > 0.6 ? lerp(idle * 0.95, hold, 0.75 * smoothstep(0.6, 0.9, pedal)) : idle * 0.95;
        this.locked = this.locked && gearbox > lug;
        if (!this.locked) grip = pedal > 0.03 || this.omega < gearbox ? clamp(torque + (this.omega - hold) * e.inertia * 9, 0, grip) : 0;
      }
    }
    if (open || grip < Math.abs(torque) * 0.98 || this.engage < 0.98) this.locked = false;

    let wheel: number;
    if (this.locked) {
      this.omega = gearbox;
      wheel = torque;
      this.clutch = '接合';
    } else {
      const slip = this.omega - gearbox;
      const carried = grip * Math.sign(slip);
      const next = this.omega + ((torque - carried) * dt) / e.inertia;
      if (grip > 0 && (next - gearbox) * slip <= 0 && this.engage >= 0.98) {
        // 兩側同速，鎖住
        this.omega = gearbox;
        this.locked = true;
        wheel = torque;
      } else if (grip > 0 && (next - gearbox) * slip <= 0) {
        // 這一步就會同速：只傳剛好讓兩側同速的扭力，不是整個離合器容量（否則會來回抖動，後驅車會甩尾）
        this.omega = Math.max(idle * 0.3, gearbox);
        wheel = clamp(torque - ((gearbox - this.omega) * e.inertia) / dt, -grip, grip);
      } else {
        this.omega = Math.max(idle * 0.3, next);
        wheel = carried;
      }
      this.clutch = this.locked ? '接合' : grip > 0 ? '滑動' : '分離';
    }
    this.wheelNm = wheel * ratio * EFFICIENCY[this.car.drive.type] * sign;
    return { torque: this.wheelNm, inertia: this.locked ? e.inertia * ratio * ratio : 0 };
  }
}
