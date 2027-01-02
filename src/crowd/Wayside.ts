import * as THREE from 'three';
import { rng } from '../core/math';
import type { Quality } from '../core/quality';
import { weathered } from '../env/atmosphere';
import type { RoadPath } from '../levels/RoadPath';
import { bakedGeometry, bakedMaterial, BIKES, type Bike } from '../traffic/baked';
import { type ModelId, paintOf } from '../traffic/models';
import { bicycle, crankset, CYCLE } from './bicycle';
import { Crowd, crowdLook, someone, type Extra } from './Crowd';
import { Scooters } from './Scooters';

const CARS: readonly ModelId[] = ['hatch', 'sedan', 'crossover', 'suv', 'van', 'ev', 'crossover', 'hatch'];
const PAINTS = [0xf2f2f0, 0xe8e8e6, 0x24262a, 0x8c9196, 0xb9bcc0, 0x2b3d5e, 0x7a1c1c, 0xd8c9a8];
const SCOOTERS = [0xf4f4f2, 0x1f2124, 0xb8252a, 0x2c5f9e, 0xd9d2c0].map((c) => new THREE.Color(c));
const FRAMES = [0xb3202a, 0x1f2226, 0xe8e6df, 0x1d4f8f, 0x2f7d6b, 0xd98a1f].map((c) => new THREE.Color(c));
/** 遊客、機車、單車畫到多遠；停著的車每一級精細度的距離 */
const FAR = 260;
const CAR_LOD = [0, 60, 130, 700];
const MAX = 40;

export interface Spots {
  /** phone：指定拿手機拍照或站著，沒寫就隨機 */
  /** rider：穿戴單車安全帽 */
  person: (THREE.Matrix4 & { phone?: boolean; rider?: boolean })[];
  scooter: THREE.Matrix4[];
  sedan: THREE.Matrix4[];
}

/** 山路停車場的遊客、機車、停著的車，與沿路慢慢往上騎的單車騎士。全是佈景，沒有碰撞 */
export class Wayside {
  readonly root = new THREE.Group();
  /** 會動的（陰影要每幀更新） */
  readonly movers = new THREE.Group();
  /** 停著的車：交給 Level 依距離切換 */
  readonly parked = new THREE.Group();
  private readonly crowd: Crowd;
  private readonly scooters: Scooters;
  private readonly people: { at: THREE.Matrix4; who: Extra; phone: boolean; phase: number; pace: number }[];
  private readonly bikes: { at: THREE.Matrix4; id: Bike; color: THREE.Color }[];
  private readonly riders: { s: number; v: number; who: Extra; color: THREE.Color; turn: number }[];
  private readonly cycles: { frame: THREE.InstancedMesh; crank: THREE.InstancedMesh; count: number }[] = [];
  private time = 0;

  constructor(spots: Spots, private readonly road: RoadPath, riders: number, q: Quality) {
    const r = rng(77);
    const look = crowdLook(q);
    this.crowd = new Crowd(MAX, look);
    this.scooters = new Scooters(MAX, look);
    this.people = spots.person.map((at) => ({ at, who: at.rider ? { ...someone(r, true), helmet: 2 as const } : someone(r), phone: r() < 0.4 ? at.phone ?? true : at.phone ?? false, phase: r(), pace: 0.16 + r() * 0.08 }));
    this.bikes = spots.scooter.map((at) => ({ at, id: BIKES[Math.floor(r() * BIKES.length)], color: SCOOTERS[Math.floor(r() * SCOOTERS.length)] }));
    this.riders = Array.from({ length: riders }, (_, i) => {
      const who = someone(r, true);
      // 單車用半罩式安全帽
      return { s: ((i + r() * 0.8) / riders) * (road.length - 160) + 60, v: 2.2 + r() * 1.6, who: { ...who, helmet: 2 }, color: FRAMES[i % FRAMES.length], turn: r() };
    });
    const metal = weathered(q.cheapMaterials ? new THREE.MeshLambertMaterial({ vertexColors: true }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.25 }), 'object');
    if (riders)
      for (const fine of [true, false]) {
        const [frame, crank] = [bicycle(fine), crankset(fine)].map((g) => {
          const o = new THREE.InstancedMesh(g, metal, riders);
          o.count = 0;
          o.frustumCulled = o.visible = false;
          o.castShadow = o.receiveShadow = true;
          this.movers.add(o);
          return o;
        });
        frame.setColorAt(0, new THREE.Color());
        this.cycles.push({ frame, crank, count: 0 });
      }
    this.movers.add(this.crowd.root, this.scooters.root);
    this.park(spots.sedan, r, q);
    this.root.add(this.movers, this.parked);
  }

  /** 停著的車：一個停車場、一種車是一組實例，三級精細度各一份 */
  private park(list: THREE.Matrix4[], r: () => number, q: Quality): void {
    if (!list.length) return;
    const paint = bakedMaterial(q.cheapMaterials);
    const groups = new Map<string, { id: ModelId; at: THREE.Matrix4[]; colors: number[] }>();
    for (const at of list) {
      const id = CARS[Math.floor(r() * CARS.length)];
      const key = `${id} ${Math.round(at.elements[12] / 40)} ${Math.round(at.elements[14] / 40)}`;
      const g = groups.get(key) ?? { id, at: [], colors: [] };
      g.at.push(at);
      g.colors.push(paintOf(id, r(), PAINTS));
      groups.set(key, g);
    }
    for (const { id, at, colors } of groups.values()) {
      const center = at.reduce((c, m) => c.add(new THREE.Vector3().setFromMatrixPosition(m)), new THREE.Vector3()).divideScalar(at.length);
      for (let lod = 0; lod < 3; lod++) {
        const o = new THREE.InstancedMesh(bakedGeometry(id, lod), paint, at.length);
        at.forEach((m, i) => {
          o.setMatrixAt(i, m);
          o.setColorAt(i, new THREE.Color(colors[i]));
        });
        o.castShadow = o.receiveShadow = true;
        Object.assign(o.userData, { from: CAR_LOD[lod], range: CAR_LOD[lod + 1], center });
        this.parked.add(o);
      }
    }
  }

  update(dt: number, eye: THREE.Vector3): void {
    this.time += dt;
    const { crowd, scooters, road } = this;
    crowd.begin(eye);
    scooters.begin(eye);
    const close = (m: THREE.Matrix4) => Math.hypot(m.elements[12] - eye.x, m.elements[14] - eye.z) < FAR;
    for (const p of this.people) if (close(p.at)) crowd.add(p.who, p.at, p.phone ? 'phone' : 'stand', this.time * p.pace + p.phase);
    for (const b of this.bikes) if (close(b.at)) scooters.add(b.id, b.at, b.color, { brake: false, night: false, signal: 0 });
    for (const b of this.riders) {
      b.s += b.v * dt;
      if (b.s > road.length - 60) b.s = 40;
      const u = (b.s / road.length) * road.segments;
      const k = Math.floor(u);
      const s = road.at(k);
      const at = M.makeRotationFromEuler(E.set(-Math.atan2(road.at(k + 1).y - s.y, 2), Math.atan2(s.fx, s.fz), 0, 'YXZ')).setPosition(P.set(...road.point(k, 4.35)).lerp(N.set(...road.point(k + 1, 4.35)), u - k));
      if (!close(at)) continue;
      // 上坡一圈踩出 4 公尺多
      const t = b.s / 4.2 + b.turn;
      crowd.add(b.who, at, 'cycle', t);
      const set = this.cycles[Math.hypot(P.x - eye.x, P.z - eye.z) < 26 ? 0 : 1];
      set.frame.setMatrixAt(set.count, at);
      set.frame.setColorAt(set.count, b.color);
      set.crank.setMatrixAt(set.count++, C.makeRotationX(t * Math.PI * 2).setPosition(...CYCLE.crank).premultiply(at));
    }
    for (const c of this.cycles) {
      for (const o of [c.frame, c.crank]) {
        o.count = c.count;
        o.visible = c.count > 0;
        o.instanceMatrix.needsUpdate = c.count > 0;
      }
      c.frame.instanceColor!.needsUpdate = c.count > 0;
      c.count = 0;
    }
    crowd.end();
    scooters.end();
  }

  dispose(): void {
    this.crowd.dispose();
    this.scooters.dispose();
  }
}

const M = new THREE.Matrix4();
const C = new THREE.Matrix4();
const E = new THREE.Euler();
const P = new THREE.Vector3();
const N = new THREE.Vector3();
