import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { clamp, damp, rng } from '../core/math';
import type { Quality } from '../core/quality';
import type { Clip } from '../crowd/clips';
import { Crowd, crowdLook, someone, type Extra } from '../crowd/Crowd';
import { Umbrellas } from '../crowd/Umbrellas';
import { groups, SOLID } from '../levels/RoadCollision';
import type { City, Edge } from './CityData';

/** 出現、消失的距離（公尺） */
const NEAR = 34;
const FAR = 135;
/** 離路口多近就回頭 */
const CORNER = 5;

interface Person {
  who: Extra;
  e: Edge | null;
  s: number;
  dir: 1 | -1;
  /** 走路的哪一側（1 是道路右側） */
  side: 1 | -1;
  /** 離路緣多遠（外側為正）：現在、想走的 */
  out: number;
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

/** 市區的路人：在車子附近的街道兩旁走，離遠了就搬到前面。沒有碰撞體；車子靠近時會讓開 */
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
  private readonly last = new THREE.Vector3(1e9, 0, 0);

  constructor(private readonly city: City, q: Quality) {
    this.crowd = new Crowd(q.crowd, crowdLook(q));
    this.umbrellas = new Umbrellas(q.crowd, q, false);
    this.root.add(this.crowd.root, this.umbrellas.root);
    for (const o of [...this.crowd.root.children, ...this.umbrellas.root.children]) o.userData.timer = '街景';
    const { r } = this;
    this.people = Array.from({ length: q.crowd }, (_, seed) => ({
      who: someone(r), e: null, s: 0, dir: 1, side: 1, out: 0.8, want: 0.8, v: 1 + r() * 0.5, idle: null, walked: r() * 9, halt: 0, yaw: 0, y: 0, wait: 0, seed,
    }));
  }

  attach(world: RAPIER.World): void {
    this.world = world;
  }

  /** 房子、牆、停著的車有沒有擋在這裡 */
  private blocked(x: number, y: number, z: number): boolean {
    return !!this.world?.intersectionWithShape({ x, y: y + 1.05, z }, { x: 0, y: 0, z: 0, w: 1 }, this.body, undefined, groups(SOLID, 0xffff), undefined, undefined, (c) => !c.isSensor());
  }

  /** 腳下的地面 */
  private floor(x: number, y: number, z: number): number {
    const hit = this.world?.castRay(new RAPIER.Ray({ x, y: y + 1.2, z }, { x: 0, y: -1, z: 0 }), 3.2, true, RAPIER.QueryFilterFlags.ONLY_FIXED, groups(SOLID, 0xffff));
    return hit ? y + 1.2 - hit.timeOfImpact : y;
  }

  private place(p: Person, at: THREE.Vector3): void {
    const { r, city } = this;
    p.e = null;
    const a = r() * Math.PI * 2;
    const d = this.first ? 8 + r() * (FAR - 30) : NEAR + 30 + r() * (FAR - NEAR - 45);
    // 大樓多的街道人多；快速道路、匝道、橋上沒有人
    const q = city.nearest(at.x + Math.sin(a) * d, at.z + Math.cos(a) * d, null, 40, (e) => e.cls >= 2 && e.cls <= 6 && !e.bridge && !e.tunnel && e.length > 24);
    if (!q || (q.edge.cls <= 3 && r() < 0.3)) return;
    const { edge: e } = q;
    const s = clamp(q.s + (r() - 0.5) * 20, CORNER + 1, e.length - CORNER - 1);
    const c = city.at(e, s);
    if (Math.hypot(c.x - at.x, c.z - at.z) < (this.first ? 6 : NEAR) || Math.abs(c.y - at.y) > 14) return;
    Object.assign(p, { e, s, dir: r() < 0.5 ? 1 : -1, side: r() < 0.5 ? 1 : -1, y: c.y, wait: 0, halt: 0 });
    // 大一點的路走路邊的人行道，巷子裡就走在路緣
    p.want = p.out = e.cls <= 5 ? 0.7 + r() * 0.7 : -0.35 - r() * 0.3;
    p.idle = r() < 0.16 ? (r() < 0.6 ? 'phone' : 'stand') : null;
    if (p.idle) p.halt = 1;
    p.yaw = Math.atan2(c.dx * p.dir, c.dz * p.dir) + (p.idle ? (r() - 0.5) * 2.4 : 0);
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
    const count = Math.round(this.people.length * (1 - 0.55 * night) * (1 - 0.4 * Math.min(1, rain)));
    let moved = 0;
    this.people.forEach((p, i) => {
      if (i >= count) return;
      if (!p.e) {
        if (this.first || moved++ < 2) this.place(p, car);
        if (!p.e) return;
      }
      const e = p.e;
      const c = city.at(e, p.s);
      const lateral = (c.half + p.out) * p.side;
      let [x, z] = [c.x - c.dz * lateral, c.z + c.dx * lateral];
      const away = Math.hypot(x - car.x, z - car.z);
      if (away > FAR + 12) {
        p.e = null;
        return;
      }
      // 前面有東西擋著：往路邊靠，靠不過去就回頭
      if ((p.wait -= dt) <= 0) {
        p.wait = 0.25 + (i % 7) * 0.02;
        if (away < 70) {
          p.y = this.floor(x, c.y, z);
          const ahead = city.at(e, clamp(p.s + p.dir * (p.idle ? 0 : 1), 0, e.length));
          const free = [p.e.cls <= 5 ? 1.1 : -0.3, 0.6, 0.15, -0.35, -0.75].find((o) => {
            const l = (ahead.half + o) * p.side;
            return !this.blocked(ahead.x - ahead.dz * l, p.y, ahead.z + ahead.dx * l);
          });
          if (free === undefined) p.dir = -p.dir as 1 | -1;
          else p.want = free;
          // 出現在牆裡面的：換個地方
          if (this.blocked(x, p.y, z) && free === undefined && away > NEAR) {
            p.e = null;
            return;
          }
        } else p.y = c.y;
      }
      // 車子靠近：停下來，太近就往旁邊跳開
      const close = away < 4.5;
      p.halt = clamp(p.halt + (close || p.idle ? dt : -dt) * 4, 0, 1);
      const go = p.v * dt * (1 - p.halt);
      p.s += go * p.dir;
      p.walked += go;
      if (p.s < CORNER || p.s > e.length - CORNER) {
        p.s = clamp(p.s, CORNER, e.length - CORNER);
        p.dir = -p.dir as 1 | -1;
      }
      p.out = damp(p.out, p.want, 2.5, dt);
      if (away < 2.1) {
        const k = 2.1 / (away || 1);
        [x, z] = [car.x + (x - car.x) * k, car.z + (z - car.z) * k];
      }
      if (!p.idle) {
        const yaw = Math.atan2(c.dx * p.dir, c.dz * p.dir);
        p.yaw += Math.atan2(Math.sin(yaw - p.yaw), Math.cos(yaw - p.yaw)) * (1 - Math.exp(-6 * dt));
      }
      m.makeRotationY(p.yaw).setPosition(x, p.y, z);
      const wet = rain > 0.04 && p.seed % 4 !== 0;
      if (wet) {
        crowd.walk(p.who, m, true, p.idle ? 0.2 : p.walked);
        umbrellas.add(m, crowd.handles[p.who.kind], p.who.size, p.seed, this.time, wind);
      } else if (p.idle) crowd.add(p.who, m, p.idle, this.time * 0.22 + p.seed * 0.37);
      else crowd.walk(p.who, m, false, p.walked, p.halt);
    });
    this.first = false;
    crowd.end();
    umbrellas.end();
  }

  private reset(): void {
    for (const p of this.people) p.e = null;
    this.first = true;
  }

  dispose(): void {
    this.crowd.dispose();
    this.umbrellas.dispose();
    this.root.removeFromParent();
  }
}
