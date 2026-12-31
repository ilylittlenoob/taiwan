import * as THREE from 'three';
import { CityPeople } from '../../city/CityPeople';
import { CityLevel } from '../../city/CityLevel';
import { CityStream, geometry, type CityLook } from '../../city/CityStream';
import type { Edge, Gate } from '../../city/CityData';
import { damp } from '../../core/math';
import type { Step } from '../../core/pause';
import type { Quality } from '../../core/quality';
import type { Environment } from '../../env/Environment';
import type { LevelDefinition } from '../../levels/types';
import { LandmarkModels } from '../../city/LandmarkModels';
import { geometryOf } from '../life';
import { VOLUME, type LightData } from '../lights';
import { NeonMaterials } from '../materials';
import { Mirror } from '../NeonLevel';
import type { Packed } from '../pack';
import { buildNeonTile, type NeonTile, type Part } from './future';
import { emptyArea, lightUp, SPAN } from './near';
import { FINE_LAYER, NearStream } from './NearStream';
import { TownKit } from './TownKit';
import { TownLife } from './TownLife';

/** 臨街低樓層的網格；shown 是還看得到的格子 */
interface Skin {
  mesh: THREE.Mesh;
  part: Part;
  index: Uint32Array;
}

/** 「新竹 2087」全市：真實的路網與地形，沿用城市的分段載入、導航與車流，建築、燈光、倒影換成 2087 */
export class NeonTown extends CityLevel {
  private mats: NeonMaterials | null = null;
  private near: NearStream | null = null;
  private life: TownLife | null = null;
  private mirror: Mirror | null = null;
  private env: Environment | null = null;
  private readonly skins = new Map<string, Skin[]>();
  private readonly bared = new Set<string>();
  private readonly plane = new THREE.Vector4(0, 1, 0, 0);
  private readonly spot = new THREE.Vector3();

  constructor(def: LevelDefinition, parts?: ConstructorParameters<typeof CityLevel>[1]) {
    super(def, parts);
    this.guiding = false;
  }

  override *steps(q: Quality): Generator<void> {
    this.clear();
    const w = this.world;
    const mats = (this.mats = new NeonMaterials(q, lightUp([], emptyArea()), null));
    yield;
    const kit = new TownKit(q, mats);
    yield;
    const look: CityLook = { kit, build: buildNeonTile, extra: (g, m) => this.extra(g, m as NeonTile, kit, q) };
    const stream = (this.stream = new CityStream(w.city, q, w.seed, look));
    yield* stream.build(w.base, null, w.far);
    yield;
    this.near = new NearStream(w.city, mats, { base: w.base, range: q.neonRange, detail: Math.min(1, q.neonDetail) }, (key, on) => this.bare(key, on), (d) => this.relit(d));
    const sights = new LandmarkModels(w.city);
    mats.adopt(sights.root);
    this.sights = sights;
    this.life = new TownLife(w.city, this.near, q);
    mats.adopt(this.life.root);
    this.people = new CityPeople(w.city, q, Math.round(q.crowd * 0.65), true);
    mats.adopt(this.people.root);
    this.root.add(this.people.root, stream.root, sights.root, this.near.root, this.life.root);
    this.root.updateMatrixWorld(true);
    if (q.neonMirror) this.mirror = new Mirror();
    yield;
  }

  /** 街區多出來的部分：臨街的低樓層（近處要收起來）、招牌與螢幕、燈管 */
  private *extra(g: THREE.Group, m: NeonTile, kit: TownKit, q: Quality): Generator<Step> {
    const mats = this.mats;
    if (!mats) return;
    if (m.skins) {
      const mesh = new THREE.Mesh(geometry(m.skins), kit.walls);
      mesh.receiveShadow = true;
      mesh.userData.timer = '建築';
      const index = (mesh.geometry.index!.array as Uint32Array).slice();
      const mine = (m.parts ?? []).map((part): Skin => ({ mesh, part, index }));
      for (const s of mine) {
        (this.skins.get(s.part.key) ?? this.skins.set(s.part.key, []).get(s.part.key)!).push(s);
        if (this.bared.has(s.part.key)) this.show(s, false);
      }
      // 街區釋放時一起忘掉
      mesh.geometry.addEventListener('dispose', () => {
        for (const s of mine) {
          const rest = (this.skins.get(s.part.key) ?? []).filter((o) => o !== s);
          if (rest.length) this.skins.set(s.part.key, rest);
          else this.skins.delete(s.part.key);
        }
      });
      g.add(mesh);
      yield true;
    }
    const add = (a: Packed | undefined, mat: THREE.Material) => {
      if (!a) return;
      const o = new THREE.Mesh(geometryOf(a), mat);
      o.userData.timer = '街景';
      g.add(o);
    };
    add(m.signs3d, mats.sign);
    yield true;
    add(m.boards, mats.wall);
    if (q.neonDetail) add(m.glows, mats.glow);
    yield true;
  }

  private show(s: Skin, on: boolean): void {
    const attr = s.mesh.geometry.index!;
    const { from, count } = s.part;
    const to = attr.array as Uint32Array;
    if (on) to.set(s.index.subarray(from, from + count), from);
    else to.fill(0, from, from + count);
    attr.addUpdateRange(from, count);
    attr.needsUpdate = true;
  }

  private bare(key: string, on: boolean): void {
    if (on) this.bared.add(key);
    else this.bared.delete(key);
    for (const s of this.skins.get(key) ?? []) this.show(s, !on);
  }

  private relit(d: LightData): void {
    const { env, mats } = this;
    if (!env || !mats) return;
    const side = SPAN * VOLUME.cx;
    const { x, y, z, gx, gz } = d.area;
    env.glow = { tex: mats.uniforms.uNeonVol.value, min: [x, y + (gx + gz) * (side / 2) + VOLUME.y, z], size: [side, VOLUME.ny * VOLUME.cy, side], gain: 1 };
    env.lightRain();
  }

  override adorn(env: Environment, others: THREE.Object3D[]): void {
    super.adorn(env, others);
    this.env = env;
    this.relit({ area: emptyArea() } as LightData);
    for (const o of others) this.welcome(o);
  }

  override welcome(o: THREE.Object3D): void {
    this.mats?.adopt(o);
  }

  override update(dt: number, camera: THREE.Vector3, car: THREE.Vector3 | null = null): void {
    super.update(dt, camera, car);
    const { mats, env, near } = this;
    if (!mats || !env || !near) return;
    mats.uniforms.uRain.value = env.preset.rain;
    const at = car ?? camera;
    near.update(at.x, at.z);
    this.life?.update(dt, at, env.preset.rain, env.preset.wind ?? 1, camera);
    if (this.mirror) this.level(at, dt);
    this.spot.copy(at);
  }

  /** 倒影的平面跟著車子底下的路面 */
  private level(at: THREE.Vector3, dt: number): void {
    const { city } = this.world;
    const q = city.nearest(at.x, at.z, at.y, 25);
    const n = new THREE.Vector3(0, 1, 0);
    let y = at.y;
    if (q) {
      const [a, b] = [Math.max(0, q.s - 6), Math.min(q.edge.length, q.s + 6)];
      const slope = b - a > 2 ? (city.at(q.edge, b).y - city.at(q.edge, a).y) / (b - a) : 0;
      n.set(-q.dx * slope, 1, -q.dz * slope).normalize();
      y = q.y;
    }
    const p = this.plane;
    // 傳送時直接跳過去，平常慢慢跟上，轉到坡道時倒影才不會跳
    const jump = this.spot.distanceTo(at) > 30;
    const k = (from: number, to: number) => (jump ? to : damp(from, to, 6, dt));
    const now = -(p.x * at.x + p.z * at.z + p.w) / p.y;
    const m = new THREE.Vector3(k(p.x, n.x), k(p.y, n.y), k(p.z, n.z)).normalize();
    const h = k(now, y);
    p.set(m.x, m.y, m.z, -(m.x * at.x + m.y * h + m.z * at.z));
    this.mats!.uniforms.uPlane.value.copy(p);
  }

  override reflect(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    camera.layers.enable(FINE_LAYER);
    const { mirror, mats, kit } = this;
    if (!mirror || !mats || !kit || !this.env || this.env.preset.wet < 0.05) return;
    const U = mats.uniforms;
    U.uMirror.value = null;
    const per = U.uNeonPer.value;
    U.uNeonPer.value = Math.min(4, per);
    // 路面與地面自己不畫：鏡頭在它們底下
    const flat = [kit.road, kit.walk, kit.marks, kit.ground];
    for (const m of flat) m.visible = false;
    mirror.render(gl, scene, camera, U.uMirrorAt.value, [], this.plane);
    for (const m of flat) m.visible = true;
    U.uNeonPer.value = per;
    U.uMirror.value = mirror.target.texture;
  }

  override setNight(night: number): void {
    super.setNight(Math.max(night, 0.9));
  }

  override get settled(): boolean {
    return super.settled && (this.near?.settled(this.spot.x, this.spot.z) ?? true);
  }

  override sheltered(_s: number, camera: THREE.Vector3): number {
    return this.world.city.nearest(camera.x, camera.z, camera.y - 2, 12, (e: Edge) => e.tunnel) ? 1 : 0;
  }

  /** 2087 的國道就是一般的路，不接到現在的國道關卡 */
  override gateAt(): null {
    return null;
  }
  override gateNear(): NonNullable<Gate> | null {
    return null;
  }

  override get movers(): THREE.Object3D[] {
    return [...super.movers, ...(this.life ? [this.life.movers] : [])];
  }

  override clear(): void {
    this.life?.dispose();
    this.life = null;
    this.near?.dispose();
    this.near = null;
    this.mirror?.target.dispose();
    this.mirror = null;
    if (this.env) this.env.glow = null;
    this.skins.clear();
    this.bared.clear();
    super.clear();
    this.mats = null;
  }
}
