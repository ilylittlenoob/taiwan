import { ShapeUtils, Vector2 } from 'three';
import type { City, CityTileData, Edge, Near } from '../../city/CityData';
import { baseMeshes, chunksOf, detailMeshes, frame, K, MeshBuilder, shapeOf, type Chunk, type Mesh as TileMesh, type Shape, type TileMeshes } from '../../city/tile';
import { clamp, rng } from '../../core/math';
import { Kit, NEON, type Hue } from '../kit';
import { at, type Frame } from '../mesh';
import { pack, type Packed } from '../pack';

/**
 * 「新竹 2087」全市的建築外殼：沿用真實的輪廓，高度、外牆與燈光換成 2087 年的樣子。純計算，worker 與掃描共用。
 * 臨街的低樓層分開放在 skins：車子附近由 near.ts 換成有騎樓、店面的精細版本，其他地方用 shader 畫。
 */
/** 近處精細街景的格子大小（公尺） */
export const CELL = 62.5;
export const cellOf = (x: number, z: number): string => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
/** 一樓（騎樓）高度、標準層高、近處換成精細版本的樓上層數 */
export const GROUND = 4.3;
export const FLOOR = 3.35;
export const RAISED = 2;

type Pt = [number, number];
/** 臨街的一面牆：從街上看，a 是左邊、b 是右邊 */
export interface Front {
  a: Pt;
  b: Pt;
  length: number;
  /** 地板高度 */
  y: number;
  /** 夠深可以做騎樓；不夠深只有店面的燈 */
  arcade: boolean;
  /** 前面是大馬路 */
  wide: boolean;
}
export interface Future {
  ring: Pt[];
  center: Pt;
  area: number;
  base: number;
  floor: number;
  top: number;
  /** 超高大樓：分段內縮 */
  tower: boolean;
  /** 廟維持原本的樣子 */
  temple: boolean;
  style: number;
  color: [number, number, number];
  hues: Hue[];
  seed: number;
  fronts: Front[];
  cell: string;
}

/** 高樓聚集的地方：[x, z, 半徑]，由地名的座標算 */
const CENTERS: [string, number][] = [['東門城', 1100], ['竹北高鐵特區', 1300], ['新竹科學園區', 1200], ['竹北市區', 900], ['南寮', 500]];
function dense(city: City, x: number, z: number): number {
  let k = 0;
  for (const [name, r] of CENTERS) {
    const p = city.info.places.find((q) => q.name === name);
    if (p) k = Math.max(k, Math.exp(-((x - p.at[0]) ** 2 + (z - p.at[1]) ** 2) / (r * r)));
  }
  return k;
}
/** 每一區的主色不同 */
const PALETTES: Hue[][] = [['cyan', 'cyan', 'violet', 'amber'], ['magenta', 'amber', 'cyan', 'magenta'], ['amber', 'cyan', 'magenta', 'amber'], ['violet', 'magenta', 'cyan', 'white'], ['green', 'cyan', 'amber', 'cyan']];
export const huesAt = (x: number, z: number): Hue[] => PALETTES[Math.floor(rng(Math.floor(x / 420) * 73 + Math.floor(z / 420) * 179 + 11)() * PALETTES.length)];

/** 外牆顏色（sRGB）：深色金屬、混凝土、磁磚 */
const WALLS: [number, number, number][] = [[62, 70, 84], [78, 82, 88], [92, 84, 76], [66, 78, 80], [96, 78, 70], [54, 60, 74], [86, 90, 84], [74, 68, 82]];
/** 外牆樣式：住宅、辦公帷幕、膠囊、工業 */
export const enum Wall { Home, Office, Pod, Plant }
const HOMES = new Set<number>([K.House, K.Tower, K.Shop, K.School]);

/** 2087 年的樣子：高度與種類由位置決定，每次相同 */
export function future(city: City, s: Shape): Future {
  let twice = 0;
  const n = s.ring.length;
  for (let i = 0; i < n; i++) twice += s.ring[i][0] * s.ring[(i + 1) % n][1] - s.ring[(i + 1) % n][0] * s.ring[i][1];
  // 統一成外側在行進方向左邊
  const ring = twice > 0 ? s.ring : [...s.ring].reverse();
  const area = Math.abs(twice) / 2;
  const center = ring.reduce<Pt>((o, p) => [o[0] + p[0] / n, o[1] + p[1] / n], [0, 0]);
  const seed = Math.abs(Math.round(center[0] * 31 + center[1] * 17)) % 99991;
  const r = rng(seed + 5);
  const k = dense(city, ...center);
  const now = s.top - s.base - 0.6;
  const f = frame(ring);
  const box = 4 * f.hl * f.hw;
  const temple = s.kind === K.Temple;
  const shed = s.kind === K.Shed || (s.kind === K.Tin && area < 160);
  const tower = !temple && !shed && f.hw > 7.5 && area > 380 && area < 4200 && area > box * 0.72 && r() < 0.1 + 0.62 * k;
  const up = r();
  const tall = temple ? now : tower ? Math.min(70 + up * up * (90 + 260 * k), f.hw * 15) : shed ? now * (1 + up * 0.4) : Math.min(now * (1.15 + up * 0.9 + k * 0.8) + 2, Math.max(now, f.hw * 9));
  const floor = s.base + 0.6;
  const levels = Math.max(1, Math.round((tall - GROUND) / FLOOR));
  // 橋下的房子不可以頂穿橋面
  const roof = ceiling(city, ring, center);
  const top = Math.max(floor + 2.4, Math.min(temple || shed ? floor + tall : floor + GROUND + levels * FLOOR, roof));
  const style = tower ? (r() < 0.6 ? Wall.Office : Wall.Pod) : s.kind === K.Office ? Wall.Office : HOMES.has(s.kind) ? (r() < 0.16 ? Wall.Pod : Wall.Home) : Wall.Plant;
  const color = WALLS[Math.floor(r() * WALLS.length)];
  const out: Future = { ring, center, area, base: s.base, floor, top, tower, temple, style, color, hues: huesAt(...center), seed, fronts: [], cell: cellOf(...center) };
  if (!temple && !shed && top - floor > GROUND + 2) out.fronts = fronts(city, out);
  return out;
}

/** 房子上方有橋時，屋頂最高到哪裡 */
function ceiling(city: City, ring: Pt[], c: Pt): number {
  const reach = Math.max(...ring.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])));
  const bridge = (e: Edge) => e.bridge;
  if (!city.nearest(c[0], c[1], null, reach + 14, bridge)) return Infinity;
  let low = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3));
    for (let k = 0; k < n; k++)
      for (const u of [1, 0.66, 0.33]) {
        const [x, z] = [0, 1].map((o) => c[o] + (a[o] + ((b[o] - a[o]) * k) / n - c[o]) * u);
        const q = city.nearest(x, z, null, 14, bridge);
        if (q && q.distance < q.half + 1) low = Math.min(low, q.y - 1.6);
      }
  });
  return low;
}

/** 牆往屋內量，還有多深 */
function depthOf(ring: Pt[], x: number, z: number, nx: number, nz: number): number {
  let best = 60;
  for (let i = 0; i < ring.length; i++) {
    const [p, q] = [ring[i], ring[(i + 1) % ring.length]];
    const [ex, ez] = [q[0] - p[0], q[1] - p[1]];
    const den = nx * ez - nz * ex;
    if (Math.abs(den) < 1e-6) continue;
    const t = ((p[0] - x) * ez - (p[1] - z) * ex) / den;
    const u = ((p[0] - x) * nz - (p[1] - z) * nx) / den;
    if (t > 0.3 && u >= 0 && u <= 1) best = Math.min(best, t);
  }
  return best;
}
function fronts(city: City, b: Future): Front[] {
  const out: Front[] = [];
  const n = b.ring.length;
  for (let i = 0; i < n; i++) {
    // 外側在行進方向左邊；從街上看，行進方向的終點在左手邊
    const [c, d] = [b.ring[i], b.ring[(i + 1) % n]];
    const length = Math.hypot(d[0] - c[0], d[1] - c[1]);
    if (length < 3.6) continue;
    const [dx, dz] = [(d[0] - c[0]) / length, (d[1] - c[1]) / length];
    const [ox, oz] = [dz, -dx];
    const [mx, mz] = [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2];
    const q = city.nearest(mx, mz, null, 26, (e) => !e.bridge && !e.tunnel && e.cls >= 2 && e.cls <= 6);
    if (!q || q.distance - q.half > 9 || (q.x - mx) * ox + (q.z - mz) * oz < q.distance * 0.6) continue;
    // 緊貼車道的牆不掛招牌、不做店面，凸出來的東西才不會擋在路上
    const steps = Math.ceil(length / 2);
    const along = Array.from({ length: steps + 1 }, (_, k) => k / steps);
    const lane = (t: number, d: number) => city.ground(c[0] + dx * length * t + ox * d, c[1] + dz * length * t + oz * d).road < 0;
    // 往外 1.1 m、往騎樓裡 3 m 與 6 m 都不可以是車道
    if (along.some((t) => lane(t, 1.1) || lane(t, -3) || lane(t, -6))) continue;
    // 旁邊有比較高的路（橋、路堤）：招牌會伸到那條路上
    if (along.some((t) => {
      const [px, pz] = [c[0] + dx * length * t + ox * 2, c[1] + dz * length * t + oz * 2];
      const near = (o: Near | null) => !!o && o.distance < o.half + 3;
      return near(city.nearest(px, pz, null, 16, (e) => e.bridge || e.cls <= 1 || e.cls === 7)) || near(city.nearest(px, pz, b.floor + 6, 16, undefined, 4.4));
    })) continue;
    const ys = [0.1, 0.5, 0.9].map((t) => city.ground(c[0] + dx * length * t + ox, c[1] + dz * length * t + oz).y);
    const y = Math.max(b.floor, Math.max(...ys) + 0.12);
    if (y - b.floor > 1.6 || y - Math.min(...ys) > 1.8) continue;
    const deep = Math.min(...[0.08, 0.35, 0.65, 0.92].map((t) => depthOf(b.ring, c[0] + dx * length * t, c[1] + dz * length * t, -ox, -oz)));
    out.push({ a: d, b: c, length, y, arcade: deep > 6.9, wide: q.half > 5.2 });
  }
  return out;
}
/** 立面座標：a 由左往右、d 朝街道 */
export const facing = (f: Front): Frame => {
  const l = f.length;
  const [ux, uz] = [(f.b[0] - f.a[0]) / l, (f.b[1] - f.a[1]) / l];
  return { x: f.a[0], y: f.y, z: f.a[1], wx: -uz, wz: ux };
};
/** 精細版本蓋到多高；上面還是外殼 */
export const cut = (b: Future, f: Front): number => Math.min(b.top, f.y + GROUND + RAISED * FLOOR);

/** 外殼的種類，寫在 facade 的第三個數：0～3 外牆樣式、+8 是臨街的低樓層；20 是燈條；-1 屋頂 */
const STREET = 8;
const GLOW = 20;
const neon = (h: Hue): [number, number, number] => [(NEON[h] >> 16) & 255, (NEON[h] >> 8) & 255, NEON[h] & 255];

/** 一棟的外殼。skin 收臨街的低樓層 */
export function shell(b: Future, m: MeshBuilder, skin: MeshBuilder): void {
  const seed = (b.seed % 97) + 0.5;
  const accent = neon(b.hues[b.seed % 4]);
  const r = rng(b.seed + 9);
  const { ring, center: [cx, cz] } = b;
  const n = ring.length;
  const wall = (to: MeshBuilder, p: Pt, q: Pt, y0: number, y1: number, kind: number, run: number, floor: number) => {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l < 0.15 || y1 - y0 < 0.05) return;
    to.quad([p[0], y1, p[1]], [q[0], y1, q[1]], [q[0], y0, q[1]], [p[0], y0, p[1]], b.color, [[run, y1 - floor, kind, seed], [run + l, y1 - floor, kind, seed], [run + l, y0 - floor, kind, seed], [run, y0 - floor, kind, seed]]);
  };
  const lid = (pts: Pt[], y: number) => {
    const k = m.size;
    for (const [x, z] of pts) m.vertex(x, y, z, 0, 1, 0, [58, 62, 68], [0, 0, -1, seed]);
    for (const [a, c, d] of ShapeUtils.triangulateShape(pts.map(([x, z]) => new Vector2(x, z)), [])) {
      const o = (pts[c][0] - pts[a][0]) * (pts[d][1] - pts[a][1]) - (pts[d][0] - pts[a][0]) * (pts[c][1] - pts[a][1]);
      if (o > 0) m.i.push(k + a, k + d, k + c);
      else m.i.push(k + a, k + c, k + d);
    }
  };
  /** 沿著一圈的燈條 */
  const rim = (pts: Pt[], y: number, h: number, color = accent, out = 0.06) => {
    for (let i = 0; i < pts.length; i++) {
      const [p, q] = [pts[i], pts[(i + 1) % pts.length]];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l < 1) continue;
      const [ox, oz] = [((q[1] - p[1]) / l) * out, (-(q[0] - p[0]) / l) * out];
      m.quad([p[0] + ox, y + h, p[1] + oz], [q[0] + ox, y + h, q[1] + oz], [q[0] + ox, y, q[1] + oz], [p[0] + ox, y, p[1] + oz], color, Array(4).fill([0, 0, GLOW, seed]));
    }
  };
  const tiers: [number, number][] = b.tower ? ([[[1, 0.5], [0.84, 0.82], [0.64, 1]], [[1, 1]], [[1, 0.3], [0.9, 0.62], [0.78, 0.86], [0.5, 1]], [[1, 0.72], [0.7, 1]]] as [number, number][][])[Math.floor(r() * 4)] : [[1, 1]];
  let from = b.base;
  const span = b.top - b.floor;
  tiers.forEach(([scale, to], t) => {
    const y1 = b.floor + span * to;
    const pts = scale === 1 ? ring : ring.map(([x, z]): Pt => [cx + (x - cx) * scale, cz + (z - cz) * scale]);
    let run = 0;
    for (let i = 0; i < n; i++) {
      const [p, q] = [pts[i], pts[(i + 1) % n]];
      const f = t ? undefined : b.fronts.find((o) => o.b === ring[i] && o.a === ring[(i + 1) % n]);
      if (f) {
        const y = Math.min(y1, cut(b, f));
        wall(skin, p, q, from, y, b.style + STREET, run, f.y);
        wall(m, p, q, y, y1, b.style, run, f.y + GROUND);
      } else wall(m, p, q, from, y1, b.style, run, b.floor + GROUND);
      run += Math.hypot(q[0] - p[0], q[1] - p[1]);
    }
    lid(pts, y1);
    if (b.tower) {
      rim(pts, y1 - 0.7, 0.55);
      if (t === 0) rim(pts, b.floor + GROUND + 2 * FLOOR + 0.6, 0.3, neon(b.hues[(b.seed + 1) % 4]));
      // 直角的光線
      if (r() < 0.75) for (const [x, z] of pts) {
        const l = Math.hypot(x - cx, z - cz);
        const [ox, oz] = [(x - cx) / l, (z - cz) / l];
        m.box(x + ox * 0.05, z + oz * 0.05, ox, oz, 0.18, 0.18, Math.max(from, b.floor + GROUND + 9), y1, accent);
        for (let k = m.f.length - 80; k < m.f.length; k += 4) m.f[k + 2] = GLOW;
      }
    }
    from = y1;
  });
  if (b.tower) {
    // 塔尖與航空警示燈
    const h = 8 + r() * 26;
    m.box(cx, cz, 1, 0, 0.35, 0.35, b.top - 0.2, b.top + h, [44, 48, 54]);
    m.box(cx, cz, 1, 0, 0.5, 0.5, b.top + h, b.top + h + 0.9, [255, 40, 24]);
    for (let k = m.f.length - 80; k < m.f.length; k += 4) m.f[k + 2] = GLOW;
  } else if (b.top - b.floor > 9 && r() < 0.6) rim(ring, b.top - 0.32, 0.16, accent, 0.05);
  // 屋頂的機房、水塔
  if (!b.tower && b.area > 70 && r() < 0.8) {
    const f = frame(ring);
    if (b.area > 2.9 * f.hl * f.hw) m.box(f.x + f.dx * f.hl * (r() - 0.5) * 0.7, f.z + f.dz * f.hl * (r() - 0.5) * 0.7, f.dx, f.dz, Math.min(3, f.hl * 0.3), Math.min(2.2, f.hw * 0.4), b.top - 0.1, b.top + 1.6 + r() * 1.8, [70, 76, 82]);
  }
}

/** 招牌、螢幕、投影：遠近都看得到。同時登記光源 */
export function dress(k: Kit, b: Future): void {
  const r = (k.r = rng(b.seed + 21));
  for (const f of b.fronts) {
    const g = facing(f);
    const roof = b.top - f.y;
    // 直招：掛在精細版本的樓層之上或之間，每 9 m 左右一面
    const count = Math.min(5, Math.floor(f.length / (f.wide ? 8 : 12) + r()));
    for (let i = 0; i < count; i++) {
      const h = Math.min(k.range(3.4, b.tower ? 14 : 7), roof - GROUND - 1.4);
      if (h < 2.4) continue;
      const a = clamp(((i + 0.25 + r() * 0.5) / count) * f.length, 0.4, f.length - 0.4);
      k.blade(g, a, GROUND + 0.7 + r() * Math.max(0, Math.min(18, roof - GROUND) - h - 1.4) * 0.6, h, h / 4, k.sign4(null));
    }
    // 樓上的橫招
    if (f.length > 5 && roof > 15 && r() < 0.5) {
      const w = Math.min(f.length - 0.6, 6);
      const a = k.range(0.3, f.length - w - 0.299);
      const y = GROUND + FLOOR * (RAISED + Math.floor(r() * 2)) + 0.9;
      if (y + 1.4 < roof) k.fascia(g, a, a + w, y, y + 1.3, k.sign4(null), 0.3);
    }
    // 大樓上的巨幕
    if (b.tower ? f.length > 11 && r() < 0.8 : f.wide && f.length > 9 && roof > 22 && r() < 0.35) {
      const w = Math.min(f.length - 3, b.tower ? 17 : 9);
      const h = Math.min(w * (0.7 + r() * 0.8), roof - 18);
      const y = 16 + r() * Math.max(0, Math.min(40, roof - 18) - h);
      if (h > 4) {
        const m = f.length / 2;
        k.wall.paint([0.01, 0.012, 0.016], 'smooth');
        k.wall.box(g, m - w / 2 - 0.2, m + w / 2 + 0.2, y - 0.2, y + h + 0.2, 0, 0.35, 'flrtu');
        k.screen(g, m - w / 2, m + w / 2, y, y + h, 0.37, Math.floor(r() * 8), 0.9);
        k.lamp(at(g, m - w * 0.3, y + 1, 0.8), at(g, m + w * 0.3, y + 1, 0.8), [g.wx, -0.4, g.wz], NEON[b.hues[2]], w * h * 0.6, 26);
      }
    }
  }
}

export interface Part {
  key: string;
  from: number;
  count: number;
}
export type NeonTile = TileMeshes & { skins?: TileMesh; parts?: Part[]; signs3d?: Packed; boards?: Packed; glows?: Packed };

/** 一格的全部建築；near.ts、掃描也用 */
export function futures(city: City, i: number, j: number, data: CityTileData): Future[] {
  const { bounds, tile } = city.info;
  const [x0, z0] = [bounds[0] + i * tile, bounds[1] + j * tile];
  return data.b.flatMap((b) => {
    const s = shapeOf(city, b, x0, z0);
    if (!s) return [];
    const f = future(city, s);
    // 跨在格子邊上的房子算這一格的，不然近處換成精細版本時會漏掉
    f.cell = cellOf(clamp(f.center[0], x0, x0 + tile - 0.01), clamp(f.center[1], z0, z0 + tile - 0.01));
    return [f];
  });
}

/** 遠方高樓的方塊（格式見 city/boxes.ts 的 Skyline）也長高 */
export function futureSkyline(city: City, data: Int16Array): Int16Array {
  const out = data.slice();
  for (let i = 0; i < out.length; i += 8) {
    const [x, z, w, d] = [out[i] * 0.5, out[i + 1] * 0.5, out[i + 2] * 0.1, out[i + 3] * 0.1];
    const r = rng(Math.abs(Math.round(x * 31 + z * 17)) + 5);
    const k = dense(city, x, z);
    const tower = Math.min(w, d) > 15 && w * d > 380 && r() < 0.1 + 0.62 * k;
    const up = r();
    out[i + 5] = tower ? Math.min(70 + up * up * (90 + 260 * k), Math.min(w, d) * 7.5) / 3.2 : out[i + 5] * (1.15 + up * 0.9 + k * 0.8);
  }
  return out;
}

/** 和 city/tile.ts 的 buildTile 相同的介面，建築換成 2087 */
export function buildNeonTile(city: City, i: number, j: number, data: CityTileData, edges: Edge[], part: 'base' | 'detail'): { meshes: NeonTile; chunks: Chunk[] } {
  const tile = { i, j, data };
  if (part === 'detail') {
    const m = detailMeshes(city, edges, tile);
    return { meshes: { spots: m.spots, wires: m.wires }, chunks: [] };
  }
  const meshes: NeonTile = baseMeshes(city, edges, { ...tile, data: { ...data, b: [] } });
  const walls = new MeshBuilder('facade');
  const skins = new Map<string, MeshBuilder>();
  const kit = new Kit([], [], [], new Map(), 0);
  for (const b of futures(city, i, j, data)) {
    let skin = skins.get(b.cell);
    if (!skin) skins.set(b.cell, (skin = new MeshBuilder('facade')));
    shell(b, walls, skin);
    dress(kit, b);
  }
  meshes.walls = walls.build();
  const all = new MeshBuilder('facade');
  meshes.parts = [];
  for (const [key, s] of skins) {
    if (!s.i.length) continue;
    const at0 = all.size;
    meshes.parts.push({ key, from: all.i.length, count: s.i.length });
    for (const [to, list] of [[all.p, s.p], [all.n, s.n], [all.c, s.c], [all.f, s.f]] as const) for (const v of list) to.push(v);
    for (const v of s.i) all.i.push(v + at0);
  }
  meshes.skins = all.build();
  if (kit.sign.triangles) meshes.signs3d = pack(kit.sign.arrays);
  if (kit.wall.triangles) meshes.boards = pack(kit.wall.arrays);
  if (kit.glow.triangles) meshes.glows = pack(kit.glow.arrays);
  return { meshes, chunks: [...chunksOf('ground', [meshes.ground, meshes.road]), ...chunksOf('wall', [meshes.walls, meshes.skins, meshes.rails])] };
}
