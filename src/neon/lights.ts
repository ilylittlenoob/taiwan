import { clamp } from '../core/math';
import type { Lamp } from './kit';
import type { V3 } from './mesh';

/**
 * 幾百盞招牌與燈管的光：
 * 1. 分區清單（clustered）：把街道切成 4 m 的格子，每格記下照得最亮的幾盞，像素只算自己那一格的燈。
 * 2. 光的體積：4 × 3 × 4 m 一格的平均亮度，當作牆面之間反彈的光、霧的顏色；中、低畫質只用它。
 * 純計算，貼圖由 materials.ts 建立。
 */
export const GRID = { x: -190, z: -110, cell: 4, nx: 120, nz: 56, ny: 3, per: 12 } as const;
/** 分層的高度：地面、招牌、樓上 */
export const LAYERS_Y = [3.6, 9] as const;
/** 光源與格子清單放在同一張貼圖（省一個貼圖欄位）：前 LAMP_ROWS 列是光源 */
export const TEX = { w: 1024, lampRows: 8 } as const;
/** 光照範圍：主街是固定的一塊；全市版跟著車子移動。地面是斜的平面 y + gx·(x − x0) + gz·(z − z0) */
export interface Area {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  gx: number;
  gz: number;
}
export const VOLUME = { x: -190, y: -1, z: -110, cx: 4, cy: 3, cz: 4, nx: 120, ny: 14, nz: 56 } as const;

export const STREET: Area = { x: GRID.x, y: 0, z: GRID.z, nx: GRID.nx, nz: GRID.nz, gx: 0, gz: 0 };

export interface LightData {
  area: Area;
  tex: Float32Array;
  height: number;
  volume: Float32Array;
  /** 每格平均、最多幾盞 */
  mean: number;
  peak: number;
}

/** 點到線段最近的地方 */
const nearest = (l: Lamp, x: number, y: number, z: number): [number, number, number] => {
  const [dx, dy, dz] = [l.b[0] - l.a[0], l.b[1] - l.a[1], l.b[2] - l.a[2]];
  const t = clamp(((x - l.a[0]) * dx + (y - l.a[1]) * dy + (z - l.a[2]) * dz) / (dx * dx + dy * dy + dz * dz || 1), 0, 1);
  return [l.a[0] + dx * t, l.a[1] + dy * t, l.a[2] + dz * t];
};
/** (x, y, z) 收到的亮度；和 shader 同一條公式 */
export function received(l: Lamp, x: number, y: number, z: number, soft = 0.4): number {
  const [px, py, pz] = nearest(l, x, y, z);
  const [dx, dy, dz] = [x - px, y - py, z - pz];
  const d2 = dx * dx + dy * dy + dz * dz;
  const w = clamp(1 - (d2 / (l.range * l.range)) ** 2, 0, 1);
  if (!w) return 0;
  const omni = !l.n[0] && !l.n[1] && !l.n[2];
  const face = omni ? 1 : clamp((dx * l.n[0] + dy * l.n[1] + dz * l.n[2]) / Math.sqrt(d2 + 0.01) + 0.25, 0, 1);
  return (w * w * face) / (d2 + soft);
}
const lum = (l: Lamp) => l.color[0] * 0.3 + l.color[1] * 0.55 + l.color[2] * 0.15;

export function bakeLights(world: Lamp[], area: Area = STREET): LightData {
  const { per, ny, cell } = GRID;
  const { nx, nz } = area;
  // 光源換成以光照範圍的地面為準的座標
  const flat = ([x, y, z]: V3): V3 => [x - area.x, y - area.y - area.gx * (x - area.x) - area.gz * (z - area.z), z - area.z];
  const lamps = world.map((l) => ({ ...l, a: flat(l.a), b: flat(l.b) }));
  if (lamps.length > (TEX.w * TEX.lampRows) / 4) throw new Error(`光源太多：${lamps.length}`);
  const cells = nx * ny * nz;
  const texels = per / 4;
  const height = TEX.lampRows + Math.ceil((cells * texels) / TEX.w);
  const tex = new Float32Array(TEX.w * height * 4);
  world.forEach((l, i) => {
    // 顏色只要大小與色相；方向的長度是 0 代表四面都亮
    const n = Math.hypot(...l.n) || 1;
    tex.set([...l.a, l.range, ...l.b, l.flicker, l.n[0] / n, l.n[1] / n, l.n[2] / n, l.post ? 1 : 0, ...l.color, 0], i * 16);
  });
  const mids = [1.2, 6.2, 14];
  const best: { i: number; k: number }[][] = Array.from({ length: cells }, () => []);
  lamps.forEach((l, i) => {
    const lo = [Math.min(l.a[0], l.b[0]) - l.range, Math.min(l.a[2], l.b[2]) - l.range];
    const hi = [Math.max(l.a[0], l.b[0]) + l.range, Math.max(l.a[2], l.b[2]) + l.range];
    const [i0, i1] = [Math.max(0, Math.floor(lo[0] / cell)), Math.min(nx - 1, Math.floor(hi[0] / cell))];
    const [j0, j1] = [Math.max(0, Math.floor(lo[1] / cell)), Math.min(nz - 1, Math.floor(hi[1] / cell))];
    for (let j = j0; j <= j1; j++)
      for (let c = i0; c <= i1; c++) {
        const [x, z] = [(c + 0.5) * cell, (j + 0.5) * cell];
        for (let y = 0; y < ny; y++) {
          // 格子裡最靠近光源的角落也可能照得到：往光源的方向移半格再算
          const p = nearest(l, x, mids[y], z);
          const at = (v: number, o: number, h: number) => v + clamp(o - v, -h, h);
          const k = received(l, at(x, p[0], cell / 2), at(mids[y], p[1], y ? 3 : 1.5), at(z, p[2], cell / 2), 2) * lum(l);
          if (k > 0.004) best[(y * nz + j) * nx + c].push({ i, k });
        }
      }
  });
  let sum = 0;
  let peak = 0;
  best.forEach((list, c) => {
    list.sort((a, b) => b.k - a.k);
    peak = Math.max(peak, list.length);
    sum += list.length;
    for (let q = 0; q < Math.min(per, list.length); q++) tex[TEX.w * TEX.lampRows * 4 + c * per + q] = list[q].i + 1;
  });

  const v = { ...VOLUME, x: 0, z: 0, nx, nz };
  const volume = new Float32Array(v.nx * v.ny * v.nz * 4);
  for (const l of lamps) {
    const r = l.range * 1.35;
    const wide = { ...l, range: r };
    const span = (axis: 0 | 1 | 2, o: number, c: number, n: number): [number, number] => [
      Math.max(0, Math.floor((Math.min(l.a[axis], l.b[axis]) - r - o) / c)), Math.min(n - 1, Math.ceil((Math.max(l.a[axis], l.b[axis]) + r - o) / c)),
    ];
    const [x0, x1] = span(0, v.x, v.cx, v.nx);
    const [y0, y1] = span(1, v.y, v.cy, v.ny);
    const [z0, z1] = span(2, v.z, v.cz, v.nz);
    for (let z = z0; z <= z1; z++)
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const k = received(wide, v.x + (x + 0.5) * v.cx, v.y + (y + 0.5) * v.cy, v.z + (z + 0.5) * v.cz, 5);
          if (!k) continue;
          const o = ((z * v.ny + y) * v.nx + x) * 4;
          for (let c = 0; c < 3; c++) volume[o + c] += l.color[c] * k;
        }
  }
  return { area, tex, height, volume, mean: sum / cells, peak };
}
