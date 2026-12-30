import { DataUtils } from 'three';
import type { Mesh } from './mesh';

/** 上傳顯示卡用的格式：法線 8 位元、顏色與 extra 半精度，頂點資料少四成。worker 也用 */
export interface Packed {
  position: Float32Array;
  normal: Int8Array;
  uv: Float32Array;
  /** 顏色（每個頂點 4 個，第 4 個沒有用到） */
  half: Uint16Array;
  extra: Uint16Array;
  index: Uint16Array | Uint32Array;
  /** 外接球 [x, y, z, 半徑] */
  ball: Float32Array;
}

const half = (v: number) => DataUtils.toHalfFloat(v > 65000 ? 65000 : v < -65000 ? -65000 : v);

export function pack(a: Mesh['arrays']): Packed {
  const n = a.vertexCount;
  const normal = new Int8Array(n * 4);
  const color = new Uint16Array(n * 4).fill(half(1));
  const extra = new Uint16Array(n * 4);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 3; c++) {
      normal[i * 4 + c] = Math.round(a.normal[i * 3 + c] * 127);
      color[i * 4 + c] = half(a.color[i * 3 + c]);
      const v = a.position[i * 3 + c];
      if (v < lo[c]) lo[c] = v;
      if (v > hi[c]) hi[c] = v;
    }
  for (let i = 0; i < n * 4; i++) extra[i] = half(a.extra[i]);
  const r = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
  return { position: a.position, normal, uv: a.uv, half: color, extra, index: n < 65536 ? new Uint16Array(a.index) : a.index, ball: new Float32Array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2, r]) };
}
