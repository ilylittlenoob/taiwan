import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { clamp, damp, rng } from '../core/math';
import type { Quality } from '../core/quality';
import type { Clip } from '../crowd/clips';
import { Crowd, crowdLook, someone, type Extra } from '../crowd/Crowd';
import { Umbrellas } from '../crowd/Umbrellas';
import { groups, SOLID, WALKER_GROUP } from '../levels/RoadCollision';
import type { City } from './CityData';
import { walkOf } from './junctions';
import { board, crossing, locate, stroll, type Stroll } from './stroll';

/** 出現、消失的距離（公尺） */
const NEAR = 34;
const FAR = 135;
interface Person {
  who: Extra;
  /** 走在人行道的哪裡；null 是還沒安排 */
  at: Stroll | null;
  /** 想走的那一道（靠路緣 0 ～ 靠房子 1） */
  want: number;
  v: number;
  /** 站著不走：滑手機、等人 */
  idle: Clip | null;
  walked: number;
  halt: number;
  yaw: number;
  y: number;
  wait: number;
  seed: number;
}

/** 市區的路人：只走人行道（stroll.ts）、轉過路口、走行人穿越線過巷口，離遠了就搬到前面。沒有碰撞體；車子靠近時會讓開 */
export class CityPeople {
  readonly root = new THREE.Group();
  private readonly crowd: Crowd;
  private readonly umbrellas: Umbrellas;
  private readonly people: Person[];
  private readonly r = rng(6060);
  private readonly body = new RAPIER.Capsule(0.5, 0.22);
  private world: RAPIER.World | null = null;
  private time = 0;
  private first = true;
  /** 號誌的時間與現在幾點：過馬路看行人號誌 */
  clock = 0;
  hour = 12;
  /** 正在馬路上的人：車子要讓 */
  readonly walkers: { x: number; y: number; z: number; vx: number; vz: number }[] = [];
  /** 路口附近的車，踏上斑馬線前先看一下 */
  cars: () => readonly { pose: { x: number; y: number; z: number; yaw: number }; length: number; width: number }[] = () => [];
  /** update 的 car 其實是下車走動的玩家：路人走近才停，不用跳開 */
  foot = false;
  private readonly last = new THREE.Vector3(1e9, 0, 0);

  constructor(private readonly city: City, q: Quality, count: number, private readonly neon = false) {
    this.crowd = new Crowd(count, crowdLook(q));
    this.umbrellas = new Umbrellas(count, q, neon);
    this.root.add(this.crowd.root, this.umbrellas.root);
    for (const o of [...this.crowd.root.children, ...this.umbrellas.root.children]) o.userData.timer = '街景';
    const { r } = this;
    this.people = Array.from({ length: count }, (_, seed) => ({
      who: someone(r), at: null, want: 0.5, v: 1 + r() * 0.5, idle: null, walked: r() * 9, halt: 0, yaw: 0, y: 0, wait: 0, seed,
    }));
  }

  attach(world: RAPIER.World): void {
    this.world = world;
  }

  /** 房子、牆、停著的車有沒有擋在這裡 */
  private blocked(x: number, y: number, z: number): boolean {
    return !!this.world?.intersectionWithShape({ x, y: y + 1.05, z }, { x: 0, y: 0, z: 0, w: 1 }, this.body, undefined, groups(SOLID | WALKER_GROUP, 0xffff), undefined, undefined, (c) => !c.isSensor());
  }

  /** 腳下的地面 */
  private floor(x: number, y: number, z: number): number {
    const hit = this.world?.castRay(new RAPIER.Ray({ x, y: y + 1.2, z }, { x: 0, y: -1, z: 0 }), 3.2, true, RAPIER.QueryFilterFlags.ONLY_FIXED, groups(SOLID, 0xffff));
    return hit ? y + 1.2 - hit.timeOfImpact : y;
  }

  private place(p: Person, at: THREE.Vector3): void {
    const { r, city } = this;
    p.at = null;
    const a = r() * Math.PI * 2;
    const d = this.first ? 8 + r() * (FAR - 30) : NEAR + 30 + r() * (FAR - NEAR - 45);
    const q = city.nearest(at.x + Math.sin(a) * d, at.z + Math.cos(a) * d, null, 45, (e) => city.walks.has(e.id));
    const walk = q && board(city, q.edge, q.s + (r() - 0.5) * 20, r);
    if (!walk) return;
    const c = locate(city, walk);
    if (Math.hypot(c.x - at.x, c.z - at.z) < (this.first ? 6 : NEAR) || Math.abs(c.y - at.y) > 14) return;
    Object.assign(p, { at: walk, want: walk.lane, y: c.y, wait: 0, halt: 0 });
    p.idle = r() < 0.16 ? (r() < 0.6 ? 'phone' : 'stand') : null;
    if (p.idle) {
      // 站著的人靠邊，不擋路
      p.halt = 1;
      p.want = walk.lane = 1;
    }
    p.yaw = Math.atan2(c.dx * walk.dir, c.dz * walk.dir) + (p.idle ? (r() - 0.5) * 2.4 : 0);
  }

  /** 正在過馬路：還沒踏出去的等綠燈，走到一半的加快腳步；回傳速度倍率 */
  private cross(p: Person, x: number, y: number, z: number, dx: number, dz: number): number {
    const c = crossing(this.city, p.at!);
    if (!c) return 1;
    const { junction, leg } = p.at!.zebra!;
    const light = walkOf(junction, leg, this.clock, this.hour);
    const rest = c.far - c.at;
    if (c.at < c.kerb && c.at > c.kerb - 0.5 && !light.off && !(light.go && light.left > rest / p.v + 1)) return 0;
    // 車子正擋在前面：等它過去
    const k = p.at!.dir;
    for (const v of c.at < c.far ? this.cars() : []) {
      if (Math.abs(v.pose.x - x) + Math.abs(v.pose.z - z) > 14 || Math.abs(v.pose.y - y) > 3) continue;
      const [qx, qz] = [x + dx * k * 1.1 - v.pose.x, z + dz * k * 1.1 - v.pose.z];
      const [s, o] = [Math.sin(v.pose.yaw), Math.cos(v.pose.yaw)];
      if (Math.abs(qx * s + qz * o) < v.length / 2 + 0.6 && Math.abs(qx * o - qz * s) < v.width / 2 + 0.5) return 0;
    }
    return !light.off && rest > 0 && c.at > c.kerb && light.left < rest / p.v + 1 ? 1.6 : 1;
  }

  /** car：車子的位置；rain：雨勢；night：0～1，越晚人越少 */
  update(dt: number, eye: THREE.Vector3, car: THREE.Vector3, rain: number, wind: number, night: number): void {
    this.time += dt;
    // 傳送、換車：附近重新安排
    if (this.last.distanceTo(car) > 60) this.reset();
    this.last.copy(car);
    const { city, crowd, umbrellas } = this;
    const m = new THREE.Matrix4();
    crowd.begin(eye);
    const count = Math.round(this.people.length * (this.neon ? 1 : (1 - 0.55 * night) * (1 - 0.4 * Math.min(1, rain))));
    let moved = 0;
    this.walkers.length = 0;
    this.people.forEach((p, i) => {
      if (i >= count) return;
      if (!p.at) {
        if (this.first || moved++ < 2) this.place(p, car);
        if (!p.at) return;
      }
      const w = p.at;
      let c = locate(city, w);
      let [x, z] = [c.x, c.z];
      const away = Math.hypot(x - car.x, z - car.z);
      if (away > FAR + 12) {
        p.at = null;
        return;
      }
      // 前面有東西擋著（桿子、停著的機車）：換一道走，都不行就回頭；不會踩到車道上
      if ((p.wait -= dt) <= 0) {
        p.wait = 0.25 + (i % 7) * 0.02;
        if (away < 70) {
          p.y = this.floor(x, c.y, z);
          const ahead = { ...w };
          stroll(city, ahead, p.idle ? 0 : 1, () => 0);
          const free = [p.want, 1, 0.5, 0].find((lane) => {
            const q = locate(city, { ...ahead, lane });
            return !this.blocked(q.x, q.y, q.z);
          });
          if (free !== undefined) p.want = free;
          else if (this.blocked(x, p.y, z) && away > NEAR) {
            p.at = null;
            return;
          } else if (!w.bend && !w.zebra) w.dir = -w.dir as 1 | -1;
        } else p.y = c.y;
      }
      // 車子靠近：停下來，太近就往旁邊跳開
      const close = away < (this.foot ? 0.75 : 4.5);
      p.halt = clamp(p.halt + (close || p.idle ? dt : -dt) * 4, 0, 1);
      const pace = this.cross(p, x, c.y, z, c.dx, c.dz);
      const go = p.v * pace * dt * (1 - p.halt);
      stroll(city, w, go, this.r);
      p.walked += go;
      w.lane = damp(w.lane, p.want, 1.8, dt);
      c = locate(city, w);
      [x, z] = [c.x, c.z];
      const room = this.foot ? 0.55 : 2.1;
      if (away < room) {
        const k = room / (away || 1);
        [x, z] = [car.x + (x - car.x) * k, car.z + (z - car.z) * k];
      }
      if (w.bend?.kind === 2 || w.zebra) {
        const q = w.zebra ? crossing(city, w)! : null;
        if (!q || (q.at > q.kerb - 0.1 && q.at < q.far + 0.3)) this.walkers.push({ x, y: p.y, z, vx: (go / dt) * c.dx * w.dir, vz: (go / dt) * c.dz * w.dir });
      }
      if (!p.idle) {
        const yaw = Math.atan2(c.dx * w.dir, c.dz * w.dir);
        p.yaw += Math.atan2(Math.sin(yaw - p.yaw), Math.cos(yaw - p.yaw)) * (1 - Math.exp(-6 * dt));
      }
      m.makeRotationY(p.yaw).setPosition(x, p.y, z);
      const wet = rain > 0.04 && p.seed % 4 !== 0;
      if (wet) {
        crowd.walk(p.who, m, true, p.idle ? 0.2 : p.walked);
        umbrellas.add(m, crowd.handles[p.who.kind], p.who.size, p.seed, this.time, wind);
      } else if (p.idle) crowd.add(p.who, m, p.idle, this.time * 0.22 + p.seed * 0.37);
      else crowd.walk(p.who, m, false, p.walked, pace ? p.halt : 1);
    });
    this.first = false;
    crowd.end();
    umbrellas.end();
  }

  private reset(): void {
    for (const p of this.people) p.at = null;
    this.first = true;
  }

  dispose(): void {
    this.crowd.dispose();
    this.umbrellas.dispose();
    this.root.removeFromParent();
  }
}
