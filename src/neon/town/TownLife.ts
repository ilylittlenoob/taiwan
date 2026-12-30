import * as THREE from 'three';
import type { City, Edge } from '../../city/CityData';
import { clamp, damp, rng } from '../../core/math';
import type { Quality } from '../../core/quality';
import { BROLLY, clothing, COATS, flyer, geometryOf, person, SHAFT, umbrella } from '../life';
import type { NearStream } from './NearStream';

/** 飛行車離車子多遠還留著、重新出現的距離 */
const FAR = 520;
const NEAR = 170;

interface Walker {
  /** 走的線段；'' 是沒有人 */
  id: string;
  p: Float32Array;
  length: number;
  t: number;
  dir: 1 | -1;
  v: number;
}
interface Flyer {
  e: Edge | null;
  s: number;
  forward: boolean;
  v: number;
  /** 離路面的高度、靠右多少 */
  up: number;
  side: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** 車子附近會動的東西：騎樓與路邊的行人、沿著大路上空飛的車。數量固定，離遠了就搬到前面重用 */
export class TownLife {
  readonly root = new THREE.Group();
  private readonly people: THREE.InstancedMesh;
  private readonly cloth: THREE.InstancedMesh;
  private readonly rods: THREE.InstancedMesh;
  private readonly hulls: THREE.InstancedMesh[];
  private readonly walkers: Walker[];
  private readonly flyers: Flyer[];
  private readonly r = rng(2088);
  private stamp = -1;
  private time = 0;

  constructor(private readonly city: City, private readonly near: NearStream, q: Quality) {
    const count = Math.round(20 + 90 * q.props);
    const sky = Math.round(20 + 60 * Math.min(1, q.traffic));
    const inst = (g: THREE.BufferGeometry, m: THREE.Material, n: number) => {
      const o = new THREE.InstancedMesh(g, m, n);
      o.frustumCulled = false;
      o.userData.timer = '街景';
      this.root.add(o);
      return o;
    };
    const { r } = this;
    this.people = inst(geometryOf(person()), clothing(q, { vertexColors: true, roughness: 0.7 }, true), count);
    const [top, rod] = umbrella().map(geometryOf);
    this.cloth = inst(top, clothing(q, { vertexColors: true, roughness: 0.35 }, false), count);
    this.rods = inst(rod, new THREE.MeshBasicMaterial({ vertexColors: true }), count);
    const [hull, lights] = flyer().map(geometryOf);
    this.hulls = [inst(hull, clothing(q, { vertexColors: true, roughness: 0.3 }, false), sky), inst(lights, new THREE.MeshBasicMaterial({ vertexColors: true }), sky)];
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      this.people.setColorAt(i, c.setHex(COATS[Math.floor(r() * COATS.length)]).multiplyScalar(0.6 + r() * 0.8));
      this.cloth.setColorAt(i, c.setHex(BROLLY[Math.floor(r() * BROLLY.length)]).multiplyScalar(1.3));
      this.rods.setColorAt(i, c.setHex(SHAFT[Math.floor(r() * SHAFT.length)]).multiplyScalar(3));
    }
    this.walkers = Array.from({ length: count }, () => ({ id: '', p: new Float32Array(7), length: 0, t: 0, dir: 1, v: 0.8 + r() * 0.7 }));
    this.flyers = Array.from({ length: sky }, () => ({ e: null, s: 0, forward: true, v: 19 + r() * 13, up: 16 + r() ** 1.5 * 44, side: 2 + r() * 5, x: 0, y: 0, z: 0, yaw: 0 }));
  }

  /** 近處的格子換過之後：走在已經不見的騎樓裡的人，搬到新的騎樓 */
  private assign(at: THREE.Vector3): void {
    const lines: { id: string; p: Float32Array; length: number; d: number }[] = [];
    for (const w of this.near.walks())
      for (let k = 0; k < w.length; k += 7) {
        const p = w.subarray(k, k + 7);
        const length = Math.hypot(p[3] - p[0], p[5] - p[2]);
        lines.push({ id: `${p[0].toFixed(1)},${p[2].toFixed(1)},${p[3].toFixed(1)}`, p, length, d: Math.hypot((p[0] + p[3]) / 2 - at.x, (p[2] + p[5]) / 2 - at.z) });
      }
    lines.sort((a, b) => a.d - b.d);
    const wanted = lines.slice(0, this.walkers.length);
    const ids = new Set(wanted.map((l) => l.id));
    const used = new Set<string>();
    const free = this.walkers.filter((w) => {
      if (!ids.has(w.id) || used.has(w.id)) return true;
      used.add(w.id);
      return false;
    });
    const open = wanted.filter((l) => !used.has(l.id));
    for (const w of free) {
      const l = open.shift();
      w.id = l?.id ?? '';
      if (l) [w.p, w.length, w.t, w.dir] = [l.p, l.length, this.r() * l.length, this.r() < 0.5 ? 1 : -1];
    }
  }

  /** 找一條附近的大路，從上空接著飛 */
  private launch(f: Flyer, at: THREE.Vector3, first: boolean): void {
    const a = this.r() * 6.283;
    const d = first ? 40 + this.r() * (FAR - 90) : NEAR + this.r() * (FAR - NEAR - 100);
    const q = this.city.nearest(at.x + Math.sin(a) * d, at.z + Math.cos(a) * d, null, 160, (e) => e.cls <= 4 && !e.tunnel && e.length > 30);
    f.e = q?.edge ?? null;
    if (!q) return;
    f.s = q.s;
    f.forward = q.edge.oneway || this.r() < 0.5;
    f.y = 0;
  }

  private fly(f: Flyer, dt: number, at: THREE.Vector3): void {
    if (!f.e || Math.hypot(f.x - at.x, f.z - at.z) > FAR + 100) this.launch(f, at, !f.x && !f.z);
    if (!f.e) return;
    f.s += f.v * dt * (f.forward ? 1 : -1);
    for (let k = 0; k < 4 && (f.s < 0 || f.s > f.e.length); k++) {
      // 到了路口：接最直的那一條
      const e: Edge = f.e;
      const node: number = f.forward ? e.b : e.a;
      const rest = f.forward ? f.s - e.length : -f.s;
      const p = this.city.at(e, f.forward ? e.length : 0);
      const [dx, dz] = f.forward ? [p.dx, p.dz] : [-p.dx, -p.dz];
      let best: { e: Edge; forward: boolean } | null = null;
      let straight = 0.3;
      for (const id of this.city.links[node]) {
        const o = this.city.edges[id];
        if (o === e || o.cls > 5) continue;
        const forward = o.a === node;
        const q = this.city.at(o, forward ? 0 : o.length);
        const dot = (q.dx * dx + q.dz * dz) * (forward ? 1 : -1);
        if (dot > straight) [straight, best] = [dot, { e: o, forward }];
      }
      if (!best) return void (f.e = null);
      f.e = best.e;
      f.forward = best.forward;
      f.s = best.forward ? rest : best.e.length - rest;
    }
    const p = this.city.at(f.e, clamp(f.s, 0, f.e.length));
    const k = f.forward ? 1 : -1;
    const [x, y, z] = [p.x - p.dz * f.side * k, p.y + f.up, p.z + p.dx * f.side * k];
    const yaw = Math.atan2(p.dx * k, p.dz * k);
    if (!f.y || Math.hypot(x - f.x, z - f.z) > 60) return void Object.assign(f, { x, y, z, yaw });
    // 路的轉折磨圓：位置與方向慢慢跟上
    f.x = damp(f.x, x, 2.2, dt);
    f.y = damp(f.y, y, 0.8, dt);
    f.z = damp(f.z, z, 2.2, dt);
    f.yaw += Math.atan2(Math.sin(yaw - f.yaw), Math.cos(yaw - f.yaw)) * (1 - Math.exp(-1.8 * dt));
  }

  update(dt: number, at: THREE.Vector3, rain: number, wind: number): void {
    this.time += dt;
    if (this.near.stamp !== this.stamp) {
      this.stamp = this.near.stamp;
      this.assign(at);
    }
    const m = new THREE.Matrix4();
    const turn = new THREE.Quaternion();
    const e = new THREE.Euler();
    const one = new THREE.Vector3(1, 1, 1);
    const pos = new THREE.Vector3();
    const none = new THREE.Matrix4().makeScale(0, 0, 0);
    this.walkers.forEach((w, i) => {
      if (!w.id) {
        for (const o of [this.people, this.cloth, this.rods]) o.setMatrixAt(i, none);
        return;
      }
      const { p } = w;
      const [dx, dz] = [(p[3] - p[0]) / w.length, (p[5] - p[2]) / w.length];
      // 車子靠近時停下來
      if (Math.hypot(at.x - p[0] - dx * w.t, at.z - p[2] - dz * w.t) > 3) w.t += w.dir * w.v * dt;
      if (w.t < 0 || w.t > w.length) {
        w.t = clamp(w.t, 0, w.length);
        w.dir = -w.dir as 1 | -1;
      }
      const u = w.t / w.length;
      pos.set(p[0] + dx * w.t - dz * w.dir * 0.28, p[1] + (p[4] - p[1]) * u, p[2] + dz * w.t + dx * w.dir * 0.28);
      const yaw = Math.atan2(dx * w.dir, dz * w.dir);
      this.people.setMatrixAt(i, m.compose(pos, turn.setFromEuler(e.set(0, yaw, 0)), one));
      const wet = p[6] > 0.5 && rain > 0.02;
      if (wet) {
        const gust = (0.05 + 0.04 * Math.sin(this.time * 2.3 + i * 1.7)) * wind;
        m.compose(pos, turn.setFromEuler(e.set(gust * Math.cos(yaw) * 0.5, yaw, gust * Math.sin(yaw) * 0.85)), one);
      }
      for (const o of [this.cloth, this.rods]) o.setMatrixAt(i, wet ? m : none);
    });
    this.flyers.forEach((f, i) => {
      this.fly(f, dt, at);
      m.compose(pos.set(f.x, f.y, f.z), turn.setFromEuler(e.set(0, f.yaw, 0)), one);
      for (const o of this.hulls) o.setMatrixAt(i, f.e && f.y ? m : none);
    });
    for (const o of [this.people, this.cloth, this.rods, ...this.hulls]) o.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const o of this.root.children as THREE.InstancedMesh[]) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
      o.dispose();
    }
    this.root.clear();
  }
}
