/**
 * 全島地圖的 1 km 區塊（純計算）。區塊代號是 TWD97 TM2 座標的公里數（東, 北），例如武嶺在 278,2670。
 * 檔案每 10 km × 10 km 一包：開頭 100 個 uint32 是各區塊結束的位置，之後是各自用 deflate 壓縮的內容，可以只解開需要的。
 * 地形、道路、建築、植被各有自己的包。產生工具在 tools/world/。
 */
import { inflate } from './network';

export const CHUNK = 1000;
export const PACK = 10;
/** 高度的單位：1/8 m；0 表示沒有資料（海） */
const UNIT = 8;
const LIFT = 800;

export const packOf = (i: number, j: number): string => `${Math.floor(i / PACK)}_${Math.floor(j / PACK)}`;
const slot = (i: number, j: number) => (((j % PACK) + PACK) % PACK) * PACK + (((i % PACK) + PACK) % PACK);

/** 一包裡某個區塊壓縮後的內容；沒有這個區塊時為 null */
export function sliceOf(pack: ArrayBuffer, i: number, j: number): Uint8Array | null {
  const k = slot(i, j);
  const ends = new Uint32Array(pack, 0, PACK * PACK);
  const from = k ? ends[k - 1] : PACK * PACK * 4;
  return ends[k] > from ? new Uint8Array(pack, from, ends[k] - from) : null;
}
export function joinPack(parts: Map<number, Uint8Array>): Uint8Array {
  const ends = new Uint32Array(PACK * PACK);
  let at = PACK * PACK * 4;
  for (let k = 0; k < ends.length; k++) ends[k] = at += parts.get(k)?.byteLength ?? 0;
  const out = new Uint8Array(at);
  out.set(new Uint8Array(ends.buffer));
  for (const [k, v] of parts) out.set(v, k ? ends[k - 1] : PACK * PACK * 4);
  return out;
}
export { slot as slotOf };

/** 一塊地形：n × n 個海拔（公尺），由南到北、由西到東；相鄰兩塊共用邊界上的點。海面是 NaN */
export interface Grid {
  n: number;
  cell: number;
  h: Float32Array;
}

/** 格點數（1 byte）之後是每一點和預測值（左＋下－左下）的差，低位元組、高位元組分開放比較好壓 */
export function encodeGrid(n: number, h: ArrayLike<number>): Uint8Array {
  const v = Int32Array.from(h, (x) => (Number.isFinite(x) ? Math.max(1, Math.round(x * UNIT) + LIFT) : 0));
  const out = new Uint8Array(1 + n * n * 2);
  out[0] = n;
  for (let k = 0; k < n * n; k++) {
    const d = (v[k] - guess(v, n, k)) & 0xffff;
    // 折疊正負號，小的差值高位元組才會都是 0
    const z = d & 0x8000 ? ((~d & 0x7fff) << 1) | 1 : d << 1;
    out[1 + k] = z & 255;
    out[1 + n * n + k] = (z >> 8) & 255;
  }
  return out;
}
export function decodeGrid(raw: Uint8Array): Grid {
  const n = raw[0];
  const v = new Int32Array(n * n);
  const h = new Float32Array(n * n);
  for (let k = 0; k < n * n; k++) {
    const z = raw[1 + k] | (raw[1 + n * n + k] << 8);
    const d = z & 1 ? -(z >> 1) - 1 : z >> 1;
    v[k] = (guess(v, n, k) + d) & 0xffff;
    h[k] = v[k] ? (v[k] - LIFT) / UNIT : NaN;
  }
  return { n, cell: CHUNK / (n - 1), h };
}
function guess(v: Int32Array, n: number, k: number): number {
  const i = k % n;
  if (k < n) return i ? v[k - 1] : 0;
  return i ? v[k - 1] + v[k - n] - v[k - n - 1] : v[k - n];
}

export async function readGrid(pack: ArrayBuffer, i: number, j: number): Promise<Grid | null> {
  const s = sliceOf(pack, i, j);
  return s && decodeGrid(new Uint8Array(await inflate(s)));
}

/** 一塊裡面的高度，雙線性；u、v 是離西南角的公尺數。海面算 0 */
export function heightIn(g: Grid, u: number, v: number): number {
  const x = Math.min(Math.max(u / g.cell, 0), g.n - 1.000001);
  const y = Math.min(Math.max(v / g.cell, 0), g.n - 1.000001);
  const i = Math.floor(x);
  const j = Math.floor(y);
  const at = (a: number, b: number) => g.h[(j + b) * g.n + i + a] || 0;
  const [fx, fy] = [x - i, y - j];
  return (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy;
}
