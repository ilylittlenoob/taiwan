import { drain } from '../core/pause';
import * as THREE from 'three';
import { fbm, lerp, smoothstep } from '../core/math';
import type { Quality } from '../core/quality';
import { weathered } from '../env/atmosphere';
import { rockDetail, soilDetail } from './surfaceTextures';
import { grain, ribbon } from './geometry';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Side } from './roadside';
import type { Span } from './RoadPath';
import type { Corridor } from './Corridor';
import type { Sites } from './sites';
import type { LevelDefinition } from './types';

const TILE = 160;

/**
 * 高山地形：近景依離路距離分級的網格、遠景粗網格，以及貼著路緣的坡面。
 * 鏡頭永遠在路上，所以用「離路多遠」決定解析度就等於依鏡頭距離分級。
 */
export function buildTerrain(def: LevelDefinition, corridor: Corridor, q: Quality): THREE.Group {
  const group = new THREE.Group();
  const { ground, verge } = terrainMaterials(q);
  for (const part of joinTiles(terrainGeometries(def, corridor, q))) group.add(terrainMesh(part, def, ground, verge, corridor.field.sites));
  return group;
}

/** 地形的材質：一般與路緣坡面（往前推一點，和底下的網格重疊處不會閃爍） */
export function terrainMaterials(q: Quality): { ground: THREE.Material; verge: THREE.Material } {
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
  return { ground: make(false), verge: make(true) };
}

/** 上色並做成網格；已經上過色（worker 算好）就直接用 */
export function terrainMesh(part: TerrainPart, def: LevelDefinition, ground: THREE.Material, verge: THREE.Material, sites?: Sites | null): THREE.Mesh {
  if (!part.geometry.getAttribute('color')) paint(part.geometry, def.baseAltitude ?? 0, sites);
  const m = new THREE.Mesh(part.geometry, part.tag === 'verge' ? verge : ground);
  m.receiveShadow = true;
  m.castShadow = part.cast;
  m.userData.timer = '地形';
  return m;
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

/** 離路較遠的網格 3×3 塊合成一個：畫面完全相同，繪製指令只剩幾分之一。掃描與接縫檢查仍用沒有合併的 */
export function joinTiles(parts: TerrainPart[]): TerrainPart[] {
  const out: TerrainPart[] = [];
  const sets = new Map<string, TerrainPart[]>();
  for (const p of parts) {
    if (p.tag !== 'tile' || !p.box || (p.segments ?? 48) >= 48) {
      out.push(p);
      continue;
    }
    const block = TILE * 3;
    const key = `${p.cast},${Math.floor(p.box[0] / block)},${Math.floor(p.box[1] / block)}`;
    (sets.get(key) ?? sets.set(key, []).get(key)!).push(p);
  }
  for (const list of sets.values()) {
    const geometry = list.length > 1 ? mergeGeometries(list.map((p) => p.geometry)) : list[0].geometry;
    if (!geometry) {
      out.push(...list);
      continue;
    }
    if (list.length > 1) for (const p of list) p.geometry.dispose();
    out.push({ geometry, cast: list[0].cast, tag: 'tile' });
  }
  return out;
}

type TerrainQuality = Pick<Quality, 'viewDistance' | 'terrainCell' | 'shadowFar'>;

/** 近景網格的配置：每塊的格數與歸屬的取樣點（串流時由這個取樣點所在的路段負責建） */
export interface TilePlan {
  x0: number;
  z0: number;
  nx: number;
  nz: number;
  tiles: Map<string, { i: number; j: number; d: number; n: number; owner: number }>;
}

/**
 * 地形的幾何（不含材質）。畫面與關卡掃描共用，掃描到的就是畫面上的。
 * 給 span 時只建這段路負責的近景網格與路緣坡面（串流關卡），遠景另外用 farGeometry 建。
 */
export function terrainGeometries(def: LevelDefinition, corridor: Corridor, q: TerrainQuality, span?: Span, plan = planTiles(def, corridor, q)): TerrainPart[] {
  const { field } = corridor;
  const parts: TerrainPart[] = [];
  const add = (geometry: THREE.BufferGeometry, cast: boolean, tag: TerrainPart['tag'], extra: Partial<TerrainPart> = {}) => parts.push({ geometry, cast, tag, ...extra });
  const { x0, z0 } = plan;
  for (const t of plan.tiles.values()) {
    if (span && (t.owner < span.from || t.owner >= span.to)) continue;
    const cx = x0 + (t.i + 0.5) * TILE;
    const cz = z0 + (t.j + 0.5) * TILE;
    // 下、右、上、左四邊相鄰塊的格數
    const sides = [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([di, dj]) => Math.min(t.n, plan.tiles.get(`${t.i + di},${t.j + dj}`)?.n ?? t.n));
    const height = (x: number, z: number) => (t.d < 40 ? corridor.meshHeight(x, z) : field.sample(x, z).height);
    add(tile(cx - TILE / 2, cz - TILE / 2, t.n, height, sides), t.d < 500, 'tile', { box: [cx - TILE / 2, cz - TILE / 2, TILE], segments: t.n });
  }
  if (!span) parts.push(farGeometry(def, corridor, q, plan));
  for (const g of vergeGeometries(corridor, span)) add(g, true, 'verge');
  return parts;
}

/**
 * 串流關卡的粗地形：一段路負責的每塊近景網格都用 4×4 格、只取自然地表，合成一個網格。
 * 一直載入著，這段路的細網格還沒建好（或已釋放）時顯示，遠山才不會有洞。
 */
export function coarseTiles(corridor: Corridor, plan: TilePlan, span: Span): THREE.BufferGeometry | null {
  const parts: THREE.BufferGeometry[] = [];
  for (const t of plan.tiles.values()) {
    if (t.owner < span.from || t.owner >= span.to) continue;
    // 太靠近路的格子用整地後的高度，免得粗網格從遠處的路面穿出
    const height = (x: number, z: number) => (t.d < 40 ? corridor.meshHeight(x, z) - 2 : corridor.field.sample(x, z).height);
    parts.push(patch(plan.x0 + t.i * TILE, plan.z0 + t.j * TILE, 4, TILE / 4, height, 14).toNonIndexed());
  }
  if (!parts.length) return null;
  const g = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return g;
}

/** 遠景粗網格：近景涵蓋的格子往下沉，交界處略低以免兩層互相穿插 */
export function farGeometry(def: LevelDefinition, corridor: Corridor, q: TerrainQuality, plan: TilePlan, sink = 70): TerrainPart {
  const cfg = def.terrain!;
  const { x0, z0, nx, nz, tiles } = plan;
  const covered = (x: number, z: number, pad: number) => {
    for (const [dx, dz] of [[-pad, -pad], [pad, -pad], [-pad, pad], [pad, pad], [0, 0]])
      if (!tiles.has(`${Math.floor((x + dx - x0) / TILE)},${Math.floor((z + dz - z0) / TILE)}`)) return false;
    return true;
  };
  const { size } = cfg.far; // 遠山在每個畫質都要看得到
  const cell = cfg.far.cell * q.terrainCell;
  const mx = x0 + (nx * TILE) / 2;
  const mz = z0 + (nz * TILE) / 2;
  const half = size + Math.max(nx, nz) * TILE * 0.4;
  // 隧道上方的山常常不到 sink 厚：被近景蓋住的遠景壓到隧道底下，不然會穿進洞身
  const road = corridor.road;
  const BIN = 200;
  const bores = new Map<string, number>();
  const per = road.length / road.segments;
  for (const [a, b] of def.tunnels ?? [])
    for (let s = a - 60; s <= b + 60; s += 20) {
      const p = road.at(Math.max(0, Math.min(road.segments, Math.round(s / per))));
      for (let dx = -1; dx <= 1; dx++)
        for (let dz = -1; dz <= 1; dz++) {
          const key = `${Math.floor(p.x / BIN) + dx},${Math.floor(p.z / BIN) + dz}`;
          bores.set(key, Math.min(bores.get(key) ?? Infinity, p.y - 15));
        }
    }
  const below = (x: number, z: number) => bores.get(`${Math.floor(x / BIN)},${Math.floor(z / BIN)}`) ?? Infinity;
  return {
    geometry: patch(mx - half, mz - half, Math.ceil((half * 2) / cell), cell, (x, z) => {
      const h = cfg.far.height(x, z);
      return covered(x, z, cell) ? Math.min(h - sink, below(x, z)) : h - (covered(x, z, 0) ? 10 : 0);
    }),
    cast: q.shadowFar > 500,
    tag: 'far',
  };
}

/** 依離路距離決定每塊近景網格的格數 */
export const planTiles = (def: LevelDefinition, corridor: Corridor, q: TerrainQuality): TilePlan => drain(tileSteps(def, corridor, q));

/** 分步：每算完一列讓出一次 */
export function* tileSteps(def: LevelDefinition, corridor: Corridor, q: TerrainQuality): Generator<void, TilePlan> {
  const cfg = def.terrain!;
  const { road } = corridor;
  const xs = road.samples.map((p) => p.x);
  const zs = road.samples.map((p) => p.z);
  const reach = Math.min(cfg.margin, q.viewDistance);
  const min = (a: number[]) => a.reduce((m, v) => Math.min(m, v), Infinity);
  const max = (a: number[]) => a.reduce((m, v) => Math.max(m, v), -Infinity);
  const x0 = min(xs) - reach;
  const z0 = min(zs) - reach;
  const nx = Math.ceil((max(xs) + reach - x0) / TILE);
  const nz = Math.ceil((max(zs) + reach - z0) / TILE);

  // 每塊到道路的距離：由稀疏的道路點估計（分格查詢，長路線也很快）
  const BIN = 200;
  const bins = new Map<string, number[]>();
  for (let k = 0; k < road.samples.length; k += 12) {
    const p = road.samples[k];
    const key = `${Math.floor(p.x / BIN)},${Math.floor(p.z / BIN)}`;
    (bins.get(key) ?? bins.set(key, []).get(key)!).push(k);
  }
  // 超過這個距離的格子不會用到，不必找到真正最近的點
  const limit = reach + TILE;
  const toRoad = (x: number, z: number) => {
    const bi = Math.floor(x / BIN);
    const bj = Math.floor(z / BIN);
    let best = Infinity;
    let owner = 0;
    for (let ring = 0; ring < 400; ring++) {
      // 這一圈以外的點至少相距 (ring - 1) × BIN
      if (best < ((ring - 1) * BIN) ** 2 || (ring - 1) * BIN > limit) break;
      for (let dj = -ring; dj <= ring; dj++)
        for (let di = -ring; di <= ring; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== ring) continue;
          for (const k of bins.get(`${bi + di},${bj + dj}`) ?? []) {
            const p = road.samples[k];
            const d = (p.x - x) ** 2 + (p.z - z) ** 2;
            if (d < best) {
              best = d;
              owner = k;
            }
          }
        }
    }
    return { d: Math.sqrt(best), owner };
  };
  // 格數都取 48 的因數，相鄰兩塊的邊才能對齊（細的一邊貼著粗的一邊內插）
  const tiles: TilePlan['tiles'] = new Map();
  for (let j = 0; j < nz; j++) {
    yield;
    for (let i = 0; i < nx; i++) {
      const cx = x0 + (i + 0.5) * TILE;
      const cz = z0 + (j + 0.5) * TILE;
      const near = toRoad(cx, cz);
      const d = Math.max(0, near.d - TILE * 0.71);
      if (d > reach) continue;
      tiles.set(`${i},${j}`, { i, j, d, n: d < 40 || corridor.field.sites?.detailed(x0 + i * TILE, z0 + j * TILE, TILE) ? 48 : snapSegments((d < 300 ? 16 : 8) / q.terrainCell), owner: near.owner });
    }
  }
  return { x0, z0, nx, nz, tiles };
}

/** 路緣坡面：從駁坎頂或路肩接到整地後的地表，兩側各一條。物理碰撞也用同一份。 */
export function vergeGeometries(corridor: Corridor, span: Span = corridor.road.all): THREE.BufferGeometry[] {
  return ([-1, 1] as Side[]).map((side) =>
    ribbon(corridor.road, (i) => {
      const pts = corridor.section(side, i);
      return side > 0 ? pts : pts.reverse();
    }, span.from, span.to),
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

/** 農地（茶園、菜園、果園）：兩千公尺以下較緩的坡上成片出現 */
export const farmAt = (x: number, z: number) => smoothstep(0.56, 0.62, fbm(x * 0.0045 + 17, z * 0.0045 - 5, 3));

/** 菜園一畦一畦的顏色：高麗菜、青菜、翻過的土、紫甘藍 */
const PLOTS: [number, number, number][] = [[0.2, 0.3, 0.1], [0.12, 0.24, 0.06], [0.2, 0.15, 0.09], [0.16, 0.13, 0.18], [0.24, 0.32, 0.12]];

/** 依海拔、坡度與雜訊上色：冷杉林、箭竹草原、枯草、裸岩；低海拔是闊葉林與農地。UV 用世界座標，各塊貼圖才會連續。 */
export function paint(g: THREE.BufferGeometry, base: number, sites?: Sites | null): void {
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
    const altitude = p.getY(i) + base;
    // 低海拔的闊葉林比冷杉林亮、偏黃綠
    const leafy = smoothstep(2400, 2000, altitude);
    let rgb = [mix(0.115, 0.24, lerp(0.028, 0.045, leafy), 0.23), mix(0.185, 0.23, lerp(0.058, 0.085, leafy), 0.225), mix(0.045, 0.08, 0.03, 0.21)];
    const farm = altitude < 2250 ? farmAt(x, z) * smoothstep(0.8, 0.9, n.getY(i)) * smoothstep(2250, 2100, altitude) : 0;
    if (farm > 0) {
      const tea = fbm(x * 0.01 + 5, z * 0.01) < 0.5;
      const plot = PLOTS[Math.abs(Math.floor(x / 14) * 73856093 ^ Math.floor(z / 9) * 19349663) % PLOTS.length];
      const field = tea ? [0.06, 0.15, 0.04] : plot;
      rgb = rgb.map((v, k) => lerp(v, field[k] * shade, farm));
    }
    if (sites?.meadow(x, z)) {
      // 牧場的短草：亮綠，坡面一塊一塊深淺不同，踩過的地方偏黃
      const worn = smoothstep(0.62, 0.78, fbm(x * 0.05 - 7, z * 0.05 + 3)) * 0.5;
      const tone = 0.72 + 0.5 * fbm(x * 0.03, z * 0.03, 3);
      const turf = [0.1, 0.205, 0.035].map((v, k) => lerp(v, [0.2, 0.21, 0.07][k], worn) * tone * shade);
      rgb = rgb.map((v, k) => lerp(turf[k], v, rock * 0.5));
    }
    col.set(rgb, i * 3);
    uv.set([x * 0.2, z * 0.2], i * 2);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
