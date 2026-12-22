import { clamp } from '../../core/math';

/**
 * 國道兩旁的真實景觀：土地使用（10 m 格子）、建築方塊與路旁的完整輪廓。
 * 由 tools/build-scenery.py 從 Overture Maps（OpenStreetMap）產生，純計算，worker 與測試也用。
 */
export const enum Land { Grass, Town, Industry, Paddy, Pond, Cane, Banana, Orchard, Forest, Water, Gravel, Park, Scrub, Cemetery, Dry, Verge }
/** 沒有資料的地方 */
export const NONE = 255;

/** 簡化成長方體的建築（關卡座標） */
export interface Boxes {
  count: number;
  x: Float32Array;
  z: Float32Array;
  w: Float32Array;
  d: Float32Array;
  /** 寬那一邊的方向（弧度） */
  angle: Float32Array;
  kind: Uint8Array;
  levels: Uint8Array;
}
/** 路旁的完整輪廓：[種類, 樓層, ...]，和城市資料的格式相同，座標單位 0.1 m */
export interface Outline {
  kind: number;
  levels: number;
  ring: [number, number][];
}
export interface SceneryIndex {
  size: number;
  cell: number;
  keys: string[];
  far: { x: number; z: number; cell: number; nx: number; nz: number };
}
/** 土地使用的格子：data 每格兩個數（代號、方向），給 shader 當貼圖用 */
export interface LandGrid {
  x: number;
  z: number;
  cell: number;
  nx: number;
  nz: number;
  data: Uint8Array;
}

export class Scenery {
  constructor(
    readonly land: LandGrid,
    /** 遠景 100 m 一格 */
    readonly far: LandGrid,
    readonly boxes: Boxes,
    readonly outlines: Outline[],
  ) {}

  private static read(g: LandGrid, x: number, z: number): number {
    const i = Math.floor((x - g.x) / g.cell);
    const j = Math.floor((z - g.z) / g.cell);
    return i < 0 || j < 0 || i >= g.nx || j >= g.nz ? NONE : g.data[(j * g.nx + i) * 2];
  }

  /** (x, z) 的土地使用 */
  at(x: number, z: number): Land {
    const near = Scenery.read(this.land, x, z);
    if (near !== NONE) return near;
    const far = Scenery.read(this.far, x, z);
    return far === NONE ? Land.Water : far;
  }
}

/** 解壓縮；伺服器若已經解開（Content-Encoding）就直接用 */
async function unzip(res: Response): Promise<ArrayBuffer> {
  const raw = await res.arrayBuffer();
  const head = new Uint8Array(raw, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return raw;
  return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

const cache = new Map<string, Promise<unknown>>();
const once = <T>(key: string, make: () => Promise<T>): Promise<T> => {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key) as Promise<T>;
};

/** 讀這一段路兩側的景觀；points 與 origin 是全島區域座標。沒有資料時回傳 undefined */
export async function loadScenery(base: string, points: [number, number, number][], ox: number, oz: number): Promise<Scenery | undefined> {
  const index = await once(`${base}index`, async () => {
    const r = await fetch(`${base}index.json`);
    return r.ok && r.headers.get('content-type')?.includes('json') ? ((await r.json()) as SceneryIndex) : null;
  });
  if (!index) return undefined;
  const { size: T } = index;
  const has = new Set(index.keys);
  const want = new Set<string>();
  for (let i = 0; i < points.length; i += 40) for (const dx of [-2050, 0, 2050]) for (const dz of [-2050, 0, 2050]) want.add(`${Math.floor((points[i][0] + dx) / T)}_${Math.floor((points[i][2] + dz) / T)}`);
  const keys = [...want].filter((k) => has.has(k));
  const [far, ...tiles] = await Promise.all([
    once(`${base}far`, () => fetch(`${base}far.bin`).then(unzip)),
    ...keys.map((k) => fetch(`${base}${k}.bin`).then(async (r) => ({ at: k.split('_').map(Number) as [number, number], data: r.ok ? await unzip(r) : null }))),
  ]);
  return assemble(index, new Uint8Array(far), tiles.filter((t): t is { at: [number, number]; data: ArrayBuffer } => !!t.data), ox, oz);
}

export function assemble(index: SceneryIndex, far: Uint8Array, tiles: { at: [number, number]; data: ArrayBuffer }[], ox: number, oz: number): Scenery {
  const { size: T, cell } = index;
  const n = T / cell;
  const min = [0, 1].map((k) => Math.min(...tiles.map((t) => t.at[k])));
  const max = [0, 1].map((k) => Math.max(...tiles.map((t) => t.at[k])));
  const nx = (max[0] - min[0] + 1) * n;
  const nz = (max[1] - min[1] + 1) * n;
  const land: LandGrid = { x: min[0] * T - ox, z: min[1] * T - oz, cell, nx, nz, data: new Uint8Array(nx * nz * 2).fill(NONE) };
  const heads = tiles.map((t) => new Uint32Array(t.data, 0, 3));
  const count = heads.reduce((s, h) => s + h[0], 0);
  const boxes: Boxes = { count, x: new Float32Array(count), z: new Float32Array(count), w: new Float32Array(count), d: new Float32Array(count), angle: new Float32Array(count), kind: new Uint8Array(count), levels: new Uint8Array(count) };
  const outlines: Outline[] = [];
  let at = 0;
  tiles.forEach((t, q) => {
    const [nb, no, nv] = heads[q];
    const bytes = new Uint8Array(t.data);
    const [x0, z0] = [t.at[0] * T - ox, t.at[1] * T - oz];
    const [ci, cj] = [(t.at[0] - min[0]) * n, (t.at[1] - min[1]) * n];
    let o = 12;
    const angles = bytes.subarray(o + n * n, o + n * n + 64);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const k = ((cj + j) * nx + ci + i) * 2;
        land.data[k] = bytes[o + j * n + i];
        land.data[k + 1] = angles[Math.floor((j * 8) / n) * 8 + Math.floor((i * 8) / n)];
      }
    o += n * n + 64;
    // 資料不一定對齊 2 的倍數，複製出來再讀
    const u16 = (len: number) => {
      const a = new Uint16Array(t.data.slice(o, o + len * 2));
      o += len * 2;
      return a;
    };
    const u8 = (len: number) => bytes.subarray(o, (o += len));
    const [x, z, w, d] = [u16(nb), u16(nb), u16(nb), u16(nb)];
    const [angle, kind, levels] = [u8(nb), u8(nb), u8(nb)];
    for (let i = 0; i < nb; i++, at++) {
      boxes.x[at] = x0 + x[i] / 10;
      boxes.z[at] = z0 + z[i] / 10;
      boxes.w[at] = w[i] / 10;
      boxes.d[at] = d[i] / 10;
      boxes.angle[at] = (angle[i] / 256) * Math.PI;
      boxes.kind[at] = kind[i];
      boxes.levels[at] = levels[i];
    }
    const [ok, ol, on] = [u8(no), u8(no), u8(no)];
    const vx = new Int16Array(u16(nv).buffer);
    const vz = new Int16Array(u16(nv).buffer);
    for (let i = 0, v = 0; i < no; i++) {
      const ring: [number, number][] = [];
      for (let k = 0; k < on[i]; k++, v++) ring.push([x0 + vx[v] / 10, z0 + vz[v] / 10]);
      outlines.push({ kind: ok[i], levels: ol[i], ring });
    }
  });
  // 遠景只留這一段附近 16 km
  const f = index.far;
  const pad = 16000;
  const i0 = clamp(Math.floor((min[0] * T - pad - f.x) / f.cell), 0, f.nx - 1);
  const j0 = clamp(Math.floor((min[1] * T - pad - f.z) / f.cell), 0, f.nz - 1);
  const i1 = clamp(Math.ceil(((max[0] + 1) * T + pad - f.x) / f.cell), i0 + 1, f.nx);
  const j1 = clamp(Math.ceil(((max[1] + 1) * T + pad - f.z) / f.cell), j0 + 1, f.nz);
  const wide: LandGrid = { x: f.x + i0 * f.cell - ox, z: f.z + j0 * f.cell - oz, cell: f.cell, nx: i1 - i0, nz: j1 - j0, data: new Uint8Array((i1 - i0) * (j1 - j0) * 2) };
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) wide.data[((j - j0) * wide.nx + i - i0) * 2] = far[j * f.nx + i];
  return new Scenery(land, wide, boxes, outlines);
}

/**
 * 水田的季節（一期作二月插秧、六七月收割；二期作八月插秧、十一月收割）：
 * 每月 [灌水插秧, 秧苗到抽穗, 金黃成熟] 的田各佔多少，剩下的是收割後與休耕（綠肥、油菜花、波斯菊）。
 */
const RICE: [number, number, number][] = [
  [0.12, 0.02, 0], [0.5, 0.25, 0], [0.2, 0.75, 0], [0, 1, 0], [0, 0.85, 0.12], [0.02, 0.2, 0.55],
  [0.25, 0.1, 0.3], [0.4, 0.5, 0], [0.05, 0.92, 0], [0, 0.85, 0.12], [0, 0.2, 0.5], [0.04, 0.02, 0.1],
];
export function riceSeason(date: Date): [number, number, number] {
  // 月中是表上的值，其間內插
  const m = date.getMonth() + (date.getDate() - 15) / 30;
  const a = (Math.floor(m) + 12) % 12;
  const k = m - Math.floor(m);
  return RICE[a].map((v, i) => v + (RICE[(a + 1) % 12][i] - v) * k) as [number, number, number];
}
