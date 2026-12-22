import * as THREE from 'three';
import { fbm, lerp, smoothstep } from '../core/math';
import type { Quality } from '../core/quality';
import { weathered } from '../env/atmosphere';
import { rockDetail, soilDetail } from './surfaceTextures';
import { grain, ribbon } from './geometry';
import type { Side } from './roadside';
import type { Corridor } from './Corridor';
import type { LevelDefinition } from './types';

const TILE = 160;

/**
 * 高山地形：近景依離路距離分級的網格、遠景粗網格，以及貼著路緣的坡面。
 * 鏡頭永遠在路上，所以用「離路多遠」決定解析度就等於依鏡頭距離分級。
 */
export function buildTerrain(def: LevelDefinition, corridor: Corridor, q: Quality): THREE.Group {
  const group = new THREE.Group();
  const textures = q.terrainDetail ? { soil: soilDetail(), rock: rockDetail() } : null;
  const map = textures ? null : grain(205, 90, 33);
  // 路緣坡面和底下的地形網格在外緣重疊，坡面往前推一點才不會閃爍
  const make = (front: boolean) => {
    const offset = front ? { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 } : {};
    if (!textures) return weathered(new THREE.MeshStandardMaterial({ vertexColors: true, map, roughness: 1, ...offset }), 'ground');
    const m = weathered(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, ...offset }), 'ground', { ground: textures });
    m.userData.textures = Object.values(textures);
    return m;
  };
  const mat = make(false);
  const verge = make(true);
  const base = def.baseAltitude ?? 0;
  for (const part of terrainGeometries(def, corridor, q)) {
    paint(part.geometry, base);
    const m = new THREE.Mesh(part.geometry, part.tag === 'verge' ? verge : mat);
    m.receiveShadow = true;
    m.castShadow = part.cast;
    m.userData.timer = '地形';
    group.add(m);
  }
  return group;
}

export interface TerrainPart {
  geometry: THREE.BufferGeometry;
  cast: boolean;
  /** tile：近景網格；far：遠景；verge：路緣坡面 */
  tag: 'tile' | 'far' | 'verge';
  /** 近景網格的範圍 [x0, z0, 邊長] 與格數，掃描接縫用 */
  box?: [number, number, number];
  segments?: number;
}

/** 地形的幾何（不含材質）。畫面與關卡掃描共用，掃描到的就是畫面上的。 */
export function terrainGeometries(def: LevelDefinition, corridor: Corridor, q: Pick<Quality, 'viewDistance' | 'terrainCell' | 'shadowFar'>): TerrainPart[] {
  const cfg = def.terrain!;
  const { road, field } = corridor;
  const parts: TerrainPart[] = [];
  const add = (geometry: THREE.BufferGeometry, cast: boolean, tag: TerrainPart['tag'], extra: Partial<TerrainPart> = {}) => parts.push({ geometry, cast, tag, ...extra });

  const xs = road.samples.map((p) => p.x);
  const zs = road.samples.map((p) => p.z);
  const reach = Math.min(cfg.margin, q.viewDistance);
  const min = (a: number[]) => a.reduce((m, v) => Math.min(m, v), Infinity);
  const max = (a: number[]) => a.reduce((m, v) => Math.max(m, v), -Infinity);
  const x0 = min(xs) - reach;
  const z0 = min(zs) - reach;
  const nx = Math.ceil((max(xs) + reach - x0) / TILE);
  const nz = Math.ceil((max(zs) + reach - z0) / TILE);

  // 每塊到道路的距離：由稀疏的道路點估計
  const sparse = road.samples.filter((_, i) => i % 12 === 0);
  const toRoad = (x: number, z: number) => Math.sqrt(sparse.reduce((m, p) => Math.min(m, (p.x - x) ** 2 + (p.z - z) ** 2), Infinity));
  // 格數都取 48 的因數，相鄰兩塊的邊才能對齊（細的一邊貼著粗的一邊內插）
  const plan = new Map<string, { i: number; j: number; d: number; n: number }>();
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const cx = x0 + (i + 0.5) * TILE;
      const cz = z0 + (j + 0.5) * TILE;
      const d = Math.max(0, toRoad(cx, cz) - TILE * 0.71);
      if (d > reach) continue;
      plan.set(`${i},${j}`, { i, j, d, n: d < 40 ? 48 : snapSegments((d < 300 ? 16 : 8) / q.terrainCell) });
    }
  const tiles = new Set(plan.keys());
  for (const t of plan.values()) {
    const cx = x0 + (t.i + 0.5) * TILE;
    const cz = z0 + (t.j + 0.5) * TILE;
    // 下、右、上、左四邊相鄰塊的格數
    const sides = [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([di, dj]) => Math.min(t.n, plan.get(`${t.i + di},${t.j + dj}`)?.n ?? t.n));
    const height = (x: number, z: number) => (t.d < 40 ? corridor.meshHeight(x, z) : field.sample(x, z).height);
    add(tile(cx - TILE / 2, cz - TILE / 2, t.n, height, sides), t.d < 500, 'tile', { box: [cx - TILE / 2, cz - TILE / 2, TILE], segments: t.n });
  }

  // 遠景：近景涵蓋的格子往下沉，交界處略低以免兩層互相穿插
  const covered = (x: number, z: number, pad: number) => {
    for (const [dx, dz] of [[-pad, -pad], [pad, -pad], [-pad, pad], [pad, pad], [0, 0]])
      if (!tiles.has(`${Math.floor((x + dx - x0) / TILE)},${Math.floor((z + dz - z0) / TILE)}`)) return false;
    return true;
  };
  const size = Math.min(cfg.far.size, q.viewDistance);
  const cell = cfg.far.cell * q.terrainCell;
  const mx = x0 + (nx * TILE) / 2;
  const mz = z0 + (nz * TILE) / 2;
  const half = size + Math.max(nx, nz) * TILE * 0.4;
  add(
    patch(mx - half, mz - half, Math.ceil((half * 2) / cell), cell, (x, z) => cfg.far.height(x, z) - (covered(x, z, cell) ? 70 : covered(x, z, 0) ? 10 : 0)),
    q.shadowFar > 500,
    'far',
  );

  for (const g of vergeGeometries(corridor)) add(g, true, 'verge');
  return parts;
}

/** 路緣坡面：從駁坎頂或路肩接到整地後的地表，兩側各一條。物理碰撞也用同一份。 */
export function vergeGeometries(corridor: Corridor): THREE.BufferGeometry[] {
  return ([-1, 1] as Side[]).map((side) =>
    ribbon(corridor.road, (i) => {
      const pts = corridor.section(side, i);
      return side > 0 ? pts : pts.reverse();
    }),
  );
}

/** 取 48 的因數，相鄰塊才對得齊 */
const snapSegments = (n: number) => [16, 8, 4].reduce((best, v) => (Math.abs(v - n) < Math.abs(best - n) ? v : best), 16);

/** 正方形網格。法線用外擴一圈的高度計算，相鄰兩塊的光影才會連續。 */
function patch(x0: number, z0: number, n: number, cell: number, height: (x: number, z: number) => number, skirt = 0, sides?: number[]): THREE.BufferGeometry {
  const w = n + 3;
  const h = new Float32Array(w * w);
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) h[j * w + i] = height(x0 + (i - 1) * cell, z0 + (j - 1) * cell);
  if (sides) stitch(h, w, n, sides);
  const side = n + 1;
  const count = side * side + (skirt ? side * 4 : 0);
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const idx: number[] = [];
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const a = (j + 1) * w + i + 1;
      const k = j * side + i;
      const gx = h[a - 1] - h[a + 1];
      const gz = h[a - w] - h[a + w];
      const l = Math.hypot(gx, 2 * cell, gz);
      pos.set([x0 + i * cell, h[a], z0 + j * cell], k * 3);
      nor.set([gx / l, (2 * cell) / l, gz / l], k * 3);
      if (i < n && j < n) idx.push(k, k + side, k + 1, k + 1, k + side, k + side + 1);
    }
  if (skirt) {
    // 裙邊遮住不同解析度交界的縫
    const rims = [
      (i: number) => i,
      (i: number) => side * n + (n - i),
      (i: number) => side * (n - i),
      (i: number) => side * i + n,
    ];
    rims.forEach((rim, r) => {
      for (let i = 0; i < side; i++) {
        const from = rim(i);
        const to = side * side + r * side + i;
        pos.set([pos[from * 3], pos[from * 3 + 1] - skirt, pos[from * 3 + 2]], to * 3);
        nor.set(nor.subarray(from * 3, from * 3 + 3), to * 3);
        if (i < n) idx.push(from, rim(i + 1), to, rim(i + 1), to + 1, to);
      }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

const tile = (x0: number, z0: number, n: number, height: (x: number, z: number) => number, sides?: number[]) => patch(x0, z0, n, TILE / n, height, 10, sides);

/**
 * 相鄰塊比較粗時，把這一邊的頂點改成粗網格邊上的內插值，兩塊的邊就完全重合，不會有裂縫或高低差。
 * sides：下（z0）、右、上、左相鄰塊的格數。
 */
function stitch(h: Float32Array, w: number, n: number, sides: number[]): void {
  const at = (i: number, j: number) => (j + 1) * w + i + 1;
  const edges: ((k: number) => number)[] = [(k) => at(k, 0), (k) => at(n, k), (k) => at(k, n), (k) => at(0, k)];
  sides.forEach((m, e) => {
    if (m >= n) return;
    const step = n / m;
    const idx = edges[e];
    for (let k = 0; k <= n; k++) {
      const a = Math.floor(k / step) * step;
      if (a === k) continue;
      const t = (k - a) / step;
      h[idx(k)] = lerp(h[idx(a)], h[idx(a + step)], t);
    }
  });
}

/** 森林線：約 3000 m 以下是冷杉林，以上是箭竹草原 */
export const forestAt = (altitude: number, x: number, z: number) => smoothstep(3035, 2940, altitude + (fbm(x * 0.006 + 4, z * 0.006, 3) - 0.5) * 220);

/** 依海拔、坡度與雜訊上色：冷杉林、箭竹草原、枯草、裸岩。UV 用世界座標，各塊貼圖才會連續。 */
function paint(g: THREE.BufferGeometry, base: number): void {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const col = new Float32Array(p.count * 3);
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const patchy = fbm(x * 0.02 + 9, z * 0.02);
    const rock = smoothstep(0.74, 0.55, n.getY(i) + (patchy - 0.5) * 0.3);
    const dry = smoothstep(0.5, 0.72, patchy) * 0.7;
    const wood = forestAt(p.getY(i) + base, x, z);
    const shade = 0.8 + 0.4 * fbm(x * 0.11, z * 0.11, 2);
    const mix = (green: number, straw: number, tree: number, stone: number) =>
      lerp(lerp(lerp(green, straw, dry), tree, wood), stone, rock * (1 - wood * 0.7)) * shade;
    col.set([mix(0.115, 0.24, 0.028, 0.23), mix(0.185, 0.23, 0.058, 0.225), mix(0.045, 0.08, 0.03, 0.21)], i * 3);
    uv.set([x * 0.2, z * 0.2], i * 2);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
