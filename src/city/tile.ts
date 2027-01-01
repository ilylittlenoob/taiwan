import { replaced } from './landmarks';
import { ShapeUtils, Vector2 } from 'three';
import { clamp, noise2, rng, smoothstep } from '../core/math';
import { bendShape, DROP, elbow, KERB_H, rim, rise, spoke, walkAt, walkUnder, widthOf } from './walks';
import { classes, REACH, through, type City, type CityTileData, type Edge, type Near, type Pad } from './CityData';
import type { Approach, Junction, Leg } from './junctions';

/**
 * 把 500 m 一格的城市資料變成頂點陣列（純計算，在 cityWorker 執行）。
 * base：地面、街道、橋、標線、建築外牆；detail（只有車子附近）：招牌、冷氣、水塔、鐵皮加蓋、電線桿、路燈、樹、停放的機車。
 */
export interface Mesh {
  position: Float32Array;
  normal: Int8Array;
  /** 街道等為 3 個數一組；地面是 4 個，第 4 個是水田的比例 */
  color: Uint8Array;
  /** 建築外牆：沿牆的開間數、樓層、種類、亂數；其他網格沒有 */
  facade?: Float32Array;
  /** 招牌的貼圖座標 */
  uv?: Float32Array;
  index: Uint32Array;
  /** 背景程式先算好的：線性的頂點色、外接球 [x, y, z, 半徑] */
  linear?: Uint16Array;
  ball?: Float32Array;
}
/** 每 5 個數一個：x、y、z、旋轉、大小 */
export type Spots = Float32Array;
export interface TileMeshes {
  ground?: Mesh;
  road?: Mesh;
  marks?: Mesh;
  /** 人行道（uv 是沿路與離路緣幾公尺，鋪面的花紋在 shader 裡畫） */
  walk?: Mesh;
  /** 橋的護欄（和街道分開，碰撞屬於護欄） */
  rails?: Mesh;
  /** 隧道的燈（不受光） */
  glow?: Mesh;
  walls?: Mesh;
  detail?: Mesh;
  signs?: Mesh;
  wires?: Float32Array;
  spots: Partial<Record<SpotKind, Spots>>;
}
export type SpotKind = 'tree' | 'palm' | 'bamboo' | 'pole' | 'lamp' | 'scooter' | 'signal' | 'car';

export const GRID = 100;
const enum C { Grass, Town, Industry, Paddy, Flooded, Ridge, Orchard, Forest, Water, Gravel, Park, Court, Scrub, Cemetery, Stubble, Rail }
/** 各種土地的顏色（sRGB） */
export const LAND = [0x6f7d4a, 0x8f8c84, 0x9a9a96, 0x6f9440, 0x6d7f7a, 0x7d7a4e, 0x5f7a3a, 0x3f5a2c, 0x4d6468, 0x9b958a, 0x66863f, 0xa06a4c, 0x74784a, 0x8b8c7c, 0xb39d63, 0x7a746c];
export const rgb = (h: number): [number, number, number] => [(h >> 16) & 255, (h >> 8) & 255, h & 255];

/** 建築種類（和 tools/build-city.py 相同） */
export const enum K { House, Tower, Tin, Office, Temple, School, Shop, Shed }
export const WALLS: Record<number, number[]> = {
  [K.House]: [0xd8d0c2, 0xc9b9a6, 0xe4ded2, 0xb8a493, 0xcfc4b4, 0xa89a8e, 0xd9cbb0, 0xc4c6c4],
  [K.Tower]: [0xd9d3c8, 0xc8bfb2, 0xb9aea0, 0xe2dcd0, 0xa79c92, 0xcdc9c4],
  [K.Tin]: [0x9fb0b8, 0xb8bdba, 0x7f9a8c, 0xc9c6bc, 0x8ea6b8],
  [K.Office]: [0xc8ced2, 0xe3e5e6, 0xa9b4bc, 0xd6d2ca],
  [K.Temple]: [0xb5492f, 0xc25a34],
  [K.School]: [0xd8c7a6, 0xcfb79a, 0xe0d6c4],
  [K.Shop]: [0xdedad2, 0xc6c2ba, 0xd2cabc],
  [K.Shed]: [0xa8aaa6, 0x8f9c98, 0xb0a898],
};
export const SHEETS = [0x3d7a5a, 0x4a6f9a, 0x9a3f34, 0x8d9698, 0x5f8f78];
export const FLOOR = [3.2, 3.1, 5, 4.2, 5, 3.6, 3.8, 2.8];

export class MeshBuilder {
  readonly p: number[] = [];
  readonly n: number[] = [];
  readonly c: number[] = [];
  readonly f: number[] = [];
  readonly t: number[] = [];
  readonly i: number[] = [];
  constructor(private readonly kind: 'plain' | 'facade' | 'uv' = 'plain') {}
  get size(): number {
    return this.p.length / 3;
  }
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: readonly [number, number, number], extra?: readonly number[]): number {
    this.p.push(x, y, z);
    this.n.push(nx * 127, ny * 127, nz * 127);
    this.c.push(c[0], c[1], c[2]);
    if (this.kind === 'facade') this.f.push(...(extra ?? [0, 0, -1, 0]));
    if (this.kind === 'uv') this.t.push(...(extra ?? [0, 0]));
    return this.size - 1;
  }
  /** 四個角（逆時針）；法線由前三點算 */
  quad(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[], col: readonly [number, number, number], extra?: readonly (readonly number[])[]): void {
    const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const [vx, vy, vz] = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    let l = Math.hypot(x, y, z);
    if (l < 1e-6) {
      // a 和旁邊的角重合（收成三角形）：改用對角線算。零法線在 shader 裡會變成 NaN，後製會把整個畫面染黑
      const [px, py, pz, qx, qy, qz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2], d[0] - b[0], d[1] - b[1], d[2] - b[2]];
      [x, y, z] = [py * qz - pz * qy, pz * qx - px * qz, px * qy - py * qx];
      l = Math.hypot(x, y, z);
      if (l < 1e-6) return;
    }
    const k = this.size;
    [a, b, c, d].forEach((q, i) => this.vertex(q[0], q[1], q[2], x / l, y / l, z / l, col, extra?.[i]));
    this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  /** 有方向的方塊：中心、沿 (dx, dz) 的半長、垂直方向半寬、底與頂 */
  box(x: number, z: number, dx: number, dz: number, hl: number, hw: number, y0: number, y1: number, col: readonly [number, number, number], bottom = false): void {
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [x + dx * u * hl - dz * v * hw, z + dz * u * hl + dx * v * hw]);
    for (let k = 0; k < 4; k++) {
      const [a, b] = [c[k], c[(k + 1) % 4]];
      this.quad([a[0], y1, a[1]], [b[0], y1, b[1]], [b[0], y0, b[1]], [a[0], y0, a[1]], col);
    }
    this.quad([c[3][0], y1, c[3][1]], [c[2][0], y1, c[2][1]], [c[1][0], y1, c[1][1]], [c[0][0], y1, c[0][1]], col);
    if (bottom) this.quad([c[0][0], y0, c[0][1]], [c[1][0], y0, c[1][1]], [c[2][0], y0, c[2][1]], [c[3][0], y0, c[3][1]], col);
  }
  build(): Mesh | undefined {
    if (!this.i.length) return undefined;
    return {
      position: new Float32Array(this.p), normal: new Int8Array(this.n), color: new Uint8Array(this.c), index: new Uint32Array(this.i),
      ...(this.kind === 'facade' && { facade: new Float32Array(this.f) }), ...(this.kind === 'uv' && { uv: new Float32Array(this.t) }),
    };
  }
}

export interface TileInput {
  i: number;
  j: number;
  data: CityTileData;
}

const inPad = (pads: Pad[], x: number, z: number, margin: number) =>
  pads.some((p) => {
    const [dx, dz] = [p.x1 - p.x0, p.z1 - p.z0];
    const t = clamp(((x - p.x0) * dx + (z - p.z0) * dz) / (dx * dx + dz * dz), 0, 1);
    return Math.hypot(x - p.x0 - dx * t, z - p.z0 - dz * t) < p.half + margin;
  });

/** 這一格負責的路段（中點落在格內） */
export function owned(city: City, i: number, j: number): Edge[] {
  const [x0, z0] = [city.info.bounds[0] + i * city.info.tile, city.info.bounds[1] + j * city.info.tile];
  const t = city.info.tile;
  const [bx, bz, cx, cz] = city.info.bounds;
  return city.edges.filter((e) => {
    // 中點在地圖外的路段歸最靠近的格子，不然沒有人畫它
    const c = middle(e);
    const m = [clamp(c[0], bx, cx - 1), clamp(c[1], bz, cz - 1)];
    return m[0] >= x0 && m[0] < x0 + t && m[1] >= z0 && m[1] < z0 + t;
  });
}
const middle = (e: Edge): [number, number] => {
  const k = ((e.s.length - 1) >> 1) * 3;
  return [(e.p[k] + e.p[k + 3]) / 2, (e.p[k + 1] + e.p[k + 4]) / 2];
};

export function baseMeshes(city: City, edges: Edge[], tile: TileInput): TileMeshes {
  const T = city.info.tile;
  const [x0, z0] = [city.info.bounds[0] + tile.i * T, city.info.bounds[1] + tile.j * T];
  const cls = classes(tile.data.c, T / city.info.classCell);
  const road = new MeshBuilder();
  const marks = new MeshBuilder();
  const rails = new MeshBuilder();
  const glow = new MeshBuilder();
  streets(city, edges, road, marks, rails);
  for (const e of edges) if (e.tunnel) tunnel(city, e, road, rails, glow);
  const walk = new MeshBuilder('uv');
  sidewalks(city, edges, walk, marks);
  const walls = new MeshBuilder('facade');
  for (const b of tile.data.b) building(city, b, x0, z0, walls);
  return { ground: groundMesh(city, x0, z0, cls), road: road.build(), walk: walk.build(), marks: marks.build(), rails: rails.build(), glow: glow.build(), walls: walls.build(), spots: { ...trees(city, x0, z0, cls, false), signal: signalPosts(city, edges).spots } };
}

const PADDY = new Set<number>([C.Paddy, C.Flooded, C.Ridge, C.Stubble]);

/** 地面：5 m 一格。路面底下往下壓，街道網格才不會被地面穿出 */
export function groundMesh(city: City, x0: number, z0: number, cls: Uint8Array): Mesh {
  const n = GRID + 1;
  const step = city.info.tile / GRID;
  const position = new Float32Array(n * n * 3);
  const normal = new Int8Array(n * n * 3);
  const color = new Uint8Array(n * n * 4);
  // 多算一圈，邊界的法線才會和隔壁一致
  const h = new Float32Array((n + 2) * (n + 2));
  const nc = Math.sqrt(cls.length);
  for (let j = -1; j <= n; j++)
    for (let i = -1; i <= n; i++) {
      const x = x0 + i * step;
      const z = z0 + j * step;
      const g = city.ground(x, z);
      const near = 1 - smoothstep(4, REACH, g.road);
      // 水面低一點，看得出河床
      const c = cls[clamp(Math.floor((j * step) / city.info.classCell), 0, nc - 1) * nc + clamp(Math.floor((i * step) / city.info.classCell), 0, nc - 1)];
      const dig = c === C.Water ? 1.2 * smoothstep(4, 20, g.road) : 0;
      h[(j + 1) * (n + 2) + i + 1] = g.y - 0.07 * near - 0.33 * (1 - smoothstep(-0.2, 1.4, g.road)) - dig;
    }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const q = (j + 1) * (n + 2) + i + 1;
      const x = x0 + i * step;
      const z = z0 + j * step;
      position.set([x, h[q], z], k * 3);
      const nx = h[q - 1] - h[q + 1];
      const nz = h[q - n - 2] - h[q + n + 2];
      const l = Math.hypot(nx, 2 * step, nz);
      normal.set([(nx / l) * 127, ((2 * step) / l) * 127, (nz / l) * 127], k * 3);
      // 周圍 3×3 格土地使用的平均色，加一點雜訊
      let [r, g, b, w, field] = [0, 0, 0, 0, 0];
      const [ci, cj] = [Math.floor((i * step) / city.info.classCell), Math.floor((j * step) / city.info.classCell)];
      for (let dj = -1; dj <= 0; dj++)
        for (let di = -1; di <= 0; di++) {
          const a = ci + di + 1;
          const c = cj + dj + 1;
          if (a < 0 || c < 0 || a >= nc || c >= nc) continue;
          const [lr, lg, lb] = rgb(LAND[cls[c * nc + a]]);
          r += lr;
          g += lg;
          b += lb;
          w++;
          if (PADDY.has(cls[c * nc + a])) field++;
        }
      if (!w) {
        [r, g, b] = rgb(LAND[cls[Math.min(cj, nc - 1) * nc + Math.min(ci, nc - 1)]]);
        w = 1;
      }
      const s = (0.84 + 0.32 * noise2(x * 0.06, z * 0.06)) / w;
      color.set([Math.min(255, r * s), Math.min(255, g * s), Math.min(255, b * s), (field / w) * 255], k * 4);
    }
  const T = city.info.tile;
  const holes = city.edges.some((e) => e.tunnel && e.p[0] > x0 - 600 && e.p[0] < x0 + T + 600 && e.p[1] > z0 - 600 && e.p[1] < z0 + T + 600);
  /** 會擋住隧道的地面（洞口的陡坡、覆土太薄的山坡）不畫 */
  const blocks = (a: number, b: number, c: number) => {
    const at = (k: number) => (position[a * 3 + k] + position[b * 3 + k] + position[c * 3 + k]) / 3;
    const q = city.nearest(at(0), at(2), null, 14, (e) => e.tunnel);
    if (!q || q.distance > q.half + 2.6) return false;
    const y = [a, b, c].map((v) => position[v * 3 + 1] - q.y);
    return Math.min(...y) < 6.4 && Math.max(...y) > 0.4;
  };
  const index = new Uint32Array(GRID * GRID * 6);
  for (let j = 0, k = 0; j < GRID; j++)
    for (let i = 0; i < GRID; i++, k += 6) {
      const a = j * n + i;
      index.set([a, a + n, a + 1, a + 1, a + n, a + n + 1], k);
      if (holes) for (const o of [0, 3]) if (blocks(index[k + o], index[k + o + 1], index[k + o + 2])) index.fill(a, k + o, k + o + 3);
    }
  return { position, normal, color, index };
}

const ASPHALT = [[82, 83, 86], [80, 81, 84], [76, 77, 80], [78, 79, 81], [84, 84, 85], [92, 92, 91], [102, 101, 98], [80, 81, 84]] as const;
const CONCRETE = [168, 166, 160] as const;
const WHITE = [232, 232, 226] as const;
const YELLOW = [226, 178, 44] as const;
const RED = [178, 66, 52] as const;

/** 第 k 段的方向 */
function segment(e: Edge, k: number): [number, number] {
  const [dx, dz] = [e.p[k * 3 + 3] - e.p[k * 3], e.p[k * 3 + 4] - e.p[k * 3 + 1]];
  const l = Math.hypot(dx, dz) || 1;
  return [dx / l, dz / l];
}

/** 接續的另一段在節點 node 的行進方向（以 e 的方向為準）；沒有接續、或頭尾那一節太短時是 null */
function onward(city: City, e: Edge, node: number): [number, number] | null {
  const pair = through(city, node);
  const o = pair?.[0] === e ? pair[1] : pair?.[1] === e ? pair[0] : null;
  if (!pair || !o || e.a === e.b) return null;
  const [u, v] = pair.map((q) => segment(q, q.a === node ? 0 : q.s.length - 2).map((c) => (q.a === node ? c : -c)));
  const cos = -(u[0] * v[0] + u[1] * v[1]);
  const need = Math.max(city.span[node], 1) * Math.sqrt(Math.max(0, 1 - cos) / (1 + cos));
  if (cos < 0.5 || pair.some((q) => (q.a === node ? q.s[1] : q.length - q.s[q.s.length - 2]) < need)) return null;
  const [d, k] = [o === pair[0] ? u : v, e.a === node ? -1 : 1];
  return [d[0] * k, d[1] * k];
}

/** 折線每個頂點往左右偏移的方向（接角處取平均，並補償寬度）；兩端和接續的路段對齊，寬度沿線變化也算在內 */
export function offsets(city: City, e: Edge): Float32Array {
  const n = e.s.length;
  const out = new Float32Array(n * 2);
  const [before, after] = [onward(city, e, e.a), onward(city, e, e.b)];
  for (let i = 0; i < n; i++) {
    const p = i ? segment(e, i - 1) : (before ?? segment(e, 0));
    const q = i < n - 1 ? segment(e, i) : (after ?? segment(e, n - 2));
    const [mx, mz] = [p[0] + q[0], p[1] + q[1]];
    const l = Math.hypot(mx, mz) || 1;
    const k = e.w[i] / e.half / Math.max(0.6, (mx * q[0] + mz * q[1]) / l);
    // 行進方向的右方
    out[i * 2] = (-mz / l) * k;
    out[i * 2 + 1] = (mx / l) * k;
  }
  return out;
}

/** 沿路段里程 s、離中心線 d（以最寬處為準）、比路面高 y 的點 */
function layer(e: Edge, off: Float32Array): (s: number, d: number, y: number) => number[] {
  return (s, d, y) => {
    let i = 0;
    while (i < e.s.length - 2 && e.s[i + 1] < s) i++;
    const t = clamp((s - e.s[i]) / (e.s[i + 1] - e.s[i] || 1), 0, 1);
    const l = (k: number, o: number) => {
      const p = e.p[i * 3 + k] + off[i * 2 + o] * d;
      return p + (e.p[i * 3 + 3 + k] + off[i * 2 + 2 + o] * d - p) * t;
    };
    const wide = (d * (e.w[i] + (e.w[i + 1] - e.w[i]) * t)) / e.half;
    return [l(0, 0), e.p[i * 3 + 2] + (e.p[i * 3 + 5] - e.p[i * 3 + 2]) * t + (e.bank[i] + (e.bank[i + 1] - e.bank[i]) * t) * wide + y, l(1, 1)];
  };
}

export const LIFT = 0.02;
/** 路邊水溝蓋的寬度 */
const GUTTER = 0.45;

/** 街道：每個路段一條帶子（含路緣側面），路口補圓盤；橋有護欄、側面與橋墩 */
function streets(city: City, edges: Edge[], road: MeshBuilder, marks: MeshBuilder, rails: MeshBuilder): void {
  const discs = new Set<number>();
  for (const e of edges) {
    const off = offsets(city, e);
    const n = e.s.length;
    const col = ASPHALT[e.cls];
    const at = (i: number, d: number, y: number): number[] => [e.p[i * 3] + off[i * 2] * d, e.p[i * 3 + 2] + (e.bank[i] * d * e.w[i]) / e.half + y, e.p[i * 3 + 1] + off[i * 2 + 1] * d];
    /** 路緣側面往下蓋到地面（旁邊有較低的路時會很深，像擋土牆）；正好在別條路上方時只留橋面的厚度 */
    const skirt = (x: number, y: number, z: number, dx: number, dz: number) => {
      if (e.bridge) return -1.1;
      if (e.tunnel) return -0.5;
      // 只找比這裡低的路：路口旁一樣高的路比較近，不可以蓋掉底下的匝道
      const under = city.nearest(x, z, y - 13.6, 12, (o) => o !== e && !o.bridge && !o.tunnel, 12);
      if (under && under.distance < under.half + 0.4) return -0.6;
      const low = Math.min(city.ground(x, z).y, city.ground(x + dx * 3, z + dz * 3).y);
      return y - low > 0.45 ? -Math.min(9, y - low + 0.8) : -0.5;
    };
    /** 側面每 4 m 一節，下緣跟著地面 */
    const fence = new Map([1, -1].map((k) => [k, e.tunnel ? [] : railRuns(city, e, k, off)]));
    /**
     * 旁邊並排著低一點的車道（剛分開的匝道、側車道、岔出去的巷子）：兩片路面之間補一段緩坡。
     * 不補的話是一道直的台階，車輪滑出去就回不來，車底會卡在邊緣
     */
    interface Spot { a: number[]; b: number[]; i: number; ox: number; oz: number; t: number; s: number; reach: number }
    const spots = new Map<number, Spot[]>([[1, []], [-1, []]]);
    const top = ({ a, b, t }: Spot) => [0, 1, 2].map((d) => a[d] + (b[d] - a[d]) * t);
    /** 往 (ux, uz) 方向：旁邊的車道低多少（o 是離邊緣多遠）。坡腳外面突然深下去的（下面一層的路）不算 */
    const drop = (p: Spot, ux: number, uz: number) => {
      const [x, y, z] = top(p);
      const low = (o: number) => dropToLane(city, e, x + ux * o, y, z + uz * o);
      const near = low(0.5);
      return { near, lane: (o: number, or: number) => { const v = low(o); return v && v < 2 ? v : or; } };
    };
    /** 緩坡要多寬。有護欄的地方過不去，不用補；靠近護欄、落差太大（像擋土牆）的地方逐漸收窄貼到牆上 */
    const reach = (p: Spot, k: number, ux = p.ox, uz = p.oz): number => {
      const clear = Math.min(...fence.get(k)!.map(([u, v]) => Math.max(u - p.s, p.s - v)), 9);
      const { near, lane } = drop(p, ux, uz);
      const wide = clamp((clear - 0.3) / 2, 0, 1) * clamp((2 - near) / 0.8, 0, 1);
      if (!near || !wide) return 0;
      // 低的那條路自己也有坡度：坡腳要落在那裡的路面上
      let down = near;
      for (let q = 0; q < 2; q++) down = lane((0.3 + down * 2.4) * wide, down);
      const full = (0.3 + down * 2.4) * wide;
      // 高的緩坡不可以伸到低的車道中間：窄的匝道上，走正中的車輪會被墊起來
      const [x, y, z] = top(p);
      const free = middleOfLane(city, e, x + ux * 0.5, y, z + uz * 0.5) + 0.5 - 1.1;
      // 高的路面本來就壓在正中上方的（快匯合了）照常補滿
      return full - Math.max(0, full - Math.max(0.5, free)) * clamp((down - 0.6) / 0.3, 0, 1) * clamp((free - 0.1) / 0.4, 0, 1);
    };
    /** 緩坡貼在牆上的高度：收窄的地方坡度不變、只補到半高，開上去的車輪才不會撞到又窄又陡的坡 */
    const lip = (p: Spot): number[] => {
      const [x, y, z] = top(p);
      const { near, lane } = drop(p, p.ox, p.oz);
      return [x, near && near < 2 ? Math.min(y, y - lane(p.reach, near) - 0.05 + p.reach / 0.6) : y, z];
    };
    const foot = (p: Spot, o: number, ux = p.ox, uz = p.oz): number[] => {
      const [x, y, z] = top(p);
      if (!o) return [x + ux * 0.01, lip(p)[1], z + uz * 0.01];
      const { near, lane } = drop(p, ux, uz);
      return [x + ux * o, y - lane(o, near) - 0.05, z + uz * o];
    };
    const ramps = (k: number) => {
      const list = spots.get(k)!;
      // 沿著路慢慢變寬、變窄：突然從零變成整片的話，端面就是一道擋在低的車道上的坎
      for (let j = 1; j < list.length; j++) list[j].reach = Math.min(list[j].reach, list[j - 1].reach + Math.abs(list[j].s - list[j - 1].s) * 0.3);
      for (let j = list.length - 2; j >= 0; j--) list[j].reach = Math.min(list[j].reach, list[j + 1].reach + Math.abs(list[j].s - list[j + 1].s) * 0.3);
      const quad = (p: number[], q: number[], u: number[], v: number[]) => (k > 0 ? road.quad(q, p, u, v, col) : road.quad(p, q, v, u, col));
      // 轉彎的地方前後兩節會岔開一條縫：繞著端點補一個扇形；整條路的兩頭繞到正後方，不留一個斷面擋在別條路上
      const fan = (p: Spot, turn: number, end: boolean) => {
        const l = Math.hypot(p.b[0] - p.a[0], p.b[2] - p.a[2]) || 1;
        const [dx, dz] = [((p.b[0] - p.a[0]) / l) * turn, ((p.b[2] - p.a[2]) / l) * turn];
        const c = lip(p);
        let last = foot(p, p.reach);
        let was = p.reach;
        for (let q = 1; q <= (end ? 4 : 1); q++) {
          const [cos, sin] = [Math.cos(q * 0.42), Math.sin(q * 0.42)];
          const [ux, uz] = [p.ox * cos + dx * sin, p.oz * cos + dz * sin];
          const o = end ? reach(p, k, ux, uz) : p.reach && Math.min(p.reach, reach(p, k, ux, uz));
          const now = foot(p, o, ux, uz);
          const [u, v] = turn > 0 ? [last, now] : [now, last];
          if (was || o) k > 0 ? road.quad(u, v, c, c, col) : road.quad(v, u, c, c, col);
          [last, was] = [now, o];
        }
      };
      for (const [j, p] of list.entries()) {
        if (!p.t) fan(p, -1, p.i === 0);
        if (p.t === 1) {
          fan(p, 1, p.i === n - 2);
          continue;
        }
        const q = list[j + 1];
        // 底下照常有路緣側面
        if (p.reach || q.reach) quad(lip(p), lip(q), foot(p, p.reach), foot(q, q.reach));
      }
    };
    const side = (a: number[], b: number[], k: number, i: number) => {
      const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
      if (l < 0.01) return;
      const [ox, oz] = [(-(b[2] - a[2]) / l) * k, ((b[0] - a[0]) / l) * k];
      const m = e.bridge ? 1 : Math.max(1, Math.round(l / 4));
      const paint = e.bridge ? CONCRETE : ([128, 127, 123] as const);
      const p = (t: number, d: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + d, a[2] + (b[2] - a[2]) * t];
      const deep = (t: number) => skirt(...(p(t, 0) as [number, number, number]), ox, oz);
      /** 這一點的水溝蓋寬度：會蓋到別的車道時是 0。前後各多看 1.5 m，寬度才會漸變而不是突然斷掉 */
      const width = (t: number, d: number) => (!e.bridge && !e.tunnel && d !== -0.6 && [-1.5, 0, 1.5].every((o) => {
        const q = p(t + o / l, 0);
        const [x, y, z] = [q[0] + ox * GUTTER, q[1], q[2] + oz * GUTTER];
        if (city.covered(x, z, y, e, -0.25)) return false;
        // 髮夾彎：同一條路折回來、比較低的車道
        const self = city.nearest(x, z, y - 2, e.half + 0.2, (o) => o === e, 3.8);
        if (self && self.distance < self.half + 0.1 && self.y < y - 0.15) return false;
        if (d > -1.7) return true;
        // 擋土牆：下面緊鄰另一條路就不往外伸
        const low = city.nearest(x, z, null, 12, (o) => o !== e && !o.bridge && !o.tunnel);
        return !low || low.distance > low.half + 0.5;
      }) ? GUTTER : 0);
      let d0 = deep(0);
      let near = width(0, d0);
      for (let q = 0; q < m; q++) {
        const [t0, t1] = [q / m, (q + 1) / m];
        const d1 = deep(t1);
        // 兩端只要有一端懸在別條路上，整節都不往下蓋
        const [u, v] = d0 === -0.6 || d1 === -0.6 ? [-0.6, -0.6] : [d0, d1];
        const out = (t: number, d: number, o = 1.1) => {
          const a = p(t, d);
          return [a[0] + ox * o, a[1], a[2] + oz * o];
        };
        const face = (a: number[], b: number[], c: number[], d: number[], col: readonly [number, number, number]) => (k > 0 ? road.quad(b, a, d, c, col) : road.quad(a, b, c, d, col));
        // 平的水溝蓋加斜坡：地面是 5 m 一格，只有斜坡的話露出來的寬度忽大忽小，路邊像鋸齒
        const far = width(t1, d1);
        const [w0, w1] = u === -0.6 ? [0, 0] : [near, far];
        const [g0, g1] = [out(t0, w0 ? -0.02 : w1 ? -0.012 : 0, w0), out(t1, w1 ? -0.02 : w0 ? -0.012 : 0, w1)];
        // 比路口補的柏油低一點，不然會從縫裡露出一條白線
        if (w0 || w1) face(p(t0, -0.012), p(t1, -0.012), g1, g0, [150, 149, 143]);
        // 和路面差不多高的地面：路緣做成斜面，車輪壓出去再回來不會被彈起
        face(g0, g1, out(t1, v, w1 + (v > -1.7 && v !== -0.6 && (w1 || v === -0.5) ? 1.1 : 0)), out(t0, u, w0 + (u > -1.7 && u !== -0.6 && (w0 || u === -0.5) ? 1.1 : 0)), paint);
        d0 = d1;
        near = far;
      }
      const cuts = Math.max(1, Math.round(l / 1.3));
      for (let q = 0; q <= cuts; q++) {
        const p: Spot = { a, b, i, ox, oz, t: q / cuts, s: e.s[i] + ((e.s[i + 1] - e.s[i]) * q) / cuts, reach: 0 };
        p.reach = reach(p, k);
        spots.get(k)!.push(p);
      }
    };
    // 太急的彎不用斜接（整段路會被削窄），兩段各自切齊，缺角由圓盤補
    const sharp = Array.from({ length: n }, (_, i) => {
      if (!i || i === n - 1) return false;
      const [a, b] = [segment(e, i - 1), segment(e, i)];
      return a[0] * b[0] + a[1] * b[1] < 0.5;
    });
    const square = (i: number, seg: number, wide: number, y: number): number[] => {
      const d = (wide * e.w[i]) / e.half;
      const [dx, dz] = segment(e, seg);
      return [e.p[i * 3] - dz * d, e.p[i * 3 + 2] + e.bank[i] * d + y, e.p[i * 3 + 1] + dx * d];
    };
    const from = (i: number, d: number, y: number) => (sharp[i] ? square(i, i, d, y) : at(i, d, y));
    const to = (i: number, d: number, y: number) => (sharp[i + 1] ? square(i + 1, i, d, y) : at(i + 1, d, y));
    for (let i = 0; i < n - 1; i++) {
      road.quad(from(i, e.half, 0), to(i, e.half, 0), to(i, -e.half, 0), from(i, -e.half, 0), col);
      side(from(i, e.half, 0), to(i, e.half, 0), 1, i);
      side(from(i, -e.half, 0), to(i, -e.half, 0), -1, i);
      if (e.bridge) {
        road.quad(from(i, -e.half, -1.1), to(i, -e.half, -1.1), to(i, e.half, -1.1), from(i, e.half, -1.1), CONCRETE);
      }
    }
    ramps(1);
    ramps(-1);
    // 急彎的外側會缺一角，補一塊圓盤
    for (let i = 1; i < n - 1; i++) {
      const [u, v] = [[e.p[i * 3] - e.p[i * 3 - 3], e.p[i * 3 + 1] - e.p[i * 3 - 2]], [e.p[i * 3 + 3] - e.p[i * 3], e.p[i * 3 + 4] - e.p[i * 3 + 1]]];
      const cos = (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]) || 1);
      if (cos < 0.88) round(road, e.p[i * 3], e.p[i * 3 + 2], e.p[i * 3 + 1], e.w[i], col, drape(city, [e]));
    }
    for (const node of [e.a, e.b]) if (!discs.has(node)) discs.add(node);
    if (e.bridge) {
      piers(city, e, road);
    }
    if (!e.tunnel) for (const k of [-1, 1]) railing(city, e, off, k, rails);
    markings(city, e, off, marks);
  }
  for (const node of discs) disc(city, node, road);
}

/** 穿山隧道：拱形內壁、頂燈，兩端有洞口的擋土牆 */
function tunnel(city: City, e: Edge, road: MeshBuilder, m: MeshBuilder, glow: MeshBuilder): void {
  const w = e.half + 0.35;
  const c = [150, 148, 142] as const;
  const tile = [196, 198, 192] as const;
  const profile: [number, number][] = [[-w, -0.6], [-w, 3.4], [-w * 0.72, 5.3], [0, 6.1], [w * 0.72, 5.3], [w, 3.4], [w, -0.6]];
  const point = (s: number, [d, y]: readonly number[]) => {
    const p = city.at(e, s);
    return [p.x - p.dz * d, p.y + p.bank * d + y, p.z + p.dx * d];
  };
  const n = Math.max(1, Math.ceil(e.length / 6));
  // 洞內有岔路的地方不立牆
  const open = (s: number, k: number) => {
    const [x, y, z] = point(s, [k * (e.half - 0.3), 0]);
    return city.covered(x, z, y, e, -0.5);
  };
  for (let i = 0; i < n; i++) {
    const [s0, s1] = [(i / n) * e.length, ((i + 1) / n) * e.length];
    for (let k = 0; k < 6; k++) {
      if ((k === 0 || k === 5) && [s0, (s0 + s1) / 2, s1].some((s) => open(s, k ? 1 : -1))) continue;
      m.quad(point(s0, profile[k]), point(s1, profile[k]), point(s1, profile[k + 1]), point(s0, profile[k + 1]), k === 0 || k === 5 ? tile : c);
    }
    for (const k of [-1, 1]) glow.quad(point(s0 + 3.6, [k * w * 0.55, 5.4]), point(s0 + 3.6, [k * w * 0.55 + 0.3, 5.4]), point(s0 + 1, [k * w * 0.55 + 0.3, 5.4]), point(s0 + 1, [k * w * 0.55, 5.4]), [255, 246, 226]);
  }
  for (const [node, s, into] of [[e.a, 0, 1], [e.b, e.length, -1]] as const) {
    if (!city.links[node].some((id) => !city.edges[id].tunnel)) continue;
    // 牆往兩側延伸到隔壁的路為止
    const reach = (k: number) => {
      for (let d = 0.5; d <= 6; d += 0.5) {
        const [x, y, z] = point(s, [k * (w + d), 0]);
        const q = city.nearest(x, z, y, 9, (o) => o !== e && o.a !== node && o.b !== node, 9);
        if (q && q.distance < q.half + 0.6) return w + d - 0.5;
      }
      return w + 6;
    };
    const [l, r] = [-reach(-1), reach(1)];
    // 牆頂高過後面被拿掉的地面，才不會看到洞
    let top = 8.6;
    const y0 = city.at(e, s).y;
    for (const q of [2, 5, 8]) for (const d of [l, 0, r]) {
      const [x, , z] = point(clamp(s + into * q, 0, e.length), [d, 0]);
      top = clamp(city.ground(x, z).y - y0 + 0.4, top, 18);
    }
    // 洞口上方有別條路：蓋板壓在那條路面下
    for (const q of [0, 3, 6]) for (let d = l; d <= r; d += 2) {
      const [x, , z] = point(clamp(s + into * q, 0, e.length), [d, 0]);
      const over = city.nearest(x, z, y0 + 12, 9, (o) => !o.tunnel, 6);
      if (over && over.distance < over.half + 0.5) top = Math.max(6.4, Math.min(top, over.y - y0 - 0.4));
    }
    const face = (q: readonly (readonly number[])[]) => m.quad(point(s, q[0]), point(s, q[1]), point(s, q[2]), point(s, q[3]), [168, 164, 154]);
    face([[l, -1.5], [l, top], [-w, top], [-w, -1.5]]);
    face([[w, -1.5], [w, top], [r, top], [r, -1.5]]);
    for (let k = 1; k < 5; k++) face([profile[k], [profile[k][0], top], [profile[k + 1][0], top], profile[k + 1]]);
    // 牆後的蓋板、牆前的地坪：補上地面拿掉的格子
    const back = s + into * Math.min(7, e.length);
    m.quad(point(s, [l, top]), point(s, [r, top]), point(back, [r, top]), point(back, [l, top]), [104, 112, 74]);
    const p = city.at(e, s);
    // 洞外是下坡時地坪跟著路面往下，不然會高出路面
    const fall = Math.min(0, ...city.links[node].map((id) => city.edges[id]).filter((o) => !o.tunnel).flatMap((o) => [3.5, 7].map((d) => ((city.at(o, o.a === node ? d : o.length - d).y - p.y) * 7) / d)));
    const front = ([d, y]: readonly number[]) => [p.x - p.dx * into * 7 - p.dz * d, p.y + y + fall, p.z - p.dz * into * 7 + p.dx * d];
    const apron = [front([l, -0.14]), front([r, -0.14]), point(s, [r, -0.14]), point(s, [l, -0.14])];
    if (into > 0) apron.reverse();
    road.quad(apron[0], apron[1], apron[2], apron[3], [128, 127, 123]);
  }
}

/** 另一條路在 (x, z) 的路面高度（含橫坡，超出路緣時取路緣） */
function surface(city: City, q: Pick<Near, 'edge' | 's'>, x: number, z: number): number {
  const p = city.at(q.edge, q.s);
  return p.y + p.bank * clamp((x - p.x) * -p.dz + (z - p.z) * p.dx, -p.half, p.half);
}

/** 緊鄰的、比較低的車道比這裡低多少；沒有是 0。每條路只看最近的那一段，一樣高的路面不算（它會蓋住補上去的緩坡） */
function lowerLane(city: City, e: Edge, x: number, y: number, z: number): { drop: number; middle: number } {
  const list = city.around(x, z);
  let [drop, middle] = [9, 9];
  for (let q = 0; q < list.length; ) {
    const o = city.edges[list[q]];
    let best = Infinity;
    let [s, w] = [0, 0];
    for (; q < list.length && list[q] === o.id; q += 2) {
      const i = list[q + 1];
      const k = i * 3;
      const [dx, dz] = [o.p[k + 3] - o.p[k], o.p[k + 4] - o.p[k + 1]];
      const t = clamp(((x - o.p[k]) * dx + (z - o.p[k + 1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      const distance = Math.hypot(x - o.p[k] - dx * t, z - o.p[k + 1] - dz * t);
      if (distance < best) [best, s, w] = [distance, o.s[i] + (o.s[i + 1] - o.s[i]) * t, o.w[i] + (o.w[i + 1] - o.w[i]) * t];
    }
    if (o === e || best > w + 0.4) continue;
    const low = y - surface(city, { edge: o, s }, x, z);
    if (low > 0.05 && low < drop) [drop, middle] = [low, best];
  }
  return { drop: drop < 9 ? drop : 0, middle };
}
const dropToLane = (city: City, e: Edge, x: number, y: number, z: number): number => lowerLane(city, e, x, y, z).drop;
/** 那條低的車道的正中離這裡多遠 */
const middleOfLane = (city: City, e: Edge, x: number, y: number, z: number): number => lowerLane(city, e, x, y, z).middle;

/** 路邊的落差（地下道的深溝、高擋土牆）：外側 0.8 與 2.2 m 處比路面低多少 */
export function dropAt(city: City, e: Edge, x: number, y: number, z: number, dx: number, dz: number): number {
  const at = (d: number) => {
    const [px, pz] = [x + dx * d, z + dz * d];
    if (city.covered(px, pz, y, e, -0.35)) return 0;
    const q = city.nearest(px, pz, null, 9, (o) => !o.bridge && !o.tunnel && o.cls < 7);
    return y - (q && q.distance < q.half + 0.2 ? Math.min(q.y, city.ground(px, pz).y) : city.ground(px, pz).y);
  };
  return Math.min(at(0.8), at(2.2));
}

/** 這一點在別條高度相近的路面上。和 e 接在同一個節點的路，節點以外只算比較寬的橫街凸出來的那一圈 */
function inLane(city: City, e: Edge, x: number, y: number, z: number, accept?: (o: Edge) => boolean): boolean {
  const list = city.around(x, z);
  for (let q = 0; q < list.length; q += 2) {
    const o = city.edges[list[q]];
    if (o === e || (accept && !accept(o))) continue;
    const i = list[q + 1];
    const { p } = o;
    const k = i * 3;
    const [dx, dz] = [p[k + 3] - p[k], p[k + 4] - p[k + 1]];
    const raw = ((x - p[k]) * dx + (z - p[k + 1]) * dz) / (dx * dx + dz * dz || 1);
    const tip = raw < 0 && i === 0 ? o.a : raw > 1 && i === o.s.length - 2 ? o.b : -1;
    const linked = tip >= 0 && (tip === e.a || tip === e.b);
    if (linked && next(city, e, tip) === o) continue;
    const t = clamp(raw, 0, 1);
    if (Math.abs(p[k + 2] + (p[k + 5] - p[k + 2]) * t - y) < 1.5 && Math.hypot(x - p[k] - dx * t, z - p[k + 1] - dz * t) < o.w[i] + (o.w[i + 1] - o.w[i]) * t - (linked ? 0.6 : 0.05)) return true;
  }
  return false;
}

/** 護欄沿著引道往下延伸：過了橋頭至少這麼長；引道高出旁邊的地面時繼續，最多 APPROACH_MAX */
const APPROACH = 10;
const APPROACH_MAX = 120;

/** 在節點 node 接續的另一段 */
function next(city: City, e: Edge, node: number): Edge | null {
  const pair = e.a === e.b ? null : through(city, node);
  return pair?.[0] === e ? pair[1] : pair?.[1] === e ? pair[0] : null;
}

/** 哪些里程有護欄（k：1 右側、-1 左側）。匝道口與別條車道重疊的地方留空，車子才過得去 */
export function railRuns(city: City, e: Edge, k: number, off = offsets(city, e)): [number, number][] {
  if (e.tunnel) return [];
  const hi = k * e.half;
  const at = layer(e, off);
  const [A, B] = [next(city, e, e.a), next(city, e, e.b)];
  // 平面道路：離橋頭多遠
  const deck = (s: number) => (e.bridge ? 0 : Math.min(A?.bridge ? s : Infinity, B?.bridge ? e.length - s : Infinity));
  if (!e.bridge && e.cls === 0 && deck(0) === Infinity && deck(e.length) === Infinity) return [];
  const open = (s: number): boolean => {
    const [x, y, z] = at(s, hi, 0);
    const [ix, , iz] = at(s, k * (e.half - 0.3), 0);
    // 急彎的內側：同一條路折回來的路面
    const self = city.nearest(ix, iz, y, e.half + 1, (o) => o === e, 1.5);
    if (self && self.distance < self.half - 0.5) return true;
    if (inLane(city, e, x, y, z)) return true;
    if (e.bridge) return false;
    // 和低一點的車道重疊：護欄會立在別人的車道上
    const under = city.nearest(ix, iz, null, 12, (o) => o !== e && !o.bridge && !o.tunnel);
    if (under && under.distance < under.half + 0.2 && y - under.y > 0.35 && y - under.y < 3.2) return true;
    const far = deck(s);
    if (far < APPROACH) return false;
    const l = Math.hypot(x - ix, z - iz) || 1;
    return dropAt(city, e, x, y, z, (x - ix) / l, (z - iz) / l) < (far < APPROACH_MAX ? 0.9 : 2);
  };
  // 每 1.5 m 看一次，交界處再細分，護欄才會剛好停在匝道的邊緣
  const n = Math.max(1, Math.ceil(e.length / 1.5));
  const runs: [number, number][] = [];
  let start = open(0) ? -1 : 0;
  for (let q = 1; q <= n; q++) {
    const s = (q / n) * e.length;
    const now = open(s);
    if (now === start < 0) continue;
    let [a, b] = [((q - 1) / n) * e.length, s];
    for (let r = 0; r < 4; r++) {
      const mid = (a + b) / 2;
      if (open(mid) === now) b = mid;
      else a = mid;
    }
    if (now) {
      runs.push([start, a]);
      start = -1;
    } else start = b;
  }
  if (start >= 0) runs.push([start, e.length]);
  return runs;
}

/**
 * 護欄。橋上兩側都有，過了橋頭沿引道延伸；平面道路只在落差 2 m 以上的地方有。
 * 斷開的那一端逐漸降低並封口，和下一段相接的一端直接連過去。
 */
function railing(city: City, e: Edge, off: Float32Array, k: number, m: MeshBuilder): void {
  const runs = railRuns(city, e, k, off);
  if (!runs.length) return;
  const H = 0.9;
  const c = [186, 184, 178] as const;
  const [lo, hi] = [k * (e.half - 0.25), k * e.half];
  const at = layer(e, off);
  const [A, B] = [next(city, e, e.a), next(city, e, e.b)];
  const joined = (o: Edge | null) => !!o && (e.bridge || o.bridge);
  for (const [a, b] of runs) {
    const [ja, jb] = [a === 0 && joined(A), b === e.length && joined(B)];
    // 太短的一小截不如沒有
    if (b - a < (ja || jb ? 0.4 : 2)) continue;
    const ease = Math.min(3, (b - a) / 2);
    const top = (s: number) => Math.min(H, ja ? H : 0.3 + ((s - a) / ease) * 0.6, jb ? H : 0.3 + ((b - s) / ease) * 0.6);
    const cuts = [a, ...Array.from(e.s).filter((s) => s > a + 0.05 && s < b - 0.05), b];
    if (!ja) cuts.push(a + ease);
    if (!jb) cuts.push(b - ease);
    cuts.sort((p, q) => p - q);
    // 長的直線分段：碰撞與陰影的三角形不要太細長
    const list = cuts.flatMap((s, i) => {
      const l = (cuts[i + 1] ?? s) - s;
      const parts = Math.max(1, Math.round(l / 8));
      return Array.from({ length: parts }, (_, q) => s + (l * q) / parts);
    }).filter((s, i, l) => !i || s - l[i - 1] > 0.02);
    const face = (p: number[], q: number[], r: number[], s: number[]) => (k > 0 ? m.quad(p, q, r, s, c) : m.quad(q, p, s, r, c));
    for (let i = 0; i < list.length - 1; i++) {
      const [s, t] = [list[i], list[i + 1]];
      const [u, v] = [top(s), top(t)];
      face(at(s, hi, u), at(t, hi, v), at(t, lo, v), at(s, lo, u));
      face(at(t, hi, v), at(s, hi, u), at(s, hi, 0), at(t, hi, 0));
      face(at(s, lo, u), at(t, lo, v), at(t, lo, 0), at(s, lo, 0));
    }
    if (!ja) face(at(a, hi, top(a)), at(a, lo, top(a)), at(a, lo, 0), at(a, hi, 0));
    if (!jb) face(at(b, lo, top(b)), at(b, hi, top(b)), at(b, hi, 0), at(b, lo, 0));
  }
}

function piers(city: City, e: Edge, m: MeshBuilder): void {
  const step = 32;
  const count = Math.round(e.length / step);
  for (let k = 0; k < Math.max(1, count); k++) {
    const mid = ((k + 0.5) / Math.max(1, count)) * e.length;
    // 橋下有路（平面道路或下層的橋）就往前後挪，挪不開就不立
    const s = [0, 6, -6, 12, -12].map((d) => mid + d).find((d) => {
      if (d < 0 || d > e.length) return false;
      const q = city.at(e, d);
      const low = city.nearest(q.x, q.z, q.y - 14, 12, (o) => o !== e, 12);
      return city.ground(q.x, q.z).road > 1.2 && !(low && low.distance < low.half + 1.6);
    });
    if (s === undefined) continue;
    const p = city.at(e, s);
    const g = city.ground(p.x, p.z);
    if (p.y - g.y < 3.2) continue;
    const c = [160, 158, 152] as const;
    m.box(p.x, p.z, p.dx, p.dz, 0.8, Math.min(1.6, p.half * 0.4), g.y - 1, p.y - 2, c);
    m.box(p.x, p.z, p.dx, p.dz, 0.9, p.half * 0.8, p.y - 2, p.y - 1.05, c, true);
  }
}

/** 路口中央的圓盤：補滿各路段帶子之間的缺角 */
function disc(city: City, node: number, m: MeshBuilder): void {
  const links = city.links[node].map((id) => city.edges[id]);
  if (links.length < 2) return;
  // 前後兩段的邊緣已經對齊，不用補（圓盤會從護欄外面露出來）
  if (links.length === 2 && onward(city, links[0], node)) return;
  const end = (e: Edge) => e.w[e.a === node ? 0 : e.w.length - 1];
  const r = Math.max(...links.map(end));
  const e = links.find((l) => end(l) === r)!;
  const [x, z, y] = city.node.subarray(node * 3, node * 3 + 3);
  round(m, x, y, z, r, ASPHALT[e.cls], drape(city, links));
  corners(city, node, links, m);
}

/** 路口轉角的圓弧：補滿兩條路邊緣之間的直角，車輪切過去不會掉到路邊 */
function corners(city: City, node: number, links: Edge[], m: MeshBuilder): void {
  if (links.some((e) => e.bridge || e.tunnel || e.cls === 0)) return;
  const [x, z, y] = city.node.subarray(node * 3, node * 3 + 3);
  const out = links.flatMap((e) => (e.a === e.b ? [] : [{ e, forward: e.a === node }])).map(({ e, forward }) => {
    const p = city.at(e, forward ? Math.min(4, e.length) : Math.max(0, e.length - 4));
    const l = Math.hypot(p.x - x, p.z - z) || 1;
    const [dx, dz] = [(p.x - x) / l, (p.z - z) / l];
    return { e, dx, dz, a: Math.atan2(dz, dx) };
  }).sort((p, q) => p.a - q.a);
  const height = drape(city, links);
  for (let k = 0; k < out.length && out.length > 1; k++) {
    const [p, q] = [out[k], out[(k + 1) % out.length]];
    const gap = (q.a - p.a + Math.PI * 2) % (Math.PI * 2);
    const sin = p.dx * q.dz - p.dz * q.dx;
    if (gap < 0.8 || gap > 2.35 || sin < 0.6) continue;
    // 兩條路靠內側的邊緣交會的位置：沿 p 走 s、沿 q 走 t
    const s = (q.e.half + p.e.half * (p.dx * q.dx + p.dz * q.dz)) / sin;
    const t = (p.e.half + q.e.half * (p.dx * q.dx + p.dz * q.dz)) / sin;
    const cut = Math.min(4.5, p.e.half * 1.2, q.e.half * 1.2);
    const walk = city.bends.get(node)?.find((b) => b.kind === 0 && b.a.run.e === p.e && b.b.run.e === q.e);
    // 有人行道的轉角：圓弧由緣石決定，柏油墊在底下
    const bend = walk && elbow(city, node, spoke(city, node, p.e, p.e.a === node), spoke(city, node, q.e, q.e.a === node));
    if (walk && bend) {
      const { c } = walk;
      const [a, b, mid, d] = [[-0.15, -0.15], [c, -0.12], [c * 0.44, c * 0.44], [-0.12, c]].map(([u, v]) => {
        const [px, pz] = bend.at(u, v);
        return [px, height(px, pz, y) - 0.004, pz];
      });
      m.quad(a, d, mid, b, ASPHALT[Math.max(p.e.cls, q.e.cls)]);
      continue;
    }
    if (s + cut > p.e.length * 0.8 || t + cut > q.e.length * 0.8) continue;
    const at = (u: number, v: number) => {
      const [px, pz] = [x + p.dx * (s + u) - p.dz * p.e.half + q.dx * v, z + p.dz * (s + u) + p.dx * p.e.half + q.dz * v];
      return [px, height(px, pz, y) - 0.004, pz];
    };
    const [c, a, mid, b] = [at(-0.15, -0.15), at(cut, -0.12), at(cut * 0.44, cut * 0.44), at(-0.12, cut)];
    if (Math.max(c[1], a[1], mid[1], b[1]) - Math.min(c[1], a[1], mid[1], b[1]) > 0.6) continue;
    m.quad(c, b, mid, a, ASPHALT[Math.max(p.e.cls, q.e.cls)]);
    // 外緣的斜坡：地面網格比路面低，直接切斷會有 40 cm 的落差
    const l = Math.hypot(mid[0] - c[0], mid[2] - c[2]) || 1;
    const low = ([px, py, pz]: number[]) => [px + ((mid[0] - c[0]) / l) * 1.1, py - 0.5, pz + ((mid[2] - c[2]) / l) * 1.1];
    m.quad(mid, b, low(b), low(mid), [128, 127, 123]);
    m.quad(a, mid, low(mid), low(a), [128, 127, 123]);
  }
}

/** 鋪面的顏色：同一條街用同一種磚 */
const PAVING = [[158, 116, 98], [164, 158, 148], [150, 128, 112], [146, 148, 148], [170, 142, 118]] as const;
/** 導盲磚 */
const TACTILE = [214, 170, 52] as const;

/** 人行道：緣石、鋪面、外側的側面；寬的地方有導盲磚；巷口畫行人穿越線 */
function sidewalks(city: City, edges: Edge[], m: MeshBuilder, marks: MeshBuilder): void {
  /** 一串橫斷面 → 網格。a 是路緣上的點、b 是外緣（y 都是路面高度），h 是高多少，u 是沿路幾公尺 */
  interface Section { a: number[]; b: number[]; h: number; u: number; w: number }
  const strip = (list: Section[], k: number, col: readonly [number, number, number]) => {
    const on = (q: Section, x: number, h: number) => {
      const t = x / q.w;
      return [q.a[0] + (q.b[0] - q.a[0]) * t, q.a[1] + (q.b[1] - q.a[1]) * t + h, q.a[2] + (q.b[2] - q.a[2]) * t];
    };
    const quad = (a: number[], b: number[], c: number[], d: number[], uv: number[][]) => (k > 0 ? m.quad(b, a, d, c, col, [uv[1], uv[0], uv[3], uv[2]]) : m.quad(a, b, c, d, col, uv));
    for (let i = 0; i < list.length - 1; i++) {
      const [p, q] = [list[i], list[i + 1]];
      // 緣石的側面、鋪面、外側
      quad(on(p, 0, -0.06), on(q, 0, -0.06), on(q, 0.05, q.h), on(p, 0.05, p.h), [[p.u, 0], [q.u, 0], [q.u, 0.05], [p.u, 0.05]]);
      quad(on(p, 0.05, p.h), on(q, 0.05, q.h), on(q, q.w, q.h), on(p, p.w, p.h), [[p.u, 0.05], [q.u, 0.05], [q.u, q.w], [p.u, p.w]]);
      quad(on(p, p.w, p.h), on(q, q.w, q.h), on(q, q.w, -0.9), on(p, p.w, -0.9), [[p.u, 0], [q.u, 0], [q.u, 0.1], [p.u, 0.1]]);
    }
  };
  for (const e of edges)
    for (const run of city.walks.get(e.id) ?? []) {
      const { k, at } = run;
      const [from, to] = [at[0], at[at.length - 2]];
      const col = PAVING[(e.name ? [...e.name].reduce((a, c) => a + c.charCodeAt(0), 0) : e.id) % PAVING.length];
      const slope = [run.ends[0], run.ends[1]].map((l) => !l.some((b) => b.kind < 2));
      const stops = [from, to, ...at.filter((_, i) => i % 2 === 0), ...Array.from(e.s)];
      if (slope[0]) stops.push(from + DROP);
      if (slope[1]) stops.push(to - DROP);
      const s = stops.filter((v) => v >= from && v <= to).sort((a, b) => a - b).filter((v, i, l) => !i || v - l[i - 1] > 0.05);
      const list = s.map((v): Section => {
        const w = widthOf(run, v);
        return { a: rim(city, e, k, v, 0), b: rim(city, e, k, v, w), h: rise(run, v), u: v, w };
      });
      strip(list, k, col);
      // 導盲磚：夠寬的人行道，靠外側三分之一
      for (let i = 0; i < list.length - 1; i++) {
        const [p, q] = [list[i], list[i + 1]];
        if (Math.min(p.w, q.w) < 1.95 || p.u < from + (slope[0] ? DROP : 0) - 0.01 || q.u > to - (slope[1] ? DROP : 0) + 0.01) continue;
        const pt = (o: Section, x: number) => {
          const [px, y, z] = rim(city, e, k, o.u, x);
          return [px, y + o.h + 0.008, z];
        };
        const [a, b, c, d] = [pt(p, p.w * 0.6), pt(q, q.w * 0.6), pt(q, q.w * 0.6 + 0.3), pt(p, p.w * 0.6 + 0.3)];
        k > 0 ? marks.quad(b, a, d, c, TACTILE) : marks.quad(a, b, c, d, TACTILE);
      }
      // 這一段起頭或結尾的轉角：由甲段負責畫
      for (const end of [0, 1] as const)
        for (const b of run.ends[end]) {
          if (b.a.run !== run || b.a.end !== end) continue;
          const { inner, outer } = bendShape(city, b);
          if (b.kind === 2) {
            // 巷口：和人行道一樣寬的行人穿越線
            const [p, q, r, t] = [inner[0], inner[1], outer[1], outer[0]];
            const l = Math.hypot(q[0] - p[0], q[2] - p[2]);
            const n = Math.floor(l / 0.9);
            const lift = drape(city, city.links[b.node].map((id) => city.edges[id]));
            const mix = (u: number, v: number) => {
              const [x, z] = [0, 2].map((o) => (p[o] + (q[o] - p[o]) * u) * (1 - v) + (t[o] + (r[o] - t[o]) * u) * v);
              return [x, lift(x, z, p[1]) + LIFT, z];
            };
            for (let i = 0; i < n; i++) {
              const [u0, u1] = [(i + 0.25) / n, (i + 0.75) / n];
              const c = [mix(u0, 0.1), mix(u1, 0.1), mix(u1, 0.9), mix(u0, 0.9)];
              const up = (c[1][2] - c[0][2]) * (c[3][0] - c[0][0]) - (c[1][0] - c[0][0]) * (c[3][2] - c[0][2]);
              up > 0 ? marks.quad(c[0], c[1], c[2], c[3], WHITE) : marks.quad(c[1], c[0], c[3], c[2], WHITE);
            }
            continue;
          }
          let u = 0;
          const list = inner.map((a, i): Section => {
            if (i) u += Math.hypot(a[0] - inner[i - 1][0], a[2] - inner[i - 1][2]);
            return { a, b: outer[i], h: KERB_H, u, w: Math.max(0.3, Math.hypot(outer[i][0] - a[0], outer[i][2] - a[2])) };
          });
          // 甲段的行進方向由節點往外（end 0）時，這一片是倒著走的
          strip(list, end ? k : -k, col);
        }
    }
}

/** 某一點最近的路面高度：圓盤貼著路面，不會在斜坡上翹起來 */
export function drape(city: City, links: Edge[]): (x: number, z: number, y: number) => number {
  const own = new Set(links);
  return (x, z, y) => {
    const q = city.nearest(x, z, y, 20, (e) => own.has(e));
    if (!q) return y;
    const side = clamp((x - q.x) * -q.dz + (z - q.z) * q.dx, -q.half, q.half);
    return q.y + city.at(q.edge, q.s).bank * side;
  };
}

function round(m: MeshBuilder, x: number, y: number, z: number, r: number, col: (typeof ASPHALT)[number], height: (x: number, z: number, y: number) => number): void {
  const k = m.size;
  const N = 16;
  m.vertex(x, y - 0.006, z, 0, 1, 0, col);
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    for (const f of [0.5, 1]) {
      const [px, pz] = [x + Math.cos(a) * r * f, z + Math.sin(a) * r * f];
      m.vertex(px, height(px, pz, y) - 0.006, pz, 0, 1, 0, col);
    }
  }
  for (let i = 0; i < N; i++) {
    const [a, b] = [k + 1 + i * 2, k + 1 + ((i + 1) % N) * 2];
    m.i.push(k, b, a, a, b, b + 1, a, b + 1, a + 1);
  }
}

/** 路段兩端離路口多遠才畫標線（避開橫向道路） */
export function clearance(city: City, e: Edge, node: number): number {
  const others = city.links[node].filter((id) => id !== e.id);
  if (others.length < 2) return 0;
  return Math.max(...others.map((id) => city.edges[id].half)) + 0.8;
}

/** 可以路邊停車的幹道：夠寬的雙向市區道路。橋與隧道沒有停車格 */
export const parkable = (e: Edge) => e.cls >= 3 && e.cls <= 4 && !e.oneway && !e.bridge && !e.tunnel && e.half > 5.2;
/** 橋頭這麼遠以內也不畫停車格 */
const BRIDGE_CLEAR = 45;

/** 停車格的起點里程，每格 6 m（標線與停著的車共用）。引道（高出原地面）與橋頭不停車 */
export function parkingSlots(city: City, e: Edge): number[] {
  if (!parkable(e)) return [];
  const from = clearance(city, e, e.a);
  const to = e.length - clearance(city, e, e.b);
  if (to - from <= 60) return [];
  const near = (node: number) => city.links[node].some((id) => city.edges[id].bridge || city.edges[id].tunnel);
  const [lo, hi] = [near(e.a) ? BRIDGE_CLEAR : 0, e.length - (near(e.b) ? BRIDGE_CLEAR : 0)];
  const out: number[] = [];
  for (let s = from + 16; s < to - 20; s += 6) {
    if ((Math.floor(s / 36) + e.id) % 3 || s < lo || s + 6 > hi) continue;
    const p = city.at(e, s + 3);
    if (p.half > e.half - 0.1 && p.y - city.terrain(p.x, p.z) < 1.5) out.push(s);
  }
  return out;
}

/** 植物的樹冠：半徑與頂端高度（大小為 1 時），要和 CityKit 的模型一致 */
export const CROWNS = { far: { r: 2.4, top: 5.4 }, tree: { r: 2.1, top: 5.9 }, palm: { r: 2.4, top: 9 }, bamboo: { r: 3, top: 9 } } as const;

/** 樹冠會伸進車道，或從橋面、匝道穿出來 */
export function hitsRoad(city: City, x: number, y: number, z: number, crown: { r: number; top: number }, size: number): boolean {
  const list = city.around(x, z);
  for (let q = 0; q < list.length; q += 2) {
    const e = city.edges[list[q]];
    if (e.tunnel) continue;
    const { p } = e;
    const k = list[q + 1] * 3;
    const [dx, dz] = [p[k + 3] - p[k], p[k + 4] - p[k + 1]];
    const t = clamp(((x - p[k]) * dx + (z - p[k + 1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    if (Math.hypot(x - p[k] - dx * t, z - p[k + 1] - dz * t) > e.w[k / 3] + (e.w[k / 3 + 1] - e.w[k / 3]) * t + crown.r * size + 0.3) continue;
    // 高架橋下可以種樹，只要樹頂碰不到橋底
    if (e.bridge && y + crown.top * size < p[k + 2] + (p[k + 5] - p[k + 2]) * t - 1.2) continue;
    return true;
  }
  return false;
}

/** 每個方向的車道數（單行道就是全部） */
export const lanesOf = (e: Edge) => e.lanes;

function markings(city: City, e: Edge, off: Float32Array, m: MeshBuilder): void {
  if (e.half < 3 || e.cls === 6) return;
  const [ca, cb] = [clearance(city, e, e.a), clearance(city, e, e.b)];
  const from = ca;
  const to = e.length - cb;
  if (to - from < 4) return;
  const y = LIFT;
  const lay = layer(e, off);
  const at = (s: number, d: number) => lay(s, d, y);
  // 匝道分岔、匯入：兩條路的路面重疊，標線只留等級高的那一條，不會交叉成一團
  const busy = e.bridge || e.cls <= 2 || e.cls === 7;
  const rank = (o: Edge) => (o.cls === 7 ? 3.5 : o.cls) * 1e6 + o.id;
  const clear = (s: number, d: number) => {
    const [px, py, pz] = lay(s, d, 0);
    return !inLane(city, e, px, py, pz, (o) => rank(o) < rank(e));
  };
  const strip = (a: number, b: number, d: number, w: number, c: readonly [number, number, number]) => {
    // 遇到折點要跟著轉
    const cuts = [a, ...Array.from(e.s).filter((s) => s > a + 0.05 && s < b - 0.05), b];
    if (busy) for (let k = cuts.length - 2; k >= 0; k--) {
      const n = Math.floor((cuts[k + 1] - cuts[k]) / 5);
      const l = cuts[k + 1] - cuts[k];
      cuts.splice(k + 1, 0, ...Array.from({ length: Math.max(0, n - 1) }, (_, q) => cuts[k] + (l * (q + 1)) / n));
    }
    for (let k = 0; k < cuts.length - 1; k++) if (!busy || clear((cuts[k] + cuts[k + 1]) / 2, d)) m.quad(at(cuts[k], d + w / 2), at(cuts[k + 1], d + w / 2), at(cuts[k + 1], d - w / 2), at(cuts[k], d - w / 2), c);
  };
  const dashes = (d: number, c: readonly [number, number, number]) => {
    for (let s = from + 1; s + 4 < to; s += 10) strip(s, s + 4, d, 0.12, c);
  };
  const lanes = lanesOf(e);
  if (e.oneway) {
    const w = (e.half - 0.5 - e.left) / lanes;
    for (let k = 1; k < lanes; k++) dashes(e.left + k * w, WHITE);
  } else {
    if (e.cls <= 4) for (const d of [-0.11, 0.11]) strip(from, to, d, 0.1, YELLOW);
    else if (e.half >= 3.2) dashes(0, YELLOW);
    const w = (e.half - 0.4) / lanes;
    for (const k of [-1, 1]) for (let q = 1; q < lanes; q++) dashes(k * q * w, WHITE);
  }
  if (e.cls <= 4 || e.cls === 7) for (const k of [-1, 1]) strip(from, to, k < 0 && e.oneway ? e.left - 0.15 : k * (e.half - 0.35), 0.13, WHITE);
  // 號誌路口：斑馬線、停止線、機車待轉／停等區
  for (const [node, end] of [[e.a, false], [e.b, true]] as const) {
    if (!city.signals.has(node) || city.links[node].length < 3 || e.bridge || to - from < 24 || e.half < 3) continue;
    const s = (d: number) => (end ? to - d : from + d);
    const across = (d0: number, d1: number, a: number, b: number, c: readonly [number, number, number]) => {
      const [p, q] = end ? [s(d1), s(d0)] : [s(d0), s(d1)];
      m.quad(at(p, b), at(q, b), at(q, a), at(p, a), c);
    };
    for (let d = -e.half + 0.5; d < e.half - 0.6; d += 0.9) across(0.3, 3, d, d + 0.45, WHITE);
    // 往路口開的那一半：單行道只有終點端，雙向是右側
    if (e.oneway && !end) continue;
    const [a, b] = e.oneway ? [e.left - 0.1, e.half - 0.4] : end ? [0.25, e.half - 0.4] : [-e.half + 0.4, -0.25];
    across(4, 4.35, a, b, WHITE);
    if (e.cls <= 4 && e.half > 4) {
      // 機車停等區：紅底白框
      across(4.35, 8.2, a + 0.1, b - 0.1, RED);
      across(8.2, 8.4, a, b, WHITE);
    }
  }
  // 路邊停車格：較寬的市區幹道
  for (const s of parkingSlots(city, e))
    for (const k of [-1, 1]) {
      const d = k * (e.half - 0.45);
      const inner = d - k * 1.9;
      strip(s, s + 0.1, (d + inner) / 2, 1.9, WHITE);
      strip(s, s + 6, inner, 0.1, WHITE);
    }
}

/** 一支號誌桿：哪個路口、哪個方向 */
export interface Post {
  junction: Junction;
  approach: Approach;
  leg: Leg;
}

/** 號誌桿：立在行進方向右側的停止線旁，燈面朝向來車。位置與 worker 產生的 spots.signal 一一對應 */
export function signalPosts(city: City, edges: readonly Edge[]): { spots: Spots; posts: Post[] } {
  const out: number[] = [];
  const posts: Post[] = [];
  for (const e of edges)
    for (const forward of [true, false]) {
      const hit = city.approach(e, forward);
      if (!hit || hit.approach.group < 0 || e.bridge || e.cls > 5 || e.length < 20) continue;
      const c = clearance(city, e, hit.approach.node);
      const p = city.at(e, forward ? e.length - c + 1 : c - 1);
      const k = forward ? 1 : -1;
      out.push(p.x - p.dz * k * (p.half + 0.5), p.y, p.z + p.dx * k * (p.half + 0.5), Math.atan2(-p.dx * k, -p.dz * k), 1);
      posts.push({ ...hit, leg: hit.junction.legs.find((g) => g.edge === e && g.node === hit.approach.node)! });
    }
  return { spots: new Float32Array(out), posts };
}

// ── 建築 ─────────────────────────────────────

export interface Shape {
  kind: number;
  levels: number;
  ring: [number, number][];
  base: number;
  top: number;
  color: [number, number, number];
  r: () => number;
}

export function shapeOf(city: City, b: number[], x0: number, z0: number): Shape | null {
  const ring: [number, number][] = [];
  for (let k = 2; k < b.length; k += 2) ring.push([x0 + b[k] / 10, z0 + b[k + 1] / 10]);
  if (ring.some(([x, z]) => inPad(city.pads, x, z, 1.5))) return null;
  const [cx, cz] = ring.reduce((a, p) => [a[0] + p[0] / ring.length, a[1] + p[1] / ring.length], [0, 0]);
  if (inPad(city.pads, cx, cz, 3)) return null;
  let lo = Infinity;
  let hi = -Infinity;
  // 沿牆每 2.5 m 看一次：路寬是估的，輪廓伸進路面的建築不蓋，車子才不會撞到路中間的牆
  for (let k = 0; k < ring.length; k++) {
    const [a, c] = [ring[k], ring[(k + 1) % ring.length]];
    const n = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 2.5));
    for (let q = 0; q < n; q++) {
      const [x, z] = [a[0] + ((c[0] - a[0]) * q) / n, a[1] + ((c[1] - a[1]) * q) / n];
      const g = city.ground(x, z);
      if (g.road < -0.3) return null;
      lo = Math.min(lo, g.y);
      hi = Math.max(hi, g.y);
    }
  }
  if (replaced(city.info.id, cx, cz)) return null;
  const over = city.nearest(cx, cz, null, 20, (e) => e.bridge);
  if (over && over.distance < over.half + 2) return null;
  const r = rng(Math.round(cx * 13 + cz * 7));
  const kind = b[0];
  const pal = WALLS[kind];
  const color = rgb(pal[Math.floor(r() * pal.length)]);
  const tone = 0.92 + r() * 0.14;
  return { kind, levels: b[1], ring, base: lo - 0.6, top: Math.min(hi, lo + 3) + b[1] * FLOOR[kind], color: color.map((v) => Math.min(255, v * tone)) as Shape['color'], r };
}

/** 外牆（窗戶由 shader 依開間與樓層畫）、屋頂 */
function building(city: City, b: number[], x0: number, z0: number, m: MeshBuilder): void {
  const s = shapeOf(city, b, x0, z0);
  // 斜屋頂是外接矩形再加屋簷：會伸到比屋頂高不了多少的路上時改成平屋頂（山坡上的房子）
  if (s) raise(s, m, (x, z) => city.ground(x, z).road < -0.1 && city.ground(x, z).y > s.top - 5);
}

/** 由輪廓蓋出外牆與屋頂（國道兩旁的建築也用） */
export function raise(s: Shape, m: MeshBuilder, onRoad?: (x: number, z: number) => boolean): void {
  const { ring, kind, levels, base, top, color } = s;
  const seed = Math.floor(s.r() * 97) + 0.5;
  const n = ring.length;
  const bay = kind === K.Tin || kind === K.Shed ? 6 : kind === K.Office ? 3.6 : 3.4;
  const low = levels - (top - base) / FLOOR[kind];
  // 多邊形方向：面積為正（x 向東、z 向南）時，外側在行進方向左邊
  let area = 0;
  for (let i = 0; i < n; i++) area += ring[i][0] * ring[(i + 1) % n][1] - ring[(i + 1) % n][0] * ring[i][1];
  const pts = area > 0 ? ring : [...ring].reverse();
  const parapet = kind === K.Tin || kind === K.Shed || kind === K.Temple ? 0 : 0.7;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const c = pts[(i + 1) % n];
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (len < 0.2) continue;
    const u = Math.max(1, Math.round(len / bay));
    const k = len < 1.6 ? K.Shed : kind; // 短牆不開窗
    const up = levels + parapet / FLOOR[kind];
    m.quad([a[0], top + parapet, a[1]], [c[0], top + parapet, c[1]], [c[0], base, c[1]], [a[0], base, a[1]], color, [[0, up, k, seed], [u, up, k, seed], [u, low, k, seed], [0, low, k, seed]]);
  }
  const contour = pts.map(([x, z]) => new Vector2(x, z));
  const roof: [number, number, number] = kind === K.Tin || kind === K.Shed ? rgb(SHEETS[Math.floor(s.r() * SHEETS.length)]) : kind === K.Temple ? [176, 92, 38] : [150, 147, 140];
  // L 形等不規則的廠房用平屋頂：斜屋頂是外接矩形，會伸到路上
  const f = frame(pts);
  const eaves = () => {
    if (!onRoad) return false;
    const n = Math.ceil(f.hl / 2);
    for (let q = -n; q <= n; q++)
      for (const k of [-1, 1]) {
        const [u, v] = [(q / n) * (f.hl + 0.4), k * (f.hw + 0.4)];
        if (onRoad(f.x + f.dx * u - f.dz * v, f.z + f.dz * u + f.dx * v)) return true;
      }
    return false;
  };
  if ((kind === K.Temple || kind === K.Tin) && n >= 4 && Math.abs(area) / 2 > 0.9 * 4 * f.hl * f.hw && !eaves()) return gable(m, pts, top, roof, kind === K.Temple ? 0.55 : 0.22, seed);
  const k = m.size;
  for (const [x, z] of pts) m.vertex(x, top, z, 0, 1, 0, roof, [0, 0, -1, seed]);
  for (const [a, c, d] of ShapeUtils.triangulateShape(contour, [])) {
    // 朝上：在 x–z 平面要是逆時針（z 向下），依面積正負決定順序
    const o = (pts[c][0] - pts[a][0]) * (pts[d][1] - pts[a][1]) - (pts[d][0] - pts[a][0]) * (pts[c][1] - pts[a][1]);
    if (o > 0) m.i.push(k + a, k + d, k + c);
    else m.i.push(k + a, k + c, k + d);
  }
}

/** 主軸方向的外接矩形 */
export function frame(ring: [number, number][]): { x: number; z: number; dx: number; dz: number; hl: number; hw: number } {
  let best = { x: 0, z: 0, dx: 1, dz: 0, hl: 0, hw: 0 };
  let area = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1) continue;
    const [dx, dz] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, z] of ring) {
      const u = x * dx + z * dz;
      const v = -x * dz + z * dx;
      [u0, u1, v0, v1] = [Math.min(u0, u), Math.max(u1, u), Math.min(v0, v), Math.max(v1, v)];
    }
    if ((u1 - u0) * (v1 - v0) >= area) continue;
    area = (u1 - u0) * (v1 - v0);
    const [u, v] = [(u0 + u1) / 2, (v0 + v1) / 2];
    const long = u1 - u0 >= v1 - v0;
    best = { x: u * dx - v * dz, z: u * dz + v * dx, dx: long ? dx : -dz, dz: long ? dz : dx, hl: Math.max(u1 - u0, v1 - v0) / 2, hw: Math.min(u1 - u0, v1 - v0) / 2 };
  }
  return best;
}

/** 人字形屋頂：廠房鐵皮、廟的燕尾簷 */
function gable(m: MeshBuilder, ring: [number, number][], top: number, color: [number, number, number], pitch: number, seed: number): void {
  const f = frame(ring);
  const [hl, hw] = [f.hl + 0.4, f.hw + 0.4];
  const rise = Math.min(6, hw * pitch);
  const at = (u: number, v: number, y: number) => [f.x + f.dx * u * hl - f.dz * v * hw, top + y, f.z + f.dz * u * hl + f.dx * v * hw];
  const e = [0, 0, -1, seed];
  const x4 = [e, e, e, e];
  m.quad(at(-1, 0, rise), at(-1, 1, -0.1), at(1, 1, -0.1), at(1, 0, rise), color, x4);
  m.quad(at(1, 0, rise), at(1, -1, -0.1), at(-1, -1, -0.1), at(-1, 0, rise), color, x4);
  const side: [number, number, number] = [color[0] * 0.8, color[1] * 0.8, color[2] * 0.8];
  m.quad(at(1, 0, rise), at(1, 1, -0.1), at(1, 0, -0.1), at(1, -1, -0.1), side, x4);
  m.quad(at(-1, 0, rise), at(-1, -1, -0.1), at(-1, 0, -0.1), at(-1, 1, -0.1), side, x4);
}

// ── 細節 ─────────────────────────────────────

/** 招牌貼圖的格數（HomeModel／CityStream 的 signAtlas 相同）；最後 4 格是便利商店、檳榔攤 */
export const SIGNS = { cols: 8, rows: 4, count: 28, store: 28, betel: 30 };

export function detailMeshes(city: City, edges: Edge[], tile: TileInput): TileMeshes {
  const T = city.info.tile;
  const [x0, z0] = [city.info.bounds[0] + tile.i * T, city.info.bounds[1] + tile.j * T];
  const cls = classes(tile.data.c, T / city.info.classCell);
  const m = new MeshBuilder();
  const signs = new MeshBuilder('uv');
  const scooters: number[] = [];
  const stores = tile.data.m.map(([k, x, z]) => ({ k, x: x0 + x / 10, z: z0 + z / 10 }));
  for (const b of tile.data.b) {
    const s = shapeOf(city, b, x0, z0);
    if (s) decorate(city, s, m, signs, scooters, stores);
  }
  const street = furniture(city, edges);
  return { detail: m.build(), signs: signs.build(), wires: street.wires, spots: { pole: street.poles, lamp: street.lamps, scooter: new Float32Array([...scooters, ...street.scooters]), car: street.cars, ...trees(city, x0, z0, cls, true) } };
}

function decorate(city: City, s: Shape, m: MeshBuilder, signs: MeshBuilder, scooters: number[], stores: { k: number; x: number; z: number }[]): void {
  const { r, ring, kind, top, levels } = s;
  const f = frame(ring);
  if (kind === K.House || kind === K.Shop || kind === K.Tower) {
    const q = r();
    // 頂樓加蓋鐵皮
    if (kind === K.House && levels >= 2 && q < 0.45 && f.hl > 3 && f.hw > 2.4) {
      const c = rgb(SHEETS[Math.floor(r() * SHEETS.length)]);
      const [hl, hw] = [f.hl * (0.45 + r() * 0.4), f.hw * 0.86];
      const u = (f.hl - hl) * (r() < 0.5 ? -0.85 : 0.85);
      m.box(f.x + f.dx * u, f.z + f.dz * u, f.dx, f.dz, hl - 0.3, hw - 0.3, top, top + 2.5, [196, 198, 194]);
      m.box(f.x + f.dx * u, f.z + f.dz * u, f.dx, f.dz, hl, hw, top + 2.5, top + 2.75, c, true);
    }
    // 不鏽鋼水塔
    if (r() < 0.75) {
      const n = kind === K.Tower ? 3 : 1;
      for (let k = 0; k < n; k++) tank(m, f.x + f.dx * (f.hl - 1.6 - k * 2) * 0.8, f.z + f.dz * (f.hl - 1.6 - k * 2) * 0.8, top + (kind === K.Tower ? 0 : 0.6), r() < 0.7 ? [206, 210, 212] : [70, 110, 160]);
    }
    if (kind === K.Tower && f.hw > 4) m.box(f.x, f.z, f.dx, f.dz, Math.min(4, f.hl * 0.4), Math.min(3, f.hw * 0.5), top, top + 4.5, s.color);
  }
  if (kind === K.Office && f.hw > 6) for (let k = 0; k < 3; k++) m.box(f.x + f.dx * (k - 1) * f.hl * 0.5, f.z + f.dz * (k - 1) * f.hl * 0.5, f.dx, f.dz, 2.2, 1.5, top, top + 2.2, [182, 186, 188]);

  if (kind !== K.House && kind !== K.Shop && kind !== K.Tower) return;
  // 面向街道的那面牆：招牌、冷氣、門口的機車
  let area = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) area += ring[i][0] * ring[(i + 1) % n][1] - ring[(i + 1) % n][0] * ring[i][1];
  const pts = area > 0 ? ring : [...ring].reverse();
  for (let i = 0; i < n; i++) {
    const [a, c] = [pts[i], pts[(i + 1) % n]];
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (len < 3) continue;
    const [dx, dz] = [(c[0] - a[0]) / len, (c[1] - a[1]) / len];
    // 外側（見 building 的方向）
    const [ox, oz] = [dz, -dx];
    const [mx, mz] = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
    const road = city.nearest(mx + ox * 3, mz + oz * 3, null, 14, (e) => !e.bridge && !e.tunnel && e.cls >= 2 && e.cls <= 6);
    const front = road && (road.x - mx) * ox + (road.z - mz) * oz > 0.5;
    const floor = FLOOR[kind];
    const y1 = top - (levels - 1) * floor;
    if (!front || !road) {
      // 後面與側面的冷氣室外機
      for (let k = 1; k < levels && k < 9; k++) if (r() < 0.35) m.box(a[0] + dx * len * r() * 0.9 + ox * 0.3, a[1] + dz * len * r() * 0.9 + oz * 0.3, dx, dz, 0.42, 0.18, y1 + (k - 1) * floor + 0.5, y1 + (k - 1) * floor + 1.15, [214, 214, 208], true);
      continue;
    }
    const gap = road.distance - road.half;
    const busy = road.edge.cls <= 4;
    const shop = kind === K.Shop || r() < (busy ? 0.7 : 0.12);
    const units = Math.max(1, Math.round(len / 5));
    for (let u = 0; u < units; u++) {
      const t = (u + 0.5) / units;
      const [px, pz] = [a[0] + dx * len * t, a[1] + dz * len * t];
      const store = stores.find((q) => Math.hypot(q.x - px, q.z - pz) < 9 && q.k === 1);
      const w = Math.min(4.4, (len / units) * 0.88);
      if (shop || store) {
        const cell = store ? SIGNS.store + (Math.floor(store.x) & 1) : r() < 0.06 ? SIGNS.betel : Math.floor(r() * SIGNS.count);
        sign(signs, px + ox * 0.35, pz + oz * 0.35, dx, dz, w / 2, y1 - 0.15, y1 + 0.85, cell);
        // 直立招牌：垂直牆面伸出
        if (levels >= 2 && r() < 0.5) upright(signs, a[0] + dx * (len * t + w / 2), a[1] + dz * (len * t + w / 2), ox, oz, Math.min(1.2, Math.max(0.6, gap + 0.6)), y1 + 1.2, Math.min(y1 + 4.4, top - 0.2), Math.floor(r() * SIGNS.count));
        // 騎樓的遮雨棚
        if (gap > 1.2 && r() < 0.6) m.box(px + ox * 0.7, pz + oz * 0.7, dx, dz, w / 2, 0.7, y1 - 0.42, y1 - 0.32, rgb([0xb4443a, 0x3b7f63, 0x3f6fa3, 0xd8d3c4][Math.floor(r() * 4)]), true);
      } else if (kind === K.House && levels >= 2) {
        // 鐵窗與陽台
        for (let k = 1; k < levels; k++) if (r() < 0.6) m.box(px + ox * 0.45, pz + oz * 0.45, dx, dz, w * 0.42, 0.45, y1 + (k - 1) * floor + 0.1, y1 + (k - 1) * floor + 1.05, [198, 196, 190], true);
      }
      if (gap > 1.4 && r() < 0.4) {
        const g = Math.min(1.1, gap / 2);
        const k = 1 + Math.floor(r() * 3);
        for (let q = 0; q < k; q++) {
          const [sx, sz] = [px + ox * g + dx * (q - k / 2) * 0.8, pz + oz * g + dz * (q - k / 2) * 0.8];
          // 窄的人行道不停車，行人才走得過去
          const walk = walkUnder(city, sx, sz);
          if (walk && walk.w < 2.2) continue;
          scooters.push(sx, walk ? walk.y : city.ground(sx, sz).y - 0.05, sz, Math.atan2(ox, oz) + 0.15, Math.floor(r() * 6));
        }
      }
    }
  }
}

function tank(m: MeshBuilder, x: number, z: number, y: number, c: [number, number, number]): void {
  const N = 10;
  const R = 0.62;
  for (let k = 0; k < N; k++) {
    const [a, b] = [(k / N) * Math.PI * 2, ((k + 1) / N) * Math.PI * 2];
    const p = (t: number, yy: number) => [x + Math.cos(t) * R, yy, z + Math.sin(t) * R];
    m.quad(p(a, y + 1.7), p(b, y + 1.7), p(b, y), p(a, y), c);
    m.quad(p(b, y + 1.7), p(a, y + 1.7), [x, y + 2, z], [x, y + 2, z], c);
  }
}

/** 橫招：正面朝外 */
function sign(m: MeshBuilder, x: number, z: number, dx: number, dz: number, hw: number, y0: number, y1: number, cell: number): void {
  const uv = cellUv(cell, false);
  const p = (u: number, y: number) => [x + dx * u * hw, y, z + dz * u * hw];
  // 從外面看，(dx, dz) 指向左方或右方：和牆面 quad 相同的順序
  m.quad(p(-1, y1), p(1, y1), p(1, y0), p(-1, y0), [255, 255, 255], [uv[1], uv[0], uv[3], uv[2]]);
}

/** 直招：兩面都有字 */
function upright(m: MeshBuilder, x: number, z: number, ox: number, oz: number, w: number, y0: number, y1: number, cell: number): void {
  if (y1 - y0 < 1.5) return;
  const uv = cellUv(cell, true);
  const p = (u: number, y: number) => [x + ox * (0.1 + u * w), y, z + oz * (0.1 + u * w)];
  m.quad(p(0, y1), p(1, y1), p(1, y0), p(0, y0), [255, 255, 255], [uv[1], uv[0], uv[3], uv[2]]);
  m.quad(p(1, y1), p(0, y1), p(0, y0), p(1, y0), [255, 255, 255], [uv[1], uv[0], uv[3], uv[2]]);
}

/** 貼圖格的四個角（左上、右上、右下、左下）。橫招在上半張、直招在下半張 */
function cellUv(cell: number, upright_: boolean): [number, number][] {
  const c = cell % SIGNS.cols;
  const r = Math.floor(cell / SIGNS.cols);
  const [w, h] = [1 / SIGNS.cols, 0.5 / SIGNS.rows];
  const [u, v] = [c * w, 1 - (upright_ ? 0.5 : 0) - r * h];
  const e = 0.004;
  return [[u + e, v - e], [u + w - e, v - e], [u + w - e, v - h + e], [u + e, v - h + e]];
}

/** 電線桿與電線（巷道一側）、路燈（幹道兩側）、路邊停的車 */
/** 路燈的位置（「新竹 2087」算光照用） */
/** 有人行道的地方，桿子立在緣石旁邊的設施帶（離路緣幾公尺），把路讓給行人 */
const post = (city: City, e: Edge, k: number, s: number): number | null => (walkAt(city, e, k, s) ? 0.36 : null);

export const streetLamps = (city: City, edges: Edge[]): { lamps: Spots; poles: Spots } => furniture(city, edges);

function furniture(city: City, edges: Edge[]): { poles: Spots; lamps: Spots; wires: Float32Array; scooters: number[]; cars: Spots } {
  const poles: number[] = [];
  const lamps: number[] = [];
  const wires: number[] = [];
  const cars: number[] = [];
  /** 這一側是彎道內側 */
  const inner = (e: Edge, s: number, side: number) => {
    const [a, b] = [city.at(e, Math.max(0, s - 7)), city.at(e, Math.min(e.length, s + 7))];
    return (a.dx * b.dz - a.dz * b.dx) * side > 0.12;
  };
  for (const e of edges) {
    if (e.bridge || e.tunnel || e.cls <= 1) continue;
    const r = rng(e.id * 31 + 7);
    const [ca, cb] = [clearance(city, e, e.a), clearance(city, e, e.b)];
    const put = (s: number, side: number, out: number) => {
      const p = city.at(e, s);
      const d = side * (p.half + out);
      const [x, z] = [p.x - p.dz * d, p.z + p.dx * d];
      return { x, z, p, clear: city.ground(x, z).road > out - 0.25 && !inPad(city.pads, x, z, 0) && !hitsRoad(city, x, p.y, z, { r: out - 0.5, top: 9.8 }, 1) };
    };
    if (e.cls >= 4 && e.cls <= 6 && e.length > 25) {
      const side = r() < 0.5 ? 1 : -1;
      const count = Math.max(1, Math.round((e.length - ca - cb) / 38));
      let last: number[] | null = null;
      for (let k = 0; k <= count; k++) {
        // 避開彎道內側與路口轉角：桿子會擋在車子前面
        const s0 = ca + 4 + (Math.max(0, e.length - ca - cb - 8) * k) / count;
        const q = [0, 5, -5, 10, -10].map((d) => s0 + d).filter((s) => s >= ca && s <= e.length - cb && !inner(e, s, side)).map((s) => put(s, side, post(city, e, side, s) ?? 0.85)).find((v) => v.clear);
        if (!q) {
          last = null;
          continue;
        }
        const y = q.p.y;
        const a = Math.atan2(q.p.dx, q.p.dz);
        poles.push(q.x, y - 0.3, q.z, a, 1);
        // 電線不可以穿過橋面
        const under = !!last && [0.25, 0.5, 0.75].some((t) => hitsRoad(city, q.x + (last![3] - q.x) * t, y, q.z + (last![5] - q.z) * t, { r: 1, top: 9.8 }, 1) && !!city.nearest(q.x + (last![3] - q.x) * t, q.z + (last![5] - q.z) * t, null, 14, (o) => o.bridge));
        for (const [w, h] of [[-0.9, 9.4], [0, 9.6], [0.9, 9.4], [0, 7.4]]) {
          const c = [q.x - q.p.dz * w, y + h, q.z + q.p.dx * w];
          if (last && !under) {
            // 中間下垂
            const o = last;
            const idx = [[-0.9, 9.4], [0, 9.6], [0.9, 9.4], [0, 7.4]].findIndex(([a1, b1]) => a1 === w && b1 === h) * 3;
            const p0 = [o[idx], o[idx + 1], o[idx + 2]];
            const mid = [(p0[0] + c[0]) / 2, (p0[1] + c[1]) / 2 - 0.7, (p0[2] + c[2]) / 2];
            wires.push(...p0, ...mid, ...mid, ...c);
          }
        }
        last = [[-0.9, 9.4], [0, 9.6], [0.9, 9.4], [0, 7.4]].flatMap(([w, h]) => [q.x - q.p.dz * w, y + h, q.z + q.p.dx * w]);
      }
    } else if (e.cls <= 3 && e.length > 20) {
      for (let s = ca + 12; s < e.length - cb - 5; s += 34)
        for (const side of e.oneway ? [1] : [-1, 1]) {
          const q = put(s, side, post(city, e, side, s) ?? 0.6);
          if (q.clear) lamps.push(q.x, q.p.y - 0.2, q.z, Math.atan2(q.p.dz * side, -q.p.dx * side), 1);
        }
    }
    // 停車格裡的車（和 markings 的格子相同）
    for (const s of parkingSlots(city, e))
      for (const side of [-1, 1]) {
        if (r() < 0.45) continue;
        const p = city.at(e, s + 3);
        const d = side * (p.half - 1.4);
        cars.push(p.x - p.dz * d, p.y, p.z + p.dx * d, Math.atan2(p.dx * side, p.dz * side), Math.floor(r() * 60));
      }
  }
  return { poles: new Float32Array(poles), lamps: new Float32Array(lamps), wires: new Float32Array(wires), scooters: [], cars: new Float32Array(cars) };
}

/** 一格裡的樹（遠處與近處各一批），掃描用 */
export function plants(city: City, tile: TileInput): { crown: { r: number; top: number }; at: Spots }[] {
  const T = city.info.tile;
  const [x0, z0] = [city.info.bounds[0] + tile.i * T, city.info.bounds[1] + tile.j * T];
  const cls = classes(tile.data.c, T / city.info.classCell);
  return [false, true].flatMap((detail) =>
    Object.entries(trees(city, x0, z0, cls, detail)).map(([k, at]) => ({ crown: CROWNS[k === 'tree' && !detail ? 'far' : (k as 'tree' | 'palm' | 'bamboo')], at })));
}

/** 樹：依土地使用的密度；近處（detail）再補上比較密的一批 */
function trees(city: City, x0: number, z0: number, cls: Uint8Array, detail: boolean): Partial<Record<SpotKind, Spots>> {
  const T = city.info.tile;
  const n = T / city.info.classCell;
  const out: Record<'tree' | 'palm' | 'bamboo', number[]> = { tree: [], palm: [], bamboo: [] };
  const r = rng(Math.round(x0 * 3 + z0 * 5) + (detail ? 77 : 0));
  // 每平方公尺的棵數
  const density = (c: number) => (c === C.Forest ? (detail ? 0.012 : 0.0035) : detail ? (c === C.Orchard ? 0.014 : c === C.Park ? 0.004 : c === C.Scrub ? 0.003 : c === C.Grass ? 0.0016 : c === C.Cemetery ? 0.001 : c === C.Town ? 0.0005 : 0) : 0);
  const tries = Math.round(T * T * (detail ? 0.014 : 0.0035));
  const max = detail ? 0.014 : 0.0035;
  const hills = city.edges.some((e) => e.tunnel);
  for (let k = 0; k < tries; k++) {
    const [u, v, q, size, turn] = [r() * T, r() * T, r(), r(), r() * 6.283];
    const c = cls[Math.floor(v / city.info.classCell) * n + Math.floor(u / city.info.classCell)];
    if (q * max > density(c)) continue;
    const [x, z] = [x0 + u, z0 + v];
    const g = city.ground(x, z);
    if (g.road < 3 || inPad(city.pads, x, z, 2)) continue;
    // 洞口附近的地面拿掉了，樹會懸在路上
    if (hills) {
      const q = city.nearest(x, z, null, 14, (e) => e.tunnel);
      if (q && q.distance < q.half + 4 && g.y - q.y < 16) continue;
    }
    // 建築佔到的地方：只檢查街區
    const w = noise2(x * 0.012, z * 0.012);
    const kind = c === C.Orchard ? 'tree' : c === C.Forest && w > 0.62 ? 'bamboo' : (c === C.Grass || c === C.Scrub) && w > 0.6 ? 'palm' : 'tree';
    const scale = (c === C.Orchard ? 0.5 : c === C.Town ? 0.6 : 0.75) + size * 0.6 + (detail ? 0 : 0.35);
    if (hitsRoad(city, x, g.y - 0.15, z, CROWNS[kind === 'tree' && !detail ? 'far' : kind], scale)) continue;
    out[kind].push(x, g.y - 0.15, z, turn, scale);
  }
  return { tree: new Float32Array(out.tree), palm: new Float32Array(out.palm), bamboo: new Float32Array(out.bamboo) };
}

/** 碰撞用的三角網格：依 125 m 的格子切開，車子附近的才建立 */
export interface Chunk {
  /** 'x,z' 格子編號 */
  key: string;
  /** ground：輪子壓得到的面；wall：外牆與護欄 */
  kind: 'ground' | 'wall';
  verts: Float32Array;
  idx: Uint32Array;
}
export const CHUNK = 125;

export function chunksOf(kind: Chunk['kind'], meshes: (Mesh | undefined)[]): Chunk[] {
  const cells = new Map<string, { v: number[]; i: number[]; seen: Map<number, number> }>();
  meshes.forEach((m, q) => {
    if (!m) return;
    const p = m.position;
    for (let t = 0; t < m.index.length; t += 3) {
      const tri = [m.index[t], m.index[t + 1], m.index[t + 2]];
      const cx = Math.floor((p[tri[0] * 3] + p[tri[1] * 3] + p[tri[2] * 3]) / 3 / CHUNK);
      const cz = Math.floor((p[tri[0] * 3 + 2] + p[tri[1] * 3 + 2] + p[tri[2] * 3 + 2]) / 3 / CHUNK);
      const key = `${cx},${cz}`;
      let c = cells.get(key);
      if (!c) cells.set(key, (c = { v: [], i: [], seen: new Map() }));
      for (const k of tri) {
        const id = k * 4 + q;
        let n = c.seen.get(id);
        if (n === undefined) {
          c.seen.set(id, (n = c.v.length / 3));
          c.v.push(p[k * 3], p[k * 3 + 1], p[k * 3 + 2]);
        }
        c.i.push(n);
      }
    }
  });
  return [...cells].map(([key, c]) => ({ key, kind, verts: new Float32Array(c.v), idx: new Uint32Array(c.i) }));
}

/** 一格的網格與碰撞；worker 與主執行緒（起點附近要立刻有地面）共用 */
export function buildTile(city: City, i: number, j: number, data: CityTileData, edges: Edge[], part: 'base' | 'detail'): { meshes: TileMeshes; chunks: Chunk[] } {
  const tile = { i, j, data };
  if (part === 'detail') return { meshes: detailMeshes(city, edges, tile), chunks: [] };
  const meshes = baseMeshes(city, edges, tile);
  return { meshes, chunks: [...chunksOf('ground', [meshes.ground, meshes.road, meshes.walk]), ...chunksOf('wall', [meshes.walls, meshes.rails])] };
}
