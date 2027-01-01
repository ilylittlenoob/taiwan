import RAPIER from '@dimforge/rapier3d-compat';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { approach, clamp, lerp, smoothstep } from '../core/math';
import type { DriveInput } from '../input/bindings';
import { BARRIER_GROUP, CAR_GROUP, DEBRIS_GROUP, ROAD_GROUP, groups } from '../levels/RoadCollision';
import { airDensity, Powertrain } from './Powertrain';
import { carById, DEFAULT_CAR, groundOf, MOUNT_Y, SPRING_REST, type CarSpec, type DiffMode } from './cars';

export interface Wheel {
  readonly mount: Vector3;
  readonly front: boolean;
  grounded: boolean;
  compression: number;
  /** 懸吊目前長度（上支點到輪心） */
  length: number;
  load: number;
  /** 累積轉角，畫面用 */
  spin: number;
  angularVelocity: number;
  /** 縱向滑移率 */
  kappa: number;
  /** 0~1，超過抓地峰值多少 */
  slip: number;
  /** 側滑角（rad） */
  alpha: number;
  /** 胎面相對路面的滑動速度（m/s） */
  slideSpeed: number;
  /** 地面給輪胎的縱向、側向力（N），診斷與畫面用 */
  fx: number;
  fy: number;
  /** 這一輪的驅動扭力（N·m） */
  torque: number;
  readonly contact: Vector3;
  readonly normal: Vector3;
}

/** 可在設定中切換的車輛選項 */
export interface VehicleOptions {
  transmission: 'auto' | 'manual';
  /** 手排時由玩家控制離合器 */
  clutch: 'auto' | 'manual';
  lsd: boolean;
  /** 車身穩定與循跡控制 */
  esc: EscMode;
  /** 反打輔助 */
  counter: CounterLevel;
}

export const ESC_MODES = ['on', 'sport', 'off'] as const;
export type EscMode = (typeof ESC_MODES)[number];
export const COUNTER_LEVELS = ['off', 'low', 'medium', 'high'] as const;
export type CounterLevel = (typeof COUNTER_LEVELS)[number];

/** 反打輔助的強度：0 完全由玩家控制，1 由系統對準行進方向 */
const COUNTER_ASSIST: Record<CounterLevel, number> = { off: 0, low: 0.35, medium: 0.65, high: 0.95 };
/** 車身滑移角超過這個範圍後，逐漸解除速度感應的轉向限制（6~10 度） */
const SLIDE_FROM = 0.105;
const SLIDE_FULL = 0.175;
/** 放手時前輪能對準行進方向的比例；轉向機的摩擦讓它回不滿 */
const CASTER = 0.85;

interface Contact {
  heading: Vector3;
  side: Vector3;
  vLong: number;
  vLat: number;
}

const RAY_LIFT = 0.3;
const UP = new Vector3(0, 1, 0);
/** 低於此速度（約 11 km/h）改用低速輪胎模型：滑移率的分母平順地收斂到一半，不會除以零，也沒有接縫 */
const SLIP_FLOOR = 3;
const slipBase = (v: number) => (Math.abs(v) >= SLIP_FLOOR ? Math.abs(v) : (SLIP_FLOOR + (v * v) / SLIP_FLOOR) / 2);
/** 低速急彎（約 22 km/h 以下）：差速器放行內外輪本來就該有的轉速差，到 40 km/h 逐漸恢復原本的鎖定 */
const DIFF_FREE = [6, 11];
/** 起步時輪胎與煞車的溫度 */
const AIR = 24;
/** 縱向抓地峰值的滑移率 */
const PEAK_SLIP = 0.1;
const WHEEL_INERTIA = 0.9;
const ROLLING = 130;
/** 底板磨地的摩擦係數 */
const SCRAPE_DRAG = 0.22;
/** 防鎖死：煞車時前後輪允許的滑移率 */
const ABS_SLIP = [0.08, 0.07];

/**
 * 正規化的簡化 Pacejka：sin(C·atan(B·ρ))，ρ = 1 為峰值 1.0。
 * C 越大，過了峰值掉得越快。
 */
export const tireCurve = (rho: number, falloff = 1.32) => Math.sin(falloff * Math.atan(Math.tan(Math.PI / (2 * falloff)) * rho));

/** 射線懸吊的車。所有數值來自 CarSpec；只負責物理，不知道畫面的存在。 */
export class VehicleSim {
  body: RAPIER.RigidBody;
  /** 順序：左前、右前、左後、右後 */
  readonly wheels: Wheel[];
  readonly position = new Vector3();
  readonly rotation = new Quaternion();
  readonly velocity = new Vector3();
  options: VehicleOptions = { transmission: 'auto', clutch: 'auto', lsd: true, esc: 'on', counter: 'low' };
  /** 沿車頭方向的速度（m/s），倒車為負 */
  speed = 0;
  steerAngle = 0;
  /** 這一步收到的轉向輸入 */
  steerInput = 0;
  /** 這一步的踏板與手煞車（給車裡的駕駛做動作） */
  readonly controls = { throttle: 0, brake: 0, clutch: 0, handbrake: false };
  /** 目前打到底能達到的前輪轉角（扣掉行進方向後） */
  steerLimit = 0;
  /** 車身滑移角：行進方向相對車頭，右側為正；反打就是往同號的方向打 */
  slipAngle = 0;
  /** 偏航速度（rad/s），右轉為正 */
  yawRate = 0;
  /** 0~1，甩尾中（轉向限制已解除的程度） */
  sliding = 0;
  /** 穩定控制正在介入的程度 0~1 */
  escWork = 0;
  /** 引擎、離合器與變速箱 */
  readonly power: Powertrain;
  /** 海拔（公尺），影響空氣密度：馬力與風阻 */
  altitude = 0;
  /** 目前的空氣阻力（N） */
  dragForce = 0;
  braking = false;
  /** 路面抓地倍率，雨雪用 */
  gripScale = 1;

  /** 胎面溫度（四輪）與前後煞車碟盤溫度（攝氏）；只有 CarSpec.warmup 的車會影響抓地與煞車 */
  readonly tyreHeat = [AIR, AIR, AIR, AIR];
  readonly brakeHeat = [AIR, AIR];
  /** 底板磨地的力（N），0 是沒有碰到 */
  scrape = 0;

  /** 四驅車的中央差速器模式 */
  diffMode: DiffMode = 'tarmac';
  /** 可升降懸吊目前的車高變化（公尺） */
  lift = 0;
  /** 四驅目前分給前輪的扭力比例（電子分配會隨打滑改變） */
  frontShare = 0;
  /** 四輪轉向：後輪目前的轉角 */
  rearAngle = 0;

  private readonly spring: [number, number];
  private readonly damper: [number, number];
  private handbrake = 0;
  /** 上一步驅動輪接地點的行進速度（m/s） */
  private drivenGround = 0;
  /** 上一步的側向加速度，用來分辨「正常過彎」和「車尾正在甩出」 */
  private lateral = 0;
  private readonly fwd = new Vector3();
  private readonly up = new Vector3();
  private readonly com = new Vector3();
  private readonly angvel = new Vector3();
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

  constructor(
    private world: RAPIER.World,
    readonly car: CarSpec = carById(DEFAULT_CAR),
  ) {
    const { mass, wheelBase } = car;
    this.power = new Powertrain(car);
    this.frontShare = car.drive.awd?.front ?? 0;
    const share = [car.frontWeight, 1 - car.frontWeight];
    const spring = (f: number) => (mass * f * 9.81) / 2 / car.suspension.sag;
    const damper = (f: number) => 2 * car.suspension.damping * Math.sqrt((spring(f) * mass * f) / 2);
    this.spring = [spring(share[0]), spring(share[1])];
    this.damper = [damper(share[0]), damper(share[1])];
    this.body = this.create();
    // 本地 +Z 為車頭，所以左側是 +X
    this.wheels = [
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ].map(([x, z]) => ({
      mount: new Vector3((x * car.track) / 2, MOUNT_Y, (z * wheelBase) / 2),
      front: z > 0,
      grounded: false,
      compression: 0,
      length: SPRING_REST,
      load: 0,
      spin: 0,
      angularVelocity: 0,
      kappa: 0,
      slip: 0,
      alpha: 0,
      slideSpeed: 0,
      fx: 0,
      fy: 0,
      torque: 0,
      contact: new Vector3(),
      normal: new Vector3(0, 1, 0),
    }));
  }

  /** 剛體與碰撞體 */
  private create(): RAPIER.RigidBody {
    const { world, car } = this;
    const { mass, wheelBase, shape } = car;
    const yaw = mass * (wheelBase / 2) ** 2 * car.yawInertia;
    const com = { x: 0, y: car.comHeight ?? 0.03, z: (car.frontWeight - 0.5) * wheelBase };
    const height = 0.34;
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setAdditionalMassProperties(mass, com, { x: yaw * 0.9, y: yaw, z: mass * 0.37 }, { x: 0, y: 0, z: 0, w: 1 })
        .setCcdEnabled(true)
        .setCanSleep(false),
    );
    const r = 0.1;
    world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(shape.halfWidth - r, height - r, (shape.front - shape.rear) / 2 - r, r)
        .setTranslation(0, groundOf(car) + 0.185 + height, (shape.front + shape.rear) / 2)
        .setDensity(0)
        .setFriction(0.15)
        .setRestitution(0.1)
        .setCollisionGroups(groups(CAR_GROUP, ROAD_GROUP | BARRIER_GROUP | DEBRIS_GROUP))
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(1500),
      body,
    );
    return body;
  }

  /**
   * 搬到另一個物理世界（換地圖）：引擎、輪胎轉速、轉向都保留，速度跟著車頭一起轉 turn。
   * 原本的世界由呼叫的人釋放。
   */
  move(world: RAPIER.World, to: { x: number; y: number; z: number }, turn: number): void {
    const old = this.body;
    const spin = new Quaternion().setFromAxisAngle(UP, turn);
    const v = new Vector3().copy(old.linvel() as Vector3).applyQuaternion(spin);
    const w = new Vector3().copy(old.angvel() as Vector3).applyQuaternion(spin);
    const q = spin.multiply(new Quaternion().copy(old.rotation() as Quaternion));
    this.world = world;
    this.body = this.create();
    this.body.setTranslation(to, true);
    this.body.setRotation(q, true);
    this.body.setLinvel(v, true);
    this.body.setAngvel(w, true);
    this.sync();
  }

  dispose(): void {
    this.world.removeRigidBody(this.body);
  }

  /** 放到路面上。yaw 為繞 Y 軸的角度，0 朝 +Z；grade、bank 是往車頭、往右方每公尺升高多少，車身會跟著路面傾斜 */
  place(x: number, roadY: number, z: number, yaw: number, grade = 0, bank = 0): void {
    const [dx, dz] = [Math.sin(yaw), Math.cos(yaw)];
    const front = new Vector3(dx, grade, dz).normalize();
    const up = new Vector3(dz, -bank, -dx).cross(front).multiplyScalar(-1).normalize();
    const turn = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3().crossVectors(up, front), up, front));
    const lift = 0.05 - groundOf(this.car);
    this.body.setTranslation({ x: x + up.x * lift, y: roadY + up.y * lift, z: z + up.z * lift }, true);
    this.body.setRotation(turn, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.power.reset();
    this.scrape = 0;
    this.steerAngle = this.handbrake = this.lateral = 0;
    for (const w of this.wheels) {
      w.angularVelocity = 0;
      w.slip = 0;
      w.slideSpeed = 0;
    }
    this.sync();
  }

  /** 整台車平移（浮動原點換座標時用），速度與姿態不變 */
  shift(dx: number, dy: number, dz: number): void {
    const t = this.body.translation();
    this.body.setTranslation({ x: t.x + dx, y: t.y + dy, z: t.z + dz }, false);
    this.sync();
  }

  get rpm(): number {
    return this.power.rpm;
  }

  /** -1 倒車、0 空檔 */
  get gear(): number {
    return this.power.gear;
  }

  /** 引擎負載 0~1，換檔斷油時為 0 */
  get load(): number {
    return this.power.load;
  }

  /** 渦輪增壓 0~1；自然進氣恆為 0 */
  get boost(): number {
    return this.power.boost;
  }

  /** 車身上方向的 Y 分量；小於 0 代表翻車 */
  get uprightness(): number {
    return this.up.y;
  }

  /** 手排：+1 升檔、-1 降檔。會讓引擎超轉的降檔會被拒絕。 */
  requestShift(direction: 1 | -1, pedal = 0): boolean {
    this.power.automatic = this.options.transmission === 'auto';
    this.power.manualClutch = this.options.clutch === 'manual';
    return this.power.requestShift(direction, this.speed, pedal);
  }

  /** H 檔把：直接排進某一檔（-1 倒檔、0 空檔） */
  selectGear(gear: number, pedal = 0): boolean {
    this.power.automatic = this.options.transmission === 'auto';
    this.power.manualClutch = this.options.clutch === 'manual';
    return this.power.selectGear(gear, this.speed, pedal);
  }

  /** world.step() 之後呼叫，讀回剛體狀態。 */
  sync(): void {
    this.position.copy(this.body.translation() as Vector3);
    this.rotation.copy(this.body.rotation() as Quaternion);
    this.velocity.copy(this.body.linvel() as Vector3);
    this.angvel.copy(this.body.angvel() as Vector3);
    this.com.copy(this.body.worldCom() as Vector3);
    this.fwd.set(0, 0, 1).applyQuaternion(this.rotation);
    this.up.copy(UP).applyQuaternion(this.rotation);
    this.speed = this.velocity.dot(this.fwd);
  }

  /** world.step() 之前呼叫，施加這一步的力。 */
  step(input: DriveInput, dt: number): void {
    this.sync();
    // 無效的數字一旦進到物理引擎，車子和鏡頭都救不回來
    if (!Number.isFinite(this.gripScale)) this.gripScale = 1;
    this.handbrake = approach(this.handbrake, input.handbrake ? 1 : 0, dt * (input.handbrake ? 5 : 10));
    Object.assign(this.controls, { throttle: input.throttle, brake: input.brake, clutch: input.clutch ?? 0, handbrake: input.handbrake });
    const axle = this.drivetrain(input, dt);
    this.steer(input.steer, dt, input.direct);
    const rs = this.car.rearSteer;
    this.rearAngle = rs ? this.steerAngle * rs.ratio * smoothstep(rs.from, rs.full, Math.abs(this.speed)) : 0;
    const lift = this.car.suspension.lift?.[this.diffMode];
    if (lift !== undefined) this.lift = approach(this.lift, lift, dt * 0.05); // 氣壓懸吊慢慢升降
    this.castWheels();

    // 先用同一時刻的狀態算完所有力，再一起施加
    this.scrape = 0;
    const contacts = this.wheels.map((w, i) => this.suspension(w, i));
    // 騰空的輪子沒有接地速度，用車速代替
    const ground = new Map(this.wheels.map((w, i) => [w, w.grounded ? contacts[i].vLong : this.speed]));
    this.drivenGround = this.drivenSpeed((w) => ground.get(w)!);
    if (this.car.warmup) axle.brake *= this.brakeGrip();
    this.spinWheels(contacts, axle, dt);
    const parked = axle.accel < 0.02 && this.velocity.length() < 0.4;
    const forces = this.wheels.map((w, i) => this.tireForce(w, contacts[i], parked, dt));
    for (const [i, f] of forces.entries()) if (!Number.isFinite(f.x + f.y + f.z + this.wheels[i].angularVelocity)) {
      f.set(0, 0, 0);
      this.wheels[i].angularVelocity = 0;
    }
    const right = new Vector3().crossVectors(this.fwd, this.up);
    this.lateral = forces.reduce((s, f) => s + f.dot(right), 0) / this.car.mass;
    this.wheels.forEach((w, i) => {
      w.spin += w.angularVelocity * dt;
      if (w.grounded) this.body.applyImpulseAtPoint(forces[i].multiplyScalar(dt), w.contact, true);
    });

    // 風阻 = 0.5 × 空氣密度 × Cd × 正面面積 × 速度²
    const { cd, area } = this.car.aero;
    const v = this.velocity.length();
    const k = 0.5 * airDensity(this.altitude) * cd * area * v;
    this.dragForce = k * v;
    const drag = this.velocity.clone().multiplyScalar(-k * dt);
    if (this.car.downforce) drag.addScaledVector(this.up, -this.car.downforce * this.speed ** 2 * dt);
    if (this.scrape) drag.addScaledVector(this.velocity, (-SCRAPE_DRAG * this.scrape * dt) / Math.max(v, 1));
    this.body.applyImpulse(drag, true);
    if (this.car.warmup) this.heat(axle.brake, dt);
    this.righting(dt);
    this.escWork = 0;
    if (this.options.esc !== 'off' && this.speed > 3 && this.wheels.some((w) => w.grounded)) this.stabilise(right, dt);
  }

  /**
   * 車身穩定：只阻尼「車頭轉得比行進路線快」的部分，正常過彎完全不受影響，轉向才不會軟。
   * 甩尾角度過大時再加強，手煞車才不會直接打轉。
   */
  private stabilise(right: Vector3, dt: number): void {
    const yaw = -this.angvel.dot(this.up); // 右轉為正
    const slide = yaw - this.lateral / this.speed;
    const drift = -Math.atan2(this.velocity.dot(right), this.speed); // 車頭指向行進方向右側為正
    const growing = slide * drift > 0;
    // 運動模式：容許約 25 度的甩尾，快要打轉時才介入
    const sport = this.options.esc === 'sport';
    const free = sport ? 0.42 : this.handbrake > 0.1 ? 0.3 : 0.12;
    const over = growing ? smoothstep(free, free + 0.35, Math.abs(drift)) : 0;
    this.escWork = over;
    const damp = ((sport ? 0.35 : this.handbrake > 0.1 ? 0.5 : 1.6) + over * (sport ? 6 : 9)) * (this.car.stability ?? 1);
    const inertia = this.car.mass * (this.car.wheelBase / 2) ** 2 * this.car.yawInertia;
    this.body.applyTorqueImpulse(this.up.clone().multiplyScalar(slide * damp * inertia * dt), true);
  }

  /** 防翻車：側傾超過 12 度（勾到路緣石、擦到護欄）才把車身拉回來，平常過彎完全不受影響。已經翻過去的不救 */
  private righting(dt: number): void {
    const axis = this.fwd;
    const roll = new Vector3(0, 1, 0).cross(this.up).dot(axis); // 正弦；橫坡最多也只有幾度
    const spin = this.angvel.dot(axis);
    if (this.uprightness < 0.35) return;
    const on = smoothstep(0.2, 0.45, Math.abs(roll)) * (this.options.esc === 'off' ? 0.5 : 1);
    if (!on) return;
    const inertia = this.car.mass * 0.55;
    this.body.applyTorqueImpulse(axis.clone().multiplyScalar(-(roll * 46 + spin * 9) * on * inertia * dt), true);
  }

  /** 驅動輪的平均值，預設是轉速 */
  private drivenSpeed(of = (w: Wheel) => w.angularVelocity): number {
    const [a, b, c, d] = this.wheels.map(of);
    const type = this.car.drive.type;
    if (type === 'AWD') {
      const f = this.frontShare;
      return ((a + b) / 2) * f + ((c + d) / 2) * (1 - f);
    }
    return type === 'FWD' ? (a + b) / 2 : (c + d) / 2;
  }

  /** 回傳驅動扭力、折算到輪軸的引擎慣量，以及煞車扭力。 */
  private drivetrain(input: DriveInput, dt: number) {
    const p = this.power;
    p.automatic = this.options.transmission === 'auto';
    p.manualClutch = this.options.clutch === 'manual';
    const driven = this.drivenSpeed();
    let traction = 1;
    // 每輪一具馬達的車由 quadSplit 各輪自己收力，不用把總動力切掉
    if (this.options.esc !== 'off' && !this.car.drive.awd?.quad) {
      // 循跡控制：驅動輪空轉時收掉部分動力；運動模式容許明顯打滑
      const sport = this.options.esc === 'sport';
      // 和驅動輪「自己的」行進速度比：打滿方向盤時前輪走的圈比車身大，拿車速比會誤判成空轉
      const spin = (Math.abs(driven) * this.car.wheelRadius - Math.abs(this.drivenGround)) / slipBase(this.speed);
      // 低速放寬；任何時候都只降低動力，不會切斷
      const slow = 1 - smoothstep(4, 11, Math.abs(this.speed));
      traction = sport
        ? lerp(1, 0.35, clamp((spin - 0.35) / 0.4, 0, 1))
        : lerp(1, lerp(0.2, 0.45, slow), clamp((spin - lerp(0.09, 0.2, slow)) / lerp(0.16, 0.4, slow), 0, 1));
    }
    const out = p.step({
      throttle: input.throttle, brake: input.brake, clutch: input.clutch, driven, speed: this.speed, traction,
      handbrake: this.handbrake > 0.3, hold: this.sliding > 0.5, density: airDensity(this.altitude),
    }, dt);
    const swap = p.automatic && p.gear < 0; // 自排倒車時油門與煞車對調
    const pedal = swap ? input.throttle : input.brake;
    this.braking = pedal > 0.05;
    return {
      ...out,
      accel: swap ? input.brake : input.throttle,
      brake: pedal * this.car.mass * 3.1 * this.car.brake.power * (this.car.wheelRadius / 0.295),
    };
  }

  /**
   * 轉向分兩種情況，依車身滑移角平順切換：
   *
   * 沒有滑動：搖桿行程對應前輪側滑角，推到底剛好是輪胎極限（做法參考 AC Advanced Gamepad Assist，MIT）。
   * 等於速度感應轉向，高速時不會打過頭。
   *
   * 滑動中：解除限制，打到底就是前輪的最大轉角。放手時回正力矩把前輪拉向車子實際行進的方向，
   * 也就是真車甩尾時方向盤自己轉回去的現象；反打輔助只是把前輪留在抓地最好的角度附近。
   */
  private steer(input: number, dt: number, direct = false): void {
    this.steerInput = input;
    const { max, rate, reach } = this.car.steer;
    const { peakFront } = this.car.tire;
    const right = new Vector3().crossVectors(this.fwd, this.up);
    this.yawRate = -this.angvel.dot(this.up);
    const moving = smoothstep(2, 5, this.speed);
    this.slipAngle = Math.atan2(this.velocity.dot(right), Math.max(Math.abs(this.speed), 1)) * smoothstep(1, 3, this.velocity.length());
    const lever = this.car.wheelBase * (1 - this.car.frontWeight);
    // 前輪位置的行進方向；前輪對準它就沒有側向力
    const course = this.speed > 1 ? Math.atan2(this.velocity.dot(right) + this.yawRate * lever, this.speed) : 0;

    if (direct) {
      // 真的方向盤：手轉多少前輪就轉多少，反打與回正都由玩家自己來
      this.sliding = smoothstep(SLIDE_FROM, SLIDE_FULL, Math.abs(this.slipAngle)) * moving;
      this.steerLimit = max;
      this.steerAngle = approach(this.steerAngle, input * max, dt * 14);
      return;
    }

    // 沒有滑動：高速回正略弱於 1，直線上才不會漂
    const speedy = smoothstep(4, 10, this.speed);
    const held = lerp(input * max, course * 0.94 + input * peakFront * reach, speedy);

    const loose = smoothstep(SLIDE_FROM, SLIDE_FULL, Math.abs(this.slipAngle)) * moving;
    this.sliding = loose;
    const rest = clamp(course * CASTER, -max, max);
    const open = rest + (input > 0 ? max - rest : max + rest) * input;
    // 反打輔助：以行進方向為中心，且車尾滑得越開，越不理會往彎內打的輸入
    const inward = input * this.slipAngle < 0 ? 1 - smoothstep(0.2, 0.55, Math.abs(this.slipAngle)) : 1;
    const guided = clamp(course + input * inward * peakFront * reach * 1.5, -max, max);
    const assisted = lerp(open, guided, COUNTER_ASSIST[this.options.counter]);
    const target = clamp(lerp(held, assisted, loose), -max, max);
    this.steerLimit = lerp(Math.min(max, lerp(max, peakFront * reach, speedy)), max, loose);

    // 往車尾滑出的方向打（反打）比較快；放手時由回正力矩帶動，力矩隨前輪側滑角變化
    const counter = (target - this.steerAngle) * this.slipAngle > 0;
    const torque = tireCurve(Math.abs(this.steerAngle - course) / peakFront, this.car.tire.falloff);
    const hands = Math.abs(input) > 0.05 ? 1 : lerp(1, 0.25 + 0.55 * torque, loose);
    this.steerAngle = approach(this.steerAngle, target, dt * rate * hands * (counter ? 1 + 0.6 * loose : 1));
  }

  private castWheels(): void {
    const rest = SPRING_REST + this.lift;
    const max = RAY_LIFT + rest + this.car.wheelRadius;
    for (const w of this.wheels) {
      const o = w.mount.clone().addScaledVector(UP, RAY_LIFT).applyQuaternion(this.rotation).add(this.position);
      this.ray.origin = o;
      this.ray.dir = { x: -this.up.x, y: -this.up.y, z: -this.up.z };
      const hit = this.world.castRayAndGetNormal(
        this.ray,
        max,
        true,
        undefined,
        groups(CAR_GROUP, ROAD_GROUP),
        undefined,
        this.body,
      );
      w.grounded = !!hit && hit.normal.y > 0.3;
      if (hit && w.grounded) {
        w.compression = max - hit.timeOfImpact;
        w.contact.copy(o).addScaledVector(this.up, -hit.timeOfImpact);
        w.normal.copy(hit.normal as Vector3);
      } else {
        w.compression = 0;
        w.load = w.fx = w.fy = 0;
        w.slip = 0;
        w.slideSpeed = 0;
      }
      w.length = rest - Math.min(w.compression, rest);
    }
  }

  /** 阿克曼轉向：內側前輪轉得比外側多，兩輪繞同一個圓心；甩尾時兩輪平行 */
  private ackermann(w: Wheel): number {
    const a = this.steerAngle;
    const tan = Math.tan(a);
    const own = Math.atan(tan / (1 + (Math.sign(w.mount.x) * (this.car.track / 2) * tan) / this.car.wheelBase));
    return lerp(own, a, Math.max(this.sliding, smoothstep(DIFF_FREE[0], DIFF_FREE[1], Math.abs(this.speed))));
  }

  /** 計算懸吊負載，並回傳接地點在輪胎座標系的速度。 */
  private suspension(w: Wheel, i: number): Contact {
    const heading = this.fwd.clone();
    // 右轉時輪子繞車頂軸轉負角度；四輪轉向的後輪同向轉一點
    if (w.front) heading.applyAxisAngle(this.up, -this.ackermann(w));
    else if (this.rearAngle) heading.applyAxisAngle(this.up, -this.rearAngle);
    if (!w.grounded) return { heading, side: new Vector3(), vLong: 0, vLat: 0 };

    const arm = w.contact.clone().sub(this.com);
    const pv = new Vector3().crossVectors(this.angvel, arm).add(this.velocity);
    const closing = -pv.dot(w.normal);
    const axle = w.front ? 0 : 1;
    const s = this.car.suspension;
    let load = w.compression * this.spring[axle] + closing * this.damper[axle] * (closing > 0 ? 0.85 : 1.2);
    load += (w.compression - this.wheels[i ^ 1].compression) * (w.front ? s.rollFront : s.rollRear);
    if (w.compression > 0.2) load += (w.compression - 0.2) * 110000; // 觸底緩衝
    // 底板碰到路面：像很硬的止檔，同時產生摩擦
    const low = this.car.floorGap === undefined ? 0 : w.compression - s.sag - this.car.floorGap;
    if (low > 0) {
      load += low * 420000;
      this.scrape += low * 420000;
    }
    w.load = clamp(load, 0, this.car.mass * 9.81 * 2);

    heading.addScaledVector(w.normal, -heading.dot(w.normal)).normalize();
    const side = new Vector3().crossVectors(heading, w.normal);
    return { heading, side, vLong: pv.dot(heading), vLat: pv.dot(side) };
  }

  private grip(w: Wheel): number {
    // 負載越大，單位抓地略降，重量轉移才會影響平衡
    const sensitivity = clamp(1.06 - w.load * 0.000026, 0.8, 1.06);
    const { gripFront, gripRear, slickLoss } = this.car.tire;
    const surface = Math.max(0.15, 1 - (1 - this.gripScale) * slickLoss);
    return w.load * surface * (w.front ? gripFront : gripRear) * sensitivity * this.tyreGrip(this.wheels.indexOf(w));
  }

  /** 胎溫造成的抓地比例：冷的時候硬、過熱時滑，中間是工作溫度 */
  private tyreGrip(i: number): number {
    const t = this.car.warmup;
    if (!t) return 1;
    const [lo, hi] = t.tyre;
    const heat = this.tyreHeat[i];
    return lerp(t.cold, 1, smoothstep(AIR, lo, heat)) * lerp(1, 0.8, smoothstep(hi, hi + 50, heat));
  }

  /** 煞車溫度造成的煞車力比例：碳纖維碟盤冷的時候咬不住，過熱會衰退 */
  private brakeGrip(): number {
    const [lo, hi] = this.car.warmup!.brake;
    const one = (heat: number) => lerp(0.75, 1, smoothstep(AIR, lo, heat)) * lerp(1, 0.7, smoothstep(hi, hi + 280, heat));
    const f = this.car.brake.front;
    return one(this.brakeHeat[0]) * f + one(this.brakeHeat[1]) * (1 - f);
  }

  /** 胎面與碟盤的升溫、降溫 */
  private heat(brake: number, dt: number): void {
    const v = Math.abs(this.speed);
    this.wheels.forEach((w, i) => {
      // 滑動摩擦加上胎體反覆變形；車速越快散熱越好
      const work = Math.hypot(w.fx, w.fy) * w.slideSpeed * 0.55 + w.load * v * 0.036;
      this.tyreHeat[i] = clamp(this.tyreHeat[i] + ((work - (this.tyreHeat[i] - AIR) * (26 + v * 2.6)) / 6200) * dt, AIR, 190);
    });
    const { front } = this.car.brake;
    const real = Math.min((brake / this.car.wheelRadius) * v, this.car.mass * 48 * v); // 輪胎抓不住的部分不會變成熱
    [front, 1 - front].forEach((share, i) => {
      this.brakeHeat[i] = clamp(this.brakeHeat[i] + ((real * share) / 3400 - (this.brakeHeat[i] - AIR) * (0.02 + v * 0.0011)) * dt, AIR, 1250);
    });
  }

  /** 合成滑移：縱向與側向共用同一份抓地力。 */
  private slipOf(w: Wheel, c: Contact) {
    const vd = slipBase(c.vLong);
    const kappa = (w.angularVelocity * this.car.wheelRadius - c.vLong) / vd;
    const tan = c.vLat / vd;
    const { peakFront, peakRear, falloff } = this.car.tire;
    const rho = Math.hypot(kappa / PEAK_SLIP, tan / (w.front ? peakFront : peakRear));
    // 每單位 ρ 的力；ρ 趨近 0 時為曲線起始斜率
    const stiffness = this.grip(w) * (rho > 1e-3 ? tireCurve(rho, falloff) / rho : falloff * Math.tan(Math.PI / (2 * falloff)));
    return { vd, kappa, tan, rho, stiffness };
  }

  /**
   * 四驅的前輪分配。模式可以改基本分配或改成兩驅；
   * 電子分配在後輪比前輪轉得快（打滑）時，依分配速度把扭力移到前輪，抓地恢復後再移回後輪。
   */
  private awdSplit(torque: number, dt: number): number {
    const awd = this.car.drive.awd!;
    const mode = awd.modes?.[this.diffMode];
    if (mode?.rwd) return (this.frontShare = 0);
    const base = mode?.front ?? awd.front;
    if (!awd.active) return (this.frontShare = base);
    const [fl, fr, rl, rr] = this.wheels;
    const v = Math.max(Math.abs(this.speed), 3);
    const spin = ((Math.abs(rl.angularVelocity + rr.angularVelocity) - Math.abs(fl.angularVelocity + fr.angularVelocity)) / 2) * this.car.wheelRadius / v;
    // 預判：要求的驅動力超過後輪抓得住的範圍（起步、低檔全油門）就先分到前輪
    const demand = smoothstep(0.3, 0.6, Math.abs(torque) / (this.car.mass * 9.81 * this.car.wheelRadius));
    const target = lerp(base, awd.active.max, Math.max(smoothstep(0.02, 0.12, spin), demand));
    this.frontShare = approach(this.frontShare || base, target, awd.active.rate * dt);
    return this.frontShare;
  }

  /**
   * 四具馬達：總扭力先依前後分配與各輪負重分下去，過彎時外側多、內側少（轉向力矩），
   * 每一輪再各自限制在「側向力用剩的抓地力」以內。輔助關閉時不限制，可以燒胎。
   */
  private quadSplit(contacts: Contact[], torque: number, front: number): number[] {
    const r = this.car.wheelRadius;
    const load = this.wheels.map((w) => Math.max(w.load, 1));
    // 起步時重量往後壓，扭力跟著往後移；拉手煞車時馬達不出力
    front = lerp(front, (load[0] + load[1]) / (load[0] + load[1] + load[2] + load[3]), 0.85);
    if (this.handbrake > 0.3) torque = 0;
    const turn = clamp(this.steerAngle * 4, -1, 1) * this.car.drive.awd!.yaw;
    const free = this.options.esc === 'off' ? 3 : this.options.esc === 'sport' ? 1.35 : 1;
    return this.wheels.map((w, i) => {
      const mate = load[i ^ 1];
      const axleShare = w.front ? front : 1 - front;
      const outer = (i % 2 === 0 ? 1 : -1) * turn; // 左輪（0、2）在右轉時是外側
      const want = torque * axleShare * clamp(load[i] / (load[i] + mate) + outer * 0.5, 0, 1);
      const limit = this.grip(w);
      const side = clamp(Math.abs(w.fy) / Math.max(limit, 1), 0, 0.95);
      const most = limit * Math.sqrt(1 - side * side) * r * free * (w.grounded ? 1.04 : 0.1);
      // 已經空轉的那一輪自己收力
      const slip = Math.max(0, (Math.abs(w.angularVelocity) * r - Math.abs(contacts[i].vLong)) / slipBase(contacts[i].vLong) - 0.1);
      return clamp(want, -most, most) / (1 + slip * (free > 2 ? 0 : 6 / free));
    });
  }

  /** 更新四輪轉速。輪胎很「硬」，用半隱式積分才穩定。 */
  private spinWheels(contacts: Contact[], axle: { torque: number; inertia: number; brake: number }, dt: number): void {
    const { car, handbrake } = this;
    const r = car.wheelRadius;
    const { type, awd, lsdPreload, lsdRatio } = car.drive;
    const front = type === 'FWD' ? 1 : type === 'RWD' ? 0 : this.awdSplit(axle.torque, dt);
    // 主動後差速器：過彎時把扭力移到外側後輪
    const quad = awd?.quad ? this.quadSplit(contacts, axle.torque, front) : null;
    const vector = awd ? clamp(this.steerAngle * 4, -1, 1) * awd.yaw * (Math.abs(axle.torque) * (1 - front) + 250 * smoothstep(3, 10, this.speed)) : 0;

    this.wheels.forEach((w, i) => {
      const c = contacts[i];
      const s = this.slipOf(w, c);
      const k = w.grounded ? s.stiffness / PEAK_SLIP / s.vd : 0;
      const share = (w.front ? front : 1 - front) / 2;
      const inertia = WHEEL_INERTIA + axle.inertia * share;
      // 索引 2 為左後輪，右轉（steer > 0）時在外側
      const torque = quad ? quad[i] : axle.torque * share + (w.front ? 0 : i === 2 ? vector : -vector) / 2;
      w.torque = torque;
      const denom = inertia + dt * r * r * k;
      let omega = (inertia * w.angularVelocity + dt * (torque + r * k * c.vLong)) / denom;

      const brake = (axle.brake * (w.front ? car.brake.front : 1 - car.brake.front)) / 2 + (ROLLING * r) / 4 + (w.front ? 0 : handbrake * 2500);
      omega = approach(omega, 0, (brake * dt) / denom);

      // 滑移率上限：煞車時防鎖死；手煞車保留部分側向抓地，車尾是「滑出去」而不是立刻打轉
      if (Math.abs(c.vLong) > 2 && (axle.brake > 0 || handbrake > 0)) {
        const hand = w.front ? 0 : handbrake * car.handbrakeSlip * (this.options.esc === 'off' ? 1.15 : 1);
        const min = (Math.abs(c.vLong) * (1 - Math.max(ABS_SLIP[w.front ? 0 : 1], hand))) / r;
        if (omega * Math.sign(c.vLong) < min) omega = Math.sign(c.vLong) * min;
      }
      w.angularVelocity = omega;
    });

    const [fl, fr, rl, rr] = this.wheels;
    // 限滑差速器：把兩側轉速拉近，扭力上限為 lock。
    // 低速急彎時外側輪本來就該轉得比較快，只對「多出來的」空轉上鎖，不然外側輪會被倒著拖、把車頭推出去；
    // 速度快、甩尾或拉手煞車時恢復原本的鎖定，甩尾的手感不變
    const free = (1 - smoothstep(DIFF_FREE[0], DIFF_FREE[1], Math.abs(this.speed))) * (1 - this.sliding) * (1 - clamp(handbrake, 0, 1));
    const roll = new Map(this.wheels.map((w, i) => [w, w.grounded ? (contacts[i].vLong / r) * free : 0]));
    const couple = (a: Wheel[], b: Wheel[], lock: number) => {
      const mean = (g: Wheel[]) => g.reduce((s, w) => s + w.angularVelocity - roll.get(w)!, 0) / g.length;
      const diff = mean(a) - mean(b);
      const move = Math.min(Math.abs(diff) / 2, (lock * dt) / (WHEEL_INERTIA * a.length)) * Math.sign(diff);
      for (const w of a) w.angularVelocity -= move;
      for (const w of b) w.angularVelocity += move;
    };
    if (quad) return; // 每輪一具馬達，輪子之間沒有機械連結
    if (awd && handbrake < 0.1 && front > 0) couple([fl, fr], [rl, rr], awd.center[this.diffMode] * (awd.active ? front / Math.max(awd.active.max, 0.01) + 0.25 : 1)); // 拉手煞車時中央差速器分離
    if (this.options.lsd) {
      const lock = lsdPreload + lsdRatio * Math.abs(axle.torque);
      if (type !== 'RWD') couple([fl], [fr], lock * (awd ? 0.3 : 1));
      if (type !== 'FWD') couple([rl], [rr], lock);
    }
  }

  private tireForce(w: Wheel, c: Contact, parked: boolean, dt: number): Vector3 {
    if (!w.grounded) return new Vector3();
    let fx: number;
    let fy: number;
    if (parked) {
      // 幾乎停住時直接抵銷速度，車子才不會在坡上慢慢滑
      const limit = this.grip(w);
      const cancel = (v: number) => clamp((-v * this.car.mass * 0.15) / dt, -limit, limit);
      fx = cancel(c.vLong);
      fy = cancel(c.vLat);
      w.angularVelocity = c.vLong / this.car.wheelRadius;
      w.slip = 0;
      w.slideSpeed = 0;
    } else {
      const s = this.slipOf(w, c);
      w.kappa = s.kappa;
      w.alpha = Math.atan(s.tan);
      fx = (s.stiffness * s.kappa) / PEAK_SLIP;
      fy = (-s.stiffness * s.tan) / (w.front ? this.car.tire.peakFront : this.car.tire.peakRear);
      w.slideSpeed = Math.hypot(w.angularVelocity * this.car.wheelRadius - c.vLong, c.vLat);
      w.slip = clamp((s.rho - 1.1) / 2, 0, 1) * clamp(w.slideSpeed / 1.5, 0, 1);
    }
    w.fx = fx;
    w.fy = fy;
    return new Vector3().addScaledVector(w.normal, w.load).addScaledVector(c.heading, fx).addScaledVector(c.side, fy);
  }
}
