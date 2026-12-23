import * as THREE from 'three';
import { approach, clamp, damp, lerp, smoothstep } from '../core/math';
import { buildCar, CABIN_PARTS, FINE_PARTS, HEADLIGHT_OPEN, speedoMax, tachoMax } from './buildCar';
import { carUniforms, deformTyre, detailCarSurface, tyreUniforms, type TyreUniforms } from './carSurface';
import { groundOf, type CarSpec, type Paint } from './cars';
import { DIAL } from './textures';
import type { VehicleSim } from './VehicleSim';

export interface CarLook {
  paint: Paint;
  spoiler: boolean;
  flames: boolean;
}

const WHEELS = ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR'];
const FLAME_TIME = 0.09;
const corner = new THREE.Vector3();

/** 讓任何符合命名規則的車輛模型動起來：車輪、方向盤、頭燈、尾燈、噴火、水珠。 */
export class CarVisual {
  /** 頭燈翻起的程度，0~1 */
  headlights = 0;
  /** 0~1，雨天水珠 */
  wetness = 0;

  private nodes = new Map<string, THREE.Object3D>();
  private materials = new Map<string, THREE.MeshPhysicalMaterial>();
  private readonly flame: THREE.Group[] = [];
  private readonly flameMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(9, 3.4, 0.8),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  private readonly outlets: THREE.Object3D[] = [];
  private readonly outletAt: THREE.Vector3[] = [];
  private flameTime = 0;
  private flames = true;
  private detailed = false;
  private readonly surface = carUniforms();
  private tyres: TyreUniforms[] = [];
  /** 前後煞車碟盤的溫度（攝氏） */
  private readonly heat = [80, 80];
  private wipe = 0;
  private needle = 0;
  /** 髒污程度 0~1，開越久越髒，雨天會洗掉 */
  dirt = 0.06;

  constructor(
    readonly root: THREE.Object3D,
    readonly car: CarSpec,
  ) {
    this.rebind();

    // 每一支尾管都噴火（四出排氣是 exhaust、exhaust_2～exhaust_4）
    const tips = ['exhaust', ...[2, 3, 4, 5, 6].map((i) => `exhaust_${i}`)].map((n) => this.nodes.get(n)).filter((n) => !!n);
    for (const tip of tips.length ? tips : [root]) {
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
      if (/^paint_/.test(name)) detailCarSurface(m, s, 'paint');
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

  /** 車內視角時玻璃要透明一點，從外面看則偏深 */
  private cabinShown: boolean | null = null;

  set cockpit(on: boolean) {
    const m = this.materials.get('glass');
    if (m) m.opacity = on ? 0.1 : 0.42;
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
      else if (FINE_PARTS.has(o.name)) o.visible = this.detailed;
    });
  }

  /** CarSpec.modelUrl 有值時載入 .glb；沒有設定或載入失敗時用車身產生器。 */
  static async create(car: CarSpec): Promise<CarVisual> {
    const url = car.modelUrl;
    if (url) {
      try {
        const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
        const gltf = await new GLTFLoader().loadAsync(url);
        gltf.scene.traverse((o) => {
          if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
        });
        return new CarVisual(gltf.scene, car);
      } catch (err) {
        console.warn(`無法載入車輛模型 ${url}，改用內建模型`, err);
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
      n.rotation.set(w.spin % (Math.PI * 2), w.front ? -sim.steerAngle : 0, 0, 'YXZ');
    });
    const steering = this.nodes.get('steering_wheel');
    if (steering) steering.rotation.z = (sim.steerAngle / this.car.steer.max) * 4.2;

    this.headlights = approach(this.headlights, lightsOn ? 1 : 0, dt / 0.55);
    const lift = smoothstep(0, 1, this.headlights) * HEADLIGHT_OPEN;
    for (const n of ['headlight_L', 'headlight_R']) {
      const node = this.nodes.get(n);
      if (node) node.rotation.x = -lift;
    }
    this.glow('headlight_lens', this.headlights > 0.85 ? 6 : 0);
    this.glow('tail_light', sim.braking ? 2.4 : lightsOn ? 0.7 : 0.12);
    this.glow('reverse_light', sim.gear < 0 ? 3 : 0);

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

  /** 指針、雨刷 */
  private instruments(dt: number, sim: VehicleSim): void {
    const point = (name: string, k: number) => {
      const n = this.nodes.get(name);
      if (n) n.rotation.z = -THREE.MathUtils.degToRad(lerp(DIAL.start, DIAL.end, clamp(k, 0, 1)));
    };
    this.needle = damp(this.needle, sim.rpm, 22, dt);
    point('needle_rpm', this.needle / tachoMax(this.car));
    point('needle_speed', (Math.abs(sim.speed) * 3.6) / speedoMax);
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
        for (const t of [m.map, m.normalMap, m.emissiveMap, m.clearcoatNormalMap]) t?.dispose();
        m.dispose();
      }
    });
  }

  private glow(name: string, intensity: number): void {
    const m = this.materials.get(name);
    if (m) m.emissiveIntensity = intensity;
  }
}
