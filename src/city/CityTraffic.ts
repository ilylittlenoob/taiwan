import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { clamp, lerp, rng } from '../core/math';
import { BARRIER_GROUP, CAR_GROUP, groups } from '../levels/RoadCollision';
import { Fleet, type Pose } from '../traffic/Fleet';
import { MODELS, pickModel, type ModelId } from '../traffic/models';
import { density, idm } from '../traffic/Traffic';
import { signal, dirAt, type City, type Edge } from './CityData';
import { SCOOTER_PAINT } from './CityStream';
import type { CityKit } from './kit';
import { clearance, lanesOf } from './tile';

/**
 * 市區車流：汽車與大量機車沿著真實路網開，看紅綠燈、跟車、在路口打方向燈轉彎。
 * 沒有物理，只有運動學的碰撞體；玩家撞上會讓那台車停下來。
 */
export interface CityVehicle {
  scooter: boolean;
  model: ModelId;
  length: number;
  color: THREE.Color;
  /** 目前的路段、方向與沿行進方向的里程 */
  edge: Edge;
  forward: boolean;
  s: number;
  next: { edge: Edge; forward: boolean } | null;
  last: { edge: Edge; forward: boolean } | null;
  /** 車道（0 最靠中央） */
  lane: number;
  v: number;
  /** 里程與實際移動距離的比例 */
  rate: number;
  v0: number;
  wait: number;
  braking: boolean;
  stunned: number;
  /** 被撞之後，到這個時間以前再碰到也不停 */
  calm: number;
  signal: -1 | 0 | 1;
  body: RAPIER.RigidBody;
  pose: Pose;
}

/** 各等級的期望車速（km/h）與出現的比重；國道主線不生成（接上國道後是另一個關卡） */
const SPEED = [90, 75, 52, 48, 42, 28, 16, 45];
const SHARE = [0, 1.2, 1.7, 1.5, 1.1, 0.28, 0.05, 0.7];
const PAINT = [0xf2f2f0, 0xe8e8e6, 0x24262a, 0x8c9196, 0xb9bcc0, 0x2b3d5e, 0x7a1c1c, 0xd8c9a8, 0x5b6068];
const NEAR = 90;
const FAR = 420;

export class CityTraffic {
  readonly root = new THREE.Group();
  readonly vehicles: CityVehicle[] = [];
  readonly handles = new Map<number, CityVehicle>();
  private readonly fleet = new Fleet(80);
  private readonly riders: THREE.InstancedMesh[];
  private readonly glow: THREE.InstancedMesh;
  private readonly glowMat = new THREE.MeshBasicMaterial({ toneMapped: false });
  private readonly r = rng(4242);
  private time = 0;
  private scanned = -9;
  private local: { edge: Edge; weight: number }[] = [];
  private total = 0;

  constructor(
    private readonly city: City,
    private readonly world: RAPIER.World,
    kit: CityKit | null,
    /** 車數倍率（畫質） */
    private readonly scale = 1,
  ) {
    const mesh = (g: THREE.BufferGeometry | undefined, mat: THREE.Material | undefined) => {
      const o = new THREE.InstancedMesh(g ?? new THREE.BufferGeometry(), mat ?? this.glowMat, 90);
      if (g) g.userData.shared = true;
      o.count = 0;
      o.castShadow = o.receiveShadow = true;
      o.frustumCulled = false;
      o.setColorAt(0, new THREE.Color());
      this.root.add(o);
      return o;
    };
    this.riders = [mesh(kit?.geo.scooter, kit?.props), mesh(kit?.geo.scooterTrim, kit?.props), mesh(kit?.geo.rider, kit?.props)];
    this.glow = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.08, 0.05), this.glowMat, 180);
    this.glow.count = 0;
    this.glow.frustumCulled = false;
    this.glow.setColorAt(0, new THREE.Color());
    this.root.add(this.fleet.root, this.glow);
  }

  hit(handle: number): void {
    const v = this.handles.get(handle);
    // 停一下就繼續開：玩家油門踩著頂住它時，不可一直停在原地擋路
    if (!v || this.time < v.calm) return;
    v.stunned = 4;
    v.calm = this.time + 16;
  }

  /** clock：號誌的時間（和畫面上的燈號相同） */
  step(dt: number, hour: number, clock: number, player: { x: number; y: number; z: number; v: number }): void {
    this.time += dt;
    this.spawn(hour, player);
    // 每條路段、每個方向一條隊伍，由後往前
    const lines = new Map<number, CityVehicle[]>();
    for (const v of this.vehicles) {
      const key = v.edge.id * 2 + (v.forward ? 1 : 0);
      const l = lines.get(key);
      if (l) l.push(v);
      else lines.set(key, [v]);
    }
    for (const l of lines.values()) l.sort((a, b) => a.s - b.s);
    for (const v of [...this.vehicles]) {
      const { edge: e } = v;
      let gap = 300;
      let dv = 0;
      const see = (o: CityVehicle, d: number) => {
        const g = d - (o.length + v.length) / 2;
        if (g < gap) [gap, dv] = [Math.max(0.05, g), v.v - o.v];
      };
      const mine = this.offset(v, e);
      const blocks = (o: CityVehicle) => Math.abs(this.offset(o, o.edge) - mine) < (v.scooter && o.scooter ? 0.8 : v.scooter || o.scooter ? 1.3 : 1.8);
      for (const o of lines.get(e.id * 2 + (v.forward ? 1 : 0))!) if (o !== v && (o.s > v.s || (o.s === v.s && this.vehicles.indexOf(o) > this.vehicles.indexOf(v))) && blocks(o)) see(o, o.s - v.s);
      const end = e.length - v.s;
      const node = v.forward ? e.b : e.a;
      if (v.next && end < 60) for (const o of lines.get(v.next.edge.id * 2 + (v.next.forward ? 1 : 0)) ?? []) if (blocks(o) || o.s < 6) see(o, end + o.s);
      // 路口：紅燈停在停止線；沒有號誌時小路讓大路
      const stop = end - clearance(this.city, e, node) - 2.4 - v.length / 2;
      if (stop > -1.5 && stop < 70) {
        const lit = this.city.signals.has(node) && this.city.links[node].length > 2;
        let hold = false;
        if (lit) {
          const [dx, dz] = dirAt(e, v.forward, true);
          const c = clearance(this.city, e, node);
          const p = this.city.at(e, v.forward ? e.length - c + 1 : c - 1);
          const k = v.forward ? 1 : -1;
          // 和 tile.ts 的號誌位置相同，燈號才一致
          const state = signal(p.x - p.dz * k * (e.half + 0.5), p.z + p.dx * k * (e.half + 0.5), dx, dz, clock);
          hold = state === 'red' || (state === 'yellow' && stop > (v.v * v.v) / 7);
        } else if (stop < 12 && e.cls >= 5 && v.wait < 5) {
          const [nx, nz] = [this.city.node[node * 3], this.city.node[node * 3 + 1]];
          hold = this.vehicles.some((o) => o !== v && o.edge.cls < e.cls && Math.hypot(o.pose.x - nx, o.pose.z - nz) < 6 + o.v * 2 && o.v > 0.5);
          v.wait = v.v < 0.5 ? v.wait + dt : v.wait;
        }
        if (hold && Math.max(0.05, stop) < gap) [gap, dv] = [Math.max(0.05, stop), v.v];
      }
      // 玩家在前面
      const [fx, fz] = [Math.sin(v.pose.yaw), Math.cos(v.pose.yaw)];
      const [px, pz] = [player.x - v.pose.x, player.z - v.pose.z];
      const ahead = px * fx + pz * fz;
      if (ahead > 0 && ahead < 40 && Math.abs(px * fz - pz * fx) < (v.scooter ? 1.3 : 1.9) && Math.abs(player.y - v.pose.y) < 3) {
        const g = Math.max(0.05, ahead - v.length / 2 - 2.4);
        if (g < gap) [gap, dv] = [g, v.v - Math.max(0, player.v)];
      }
      // 轉彎前減速
      let v0 = Math.min(v.v0, (SPEED[e.cls] / 3.6) * 1.15);
      if (v.next && end < 30) {
        const a = dirAt(e, v.forward, true);
        const b = dirAt(v.next.edge, v.next.forward, false);
        const dot = a[0] * b[0] + a[1] * b[1];
        if (dot < 0.8) v0 = Math.min(v0, lerp(5, v0, clamp(end / 30, 0, 1)));
        v.signal = Math.abs(a[0] * b[1] - a[1] * b[0]) > 0.5 ? (a[0] * b[1] - a[1] * b[0] > 0 ? 1 : -1) : 0;
      } else if (v.s > 10) v.signal = 0;
      const top = v.scooter ? 2.4 : 1.8;
      let a = v.stunned > 0 ? -8 : idm(v.v, v0, gap, dv, top, 2.8, v.scooter ? 1.2 : 2, 1.1);
      a = Number.isFinite(a) ? clamp(a, -8, top) : -8;
      v.stunned = Math.max(0, v.stunned - dt);
      v.braking = a < -0.8 || v.v < 0.2;
      v.v = Math.max(0, v.v + a * dt);
      // 路口的弧線比里程長或短：里程照弧線的比例前進，看起來才是等速
      v.s += v.v * dt * v.rate;
      if (v.s >= e.length) this.advance(v);
      if (Math.hypot(v.pose.x - player.x, v.pose.z - player.z) > FAR + 90 || !v.next) {
        if (!v.next && v.s < v.edge.length - 1) {
          this.place(v);
          continue;
        }
        this.remove(v);
        continue;
      }
      this.place(v);
    }
  }

  render(night: boolean, eye?: THREE.Vector3): void {
    this.fleet.draw(this.vehicles.filter((v) => !v.scooter), (v) => v.pose, this.time, night, eye);
    const m = new THREE.Matrix4();
    const white = new THREE.Color(0xffffff);
    const c = new THREE.Color();
    let n = 0;
    let g = 0;
    const put = (v: CityVehicle, x: number, y: number, z: number, color: THREE.Color) => {
      if (g >= 180) return;
      const [fx, fz] = [Math.sin(v.pose.yaw), Math.cos(v.pose.yaw)];
      m.makeRotationY(v.pose.yaw).setPosition(v.pose.x + fx * z + fz * x, v.pose.y + y, v.pose.z + fz * z - fx * x);
      this.glow.setMatrixAt(g, m);
      this.glow.setColorAt(g++, color);
    };
    for (const v of this.vehicles) {
      if (!v.scooter || n >= 90) continue;
      const lean = clamp(v.signal * v.v * 0.03, -0.25, 0.25);
      m.makeRotationZ(lean).premultiply(new THREE.Matrix4().makeRotationY(v.pose.yaw)).setPosition(v.pose.x, v.pose.y, v.pose.z);
      for (const o of this.riders) o.setMatrixAt(n, m);
      this.riders[0].setColorAt(n, v.color);
      this.riders[1].setColorAt(n, white);
      this.riders[2].setColorAt(n, c.setHSL(((v.v0 * 97) % 10) / 10, 0.25, 0.62));
      n++;
      // 台灣的機車白天也開頭燈
      put(v, 0, 1, 0.54, c.set(0xfff0d0).multiplyScalar(night ? 4 : 1.4));
      put(v, 0, 0.7, -0.82, c.set(0xff2a1a).multiplyScalar(v.braking ? (night ? 3 : 1.5) : night ? 1 : 0.5));
    }
    for (const o of [...this.riders, this.glow]) {
      o.count = o === this.glow ? g : n;
      o.instanceMatrix.needsUpdate = true;
      o.instanceColor!.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const v of [...this.vehicles]) this.remove(v);
    this.fleet.dispose();
    for (const o of this.riders) o.dispose();
    this.glow.geometry.dispose();
    this.glow.dispose();
    this.glowMat.dispose();
    this.root.removeFromParent();
  }

  // ── 位置 ─────────────────────────────────────

  /** 離中心線的距離（右側為正） */
  private offset(v: CityVehicle, e: Edge): number {
    const lanes = lanesOf(e);
    if (e.oneway) {
      const w = (e.half * 2 - 1) / lanes;
      return v.scooter ? e.half - 1.1 - (v.lane % 2) * 0.7 : -e.half + 0.5 + (Math.min(v.lane, lanes - 1) + 0.5) * w;
    }
    // 有停車格的路，靠中間一點
    const parked = e.cls >= 3 && e.cls <= 4 && e.half > 4.4;
    const w = (e.half - (parked ? 2.5 : 0.4)) / Math.max(1, parked ? lanes - 1 : lanes);
    if (v.scooter) return parked ? e.half - 2.95 : e.half - 0.95 - (e.half > 5 ? (v.lane % 2) * 0.8 : 0);
    return Math.max(e.half < 3.4 ? e.half * 0.42 : 1.25, (Math.min(v.lane, Math.max(1, parked ? lanes - 1 : lanes) - 1) + 0.5) * w);
  }

  /** 沿行進方向 s 處、該車道上的位置 */
  private on(v: CityVehicle, e: Edge, forward: boolean, s: number): Pose {
    const c = forward ? s : e.length - s;
    const p = this.city.at(e, c);
    // 路段中間也會有急彎：方向取前後 3 m 的平均，車子才不會瞬間轉向與橫移
    const [a, b] = [this.city.at(e, c - 3), this.city.at(e, c + 3)];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    const [dx, dz] = l > 0.5 ? [(b.x - a.x) / l, (b.z - a.z) / l] : [p.dx, p.dz];
    const k = forward ? 1 : -1;
    const d = this.offset(v, e) * k;
    return { x: p.x - dz * d, y: p.y + p.bank * d + 0.01, z: p.z + dx * d, yaw: Math.atan2(dx * k, dz * k) };
  }

  private trim(e: Edge, node: number): number {
    return Math.min(e.length * 0.45, Math.max(3.5, clearance(this.city, e, node) + 1));
  }

  /** 路口用二次曲線連接兩條路段，車子順順地轉過去 */
  private locate(v: CityVehicle): Pose {
    const corner = (a: { edge: Edge; forward: boolean }, b: { edge: Edge; forward: boolean }, s: number, entering: boolean): Pose | null => {
      const node = a.forward ? a.edge.b : a.edge.a;
      const [ca, cb] = [this.trim(a.edge, node), this.trim(b.edge, node)];
      const t = entering ? 0.5 + (0.5 * s) / cb : (0.5 * (s - (a.edge.length - ca))) / ca;
      if (t < 0 || t > 1) return null;
      const p = this.on(v, a.edge, a.forward, a.edge.length - ca);
      const q = this.on(v, b.edge, b.forward, cb);
      // 控制點：兩條車道的延長線交點；幾乎平行時取中點
      const [ax, az, bx, bz] = [Math.sin(p.yaw), Math.cos(p.yaw), Math.sin(q.yaw), Math.cos(q.yaw)];
      const cross = ax * bz - az * bx;
      let [mx, mz] = [(p.x + q.x) / 2, (p.z + q.z) / 2];
      if (Math.abs(cross) > 0.25) {
        // 交點要在兩端之間，太遠會甩出去再折回來
        const k = ((q.x - p.x) * bz - (q.z - p.z) * bx) / cross;
        const [ix, iz] = [p.x + ax * k, p.z + az * k];
        const back = (q.x - ix) * bx + (q.z - iz) * bz;
        const far = Math.hypot(q.x - p.x, q.z - p.z) * 1.1;
        if (k > 0 && back > 0 && k < far && back < far) [mx, mz] = [ix, iz];
      }
      const u = 1 - t;
      const [dx, dz] = [u * (mx - p.x) + t * (q.x - mx), u * (mz - p.z) + t * (q.z - mz)];
      const yaw = Math.hypot(dx, dz) > 0.05 ? Math.atan2(dx, dz) : q.yaw;
      return { x: u * u * p.x + 2 * u * t * mx + t * t * q.x, y: lerp(p.y, q.y, t), z: u * u * p.z + 2 * u * t * mz + t * t * q.z, yaw };
    };
    const now = { edge: v.edge, forward: v.forward };
    return (v.last && corner(v.last, now, v.s, true)) || (v.next && corner(now, v.next, v.s, false)) || this.on(v, v.edge, v.forward, Math.min(v.s, v.edge.length));
  }

  private place(v: CityVehicle, teleport = false): void {
    const p = (v.pose = this.locate(v));
    v.s += 0.4;
    const q = this.locate(v);
    v.s -= 0.4;
    v.rate = clamp(0.4 / Math.max(0.05, Math.hypot(q.x - p.x, q.z - p.z)), 0.2, 2);
    const rot = { x: 0, y: Math.sin(p.yaw / 2), z: 0, w: Math.cos(p.yaw / 2) };
    if (teleport) {
      v.body.setTranslation(p, false);
      v.body.setRotation(rot, false);
    } else {
      v.body.setNextKinematicTranslation(p);
      v.body.setNextKinematicRotation(rot);
    }
  }

  // ── 路線、生成與回收 ───────────────────────────

  /** 挑下一條路：大多直走、留在大路；不迴轉、不逆向、不上國道 */
  private choose(e: Edge, forward: boolean): CityVehicle['next'] {
    const node = forward ? e.b : e.a;
    const from = dirAt(e, forward, true);
    const list = this.city.links[node].flatMap((id) => {
      const o = this.city.edges[id];
      if (o === e || o.cls === 0) return [];
      const f = o.a === node;
      if (!f && o.oneway) return [];
      const d = dirAt(o, f, false);
      const dot = from[0] * d[0] + from[1] * d[1];
      if (dot < -0.7) return [];
      return [{ edge: o, forward: f, w: (SHARE[o.cls] + 0.02) * (dot > 0.8 ? 3 : 1) }];
    });
    let r = this.r() * list.reduce((a, b) => a + b.w, 0);
    for (const o of list) if ((r -= o.w) <= 0) return { edge: o.edge, forward: o.forward };
    return null;
  }

  private advance(v: CityVehicle): void {
    if (!v.next) return;
    v.s -= v.edge.length;
    v.last = { edge: v.edge, forward: v.forward };
    v.edge = v.next.edge;
    v.forward = v.next.forward;
    v.next = this.choose(v.edge, v.forward);
    v.wait = 0;
  }

  private spawn(hour: number, player: { x: number; z: number }): void {
    if (this.time - this.scanned < 1.5) return;
    const first = this.scanned < 0;
    this.scanned = this.time;
    this.total = 0;
    this.local = [];
    for (const e of this.city.edges) {
      const k = ((e.s.length - 1) >> 1) * 3;
      const d = Math.hypot(e.p[k] - player.x, e.p[k + 1] - player.z);
      if (d > FAR || e.length < 14 || !SHARE[e.cls]) continue;
      this.total += SHARE[e.cls] * e.length;
      this.local.push({ edge: e, weight: this.total });
    }
    // 每公里（加權後）的車數隨時段變化
    const want = Math.min(90 * this.scale, (this.total / 1000) * (2 + density(hour) * 0.75) * this.scale);
    for (let tries = 0; this.vehicles.length < want && tries < (first ? 260 : 14); tries++) {
      const r = this.r() * this.total;
      const e = this.local.find((l) => l.weight >= r)?.edge;
      if (!e) break;
      const forward = e.oneway || this.r() < 0.5;
      const s = 4 + this.r() * (e.length - 8);
      const p = this.city.at(e, forward ? s : e.length - s);
      const d = Math.hypot(p.x - player.x, p.z - player.z);
      // 平常只在遠處出現
      if (d < (first ? 28 : NEAR * 2) || d > FAR) continue;
      if (this.vehicles.some((v) => v.edge === e && v.forward === forward && Math.abs(v.s - s) < 9)) continue;
      const scooter = this.r() < (e.cls <= 1 ? 0 : 0.55);
      if (this.vehicles.filter((v) => v.scooter === scooter).length > (scooter ? 80 : 70)) continue;
      this.add(e, forward, s, scooter);
    }
  }

  private add(edge: Edge, forward: boolean, s: number, scooter: boolean): void {
    const q = this.r();
    const model: ModelId = scooter ? 'hatch' : pickModel(q < 0.7 ? 'car' : q < 0.93 ? 'suv' : edge.cls <= 3 ? (q < 0.965 ? 'truck' : 'bus') : 'suv', this.r());
    const look = MODELS[model];
    const [w, h, l] = scooter ? [0.6, 1.7, 1.8] : [look.width, look.height, look.length];
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    const c = this.world.createCollider(RAPIER.ColliderDesc.cuboid(w / 2, h / 2 - 0.1, l / 2).setTranslation(0, h / 2 + 0.1, 0).setCollisionGroups(groups(BARRIER_GROUP, CAR_GROUP)), body);
    const paints = scooter ? SCOOTER_PAINT : PAINT;
    const v: CityVehicle = {
      scooter, model, length: l, color: new THREE.Color((!scooter && look.paint) || paints[Math.floor(this.r() * paints.length)]), edge, forward, s, next: this.choose(edge, forward), last: null,
      lane: scooter ? Math.floor(this.r() * 2) : Math.floor(this.r() * lanesOf(edge)), v: (SPEED[edge.cls] / 3.6) * 0.7, v0: (SPEED[edge.cls] / 3.6) * (0.85 + this.r() * 0.35),
      rate: 1, wait: 0, braking: false, stunned: 0, calm: 0, signal: 0, body, pose: { x: 0, y: 0, z: 0, yaw: 0 },
    };
    v.v0 = Math.max(v.v0, 9 + this.r() * 5);
    this.handles.set(c.handle, v);
    this.vehicles.push(v);
    this.place(v, true);
  }

  private remove(v: CityVehicle): void {
    for (let i = 0; i < v.body.numColliders(); i++) this.handles.delete(v.body.collider(i).handle);
    this.world.removeRigidBody(v.body);
    this.vehicles.splice(this.vehicles.indexOf(v), 1);
  }
}
