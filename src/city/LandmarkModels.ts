import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { rng } from '../core/math';
import { weathered } from '../env/atmosphere';
import { tint } from '../levels/geometry';
import { BARRIER_GROUP, CAR_GROUP, groups } from '../levels/RoadCollision';
import type { City } from './CityData';
import { boxAt, mergeParts, rod } from './kit';
import { citySetup, type Landmark } from './landmarks';

type Box = [w: number, h: number, d: number, x: number, y: number, z: number];

interface Model {
  parts: THREE.BufferGeometry[];
  glass: THREE.BufferGeometry[];
  boxes: Box[];
  /** 站名牌：文字、中心位置、寬、高；朝 +Z */
  signs?: { text: string; sub: string; x: number; y: number; z: number; w: number; h: number; color?: string }[];
}
const MODELS: Record<Exclude<Landmark['id'], 'market'>, () => Model> = { gate: eastGate, station, railstation, schoolgate, tower101, tower85, memorial };

/** 地標的模型與碰撞體。數量很少，關卡載入時一次建好。 */
export class LandmarkModels {
  readonly root = new THREE.Group();
  private readonly mat = weathered(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }), 'object');
  private readonly glass = weathered(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.3, emissive: 0xffe2b0, emissiveIntensity: 0, side: THREE.DoubleSide }), 'object');
  private readonly boards: THREE.MeshStandardMaterial[] = [];
  private readonly solids: { x: number; y: number; z: number; yaw: number; boxes: Box[] }[] = [];

  constructor(city: City) {
    for (const l of citySetup(city.info.id).landmarks) {
      if (l.id === 'market') {
        this.market(city, l.at);
        continue;
      }
      const { parts, glass, boxes, signs = [] } = MODELS[l.id]();
      const y = city.ground(...l.at).y;
      this.add(parts, glass, l.at[0], y, l.at[1], l.yaw);
      this.solids.push({ x: l.at[0], y, z: l.at[1], yaw: l.yaw, boxes });
      for (const g of signs) this.sign(g, l.at[0], y, l.at[1], l.yaw);
    }
  }

  attach(world: RAPIER.World, barriers: Set<number>): void {
    const up = new THREE.Vector3(0, 1, 0);
    for (const s of this.solids)
      for (const [w, h, d, x, y, z] of s.boxes) {
        const p = new THREE.Vector3(x, y, z).applyAxisAngle(up, s.yaw);
        const c = world.createCollider(
          RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(p.x + s.x, p.y + s.y, p.z + s.z)
            .setRotation({ x: 0, y: Math.sin(s.yaw / 2), z: 0, w: Math.cos(s.yaw / 2) }).setFriction(0.15).setCollisionGroups(groups(BARRIER_GROUP, CAR_GROUP)),
        );
        barriers.add(c.handle);
      }
  }

  setNight(night: number): void {
    this.glass.emissiveIntensity = night * 0.8;
    for (const m of this.boards) m.emissiveIntensity = night * 0.9;
  }

  dispose(): void {
    this.root.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
    this.mat.dispose();
    this.glass.dispose();
    for (const m of this.boards) {
      m.map?.dispose();
      m.dispose();
    }
    this.root.removeFromParent();
  }

  private add(parts: THREE.BufferGeometry[], glass: THREE.BufferGeometry[], x: number, y: number, z: number, yaw: number): void {
    const g = new THREE.Group();
    for (const [list, m] of [[parts, this.mat], [glass, this.glass]] as const) {
      if (!list.length) continue;
      const o = new THREE.Mesh(mergeParts(list), m);
      o.castShadow = o.receiveShadow = true;
      g.add(o);
    }
    g.position.set(x, y, z);
    g.rotation.y = yaw;
    this.root.add(g);
  }

  /** 站名牌：夜裡會亮 */
  private sign(g: NonNullable<Model['signs']>[number], x: number, y: number, z: number, yaw: number): void {
    const c = document.createElement('canvas');
    [c.width, c.height] = [1024, Math.round((1024 * g.h) / g.w)];
    const k = c.getContext('2d')!;
    k.fillStyle = g.color ?? '#1d4f91';
    k.fillRect(0, 0, c.width, c.height);
    k.fillStyle = '#fff';
    k.textAlign = 'center';
    k.textBaseline = 'middle';
    k.font = `700 ${c.height * 0.52}px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif`;
    k.fillText(g.text, 512, c.height * 0.38, 980);
    k.font = `500 ${c.height * 0.2}px Arial, sans-serif`;
    k.fillText(g.sub, 512, c.height * 0.8, 980);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    const m = weathered(new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.5 }), 'object');
    this.boards.push(m);
    const o = new THREE.Mesh(new THREE.PlaneGeometry(g.w, g.h).translate(g.x, g.y, g.z), m);
    o.position.set(x, y, z);
    o.rotation.y = yaw;
    this.root.add(o);
  }

  /** 市場旁的攤位：沿著最近的街道兩側擺，陽傘、菜籃與帆布棚 */
  private market(city: City, at: [number, number]): void {
    const r = rng(77);
    const road = city.nearest(at[0], at[1], null, 120, (e) => !e.bridge && e.cls >= 3 && e.length > 60);
    if (!road) return;
    const e = road.edge;
    for (let s = 14; s < e.length - 14; s += 4.2)
      for (const side of [-1, 1]) {
        if (r() < 0.25) continue;
        const p = city.at(e, s);
        const d = side * (e.half + 1.5);
        const [x, z] = [p.x - p.dz * d, p.z + p.dx * d];
        if (city.ground(x, z).road < 0.9) continue;
        const yaw = Math.atan2(p.dz * side, -p.dx * side);
        const c = [0xc23b32, 0x2f6fb0, 0x2e8b57, 0xe0a030][Math.floor(r() * 4)];
        const parts = [boxAt(2.6, 0.06, 1.1, 0, 0.75, 0, 0x8a6a48), ...[-1.2, 1.2].flatMap((k) => [boxAt(0.05, 2.3, 0.05, k, 1.15, -0.5, 0xb0b4b6), boxAt(0.05, 2.1, 0.05, k, 1.05, 0.5, 0xb0b4b6), boxAt(0.05, 0.75, 1, k, 0.37, 0, 0x6d5136)])];
        for (let i = 0; i < 6; i++) parts.push(boxAt(0.47, 0.03, 1.6, -1.17 + i * 0.47, 2.25, 0, i % 2 ? 0xf0ece0 : c, 0.13));
        const goods = [0x4f8f3a, 0xd8452e, 0xe8a23a, 0xe9e2cf, 0x7a3f6a, 0xb8c848];
        for (let i = 0; i < 5; i++) parts.push(boxAt(0.42, 0.16, 0.75, -1.02 + i * 0.51, 0.86, 0, goods[Math.floor(r() * goods.length)]));
        const y = city.ground(x, z).y;
        this.add(parts, [], x, y, z, yaw);
        this.solids.push({ x, y, z, yaw, boxes: [[2.6, 1.4, 1.1, 0, 0.7, 0]] });
      }
  }
}

/** 閩南式屋頂：正脊兩端翹起、四面斜坡。w 是左右、d 是前後，y 是屋簷高 */
function temple(w: number, d: number, y: number, h: number, c: number): THREE.BufferGeometry[] {
  const pos: number[] = [];
  const N = 10;
  const ridge = w * 0.34;
  const lift = (t: number) => 0.55 * Math.abs(t) ** 3;
  const quad = (a: number[], b: number[], e: number[], f: number[]) => pos.push(...a, ...b, ...e, ...a, ...e, ...f);
  for (const k of [1, -1])
    for (let i = 0; i < N; i++) {
      const [t0, t1] = [(i / N) * 2 - 1, ((i + 1) / N) * 2 - 1];
      const top = (t: number) => [t * ridge, y + h + lift(t) * 0.8, 0];
      const mid = (t: number) => [t * (ridge + w / 2) * 0.5, y + h * 0.42 + lift(t) * 0.5, k * d * 0.27];
      const low = (t: number) => [t * (w / 2), y + lift(t), k * (d / 2)];
      quad(top(t0), top(t1), mid(t1), mid(t0));
      quad(mid(t0), mid(t1), low(t1), low(t0));
    }
  for (const k of [1, -1]) {
    const [a, b] = [[k * ridge, y + h + 0.44, 0], [k * (w / 2), y + 0.55, d / 2]];
    pos.push(...a, ...b, b[0], b[1], -b[2]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  // 斜坡一律朝上，DoubleSide 會處理背面
  const out = [tint(g, c)];
  for (let i = 0; i < N; i++) {
    const t = ((i + 0.5) / N) * 2 - 1;
    out.push(boxAt((ridge * 2) / N + 0.03, 0.32, 0.3, t * ridge, y + h + 0.12 + lift(t) * 0.8, 0, 0xb5583a));
  }
  return out;
}

/** 東門城：石砌城座與拱形門洞，上面兩層重簷歇山城樓 */
function eastGate(): { parts: THREE.BufferGeometry[]; glass: THREE.BufferGeometry[]; boxes: Box[] } {
  const stone = 0xa39c8c;
  const H = 5.6;
  const face = new THREE.Shape([new THREE.Vector2(-7.5, 0), new THREE.Vector2(-7.1, H), new THREE.Vector2(7.1, H), new THREE.Vector2(7.5, 0)]);
  const arch = new THREE.Path();
  arch.moveTo(-1.7, 0).lineTo(1.7, 0).lineTo(1.7, 2.3).absarc(0, 2.3, 1.7, 0, Math.PI, false).lineTo(-1.7, 0);
  face.holes.push(arch);
  const base = new THREE.ExtrudeGeometry(face, { depth: 9.6, bevelEnabled: false }).translate(0, 0, -4.8);
  const parts = [tint(base, stone)];
  // 石縫
  for (let y = 0.8; y < H; y += 0.8) for (const k of [1, -1]) for (const s of [1, -1]) parts.push(boxAt(5.2, 0.035, 0.03, s * 4.6, y, k * 4.81, 0x7c7668));
  // 城垛
  for (let i = -7; i <= 7; i++) for (const k of [1, -1]) parts.push(boxAt(0.62, 0.7, 0.4, i, H + 0.35, k * 4.55, stone));
  for (let i = -4; i <= 4; i++) for (const k of [1, -1]) parts.push(boxAt(0.4, 0.7, 0.62, k * 6.9, H + 0.35, i, stone));
  // 門額
  parts.push(boxAt(2.4, 0.75, 0.08, 0, 4.75, 4.84, 0xd9d2c2), boxAt(2.1, 0.5, 0.1, 0, 4.75, 4.86, 0x3d4a52));
  const red = 0x9c3024;
  const floor = (w: number, d: number, y: number, h: number) => {
    parts.push(boxAt(w - 2.2, h, d - 2.2, 0, y + h / 2, 0, 0xc9b48c), boxAt(w, 0.16, d, 0, y + 0.08, 0, 0x7d6a55));
    for (const x of [-1, -0.36, 0.36, 1]) for (const z of [-1, 0, 1]) if (Math.abs(x) === 1 || z) parts.push(rod(0.16, 0.16, h, x * (w / 2 - 0.4), y, z * (d / 2 - 0.4), red, 8));
    for (const k of [1, -1]) {
      parts.push(boxAt(1.4, h * 0.8, 0.06, 0, y + h * 0.42, k * (d / 2 - 1.08), red));
      parts.push(boxAt(w - 0.8, 0.07, 0.07, 0, y + 0.9, k * (d / 2 - 0.4), 0x4a7a5c), boxAt(w - 0.8, 0.25, 0.12, 0, y + h - 0.2, k * (d / 2 - 0.4), 0x3f6f8a));
    }
  };
  floor(11, 7.4, H, 3.1);
  parts.push(...temple(13.4, 9.6, H + 3, 1.5, 0xb9683c));
  floor(8.4, 5.2, H + 4, 2.7);
  parts.push(...temple(11, 7.4, H + 6.6, 2.2, 0xb9683c));
  return { parts, glass: [], boxes: [[15, H, 9.6, 0, H / 2, 0]] };
}

/** 高鐵新竹站：高架月台、兩端收窄的弧形大屋頂與玻璃牆。+Z 是軌道方向 */
function station(): { parts: THREE.BufferGeometry[]; glass: THREE.BufferGeometry[]; boxes: Box[] } {
  const parts: THREE.BufferGeometry[] = [];
  const glass: THREE.BufferGeometry[] = [];
  const boxes: Box[] = [];
  const DECK = 11;
  parts.push(boxAt(28, 1.6, 392, 0, DECK, 0, 0xb9b7b0));
  for (const k of [1, -1]) {
    // 月台雨庇
    for (const s of [1, -1]) parts.push(boxAt(10, 0.35, 120, k * 9, DECK + 5.4, s * 134, 0xd5d8d9, 0, -k * 0.06), boxAt(0.3, 1.2, 128, k * 14, DECK + 1.4, s * 132, 0xc9cbca));
    for (let z = -188; z <= 188; z += 16) {
      if (Math.abs(z) < 66) continue;
      parts.push(boxAt(1.8, DECK, 2.4, k * 9, DECK / 2 - 0.4, z, 0xa7a59e), boxAt(0.3, 4.4, 0.3, k * 9, DECK + 3, z, 0x8f9699));
      boxes.push([1.8, DECK, 2.4, k * 9, DECK / 2, z]);
    }
  }
  // 站體：橢圓平面，屋頂沿軌道方向拱起、兩側垂下
  const L = 72;
  const W = 46;
  const N = 28;
  const M = 14;
  const wide = (u: number) => W * Math.sqrt(1 - 0.72 * u * u);
  const at = (u: number, v: number): [number, number, number] => [v * wide(u), 9 + (17 - 5 * u * u) * Math.cos(v * 1.18) + 1.5 * Math.abs(u) ** 4, u * L];
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= N; i++) for (let j = 0; j <= M; j++) pos.push(...at((i / N) * 2 - 1, (j / M) * 2 - 1));
  for (let i = 0; i < N; i++)
    for (let j = 0; j < M; j++) {
      const a = i * (M + 1) + j;
      idx.push(a, a + M + 1, a + 1, a + 1, a + M + 1, a + M + 2);
    }
  const roof = new THREE.BufferGeometry();
  roof.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  roof.setIndex(idx);
  roof.computeVertexNormals();
  parts.push(tint(roof, 0xc8cdd0));
  const wall: number[] = [];
  const panel = (a: number[], b: number[]) => wall.push(a[0], 0, a[2], b[0], 0, b[2], ...b, a[0], 0, a[2], ...b, ...a);
  for (const k of [1, -1]) {
    for (let i = 1; i < N - 1; i++) {
      const p = at((i / N) * 2 - 1, k);
      const q = at(((i + 1) / N) * 2 - 1, k);
      for (const o of [p, q]) o[0] *= 0.93;
      panel(p, q);
      parts.push(boxAt(0.3, p[1], 0.3, p[0], p[1] / 2, p[2], 0xe6e8e8));
    }
    for (let j = 0; j < M; j++) {
      const p = at(k * (1 - 2 / N), (j / M) * 2 - 1);
      const q = at(k * (1 - 2 / N), ((j + 1) / M) * 2 - 1);
      for (const o of [p, q]) o[0] *= 0.93;
      panel(p, q);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(wall, 3));
  g.computeVertexNormals();
  glass.push(tint(g, 0x6f8a96));
  // 樓板
  for (const y of [4.6, 9]) parts.push(boxAt(W * 1.55, 0.4, L * 1.5, 0, y, 0, 0xd9d8d3));
  boxes.push([W * 1.7, 12, L * 1.02, 0, 6, 0], [W * 1.55, 12, L * 1.3, 0, 6, 0], [W * 1.2, 12, L * 1.86, 0, 6, 0]);
  return { parts, glass, boxes };
}

/** 竹中車站（簡化的外型）：+Z 朝站前的竹中路；後方是島式月台，左右對齊圖資裡的兩股鐵軌 */
function railstation(): Model {
  const parts: THREE.BufferGeometry[] = [];
  const glass: THREE.BufferGeometry[] = [];
  const [WALL, TRIM, STEEL, ROOF] = [0xd9d3c5, 0xf0eee8, 0x8c9498, 0x6f7f88];
  // 站房：兩層，中央大廳比較高，正面是玻璃
  for (const k of [-1, 1]) {
    parts.push(boxAt(11, 7.4, 11, k * 11.5, 3.5, 0, WALL), boxAt(11.8, 0.5, 12, k * 11.5, 7.4, 0, TRIM));
    for (let i = 0; i < 3; i++) for (const y of [1.7, 5.2]) glass.push(boxAt(2.5, 1.7, 0.12, k * (8.2 + i * 3.3), y, 5.52, 0x6f8a96));
  }
  parts.push(boxAt(12, 10, 10.6, 0, 4.8, -0.2, WALL), boxAt(15, 0.45, 14.5, 0, 10.4, 0.6, ROOF, 0.07));
  glass.push(boxAt(10.4, 6, 0.12, 0, 6.2, 5.16, 0x7d99a6), boxAt(4.4, 2.7, 0.12, 0, 1.4, 5.16, 0x9fb6bf));
  for (let i = -3; i <= 3; i++) parts.push(boxAt(0.14, 6, 0.2, i * 1.73, 6.2, 5.24, TRIM));
  // 入口雨庇
  parts.push(boxAt(22, 0.35, 5, 0, 3.7, 8, TRIM), boxAt(8.4, 2, 0.2, 0, 4.75, 10.44, STEEL));
  for (const x of [-10, -3.6, 3.6, 10]) parts.push(boxAt(0.35, 3.9, 0.35, x, 1.7, 9.8, STEEL));
  // 站前：花台、長椅、旗桿
  for (const k of [-1, 1]) {
    parts.push(boxAt(7, 0.6, 1.4, k * 13, 0.25, 12.6, 0xb4aca0), boxAt(6.6, 0.55, 1, k * 13, 0.75, 12.6, 0x4a7a38));
    parts.push(boxAt(2.2, 0.1, 0.5, k * 6, 0.5, 10.6, 0x8a6a48), boxAt(0.1, 0.5, 0.4, k * 6 - 0.9, 0.25, 10.6, STEEL), boxAt(0.1, 0.5, 0.4, k * 6 + 0.9, 0.25, 10.6, STEEL));
  }
  // 高架月台：軌面高度與坡度配合 CityStream.railway 算出來的高架鐵軌
  const [SLOPE, PZ, PW, PL] = [-0.0055, -26.8, 6.2, 92];
  const rail = (x: number) => 5.27 + SLOPE * x;
  const deck = rail(0) + 1.05;
  parts.push(boxAt(PL, 0.9, PW, 0, deck - 0.45, PZ, 0xb5b1a8, 0, SLOPE), boxAt(70, 0.22, 7.4, 0, deck + 4, PZ, ROOF, 0, SLOPE));
  for (const k of [-1, 1]) parts.push(boxAt(PL, 0.03, 0.35, 0, deck + 0.02, PZ + k * (PW / 2 - 0.75), 0xe2b02c, 0, SLOPE));
  for (let x = -32; x <= 32; x += 8) parts.push(boxAt(0.25, 4, 0.25, x, deck + 2, PZ, STEEL));
  const legs = [-42, -28, -14, 14, 28, 42];
  for (const x of legs) parts.push(boxAt(1.4, deck, 1.8, x, deck / 2 - 0.8, PZ, 0xaaa89f));
  // 站房後方的地面通道，與上月台的電梯間
  parts.push(boxAt(4.4, 0.25, 19, 0, 3.4, -15, ROOF), boxAt(4, deck + 4.4, 3.4, 0, deck / 2 + 1.8, PZ, WALL));
  for (const k of [-1, 1]) glass.push(boxAt(0.1, 3.4, 19, k * 1.95, 1.6, -15, 0x7d99a6), boxAt(0.1, 2.4, 1.6, k * 2.04, deck + 1.3, PZ, 0x6f8a96));
  // 停在外側股道的四節電車
  const TZ = -31.5;
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 20.4;
    const y = rail(x);
    const car = (w: number, h: number, d: number, up: number, c: number) => boxAt(w, h, d, x, y + up, TZ, c, 0, SLOPE);
    parts.push(car(20, 2.9, 2.85, 2.5, 0xe6e8ea), car(20.04, 0.5, 2.9, 1.45, 0x1f5fa8), car(19.4, 0.3, 2.4, 4.05, 0xa9afb2), car(18, 0.9, 2.3, 0.6, 0x3a3d40));
    for (const k of [-1, 1]) for (let w = -4; w <= 4; w++) glass.push(boxAt(1.5, 0.95, 0.06, x + w * 2.15, y + SLOPE * w * 2.15 + 2.9, TZ + k * 1.44, 0x2c3a42));
  }
  return {
    parts, glass,
    boxes: [[34, 10, 11, 0, 5, 0], [4.4, 3.4, 23, 0, 1.7, -17], ...legs.map((x): Box => [1.4, 5, 1.8, x, 2.5, PZ]), ...[-1, 1].map((k): Box => [7, 0.9, 1.4, k * 13, 0.4, 12.6]), ...[-10, -3.6, 3.6, 10].map((x): Box => [0.35, 3.9, 0.35, x, 1.9, 9.8])],
    signs: [{ text: '竹中車站', sub: 'Zhuzhong Station', x: 0, y: 4.75, z: 10.56, w: 8, h: 1.7 }],
  };
}

/** 竹北高中（陽明交大附中）校門：兩根門柱與校名牆。+Z 朝馬路，車道從中間進去 */
function schoolgate(): Model {
  const [STONE, CAP] = [0x9a6a52, 0xe4ded2];
  const parts = [-4, 4].flatMap((x) => [boxAt(1.1, 3.8, 1.1, x, 1.7, 0, STONE), boxAt(1.4, 0.25, 1.4, x, 3.7, 0, CAP)]);
  parts.push(boxAt(11, 2.4, 0.5, -10.2, 1, 0, STONE), boxAt(11.3, 0.2, 0.8, -10.2, 2.3, 0, CAP), boxAt(10.6, 0.6, 1.1, -10.2, 0.2, 0.9, 0x4a7a38));
  return {
    parts, glass: [], boxes: [[1.1, 4, 1.1, -4, 1.8, 0], [1.1, 4, 1.1, 4, 1.8, 0], [11, 2.4, 0.6, -10.2, 1, 0]],
    signs: [{ text: '國立陽明交通大學附屬竹北高級中學', sub: 'Jhubei Senior High School', x: -10.2, y: 1.4, z: 0.27, w: 10, h: 1.35, color: '#5a3426' }],
  };
}

/** 方錐台：底寬 w0、頂寬 w1 */
const taper = (w0: number, w1: number, h: number, y: number, c: number, x = 0, z = 0): THREE.BufferGeometry =>
  tint(new THREE.CylinderGeometry(w1 / Math.SQRT2, w0 / Math.SQRT2, h, 4, 1).rotateY(Math.PI / 4).translate(x, y + h / 2, z).toNonIndexed(), c);

/** 台北 101：斜收的塔座、八個往外張的花瓣節、內收的塔頂與塔尖，508 m */
function tower101(): Model {
  const [skin, frame] = [0x4d7f7a, 0x9fb8b0];
  const parts = [taper(64, 50, 112, 0, skin), taper(52, 52, 3, 112, frame)];
  const glass: THREE.BufferGeometry[] = [];
  // 每 4.2 m 一圈窗帶
  const bands = (w0: number, w1: number, y: number, h: number) => {
    for (let k = 4.2; k < h - 1; k += 4.2) {
      const w = w0 + ((w1 - w0) * k) / h + 0.25;
      glass.push(taper(w, w, 1.5, y + k, 0x8fb5b0));
    }
  };
  bands(64, 50, 0, 112);
  for (let i = 0; i < 8; i++) {
    const y = 115 + i * 34;
    parts.push(taper(44, 53, 31.5, y, skin), taper(55, 54, 1.2, y + 31.5, frame), taper(47, 45, 1.3, y + 32.7, skin));
    bands(44, 53, y, 31.5);
    // 每節四面的如意
    for (const k of [1, -1]) parts.push(boxAt(5, 5, 0.8, 0, y + 28, k * 26.4, 0xcfc9a8), boxAt(0.8, 5, 5, k * 26.4, y + 28, 0, 0xcfc9a8));
  }
  parts.push(taper(38, 34, 22, 387, skin), taper(36, 36, 1.2, 409, frame), taper(26, 22, 22, 410, skin), taper(17, 13, 16, 432, frame), rod(3.2, 2.4, 30, 0, 448, 0, frame, 10), rod(1.3, 0.4, 30, 0, 478, 0, 0xd8dedd, 8));
  bands(38, 34, 387, 22);
  bands(26, 22, 410, 22);
  // 東側的購物中心
  parts.push(boxAt(62, 30, 112, 68, 15, 0, 0xa9b3ae), boxAt(56, 3, 100, 68, 31.5, 0, 0x8fa6a2));
  for (let y = 4; y < 28; y += 6) glass.push(boxAt(62.4, 2, 112.4, 68, y, 0, 0x8fb5b0));
  // 裙樓的入口雨庇
  for (const k of [1, -1]) parts.push(boxAt(30, 0.6, 6, 0, 7, k * 34, frame), boxAt(6, 0.6, 30, k * 34, 7, 0, frame));
  return { parts, glass, boxes: [[64, 12, 64, 0, 6, 0], [62, 12, 112, 68, 6, 0]] };
}

/** 高雄 85 大樓：兩側的塔腿、中間挑空、上方單塔，378 m */
function tower85(): Model {
  const [skin, frame] = [0x8d9a9c, 0xb9c0bd];
  const parts: THREE.BufferGeometry[] = [boxAt(118, 24, 58, 0, 12, 0, 0xb3ada2)];
  const glass: THREE.BufferGeometry[] = [];
  const block = (w: number, h: number, d: number, x: number, y: number) => {
    parts.push(boxAt(w, h, d, x, y + h / 2, 0, skin), boxAt(w + 1, 1.4, d + 1, x, y + h, 0, frame));
    for (let k = 3; k < h - 1; k += 4.1) glass.push(boxAt(w + 0.3, 1.5, d + 0.3, x, y + k, 0, 0x6f878d));
  };
  for (const k of [1, -1]) {
    block(27, 126, 42, k * 34, 24);
    block(20, 20, 32, k * 32, 150);
    parts.push(taper(18, 3, 18, 170, frame, k * 32));
  }
  block(44, 150, 40, 0, 104);
  block(34, 44, 32, 0, 254);
  parts.push(taper(30, 14, 30, 298, skin), taper(13, 5, 20, 328, frame), rod(1.2, 0.4, 30, 0, 348, 0, 0xd5d9d9, 8));
  return { parts, glass, boxes: [[118, 24, 58, 0, 12, 0]] };
}

/** 中正紀念堂：三層白色臺基、白牆與藍色八角攢尖頂，正面朝 +Z */
function memorial(): Model {
  const [white, blue] = [0xe9e7e1, 0x2f5a9c];
  const parts: THREE.BufferGeometry[] = [];
  [[104, 0], [88, 4.5], [72, 9]].forEach(([w, y]) => parts.push(boxAt(w, 4.5, w, 0, y + 2.25, 0, white), boxAt(w + 0.6, 0.5, w + 0.6, 0, y + 4.4, 0, 0xf4f3ee)));
  // 正面階梯
  for (let i = 0; i < 18; i++) parts.push(boxAt(20, 0.75, 1.4, 0, 13.1 - i * 0.75, 37 + i * 1.4, 0xdcd9d1));
  parts.push(boxAt(44, 26, 44, 0, 26.5, 0, white), boxAt(10, 16, 0.4, 0, 22, 22.1, 0x4a3b2c), boxAt(14, 3, 0.6, 0, 33, 22.2, blue));
  const eave = (r0: number, r1: number, y: number, h: number, c: number) => parts.push(tint(new THREE.CylinderGeometry(r1, r0, h, 8, 1).rotateY(Math.PI / 8).translate(0, y + h / 2, 0).toNonIndexed(), c));
  eave(34, 32, 38.5, 1.6, white);
  eave(35, 21, 40, 7.5, blue);
  eave(20, 20, 47, 4.5, white);
  eave(25, 1.4, 51.5, 15, blue);
  parts.push(rod(1.3, 0.3, 5, 0, 66, 0, 0xd9b44a, 8));
  return { parts, glass: [], boxes: [[104, 4.5, 104, 0, 2.25, 0], [72, 13.5, 72, 0, 6.75, 0], [44, 26, 44, 0, 26.5, 0]] };
}
