import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { clamp } from '../core/math';
import type { Quality } from '../core/quality';
import type { City } from '../city/CityData';
import { CityKit } from '../city/kit';
import type { Environment } from '../env/Environment';
import { Level, type StreetNet } from '../levels/Level';
import { BARRIER_GROUP, groups, ROAD_GROUP, SOLID } from '../levels/RoadCollision';
import type { RoadQuery } from '../levels/RoadPath';
import { clearSight } from '../levels/sight';
import type { LevelDefinition } from '../levels/types';
import { EAST_END } from './layout';
import { bakeLights, VOLUME } from './lights';
import { geometryOf, NeonLife } from './life';
import { MAX_SPOTS, NeonMaterials, type Streets } from './materials';
import { LAYER, type V3 } from './mesh';
import { BIKES } from '../traffic/baked';
import { Parked } from '../city/Parked';
import type { PropTag } from '../city/Breakables';
import { lightOf } from '../city/junctions';
import { planNeon, signalLamps, type NeonPlan } from './plan';

/** 預烘焙倒影的範圍 */
const STREETS: Streets = { x0: -24, x1: 208, height: 32, z0: -14.8, slope: 0.0225, half: 9.6, cx: -72, cz: -17, cy: 2.2, radius: 52 };
/** 車身與玻璃的反射：沿街幾個拍攝點 */
const EYES = [170, 125, 80, 35, -10, -60];
/** 只在主畫面出現、倒影裡省略的細小零件 */
const FINE_LAYER = 1;
const DARK = { red: 0x300402, yellow: 0x2a1c02, green: 0x02240c };
const BRIGHT = { red: 0xff2a14, yellow: 0xffb020, green: 0x28ff70 };

/** 路面的即時鏡像：由路面底下往上看的鏡頭畫一次，路面 shader 再取用。plane 是路面（法線、常數），預設是 y = 0 */
const LEVEL = new THREE.Vector4(0, 1, 0, 0);
export class Mirror {
  readonly target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  readonly camera = new THREE.PerspectiveCamera();

  render(gl: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.PerspectiveCamera, at: THREE.Matrix4, hidden: THREE.Object3D[], plane = LEVEL): void {
    const size = gl.getDrawingBufferSize(new THREE.Vector2()).multiplyScalar(0.4).floor(); // 路面本來就會把倒影抹糊
    if (this.target.width !== size.x || this.target.height !== size.y) this.target.setSize(size.x, size.y);
    const c = this.camera;
    const p = new THREE.Vector3().setFromMatrixPosition(eye.matrixWorld);
    const look = new THREE.Vector3(0, 0, -1).transformDirection(eye.matrixWorld);
    const up = new THREE.Vector3(0, 1, 0).transformDirection(eye.matrixWorld);
    const n = new THREE.Vector3(plane.x, plane.y, plane.z);
    const flip = (v: THREE.Vector3) => v.addScaledVector(n, -2 * v.dot(n));
    flip(p).addScaledVector(n, -2 * plane.w);
    c.position.copy(p);
    c.up.copy(flip(up));
    c.lookAt(p.clone().add(flip(look)));
    c.projectionMatrix.copy(eye.projectionMatrix);
    c.projectionMatrixInverse.copy(eye.projectionMatrixInverse);
    c.updateMatrixWorld();
    at.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    snapshot(gl, hidden, () => {
      gl.setRenderTarget(this.target);
      gl.render(scene, c);
    });
  }
}
/** 暫時藏起一些東西、不重算陰影地畫一次 */
export function snapshot(gl: THREE.WebGLRenderer, hidden: THREE.Object3D[], draw: () => void): void {
  const before = gl.getRenderTarget();
  const shadows = gl.shadowMap.autoUpdate;
  const shown = hidden.filter((o) => o.visible);
  for (const o of shown) o.visible = false;
  gl.shadowMap.autoUpdate = false;
  // 後製會關掉自動清除：不打開的話，倒影會一直疊在第一格的舊畫面上
  const clear = gl.autoClear;
  gl.autoClear = true;
  draw();
  gl.autoClear = clear;
  gl.shadowMap.autoUpdate = shadows;
  for (const o of shown) o.visible = true;
  gl.setRenderTarget(before);
}

/** 開放的一小區：沿用城市的路網與車流，建築、光源、反射都是自己的 */
export class NeonLevel extends Level {
  plan: NeonPlan;
  private kit: CityKit | null = null;
  private mats: NeonMaterials | null = null;
  private life: NeonLife | null = null;
  private parked: Parked | null = null;
  private stands: THREE.InstancedMesh[] = [];
  private mirror: Mirror | null = null;
  private strip: THREE.WebGLRenderTarget | null = null;
  private ring: THREE.WebGLCubeRenderTarget | null = null;
  private eyes: THREE.WebGLCubeRenderTarget[] = [];
  private ground: THREE.Mesh | null = null;
  private spots: THREE.SpotLight[] = [];
  private posts: { id: number; at: V3; color: THREE.Color; power: number }[] = [];
  private bulbs: THREE.InstancedMesh | null = null;
  private quality: Quality | null = null;
  private gl: THREE.WebGLRenderer | null = null;
  private env: Environment | null = null;
  private world: RAPIER.World | null = null;
  private time = 0;
  /** 預烘焙的倒影是在什麼光線下拍的 */
  private shot = '';
  private paint = new Set<THREE.MeshStandardMaterial>();

  constructor(def: LevelDefinition, parts?: ConstructorParameters<typeof Level>[1]) {
    super(def, parts);
    this.plan = planNeon(0);
    this.block = { clear: (a, b) => clearSight(this.world, a, b) };
  }

  override get open(): boolean {
    return true;
  }
  override get net(): StreetNet {
    return { city: this.plan.city, kit: this.kit, clock: this.time };
  }
  override get movers(): THREE.Object3D[] {
    return this.life ? [this.life.movers] : [];
  }
  override place(x: number, z: number): string {
    return this.plan.city.nearest(x, z, null, 40)?.edge.name ?? '';
  }
  override iceAt(): number {
    return 0;
  }
  /** 兩側都是高牆：聲音有回聲 */
  override echoAt(): number {
    return 0.55;
  }
  override sheltered(_s: number, c: THREE.Vector3): number {
    // 鏡頭在騎樓裡：雨不會下進來
    return this.plan.lots.some((l) => {
      const [dx, dz] = [c.x - l.x, c.z - l.z];
      const [a, d] = [dx * l.wz - dz * l.wx, dx * l.wx + dz * l.wz];
      return a > 0 && a < l.w && d < -0.4 && d > -l.depth;
    }) ? 1 : 0;
  }

  override *steps(q: Quality, gl: THREE.WebGLRenderer): Generator<void> {
    this.clear();
    this.quality = q;
    this.gl = gl;
    const plan = (this.plan = planNeon(q.neonDetail));
    yield;
    const data = bakeLights(plan.lamps);
    yield;
    const mats = (this.mats = new NeonMaterials(q, data, STREETS));
    this.kit = new CityKit(q);
    yield;
    for (const k of plan.chunks.values()) {
      const add = (m: import('./mesh').Mesh, mat: THREE.Material, shadow: 'cast' | 'take' | 'none', layer = 0) => {
        if (!m.triangles) return;
        const o = new THREE.Mesh(geometryOf(m), mat);
        o.castShadow = shadow === 'cast';
        o.receiveShadow = shadow === 'take';
        o.layers.set(layer);
        o.matrixAutoUpdate = false;
        this.root.add(o);
      };
      add(k.wall, mats.wall, 'take');
      // 細小零件：鏡像與環景不畫
      add(k.fine, mats.wall, 'take', FINE_LAYER);
      add(k.glass, mats.glass, 'none');
      add(k.glow, mats.glow, 'none');
      add(k.sign, mats.sign, 'none');
      add(k.hull, mats.hull, 'cast');
      yield;
    }
    this.ground = new THREE.Mesh(geometryOf(plan.ground), mats.ground);
    this.ground.receiveShadow = true;
    const holo = new THREE.Mesh(geometryOf(plan.holo), mats.holo);
    holo.renderOrder = 28;
    this.root.add(this.ground, holo);
    this.scooters(q);
    this.lights();
    yield;
    this.life = new NeonLife(plan, q, mats.uniforms);
    this.root.add(this.life.root);
    mats.adopt(this.life.root);
    yield;
    this.posts = plan.lamps.flatMap((l, id) => {
      if (!l.post) return [];
      const power = Math.max(...l.color);
      return [{ id, at: [0, 1, 2].map((c) => (l.a[c] + l.b[c]) / 2) as V3, color: new THREE.Color(...l.color.map((c) => c / power)), power }];
    });
    for (let i = 0; i < Math.min(MAX_SPOTS, q.neonShadows); i++) {
      const s = new THREE.SpotLight(0xffffff, 0, 24, 1.15, 0.75, 2);
      s.castShadow = true;
      s.shadow.mapSize.set(1024, 1024);
      s.shadow.camera.near = 0.5;
      s.shadow.bias = -0.0012;
      s.shadow.normalBias = 0.04;
      s.shadow.radius = 3;
      this.spots.push(s);
      this.root.add(s, s.target);
    }
    if (q.neonMirror) this.mirror = new Mirror();
    else {
      this.strip = new THREE.WebGLRenderTarget(q.cheapMaterials ? 2048 : 4096, 1024, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
      this.strip.scissorTest = true;
      this.ring = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    }
    this.root.updateMatrixWorld(true);
    yield;
  }

  /** 路邊停的機車 */
  private scooters(q: Quality): void {
    const { kit, plan, mats } = this;
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    // 依街段與車款分批：看不到的那幾段不畫，最近的幾台換成最精細的
    const near = new Map<string, number[]>();
    this.stands = [];
    this.parked = new Parked(kit!, q.trafficLod);
    this.parked.ready(BIKES);
    this.root.add(this.parked.root);
    mats!.adopt(this.parked.root);
    plan.scooters.forEach((s, i) => {
      const k = `${i % 4 ? BIKES[0] : BIKES[1]},${Math.floor(s.x / 60)},${Math.floor(s.z / 60)}`;
      (near.get(k) ?? near.set(k, []).get(k)!).push(i);
    });
    const colors = [0x16181c, 0x5c6166, 0x6a1218, 0x14283c, 0x7a7c78, 0x203a34, 0x4a3a20, 0x101114];
    for (const [key, list] of near) {
      const model = key.split(',')[0] as (typeof BIKES)[number];
      const o = new THREE.InstancedMesh(kit!.cars[model][2], kit!.car, list.length);
      const spots = new Float32Array(list.length * 5);
      list.forEach((i, n) => {
        const s = plan.scooters[i];
        spots.set([s.x, s.y, s.z, s.yaw, 0], n * 5);
        o.setMatrixAt(n, m.makeRotationY(s.yaw).setPosition(s.x, s.y, s.z));
        o.setColorAt(n, c.setHex(colors[(i * 5 + (i >> 2)) % 8]));
      });
      o.castShadow = o.receiveShadow = true;
      o.computeBoundingSphere();
      o.userData.prop = { kind: 'scooter', at: spots, model } satisfies PropTag;
      this.root.add(o);
      this.stands.push(o);
      mats!.adopt(o);
    }
  }

  private lights(): void {
    const { signals } = this.plan;
    const o = (this.bulbs = new THREE.InstancedMesh(new THREE.CircleGeometry(0.145, 16), new THREE.MeshBasicMaterial(), signals.length * 3));
    const turn = new THREE.Matrix4();
    const m = new THREE.Matrix4();
    signals.forEach((s, i) => {
      turn.makeRotationY(s.yaw).setPosition(s.x, s.y, s.z);
      // 立面座標的 a 往右；模型的 +X 在面向 +Z 時也是右邊
      signalLamps(7).forEach(([a, y, d], k) => o.setMatrixAt(i * 3 + k, m.makeTranslation(a, y, d).premultiply(turn)));
    });
    o.setColorAt(0, new THREE.Color());
    this.root.add(o);
  }

  override adorn(env: Environment, others: THREE.Object3D[]): void {
    this.env = env;
    const { mats } = this;
    if (!mats) return;
    env.glow = { tex: mats.uniforms.uNeonVol.value, min: [VOLUME.x, VOLUME.y, VOLUME.z], size: [VOLUME.nx * VOLUME.cx, VOLUME.ny * VOLUME.cy, VOLUME.nz * VOLUME.cz], gain: 1 };
    env.lightRain();
    for (const o of others) this.welcome(o);
    this.shot = '';
  }

  /** 車子、車流、煙：受招牌照亮，車漆反射街景 */
  override welcome(o: THREE.Object3D): void {
    this.mats?.adopt(o);
    o.traverse((c) => {
      const m = (c as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && !Array.isArray(m) && 'envMapIntensity' in m && (/^(paint_|glass|chrome|rim|metal)/.test(m.name) || m.metalness > 0.25 || m.roughness < 0.35)) this.paint.add(m);
    });
  }

  override physics(world: RAPIER.World): Set<number> {
    this.world = world;
    const out = new Set<number>();
    world.createCollider(RAPIER.ColliderDesc.cuboid(420, 1, 420).setTranslation(0, -1, 0).setFriction(0.9).setCollisionGroups(groups(ROAD_GROUP, SOLID)));
    // 人行道與路緣石：畫面上的同一份網格（標線、水面、路面不算）
    const { position, extra, index } = this.plan.ground.arrays;
    const solid: number[] = [];
    for (let i = 0; i < index.length; i += 3) {
      const layer = extra[index[i] * 4];
      if (layer !== LAYER.asphalt) solid.push(index[i], index[i + 1], index[i + 2]);
    }
    world.createCollider(RAPIER.ColliderDesc.trimesh(position, new Uint32Array(solid)).setFriction(0.9).setCollisionGroups(groups(ROAD_GROUP, SOLID)));
    for (const b of this.plan.solids) {
      const c = world.createCollider(
        RAPIER.ColliderDesc.cuboid(b.hx, b.hy, b.hz).setTranslation(b.x, b.y, b.z).setRotation({ x: 0, y: Math.sin(b.yaw / 2), z: 0, w: Math.cos(b.yaw / 2) })
          .setFriction(0.2).setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setCollisionGroups(groups(BARRIER_GROUP, SOLID)),
      );
      out.add(c.handle);
    }
    return out;
  }

  override locate(x: number, _y: number, z: number, hint: number): RoadQuery {
    const q = this.road.nearest(x, z, hint);
    return Math.hypot(x - q.sample.x, z - q.sample.z) > 25 ? this.road.nearest(x, z) : q;
  }
  override shoulder(x: number, _y: number, z: number): number {
    const q = this.plan.city.nearest(x, z, null, 30);
    return q ? q.distance - q.half : 30;
  }
  override spawn(index: number, near: { position: THREE.Vector3; yaw: number } | null): ReturnType<Level['spawn']> {
    const { city, barriers } = this.plan;
    if (!near) return super.spawn(index, near);
    const q = city.nearest(near.position.x, near.position.z, null, 200, (e) => ['東門街', '東門圓環'].includes(e.name) && e.cls === 4);
    if (!q || q.x > EAST_END - 6 || barriers.some((b) => Math.hypot(b.x - q.x, b.z - q.z) < 5)) return super.spawn(index, null);
    const e = q.edge;
    const along = e.oneway || Math.sin(near.yaw) * q.dx + Math.cos(near.yaw) * q.dz >= 0 ? 1 : -1;
    const d = e.oneway ? 0 : 1.9 * along;
    return { x: q.x - q.dz * d, y: 0, z: q.z + q.dx * d, yaw: Math.atan2(q.dx * along, q.dz * along) };
  }

  override update(dt: number, camera: THREE.Vector3, car: THREE.Vector3 | null = null): void {
    const { env, mats, life } = this;
    if (!env || !mats || !life) return;
    this.time += dt;
    const p = env.preset;
    mats.uniforms.uRain.value = p.rain;
    life.update(dt, p.wind ?? 1, p.rain, env.mist, car, camera);
    this.parked?.update(camera, () => this.stands, undefined);
    this.lamps(car ?? camera);
    this.signals();
    if (!this.mirror) this.reflections(camera);
    if (!this.quality!.carReflection) this.shine(car ?? camera);
  }

  /** 離車子最近的幾盞路燈換成有陰影的聚光燈；換手時漸變，不會跳 */
  private lamps(at: THREE.Vector3): void {
    const n = this.spots.length;
    if (!n) return;
    const near = this.posts.map((p) => ({ p, d: Math.hypot(p.at[0] - at.x, p.at[2] - at.z) })).sort((a, b) => a.d - b.d);
    const edge = near[n]?.d ?? 99;
    const slots = this.mats!.uniforms.uNeonSpot.value;
    const wanted = near.slice(0, n);
    // 已經亮著的留在原本的位置
    const free = this.spots.map((_, i) => i).filter((i) => !wanted.some((w) => w.p.id === slots[i].x));
    for (const w of wanted) {
      let i = this.spots.findIndex((_, k) => slots[k].x === w.p.id);
      if (i < 0) i = free.pop()!;
      const k = clamp((edge - w.d) / 6, 0, 1);
      slots[i].set(w.p.id, k, 0, 0);
      const s = this.spots[i];
      s.position.set(...w.p.at);
      s.target.position.set(w.p.at[0], 0, w.p.at[2]);
      s.target.updateMatrixWorld();
      s.color.copy(w.p.color);
      s.intensity = w.p.power * k;
    }
  }

  private signals(): void {
    const j = this.plan.city.junctions[0];
    const c = new THREE.Color();
    this.plan.signals.forEach((s, i) => {
      const way = j.approaches.reduce((a, b) => (b.dx * s.dx + b.dz * s.dz > a.dx * s.dx + a.dz * s.dz ? b : a));
      const now = lightOf(j, way, 'straight', this.time, 12);
      (['red', 'yellow', 'green'] as const).forEach((k, n) => this.bulbs!.setColorAt(i * 3 + n, c.setHex(k === now ? BRIGHT[k] : DARK[k]).multiplyScalar(k === now ? 3.4 : 1)));
    });
    this.bulbs!.instanceColor!.needsUpdate = true;
  }

  /** 沿街兩側的長條與圓環的環景；時刻或雲量明顯改變才重拍 */
  private reflections(camera: THREE.Vector3): void {
    const { env, gl, strip, ring, mats, ground } = this;
    const scene = this.root.parent as THREE.Scene | null;
    if (!env || !gl || !strip || !ring || !scene) return;
    const key = this.lighting(env);
    if (key === this.shot) return;
    this.shot = key;
    const U = mats!.uniforms;
    U.uStrip.value = null;
    U.uRing.value = null;
    const { x0, x1, height, z0, slope, cx, cy, cz } = STREETS;
    const hidden = [ground!, ...scene.children.filter((o) => o !== this.root && o !== env.root)];
    const mid = (x0 + x1) / 2;
    const w = (x1 - x0) / 2;
    const cam = new THREE.OrthographicCamera(-w, w, height / 2, -height / 2, 0, 90);
    snapshot(gl, hidden, () => {
      for (const south of [0, 1]) {
        cam.position.set(mid, height / 2, z0 + slope * (mid - x0));
        cam.lookAt(mid, height / 2, cam.position.z + (south ? 10 : -10));
        cam.updateMatrixWorld();
        const h = strip.height / 2;
        strip.viewport.set(0, south * h, strip.width, h);
        strip.scissor.copy(strip.viewport);
        gl.setRenderTarget(strip);
        gl.render(scene, cam);
      }
      const eye = new THREE.CubeCamera(0.5, 900, ring);
      eye.position.set(cx, cy, cz);
      eye.update(gl, scene);
    });
    U.uStrip.value = strip.texture;
    U.uRing.value = ring.texture;
    void camera;
  }
  private lighting(env: Environment): string {
    const p = env.preset;
    return [Math.round(env.hour * 2), Math.round(p.overcast * 3), Math.round(p.fogDensity * 250), p.rain > 0.05].join();
  }

  /** 車漆與玻璃反射附近的街景：用離得最近的拍攝點 */
  private shine(at: THREE.Vector3): void {
    const { gl, env } = this;
    const scene = this.root.parent as THREE.Scene | null;
    if (!gl || !scene || !env || this.quality!.cheapMaterials) return;
    if (!this.eyes.length) {
      const hidden = scene.children.filter((o) => o !== this.root && o !== env.root);
      snapshot(gl, hidden, () => {
        this.eyes = EYES.map((x) => {
          const t = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
          const c = new THREE.CubeCamera(0.5, 900, t);
          c.position.set(x, 1.6, STREETS.z0 + STREETS.slope * (x - STREETS.x0));
          c.update(gl, scene);
          t.texture.needsPMREMUpdate = true;
          return t;
        });
      });
      (this.mats!.glass as THREE.MeshStandardMaterial).envMap = this.eyes[3].texture;
      (this.mats!.glass as THREE.MeshStandardMaterial).needsUpdate = true;
    }
    const best = EYES.reduce((a, x, i) => (Math.abs(x - at.x) < Math.abs(EYES[a] - at.x) ? i : a), 0);
    const tex = this.eyes[best].texture;
    for (const m of this.paint)
      if (m.envMap !== tex) {
        if (!m.envMap) m.needsUpdate = true;
        m.envMap = tex;
        m.envMapIntensity = 0.7;
      }
  }

  /** 畫主畫面之前：路面鏡像 */
  override reflect(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    camera.layers.enable(FINE_LAYER);
    const { mirror, mats, ground } = this;
    if (!mirror || !mats) return;
    const U = mats.uniforms;
    U.uMirror.value = null;
    // 倒影裡每個像素只算最近的四盞燈
    const per = U.uNeonPer.value;
    U.uNeonPer.value = Math.min(4, per);
    mirror.render(gl, scene, camera, U.uMirrorAt.value, [ground!]);
    U.uNeonPer.value = per;
    U.uMirror.value = mirror.target.texture;
  }

  /** 照明資訊（除錯與測試） */
  get city(): City {
    return this.plan.city;
  }

  override clear(): void {
    for (const m of this.paint) {
      if (m.envMap && this.eyes.some((e) => e.texture === m.envMap)) m.envMap = null;
      m.envMapIntensity = 1;
      m.needsUpdate = true;
    }
    this.paint.clear();
    for (const e of [...this.eyes, this.strip, this.ring, this.mirror?.target]) e?.dispose();
    this.eyes = [];
    this.strip = this.ring = this.mirror = null;
    for (const s of this.spots) s.dispose();
    this.spots = [];
    if (this.env) this.env.glow = null;
    super.clear();
    this.mats?.dispose();
    this.mats = null;
    this.kit?.dispose();
    this.kit = null;
    this.life = null;
    this.parked = null;
    this.stands = [];
    this.ground = null;
    this.bulbs = null;
    this.shot = '';
  }
}
