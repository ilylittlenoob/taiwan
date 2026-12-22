import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { approach, rng, smoothstep } from '../core/math';
import type { Quality } from '../core/quality';
import { weathered } from '../env/atmosphere';
import { BARRIER_GROUP, CAR_GROUP, groups, ROAD_GROUP } from '../levels/RoadCollision';
import { HOUSE, type HomePlan, type HomeStyle } from './home';
import { boxAt, mergeParts, rod } from './kit';

/** 本地座標：原點在鐵捲門下緣中央，+Z 朝巷子，屋內在 −Z。尺寸在 home.ts 的 HOUSE。 */
const { width: W, depth: D, ground: G, floor: F, door: DOOR, doorHeight: DH, yard: YARD, wall: T } = HOUSE;
/** 開關鐵捲門的秒數 */
const DURATION = 7;

/** 家：透天厝、車庫、門口空地，以及會動的鐵捲門 */
export class HomeModel {
  readonly root = new THREE.Group();
  /** 0 關、1 全開 */
  open = 0;
  target = 0;
  private readonly shutter: THREE.Mesh;
  private readonly slats: THREE.Texture | null;
  private readonly shade: THREE.MeshStandardMaterial[] = [];
  private readonly materials: THREE.Material[] = [];
  private door: { world: RAPIER.World; collider: RAPIER.Collider } | null = null;
  private made: RAPIER.Collider[] = [];

  constructor(readonly plan: HomePlan, readonly style: HomeStyle, q: Quality) {
    const [x, z] = plan.front;
    this.root.position.set(x, plan.y, z);
    this.root.rotation.y = plan.yaw;
    const mat = (o: THREE.MeshStandardMaterialParameters) => {
      const m = weathered(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, ...o }), 'object');
      this.materials.push(m);
      return m;
    };
    const tiles = typeof document === 'undefined' ? null : tileTexture(style, q.anisotropy);
    this.slats = typeof document === 'undefined' ? null : slatTexture(q.anisotropy);
    const add = (parts: THREE.BufferGeometry[], m: THREE.Material) => {
      const o = new THREE.Mesh(mergeParts(parts), m);
      o.castShadow = o.receiveShadow = true;
      this.root.add(o);
      return o;
    };
    const plain = mat({});
    const metal = mat({ roughness: 0.35, metalness: 0.6 });
    // 車庫內部用自發光補一點日光燈的亮度
    const room = mat({ emissive: 0xfff4e4, emissiveIntensity: 0.12 });
    this.shade.push(room);
    const lit = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.85, 1.7) });
    this.materials.push(lit);

    this.root.add(this.shell(mat({ map: tiles, roughness: 0.55, vertexColors: false })));
    add(this.concrete(), plain);
    add(this.metalwork(), metal);
    add(this.garage(), room);
    add([boxAt(1.3, 0.05, 0.09, 0, G - 0.36, -3.2, 0xffffff), boxAt(1.3, 0.05, 0.09, 0, G - 0.36, -7.6, 0xffffff)], lit).castShadow = false;
    add(this.yard(), plain);
    add([windows(style)].flat(), mat({ roughness: 0.12, metalness: 0.1 }));

    this.shutter = new THREE.Mesh(new THREE.PlaneGeometry(DOOR, 1).translate(0, -0.5, 0), mat({ color: style.shutter, map: this.slats, vertexColors: false, roughness: 0.45, metalness: 0.4, side: THREE.DoubleSide }));
    this.shutter.position.set(0, DH, -0.14);
    this.shutter.castShadow = this.shutter.receiveShadow = true;
    this.root.add(this.shutter);
    this.pose();
  }

  /** 靠近時自動打開、離開後自動關上（遙控） */
  update(dt: number, car: THREE.Vector3 | null): void {
    if (car) {
      const p = this.root.worldToLocal(car.clone());
      const near = Math.abs(p.x) < 14 && p.z < 16 && p.z > -D;
      if (!near) this.target = 0;
      else if (p.z > 0 && p.z < 13 && this.target === 0 && this.open === 0) this.target = 1;
      // 車子在門下時不關
      if (this.target === 0 && Math.abs(p.z) < 3.2) this.target = 1;
    }
    if (this.open === this.target) return;
    this.open = approach(this.open, this.target, dt / DURATION);
    this.pose();
  }

  /** 立刻關上（回到起點時） */
  shut(): void {
    this.open = this.target = 0;
    this.pose();
  }

  /** 車子在車庫裡 */
  inside(p: THREE.Vector3): boolean {
    const l = this.root.worldToLocal(p.clone());
    return Math.abs(l.x) < W / 2 && l.z < 1 && l.z > -D && l.y < G;
  }

  private pose(): void {
    const k = smoothstep(0, 1, this.open);
    const h = DH * (1 - k * 0.94);
    this.shutter.scale.y = h;
    if (this.slats) {
      this.slats.repeat.y = h / DH;
      this.slats.offset.y = 0;
    }
    const c = this.door;
    if (c?.collider.isValid()) c.collider.setEnabled(this.open < 0.72);
  }

  /** 碰撞體；重複呼叫時先移除舊的 */
  attach(world: RAPIER.World, barriers: Set<number>): void {
    this.detach();
    const yaw = this.plan.yaw;
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, ground = false) => {
      const p = new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).add(this.root.position);
      const c = world.createCollider(
        RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(p.x, p.y, p.z).setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
          .setFriction(ground ? 0.6 : 0.15).setCollisionGroups(groups(ground ? ROAD_GROUP : BARRIER_GROUP, CAR_GROUP)),
      );
      if (!ground) barriers.add(c.handle);
      this.made.push(c);
      return c;
    };
    const pier = (W - DOOR) / 2;
    box(W + 1.2, 0.6, D + YARD, 0, -0.3, (YARD - D) / 2, true);
    for (const k of [-1, 1]) {
      box(T, G, D, k * (W / 2 - T / 2), G / 2, -D / 2);
      box(pier, G, T, k * (DOOR / 2 + pier / 2), G / 2, -T / 2);
    }
    box(W, G, T, 0, G / 2, -D + T / 2);
    box(W, 0.3, D, 0, G + 0.15, -D / 2);
    box(DOOR, G - DH, T, 0, (G + DH) / 2, -T / 2);
    this.door = { world, collider: box(DOOR, DH, 0.08, 0, DH / 2, -0.14) };
    this.pose();
  }

  detach(): void {
    if (this.door) for (const c of this.made) if (c.isValid()) this.door.world.removeCollider(c, false);
    this.made = [];
    this.door = null;
  }

  setNight(night: number): void {
    for (const m of this.shade) m.emissiveIntensity = 0.16 + night * 0.1;
  }

  dispose(): void {
    this.detach();
    this.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    for (const m of this.materials) {
      (m as THREE.MeshStandardMaterial).map?.dispose();
      m.dispose();
    }
  }

  /** 二丁掛磁磚的外牆：貼圖座標以公尺計 */
  private shell(mat: THREE.Material): THREE.Mesh {
    const H = G + F * (this.style.floors - 1) + 0.9;
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    // 沿牆的起點 → 終點（從外面看由左到右）、底、頂
    const wall = (a: [number, number], b: [number, number], y0: number, y1: number) => {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = [-(b[1] - a[1]) / l, 0, (b[0] - a[0]) / l];
      const p = [[a[0], y0, a[1], 0, y0], [b[0], y0, b[1], l, y0], [b[0], y1, b[1], l, y1], [a[0], y1, a[1], 0, y1]];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        pos.push(p[k][0], p[k][1], p[k][2]);
        nor.push(...n);
        uv.push(p[k][3], p[k][4]);
      }
    };
    const [x, d] = [W / 2, DOOR / 2];
    wall([-x, 0], [-d, 0], 0, G);
    wall([d, 0], [x, 0], 0, G);
    wall([-d, 0], [d, 0], DH, G);
    wall([-x, 0], [x, 0], G, H);
    wall([x, 0], [x, -D], 0, H);
    wall([x, -D], [-x, -D], 0, H);
    wall([-x, -D], [-x, 0], 0, H);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const o = new THREE.Mesh(g, mat);
    o.castShadow = o.receiveShadow = true;
    return o;
  }

  /** 陽台、女兒牆壓頂、樓頂板 */
  private concrete(): THREE.BufferGeometry[] {
    const s = this.style;
    const top = G + F * (s.floors - 1);
    const out = [boxAt(W, 0.2, D, 0, top, -D / 2, 0x9a978f)];
    for (const [w, d, x, z] of [[W + 0.1, 0.24, 0, -0.05], [W + 0.1, 0.24, 0, -D + 0.05], [0.24, D, W / 2 - 0.05, -D / 2], [0.24, D, -W / 2 + 0.05, -D / 2]]) out.push(boxAt(w, 0.1, d, x, top + 0.95, z, s.trim));
    for (const [w, d, x, z] of [[W - 0.1, 0.12, 0, -0.1], [W - 0.1, 0.12, 0, -D + 0.1], [0.12, D - 0.1, W / 2 - 0.1, -D / 2], [0.12, D - 0.1, -W / 2 + 0.1, -D / 2]]) out.push(boxAt(w, 0.9, d, x, top + 0.45, z, 0xb7b2a8));
    for (let k = 1; k < s.floors; k++) {
      const y = G + F * (k - 1);
      out.push(boxAt(W - 0.5, 0.18, 1.1, 0, y + 0.02, 0.5, s.trim));
      // 陽台的矮牆貼磁磚色
      out.push(boxAt(W - 0.5, 0.36, 0.1, 0, y + 0.28, 1, s.tile));
      for (const side of [-1, 1]) out.push(boxAt(0.1, 0.36, 1, side * (W / 2 - 0.3), y + 0.28, 0.5, s.tile));
    }
    // 一樓門楣上的雨遮
    out.push(boxAt(DOOR + 0.8, 0.1, 0.9, 0, DH + 0.42, 0.42, s.trim));
    return out;
  }

  /** 欄杆、鐵窗、水塔、頂樓鐵皮、冷氣室外機 */
  private metalwork(): THREE.BufferGeometry[] {
    const s = this.style;
    const top = G + F * (s.floors - 1);
    const out: THREE.BufferGeometry[] = [];
    const steel = 0xc6cacb;
    for (let k = 1; k < s.floors; k++) {
      const y = G + F * (k - 1);
      out.push(boxAt(W - 0.5, 0.05, 0.05, 0, y + 1.1, 1, steel));
      for (let x = -W / 2 + 0.35; x <= W / 2 - 0.3; x += 0.16) out.push(boxAt(0.02, 0.66, 0.02, x, y + 0.78, 1, steel));
      if (s.bars && k > 1) {
        // 鐵窗：從陽台一直封到上一層
        for (let x = -W / 2 + 0.35; x <= W / 2 - 0.3; x += 0.32) out.push(boxAt(0.02, 1.75, 0.02, x, y + 1.98, 1, steel));
        for (const h of [1.6, 2.2, 2.8]) out.push(boxAt(W - 0.5, 0.025, 0.025, 0, y + h, 1, steel));
      }
      for (const z of [-2.2, -6]) if (k > 1 || z < -4) out.push(boxAt(0.34, 0.6, 0.84, W / 2 + 0.2, y + 0.7, z, 0xdadad4), boxAt(0.02, 0.44, 0.44, W / 2 + 0.38, y + 0.7, z, 0x3a3d3f));
    }
    if (s.tower) {
      const [x, z] = [W / 2 - 1.2, -D + 1.6];
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) out.push(boxAt(0.07, 1.7, 0.07, x + a * 0.5, top + 0.85 + (s.rooftop ? 2.6 : 0), z + b * 0.5, 0x7c8082));
      const y = top + 1.7 + (s.rooftop ? 2.6 : 0);
      out.push(rod(0.68, 0.68, 1.5, x, y, z, 0xd4d8da, 20), rod(0.68, 0.1, 0.24, x, y + 1.5, z, 0xd4d8da, 20), rod(0.7, 0.7, 0.05, x, y + 0.4, z, 0xb0b6b8, 20), rod(0.7, 0.7, 0.05, x, y + 1.05, z, 0xb0b6b8, 20));
    }
    if (s.rooftop) {
      const [z0, z1] = [-D + 0.4, -3.4];
      const mid = (z0 + z1) / 2;
      for (const x of [-W / 2 + 0.35, W / 2 - 0.35]) for (const z of [z0, mid, z1]) out.push(boxAt(0.1, 2.5, 0.1, x, top + 1.25, z, 0x8a8f90));
      out.push(boxAt(W + 0.5, 0.06, z1 - z0 + 0.9, 0, top + 2.62, mid, s.sheet, 0, 0.03));
      for (let x = -W / 2; x <= W / 2 + 0.1; x += 0.4) out.push(boxAt(0.05, 0.05, z1 - z0 + 0.9, x, top + 2.66 + x * 0.03, mid, s.sheet));
      for (const x of [-W / 2 + 0.35, W / 2 - 0.35]) out.push(boxAt(0.04, 1.5, z1 - z0, x, top + 1.65, mid, 0xb4bab8));
    }
    // 鐵捲門的軌道與捲箱
    for (const k of [-1, 1]) out.push(boxAt(0.1, DH, 0.14, k * (DOOR / 2 - 0.03), DH / 2, -0.14, 0x868c8e));
    out.push(boxAt(DOOR + 0.1, 0.5, 0.5, 0, DH + 0.32, -0.55, 0x9aa0a2));
    return out;
  }

  /** 車庫：地板、牆、工具牆、工作桌、工具車、輪胎架 */
  private garage(): THREE.BufferGeometry[] {
    const back = -D + T;
    const wall = 0xdedbd2;
    const out = [
      boxAt(W - T, 0.02, D - T, 0, 0.012, -D / 2, 0x8f9290),
      boxAt(0.04, G, D - T, -W / 2 + T, G / 2, -D / 2, wall), boxAt(0.04, G, D - T, W / 2 - T, G / 2, -D / 2, wall),
      boxAt(W - T, G, 0.04, 0, G / 2, back, wall), boxAt(W - T, 0.05, D - T, 0, G - 0.04, -D / 2, 0xe8e6e0),
      ...[-1, 1].map((k) => boxAt((W - DOOR) / 2 - T, G, 0.05, k * (DOOR / 2 + ((W - DOOR) / 2 - T) / 2), G / 2, -T - 0.02, wall)), boxAt(DOOR, G - DH, 0.04, 0, (G + DH) / 2, -T - 0.02, wall),
      // 踢腳漆成灰色
      boxAt(0.05, 1.1, D - T, -W / 2 + T + 0.005, 0.55, -D / 2, 0x7f8b92), boxAt(0.05, 1.1, D - T, W / 2 - T - 0.005, 0.55, -D / 2, 0x7f8b92), boxAt(W - T, 1.1, 0.05, 0, 0.55, back + 0.005, 0x7f8b92),
    ];
    // 工具牆：深色洞洞板掛扳手、起子、鉗子
    const z = back + 0.05;
    out.push(boxAt(4.2, 1.35, 0.04, -0.5, 1.95, z, 0x2f3a42));
    const r = rng(31);
    const tools = [0xc8ccce, 0xb82a22, 0xe0a81e, 0x2a5fa8, 0xc8ccce];
    for (let k = 0; k < 22; k++) {
      const x = -2.4 + (k % 11) * 0.38;
      const y = k < 11 ? 2.32 : 1.72;
      const h = 0.2 + r() * 0.22;
      out.push(boxAt(0.035, h, 0.03, x, y - h / 2 + 0.12, z + 0.04, tools[Math.floor(r() * 5)]), boxAt(0.09, 0.06, 0.03, x, y + 0.12, z + 0.04, 0xc8ccce));
    }
    // 工作桌、虎鉗、工具箱
    out.push(boxAt(4.2, 0.07, 0.7, -0.5, 0.92, z + 0.36, 0x9a7448), ...[-2.5, 1.5].flatMap((x) => [0.08, 0.62].map((d) => boxAt(0.07, 0.9, 0.07, x, 0.45, z + d, 0x4a4f52))));
    out.push(boxAt(0.22, 0.2, 0.3, 1.1, 1.05, z + 0.4, 0x2a5fa8), boxAt(0.46, 0.2, 0.22, -2, 1.06, z + 0.32, 0xb82a22), rod(0.05, 0.05, 0.24, -1.2, 0.96, z + 0.3, 0xe0a81e, 10), rod(0.05, 0.05, 0.2, -1, 0.96, z + 0.24, 0x2f7a4a, 10));
    // 紅色工具車
    const cx = W / 2 - T - 0.45;
    out.push(boxAt(0.62, 0.84, 0.46, cx, 0.56, back + 0.6, 0xb0201c), ...[0.3, 0.46, 0.62, 0.8].map((y) => boxAt(0.02, 0.02, 0.38, cx - 0.32, y, back + 0.6, 0xd8dadb)));
    // 輪胎架：兩層四條
    for (const y of [0.42, 1.1]) for (const k of [0, 1]) {
      const t = new THREE.TorusGeometry(0.24, 0.1, 8, 18).rotateY(Math.PI / 2).translate(-W / 2 + T + 0.3, y, back + 1.6 + k * 0.78);
      const c = new Float32Array(t.attributes.position.count * 3).fill(0.018);
      t.setAttribute('color', new THREE.BufferAttribute(c, 3));
      out.push(t);
    }
    for (const y of [0.12, 0.8]) out.push(boxAt(0.4, 0.05, 1.7, -W / 2 + T + 0.3, y, back + 2, 0x5a6064));
    // 滅火器、延長線、紙箱
    out.push(rod(0.08, 0.08, 0.42, W / 2 - T - 0.12, 0.5, -1, 0xc01e18, 12), boxAt(0.46, 0.4, 0.5, W / 2 - T - 0.35, 0.21, back + 1.6, 0xb08a58), boxAt(0.4, 0.3, 0.42, W / 2 - T - 0.35, 0.56, back + 1.62, 0xa67e4c));
    return out;
  }

  /** 門口空地、盆栽、矮牆、信箱 */
  private yard(): THREE.BufferGeometry[] {
    const out = [boxAt(W + 1.2, 0.3, YARD + 0.05, 0, -0.135, YARD / 2, 0xa39f94), boxAt(W + 1.2, 0.3, D, 0, -0.14, -D / 2, 0x8f8c84)];
    // 磨石子的分格線
    for (let x = -3; x <= 3; x += 1.5) out.push(boxAt(0.02, 0.01, YARD, x, 0.018, YARD / 2, 0x7d7a72));
    const r = rng(8);
    for (let k = 0; k < 9; k++) {
      const x = k < 5 ? -W / 2 + 0.1 : W / 2 - 0.1;
      const z = 0.5 + (k < 5 ? k : k - 5) * 0.62;
      const h = 0.24 + r() * 0.16;
      out.push(rod(0.12, 0.17, h, x, 0.01, z, [0xa8542e, 0x5a4a3e, 0xd8d6ce, 0x2f5a80][Math.floor(r() * 4)], 10));
      const leaf = 0.2 + r() * 0.16;
      const g = new THREE.IcosahedronGeometry(leaf, 1).scale(1, 1.2 + r() * 0.8, 1).translate(x, h + leaf * 1.1, z);
      const c = new THREE.Color([0x3f6a2c, 0x567f35, 0x4a7030][Math.floor(r() * 3)]);
      const col = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < g.attributes.position.count; i++) c.clone().multiplyScalar(0.75 + 0.25 * (g.attributes.normal.getY(i))).toArray(col, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      out.push(g);
    }
    out.push(boxAt(0.3, 0.36, 0.14, DOOR / 2 + 0.6, 1.35, 0.08, 0x1f6a3c), boxAt(0.2, 0.02, 0.02, DOOR / 2 + 0.6, 1.42, 0.16, 0x0e2016));
    return out;
  }
}

/** 樓上落地窗與窗框 */
function windows(style: HomeStyle): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (let k = 1; k < style.floors; k++) {
    const y = G + F * (k - 1) + 0.12;
    for (const [x, w] of [[-1.7, 2.6], [1.9, 2]]) {
      out.push(boxAt(w, 2.2, 0.06, x, y + 1.1, 0.01, 0x182026));
      for (const e of [-w / 2, 0, w / 2]) out.push(boxAt(0.07, 2.24, 0.1, x + e, y + 1.1, 0.02, 0xd8dada));
      for (const h of [0, 2.2]) out.push(boxAt(w + 0.07, 0.07, 0.1, x, y + h, 0.02, 0xd8dada));
    }
    for (const z of [-4, -9]) for (const s of [-1, 1]) out.push(boxAt(0.06, 1.2, 1.4, s * (W / 2 + 0.005), y + 1.5, z, 0x1a2228), boxAt(0.1, 0.06, 1.5, s * (W / 2 + 0.01), y + 0.88, z, 0xd8dada), boxAt(0.1, 0.06, 1.5, s * (W / 2 + 0.01), y + 2.1, z, 0xd8dada));
  }
  return out;
}

/** 二丁掛：每塊 22.7×6 cm 的長條磁磚，錯縫排列，顏色略有深淺。貼圖涵蓋 1.88×1.12 m */
function tileTexture(s: HomeStyle, anisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d')!;
  const hex = (h: number) => `#${h.toString(16).padStart(6, '0')}`;
  g.fillStyle = hex(s.grout);
  g.fillRect(0, 0, 1024, 512);
  const r = rng(55);
  const base = new THREE.Color(s.tile);
  for (let y = 0; y < 16; y++)
    for (let x = -1; x < 8; x++) {
      const k = 0.88 + r() * 0.22;
      const v = base.clone().convertLinearToSRGB().multiplyScalar(k);
      g.fillStyle = `rgb(${v.r * 255},${v.g * 255},${v.b * 255})`;
      g.fillRect(x * 128 + (y % 2) * 64 + 3, y * 32 + 3, 122, 26);
      if (x === -1 && y % 2) g.fillRect(960 + 3, y * 32 + 3, 122, 26);
    }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / 1.88, 1 / 1.12);
  t.anisotropy = anisotropy;
  return t;
}

/** 鐵捲門：7.5 cm 一片的橫條 */
function slatTexture(anisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 1184;
  const g = c.getContext('2d')!;
  const n = 37;
  for (let k = 0; k < n; k++) {
    const y = (k * c.height) / n;
    const l = g.createLinearGradient(0, y, 0, y + c.height / n);
    l.addColorStop(0, '#5c5c5c');
    l.addColorStop(0.12, '#ffffff');
    l.addColorStop(0.7, '#d4d4d4');
    l.addColorStop(1, '#707070');
    g.fillStyle = l;
    g.fillRect(0, y, 4, c.height / n + 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}
