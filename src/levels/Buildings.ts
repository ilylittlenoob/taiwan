import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from '../core/math';
import { weathered } from '../env/atmosphere';
import type { Corridor } from './Corridor';
import type { Building } from './types';

/**
 * OSM 建築物輪廓做成的房子：霧社是三四層的水泥街屋（平頂、水塔、磁磚外牆），
 * 清境是歐風民宿（白牆、木構、紅褐色斜屋頂）。輪廓取主軸方向的外接矩形，一棟一個盒子加屋頂。
 * 一段路的房子合併成一個網格。
 */
export interface BuildingKit {
  material: THREE.Material;
  dispose(): void;
}

export function buildingKit(): BuildingKit {
  const material = weathered(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), 'object');
  material.userData.shared = true;
  return { material, dispose: () => material.dispose() };
}

const TOWN_WALLS = [0xd9d2c3, 0xc9c4b8, 0xe6dcc8, 0xb8b3a8, 0xd6c9a8, 0xcfd2cf];
const CHALET_WALLS = [0xf2efe6, 0xefe6d2, 0xf4f1ea, 0xe8dcc4];
const CHALET_ROOFS = [0x8e3a24, 0x6b3a26, 0x4a4442, 0xa0522d, 0x5b3326];

/** 一段路旁的房子；沒有房子時回傳 null */
export function buildingSection(list: Building[], corridor: Corridor, kit: BuildingKit): THREE.Mesh | null {
  const parts: THREE.BufferGeometry[] = [];
  for (const b of list) {
    const g = house(b, corridor);
    if (g) parts.push(g);
  }
  if (!parts.length) return null;
  const mesh = new THREE.Mesh(mergeGeometries(parts)!, kit.material);
  for (const p of parts) p.dispose();
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.userData.timer = '建築';
  return mesh;
}

/** 輪廓的主軸方向、長寬 */
function footprint(points: [number, number][]): { angle: number; length: number; width: number; cx: number; cz: number } {
  let xx = 0;
  let zz = 0;
  let xz = 0;
  for (const [x, z] of points) {
    xx += x * x;
    zz += z * z;
    xz += x * z;
  }
  const angle = 0.5 * Math.atan2(2 * xz, xx - zz);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [x, z] of points) {
    const u = x * c + z * s;
    const v = -x * s + z * c;
    [u0, u1, v0, v1] = [Math.min(u0, u), Math.max(u1, u), Math.min(v0, v), Math.max(v1, v)];
  }
  const [mu, mv] = [(u0 + u1) / 2, (v0 + v1) / 2];
  return { angle, length: Math.max(3, u1 - u0), width: Math.max(3, v1 - v0), cx: mu * c - mv * s, cz: mu * s + mv * c };
}

function house(b: Building, corridor: Corridor): THREE.BufferGeometry | null {
  const f = footprint(b.points);
  const cx = b.center[0] + f.cx;
  const cz = b.center[1] + f.cz;
  const [c, s] = [Math.cos(f.angle), Math.sin(f.angle)];
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [cx + (u * f.length * c - v * f.width * s) / 2, cz + (u * f.length * s + v * f.width * c) / 2]);
  // 蓋到路上的不放（OSM 輪廓和道路可能有幾公尺誤差）
  for (const [x, z] of [...corners, [cx, cz]]) if (corridor.field.sample(x, z).distance < corridor.road.w.rail + 1.2) return null;
  // 自己建模的民宿、整平的停車場上不放
  if (corridor.field.sites && [...corners, [cx, cz]].some(([x, z]) => corridor.field.sites!.at(x, z))) return null;
  const heights = corners.map(([x, z]) => corridor.height(x, z));
  const ground = Math.min(...heights);
  const top = Math.max(...heights);
  const r = rng(Math.round(cx * 7 + cz * 13));
  // 牧場裡的羊舍、票亭：一層的木造小屋（外觀還沒有資料）
  const barn = !!corridor.field.sites?.ranch(cx, cz);
  const chalet = barn || b.town === '清境' || /hotel|guest|chalet|hostel/.test(b.kind);
  const floor = chalet ? 3 : 3.2;
  const levels = barn ? 1 : b.levels;
  const height = levels * floor;
  // 坡地上的房子：低的一側露出基礎
  const base = ground - 0.4;
  const wallTop = top + height;
  const wall = new THREE.Color(barn ? 0x8a6a48 : chalet ? CHALET_WALLS[Math.floor(r() * CHALET_WALLS.length)] : TOWN_WALLS[Math.floor(r() * TOWN_WALLS.length)]);
  const parts: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: THREE.Color) => {
    const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    paint(g, color);
    parts.push(g);
  };
  box(f.length, wallTop - base, f.width, 0, (wallTop + base) / 2, 0, wall);
  // 每層樓的窗帶（長邊兩側）
  const glass = new THREE.Color(chalet ? 0x2b3138 : 0x30383e);
  for (let k = 0; k < levels; k++) {
    const y = top + k * floor + floor * 0.55;
    for (const side of [-1, 1]) box(f.length * 0.82, floor * 0.36, 0.08, 0, y, side * (f.width / 2 + 0.03), glass);
    if (chalet) for (const side of [-1, 1]) box(f.length + 0.1, 0.12, 0.1, 0, top + k * floor, side * (f.width / 2 + 0.04), new THREE.Color(0x5a3b26));
  }
  if (chalet) {
    // 斜屋頂：沿長邊的人字形，屋簷外挑
    const roof = new THREE.Color(CHALET_ROOFS[Math.floor(r() * CHALET_ROOFS.length)]);
    const rise = Math.min(f.width * 0.45, 4);
    const hl = f.length / 2 + 0.5;
    const hw = f.width / 2 + 0.6;
    const shape = new THREE.BufferGeometry();
    const v = [
      [-hl, 0, -hw], [hl, 0, -hw], [hl, rise, 0], [-hl, rise, 0],
      [-hl, 0, hw], [hl, 0, hw], [hl, rise, 0], [-hl, rise, 0],
    ];
    shape.setAttribute('position', new THREE.Float32BufferAttribute(v.flat().map((x, i) => (i % 3 === 1 ? x + wallTop - 0.1 : x)), 3));
    shape.setIndex([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7]);
    shape.computeVertexNormals();
    paint(shape, roof);
    parts.push(shape);
    // 山牆
    const gable = new THREE.BufferGeometry();
    gable.setAttribute('position', new THREE.Float32BufferAttribute([-f.length / 2, 0, -f.width / 2, -f.length / 2, 0, f.width / 2, -f.length / 2, rise * 0.9, 0, f.length / 2, 0, f.width / 2, f.length / 2, 0, -f.width / 2, f.length / 2, rise * 0.9, 0].map((x, i) => (i % 3 === 1 ? x + wallTop - 0.1 : x)), 3));
    gable.computeVertexNormals();
    paint(gable, wall);
    parts.push(gable);
  } else {
    // 平頂：女兒牆與屋頂水塔
    box(f.length, 0.9, 0.15, 0, wallTop + 0.45, f.width / 2 - 0.08, wall);
    box(f.length, 0.9, 0.15, 0, wallTop + 0.45, -f.width / 2 + 0.08, wall);
    if (r() < 0.7) box(1.4, 1.2, 1.4, (r() - 0.5) * f.length * 0.5, wallTop + 0.6, (r() - 0.5) * f.width * 0.4, new THREE.Color(r() < 0.5 ? 0xb8b9b6 : 0x3f6e9a));
    // 一樓騎樓的鐵捲門
    box(f.length * 0.7, 2.6, 0.06, 0, top + 1.3, f.width / 2 + 0.03, new THREE.Color(0x8d9192));
  }
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
  for (const p of parts) p.dispose();
  g.rotateY(-f.angle).translate(cx, 0, cz);
  return g;
}

function paint(g: THREE.BufferGeometry, color: THREE.Color): void {
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([color.r, color.g, color.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('uv');
}
