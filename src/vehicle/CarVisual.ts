import * as THREE from 'three';
import { approach, clamp, damp, lerp, smoothstep } from '../core/math';
import { buildCar, CABIN_PARTS, FINE_PARTS, HEADLIGHT_OPEN, speedoMax, tachoMax } from './buildCar';
import { carUniforms, deformTyre, detailCarSurface, tyreUniforms, wrapPaint, type TyreUniforms } from './carSurface';
import { bodyBase, groundOf, type CarSpec, type Paint } from './cars';
import { DIAL } from './textures';
import { DriverVisual } from '../driver/DriverVisual';
import { cabinGlow, GLB_CABIN, loadGlbCar, type CabinGlow } from './glbCar';
import { valueOf } from './custom/parts';
import { mountParts, wrapUniforms } from './custom/mount';
import type { VehicleSim } from './VehicleSim';

export interface CarLook {
  paint: Paint;
  spoiler: boolean;
  flames: boolean;
}

const WHEELS = ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR'];
const FLAME_TIME = 0.09;
const corner = new THREE.Vector3();
const TURN = new THREE.Quaternion();
const AXIS = new THREE.Vector3(0, 0, 1);

/** 讓任何符合命名規則的車輛模型動起來：車輪、方向盤、頭燈、尾燈、噴火、水珠。 */
export class CarVisual {
  /** 頭燈翻起的程度，0~1 */
  headlights = 0;
  /** 0~1，雨天水珠 */
  wetness = 0;

  private nodes = new Map<string, THREE.Object3D>();
  private materials = new Map<string, THREE.MeshPhysicalMaterial>();
  private flame: THREE.Group[] = [];
  private readonly flameMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(9, 3.4, 0.8),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  private outlets: THREE.Object3D[] = [];
  private outletAt: THREE.Vector3[] = [];
  private flameTime = 0;
  private flames = true;
  private detailed = false;
  private readonly surface = carUniforms();
  private tyres: TyreUniforms[] = [];
  /** 前後煞車碟盤的溫度（攝氏） */
  private readonly heat = [80, 80];
  private wipe = 0;
  private needle = 0;
  private gaugeBoost = 0;
  /** 機油溫度（攝氏），類比油溫表用 */
  oil = 85;
  /** 車門打開的程度 0~1，doorsOpen 是目標 */
  private readonly doors = { L: 0, R: 0 };
  /** true 是兩邊都開 */
  doorsOpen: boolean | 'L' | 'R' = false;

  /** 有會開的車門（單座賽車沒有） */
  get hasDoors(): boolean {
    return !!this.nodes.get('door_L_hinge');
  }

  /** 馬上關上，不演關門的動作 */
  shutDoors(): void {
    this.doorsOpen = false;
    this.doors.L = this.doors.R = 0;
  }

  /** 這一側的車門開了多少 */
  doorAt(side: 'L' | 'R'): number {
    return this.doors[side];
  }
  /** 主動尾翼：升起的程度、立起來當空氣煞車的程度 */
  private wingUp = 0;
  private airbrake = 0;
  /** 髒污程度 0~1，開越久越髒，雨天會洗掉 */
  dirt = 0.06;

  constructor(
    readonly root: THREE.Object3D,
    public car: CarSpec,
    private readonly glow_: CabinGlow | null = null,
  ) {
    if (car.custom) {
      mountParts(root, car);
      wrapUniforms(this.surface, car.custom);
    }
    this.rebind();
    this.findOutlets();
  }

  /** 找出尾管口，各放一團火焰 */
  private findOutlets(): void {
    const { car, root } = this;
    for (const f of this.flame) {
      f.removeFromParent();
      f.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
    }
    this.flame = [];
    this.outlets = [];
    this.outletAt = [];
    // 每一支尾管都噴火（四出排氣是 exhaust、exhaust_2～exhaust_4）
    const tips = ['exhaust', ...[2, 3, 4, 5, 6].map((i) => `exhaust_${i}`)].map((n) => this.nodes.get(n)).filter((n) => !!n);
    for (const tip of tips.length || car.electric ? tips : [root]) {
      const flame = new THREE.Group();
      for (const [r, len, c] of [[0.05, 0.5, 1], [0.028, 0.28, 2.2]]) {
        const geo = new THREE.ConeGeometry(r, len, 12, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -len / 2);
        const mat = this.flameMat.clone();
        mat.color.multiplyScalar(c);
        flame.add(new THREE.Mesh(geo, mat));
      }
      flame.visible = false;
      tip.add(flame);
      this.flame.push(flame);
      this.outlets.push(tip);
    }
  }

  /**
   * 改裝車換零件：不用重新載入模型，直接換成新規格。不是同一台改裝車就回傳 false。
   */
  restyle(car: CarSpec): boolean {
    if (!car.custom || this.car.id !== car.id || !this.glow_) return false;
    this.car = car;
    const base = bodyBase(car);
    const body = this.root.getObjectByName('glb_body')!;
    body.position.y = base;
    this.glow_.uFloor.value = base;
    mountParts(this.root, car);
    wrapUniforms(this.surface, car.custom);
    this.surface.uGround.value = groundOf(car);
    this.rebind();
    this.findOutlets();
    this.cabinShown = null;
    // 螢幕換了版面：下一幀重新接貼圖
    return true;
  }

  /** 依名稱重新找出節點與材質；材質被替換後要再呼叫一次。 */
  rebind(): void {
    this.nodes = new Map();
    this.materials = new Map();
    this.root.traverse((o) => {
      if (o.name && !this.nodes.has(o.name)) this.nodes.set(o.name, o);
      if (!(o instanceof THREE.Mesh)) return;
      for (const m of [o.material].flat() as THREE.MeshPhysicalMaterial[]) if (m.name) this.materials.set(m.name, m);
    });
  }

  /** 金屬片車漆、髒污、玻璃水珠與輪胎變形。高畫質才開。 */
  enableDetail(): void {
    this.detailed = true;
    const s = this.surface;
    s.uGround.value = groundOf(this.car);
    for (const [name, m] of this.materials) {
      if (/^paint_/.test(name)) detailCarSurface(m, s, 'paint', !!this.car.custom);
      else if (/^(trim|chrome|tail_light|headlight_lens)/.test(name)) detailCarSurface(m, s, 'trim');
      else if (name === 'glass') {
        m.normalScale.setScalar(0);
        detailCarSurface(m, s, 'glass');
      }
    }
    this.tyres = WHEELS.map((name) => {
      const u = tyreUniforms(this.car.wheelRadius);
      this.nodes.get(name)?.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || !/^tyre/.test(o.name)) return;
        o.material = (o.material as THREE.Material).clone();
        deformTyre(o.material as THREE.MeshPhysicalMaterial, u);
      });
      return u;
    });
    // 雨刷軸心換算到車身座標，玻璃上的水珠才知道哪裡被刮過
    const up = new THREE.Vector3(0, 1, 0);
    [0, 1].forEach((i) => {
      const w = this.nodes.get(`wiper_${i}`);
      if (!w) return;
      s.uWiper.value[i].copy(w.position).add(w.parent!.position);
      s.uGlassUp.value.copy(up.clone().applyEuler(new THREE.Euler(w.rotation.x, 0, 0)));
    });
  }

  /** 沒有車身細節的畫質：改裝車的貼膜另外加上去 */
  enableWrap(): void {
    this.surface.uGround.value = groundOf(this.car);
    const m = this.materials.get('paint_upper');
    if (this.car.custom && !this.detailed && m) wrapPaint(m, this.surface);
  }

  /** 車內視角時玻璃要透明一點，從外面看則偏深 */
  private cabinShown: boolean | null = null;

  set cockpit(on: boolean) {
    const m = this.materials.get('glass');
    if (m) m.opacity = on ? 0.1 : this.driver ? 0.26 : 0.42;
    if (this.driver) this.driver.headless = on;
  }

  /** 坐在駕駛座上的人；車款沒有掛載點時是 null */
  driver: DriverVisual | null = null;
  /** 目前坐的是誰 */
  who = '';
  private lastSpeed = 0;
  private push = 0;

  /** 讓駕駛坐上車 */
  async seat(lod: number, who: string): Promise<void> {
    const body = this.root.getObjectByName('glb_body');
    if (!body || !this.car.driver) return;
    try {
      this.driver = await DriverVisual.load(body, this.car.driver, lod, this.glow_, who);
      this.who = who;
    } catch (err) {
      console.warn('無法載入駕駛模型', err);
    }
  }

  private drive(dt: number, sim: VehicleSim, wheel: number): void {
    if (!this.driver || dt <= 0) return;
    this.push = damp(this.push, clamp((sim.speed - this.lastSpeed) / dt, -15, 15), 8, dt);
    this.lastSpeed = sim.speed;
    const { throttle, brake, clutch, handbrake } = sim.controls;
    this.driver.update(dt, {
      wheel, throttle, brake, handbrake, clutch: clutch > 0.02 ? clutch : null, gear: sim.gear, shiftTime: this.car.shiftTime,
      speed: sim.speed, lateral: sim.speed * sim.yawRate, accel: this.push,
    });
  }

  /**
   * 中控台螢幕四角（左上、右上、右下、左下）在畫面上的 CSS 像素位置。
   * 有任何一角在畫面外或鏡頭後方就回傳 null。
   */
  dashQuad(camera: THREE.Camera, width: number, height: number): number[] | null {
    const screen = this.root.getObjectByName('unit_screen') as THREE.Mesh | undefined;
    if (!screen?.visible) return null;
    const out: number[] = [];
    for (const [x, y] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
      const p = screen.localToWorld(corner.set(x * 0.125, y * 0.07325, 0)).project(camera);
      if (p.z < -1 || p.z > 1 || Math.abs(p.x) > 0.98 || Math.abs(p.y) > 0.98) return null;
      out.push(((p.x + 1) / 2) * width, ((1 - p.y) / 2) * height);
    }
    return out;
  }

  /** 接上車機的畫面。brightness 依環境明暗調整 */
  setScreen(map: THREE.Texture, brightness: number): void {
    const m = this.materials.get('unit_screen');
    if (!m) return;
    if (m.emissiveMap !== map) {
      m.emissiveMap = map;
      m.needsUpdate = true;
    }
    m.emissiveIntensity = brightness;
  }

  /** 車內零件只在車內視角與照片模式畫；細小的外部零件只在有車輛細節的畫質畫 */
  showParts(cabin: boolean): void {
    if (cabin === this.cabinShown) return;
    this.cabinShown = cabin;
    this.root.traverse((o) => {
      if (CABIN_PARTS.has(o.name)) o.visible = cabin;
      else if (this.glow_ && GLB_CABIN.test(o.name)) o.visible = cabin;
      else if (FINE_PARTS.has(o.name)) o.visible = this.detailed;
    });
  }

  /** CarSpec.modelUrl 有值時載入 .glb；沒有設定或載入失敗時用車身產生器。 */
  static async create(car: CarSpec, lod = 0): Promise<CarVisual> {
    if (car.modelUrl) {
      try {
        const glow = cabinGlow(car);
        return new CarVisual(await loadGlbCar(car, lod, glow), car, glow);
      } catch (err) {
        console.warn(`無法載入車輛模型 ${car.modelUrl}，改用內建模型`, err);
      }
    }
    return new CarVisual(buildCar(car), car);
  }

  setLook(look: CarLook): void {
    const p = look.paint;
    const upper = this.materials.get('paint_upper');
    upper?.color.setHex(p.upper);
    const lower = this.materials.get('paint_lower');
    lower?.color.setHex(p.lower);
    if (upper) upper.metalness = p.metalness ?? 0;
    if (lower && p.lower === p.upper) lower.metalness = p.metalness ?? 0;
    this.surface.uFlake.value = clamp((p.metalness ?? 0) * 2.2, 0, 1);
    const spoiler = this.nodes.get('spoiler');
    if (spoiler) spoiler.visible = look.spoiler;
    this.flames = look.flames;
  }

  /** 排氣管口的世界座標 */
  tips(): readonly THREE.Vector3[] {
    this.outlets.forEach((o, i) => (this.outletAt[i] ??= new THREE.Vector3()).setFromMatrixPosition(o.matrixWorld));
    return this.outletAt;
  }

  /** 收油回火時呼叫 */
  backfire(): void {
    if (this.flames) this.flameTime = FLAME_TIME;
  }

  update(dt: number, sim: VehicleSim, lightsOn: boolean): void {
    sim.wheels.forEach((w, i) => {
      const n = this.nodes.get(WHEELS[i]);
      if (!n) return;
      const tyre = this.tyres[i];
      // 胎壁隨負重壓扁，輪心跟著略降
      const squash = tyre ? clamp(w.load / 9000, 0, 1.6) * 0.022 : 0;
      if (tyre) tyre.uSquash.value = damp(tyre.uSquash.value, squash, 20, dt);
      n.position.set(w.mount.x, w.mount.y - w.length - (tyre?.uSquash.value ?? 0), w.mount.z);
      const caliper = this.nodes.get(WHEELS[i].replace('wheel', 'caliper'));
      caliper?.position.copy(n.position);
      if (caliper) caliper.rotation.y = w.front ? -sim.steerAngle : 0;
      // 外傾角：上緣往車內倒
      const camber = this.car.custom ? valueOf(this.car.custom, w.front ? 'camberF' : 'camberR') * (Math.PI / 180) * Math.sign(w.mount.x) : 0;
      n.rotation.set(w.spin % (Math.PI * 2), w.front ? -sim.steerAngle : 0, -camber, 'YZX');
      if (caliper) caliper.rotation.z = -camber;
      // 開放輪的懸吊臂：一端固定在車身，跟著輪子上下轉
      const arm = this.nodes.get(WHEELS[i].replace('wheel', 'arms'));
      if (arm) {
        const reach = Math.abs(w.mount.x) - 0.15 - Math.abs(arm.position.x);
        arm.rotation.z = Math.sign(w.mount.x) * Math.atan((n.position.y - groundOf(this.car) - this.car.wheelRadius) / reach);
      }
    });
    const steering = this.nodes.get('steering_wheel');
    if (steering) steering.rotation.z = (sim.steerAngle / this.car.steer.max) * (this.wheelTurn ?? this.car.yoke ?? 4.2);
    this.drive(dt, sim, steering?.rotation.z ?? 0);

    // 這一幀剛移動過車子，矩陣要先更新，不然座艙光與髒污會差一幀
    this.root.updateWorldMatrix(true, false);
    this.headlights = approach(this.headlights, lightsOn ? 1 : 0, dt / 0.55);
    const lift = smoothstep(0, 1, this.headlights) * HEADLIGHT_OPEN;
    for (const n of ['headlight_L', 'headlight_R']) {
      const node = this.nodes.get(n);
      if (node) node.rotation.x = -lift;
    }
    this.glow('headlight_lens', this.headlights > 0.85 ? 6 : 0);
    this.glow('tail_light', sim.braking ? 2.4 : lightsOn ? 0.7 : 0.12);
    this.glow('reverse_light', sim.gear < 0 ? 3 : 0);

    if (this.glow_) this.moving(dt, sim, lightsOn);
    this.instruments(dt, sim);
    this.brakes(dt, sim);
    if (this.detailed) this.weather(dt, sim);

    for (const n of ['paint_upper', 'paint_lower']) this.materials.get(n)?.clearcoatNormalScale?.setScalar(this.wetness * 0.9);
    if (!this.detailed) this.materials.get('glass')?.normalScale?.setScalar(this.wetness * 0.8);
    this.glow('gauge', lightsOn ? 1.1 : 0.35);

    this.flameTime = Math.max(0, this.flameTime - dt);
    for (const flame of this.flame) {
      flame.visible = this.flameTime > 0;
      const k = this.flameTime / FLAME_TIME;
      flame.scale.set(0.7 + k * 0.6, 0.7 + k * 0.6, 0.4 + Math.random() * 0.8);
    }
  }

  /** Blender 車款會動的部分：車門、主動尾翼、座艙光 */
  private moving(dt: number, sim: VehicleSim, lightsOn: boolean): void {
    const cabin = this.car.cabin!;
    for (const [name, side] of [['door_L_hinge', 1], ['door_R_hinge', -1]] as const) {
      const n = this.nodes.get(name);
      const key = side > 0 ? 'L' : 'R';
      const open = (this.doors[key] = approach(this.doors[key], this.doorsOpen === true || this.doorsOpen === key ? 1 : 0, dt / (this.doorsOpen === true ? 1.4 : 0.9)));
      const swing = smoothstep(0, 1, open);
      if (n && cabin.doors === 'swing') n.rotation.y = -side * 1.08 * swing;
      // 剪刀門：先往外推一點點離開門框，再往上掀
      else if (n) n.rotation.set(-1.05 * swing, 0, -side * 0.16 * smoothstep(0, 0.25, open));
    }
    const v = Math.abs(sim.speed);
    const up = v > 22 ? 1 : v < 14 ? 0 : this.wingUp > 0.5 ? 1 : 0;
    this.wingUp = approach(this.wingUp, up, dt / 0.9);
    this.airbrake = approach(this.airbrake, sim.braking && v > 25 ? 1 : 0, dt / 0.22);
    const wing = this.nodes.get('wing');
    if (wing) {
      wing.userData.y ??= wing.position.y;
      wing.position.y = wing.userData.y + 0.11 * smoothstep(0, 1, this.wingUp) + 0.03 * this.airbrake;
      wing.rotation.x = 0.1 * this.wingUp + 0.5 * this.airbrake;
    }
    this.glow_!.uToCar.value.copy(this.root.matrixWorld).invert();
    if (this.car.custom) this.surface.uToCar.value.copy(this.glow_!.uToCar.value);
    // 螢幕全天都亮，白天被日光蓋過
    this.glow_!.uDash.value.setRGB(...cabin.glow.color).multiplyScalar(lightsOn ? 9 : 5);
    const under = this.materials.get('underglow') as unknown as THREE.ShaderMaterial | undefined;
    if (under) under.uniforms.uPower.value = lightsOn ? 1 : 0.12;
  }

  /** 儀表螢幕與第二螢幕（方向盤中央或全息投影）；沒有的車不做事 */
  get hasPano(): boolean {
    return this.materials.has('pano_screen') || this.materials.has('yoke_screen');
  }

  setPano(main: THREE.Texture, yoke: THREE.Texture, brightness: number): void {
    for (const [name, map] of [['pano_screen', main], ['yoke_screen', yoke], ['holo_screen', yoke]] as const) {
      const m = this.materials.get(name);
      if (!m) continue;
      if (m.emissiveMap !== map) {
        m.emissiveMap = map;
        m.emissive.setRGB(1, 1, 1);
        m.needsUpdate = true;
      }
      m.emissiveIntensity = brightness * 1.25;
    }
  }

  /** 用真的方向盤時：打到底是幾度（弧度），畫面上的方向盤和手上的轉一樣多 */
  wheelTurn: number | null = null;

  /** 方向盤轉到底是 ±1，螢幕上顯示用 */
  steerShown(sim: VehicleSim): number {
    return sim.steerAngle / this.car.steer.max;
  }

  /** 指針、雨刷 */
  private instruments(dt: number, sim: VehicleSim): void {
    const point = (name: string, k: number) => {
      const n = this.nodes.get(name);
      if (!n) return;
      // 錶面朝後又傾斜：節點本身帶著轉 180° 的角度，只改 rotation.z 會把它蓋掉，指針就差半圈
      const rest = (n.userData.rest ??= n.quaternion.clone()) as THREE.Quaternion;
      n.quaternion.copy(rest).multiply(TURN.setFromAxisAngle(AXIS, -THREE.MathUtils.degToRad(lerp(DIAL.start, DIAL.end, clamp(k, 0, 1)))));
    };
    this.needle = damp(this.needle, sim.rpm, 22, dt);
    point('needle_rpm', this.needle / tachoMax(this.car));
    point('needle_speed', (Math.abs(sim.speed) * 3.6) / speedoMax);
    if (this.nodes.has('needle_boost')) {
      this.gaugeBoost = damp(this.gaugeBoost, sim.boost * 1.7, 14, dt);
      point('needle_boost', this.gaugeBoost / 2.5);
      point('needle_oil', this.oil / 160);
      point('needle_volt', (13.9 - (sim.rpm < 1200 ? 0.5 : 0)) / 16);
    }
    // 雨越大刷越快；雨停時刷完這一趟才停
    if (this.wetness > 0.45 || this.wipe > 0) {
      this.wipe += dt * lerp(0.55, 1.05, this.wetness);
      if (this.wipe >= 1) this.wipe = this.wetness > 0.45 ? this.wipe % 1 : 0;
    }
    const s = this.surface;
    s.uPhase.value = this.wipe;
    const a = lerp(s.uSweep.value.x, s.uSweep.value.y, 0.5 - 0.5 * Math.cos(this.wipe * Math.PI * 2));
    for (const n of ['wiper_0', 'wiper_1']) {
      const w = this.nodes.get(n);
      if (w) w.rotation.z = -a;
    }
  }

  /** 煞車做的功變成熱，超過約 420 度開始發紅 */
  private brakes(dt: number, sim: VehicleSim): void {
    const v = Math.abs(sim.speed);
    [0.68, 0.32].forEach((share, i) => {
      if (this.car.warmup) return this.glow(i ? 'brake_disc_rear' : 'brake_disc', smoothstep(520, 1000, sim.brakeHeat[i]) * 3.2);
      const force = sim.braking ? this.car.mass * 7.5 * share : 0;
      this.heat[i] += ((force * v) / 13000) * dt - (this.heat[i] - 25) * (0.022 + v * 0.0011) * dt;
      this.glow(i ? 'brake_disc_rear' : 'brake_disc', smoothstep(400, 760, this.heat[i]) * 3.2);
    });
  }

  private weather(dt: number, sim: VehicleSim): void {
    const s = this.surface;
    s.uToCar.value.copy(this.root.matrixWorld).invert();
    s.uClock.value += dt;
    s.uWet.value = this.wetness;
    const v = Math.abs(sim.speed);
    // 約 25 公里變得很髒；下雨會洗掉一部分
    this.dirt = clamp(this.dirt + (v * dt) / (this.wetness > 0.4 ? 60000 : 25000) - this.wetness * dt * 0.0025, 0.02, 0.9);
    s.uDirt.value = this.dirt;
    for (const t of this.tyres) t.uUpAxis.value.set(0, 1, 0).transformDirection(this.root.matrixWorld);
  }

  dispose(): void {
    this.root.removeFromParent();
    this.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh || o instanceof THREE.LineSegments)) return;
      o.geometry.dispose();
      for (const m of [o.material].flat() as THREE.MeshPhysicalMaterial[]) {
        for (const t of [m.map, m.normalMap, /_screen$/.test(m.name) ? null : m.emissiveMap, m.clearcoatNormalMap]) t?.dispose();
        m.dispose();
      }
    });
  }

  private glow(name: string, intensity: number): void {
    const m = this.materials.get(name);
    if (m) m.emissiveIntensity = intensity;
  }
}
