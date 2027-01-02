import { clamp, fbm, lerp, smoothstep } from '../core/math';
import { type RoadPath } from './RoadPath';
import type { LevelDefinition } from './types';
import { Sites } from './sites';
import { roofTop, TUNNEL } from './tunnelShape';

/** 道路兩側由路邊坡面負責的範圍；更遠才交給地形網格 */
export const VERGE_OUTER = 16;
const CORRIDOR = 11.5;
const BIN = 80;
const COARSE = 500;

export interface Ground {
  height: number;
  /** 到道路中心線的距離；離路很遠時為 Infinity */
  distance: number;
  /** 0~1，落在停車場平地上的程度 */
  flat: number;
}

/**
 * 地形高度：大地形 + 道路高度差的內插修正，所以山坡一定會貼到路邊。
 * 純計算，可在 Node 執行。
 */
export class TerrainField {
  private readonly picked: { x: number; z: number; residual: number; index: number }[];
  private readonly bins = new Map<string, number[]>();
  /** 500 m 的粗格：建細格時只看附近的粗格，長路線也很快 */
  private readonly coarse = new Map<string, number[]>();
  private readonly macro: (x: number, z: number) => number;
  private readonly blend: [number, number];
  private readonly rough: number;
  private readonly lots;
  /** 每個取樣點是否在高架橋上（橋面離原地形 3 m 以上）：底下不整地、立橋墩 */
  readonly deck: Uint8Array;
  /** 每個取樣點是否在隧道裡（[起, 訖] 里程之間） */
  readonly tunnel: Uint8Array;
  /** 沿路景點的鋪面 */
  readonly sites: Sites | null;

  constructor(
    private readonly road: RoadPath,
    def: Pick<LevelDefinition, 'macro' | 'terrain' | 'lots' | 'motorway' | 'tunnels' | 'bridges' | 'sites' | 'origin' | 'baseAltitude'>,
  ) {
    const macro = (this.macro = def.macro!);
    this.sites = def.sites?.length && def.origin ? new Sites(road, def.sites.map((s) => s.id), def.origin, def.baseAltitude ?? 0) : null;
    this.deck = elevated(road, def, macro);
    this.tunnel = inTunnels(road, def.tunnels);
    // 隧道上方至少留拱頂加覆土的高度，但不把山削低到路面
    const above = roofTop(road.w) + TUNNEL.cover;
    this.blend = def.terrain?.blend ?? [150, 500];
    this.rough = def.terrain?.rough ?? 26;
    // 高架橋底下保留原本地形，不往上墊到路面
    this.picked = road.samples.flatMap((p, index) =>
      index % 2 ? [] : [{ x: p.x, z: p.z, residual: this.deck[index] ? Math.min(0, p.y - macro(p.x, p.z)) : this.tunnel[index] ? Math.max(0, p.y + above - macro(p.x, p.z)) : p.y - macro(p.x, p.z), index }],
    );
    this.picked.forEach((p, k) => {
      const key = `${Math.floor(p.x / COARSE)},${Math.floor(p.z / COARSE)}`;
      (this.coarse.get(key) ?? this.coarse.set(key, []).get(key)!).push(k);
    });
    this.lots = (def.lots ?? []).map((l) => ({ ...l, center: Math.round((l.s / road.length) * road.segments) }));
  }

  /** 自然地表高度與到道路中心線的距離 */
  sample(x: number, z: number): Ground {
    let sum = 0;
    let weight = 0;
    let best = Infinity;
    let nearest = -1;
    for (const i of this.candidates(x, z)) {
      const p = this.picked[i];
      const dx = p.x - x;
      const dz = p.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) {
        best = d2;
        nearest = p.index;
      }
      const q = d2 + 6;
      const w = 1 / (q * Math.sqrt(q));
      sum += w * p.residual;
      weight += w;
    }
    const distance = Math.sqrt(best);
    const base = this.macro(x, z);
    const rough = this.rough ? (fbm(x * 0.022, z * 0.022) - 0.5) * this.rough * smoothstep(14, 90, distance) : 0;
    // 修正量在遠處淡出，不影響遠山
    const fix = nearest < 0 ? 0 : (sum / weight) * (1 - smoothstep(this.blend[0], this.blend[1], distance));
    const height = base + fix + rough;
    const pad = this.sites?.ground(x, z, height);
    if (pad) return { ...pad, distance };
    const lot = nearest < 0 ? null : this.lotAt(x, z, nearest, distance);
    return lot ? { height: lerp(height, lot.y, lot.k), distance, flat: lot.k } : { height, distance, flat: 0 };
  }

  /** 地形網格用：道路走廊內壓低，避免粗網格穿出路面。 */
  meshHeight(x: number, z: number): number {
    const { height, distance } = this.sample(x, z);
    if (distance >= CORRIDOR) return height;
    const q = this.road.nearest(x, z);
    const p = q.sample;
    const along = (x - p.x) * p.fx + (z - p.z) * p.fz;
    const last = this.road.samples.length - 1;
    const beyondEnd = !this.road.closed && ((q.index === 0 && along < -0.5) || (q.index === last && along > 0.5));
    if (beyondEnd) return Math.min(height, p.y - 0.1);
    return Math.min(height, p.y) - 1.6;
  }

  private lotAt(x: number, z: number, near: number, distance: number): { y: number; k: number } | null {
    for (const l of this.lots) {
      const half = l.length / 4; // 取樣點間隔 2 m
      if (Math.abs(near - l.center) > half + 14 || distance > this.road.w.edge + l.depth + 14) continue;
      const q = this.road.nearest(x, z, near);
      const off = q.offset * l.side;
      if (off < 0) continue;
      const out = Math.max((Math.abs(q.index - l.center) - half) * 2, off - (this.road.w.edge + l.depth));
      const k = 1 - smoothstep(1.5, 16, Math.max(0, out));
      if (k > 0) return { y: this.road.point(q.index, l.side * this.road.w.edge)[1] - 0.06, k };
    }
    return null;
  }

  /** 這一格附近、影響範圍內的道路取樣點 */
  private candidates(x: number, z: number): number[] {
    const i = Math.floor(x / BIN);
    const j = Math.floor(z / BIN);
    const key = `${i},${j}`;
    let list = this.bins.get(key);
    if (!list) {
      const [cx, cz] = [(i + 0.5) * BIN, (j + 0.5) * BIN];
      const r = this.blend[1] + BIN * 0.71;
      list = [];
      const reach = Math.ceil(r / COARSE);
      const [ci, cj] = [Math.floor(cx / COARSE), Math.floor(cz / COARSE)];
      for (let dj = -reach; dj <= reach; dj++)
        for (let di = -reach; di <= reach; di++)
          for (const k of this.coarse.get(`${ci + di},${cj + dj}`) ?? []) if (Math.hypot(this.picked[k].x - cx, this.picked[k].z - cz) < r) list.push(k);
      list.sort((a, b) => a - b);
      this.bins.set(key, list);
    }
    return list;
  }
}

/** 隧道裡的取樣點 */
function inTunnels(road: RoadPath, tunnels: [number, number][] = []): Uint8Array {
  const out = new Uint8Array(road.samples.length);
  for (const [a, b] of tunnels) out.fill(1, road.nearestS(a), road.nearestS(b) + 1);
  return out;
}

/** 國道的橋梁裡，橋面離原地形 3 m 以上的取樣點（前後各多算 6 點，橋台處也不填土） */
function elevated(road: RoadPath, def: Pick<LevelDefinition, 'motorway' | 'bridges'>, macro: (x: number, z: number) => number): Uint8Array {
  const n = road.samples.length;
  const out = new Uint8Array(n);
  const bridges = def.motorway?.bridges ?? def.bridges?.map(([from, to]) => ({ from, to }));
  if (!bridges?.length) return out;
  const per = road.length / road.segments;
  const raw = new Uint8Array(n);
  for (const b of bridges)
    for (let i = Math.max(0, Math.floor(b.from / per)); i <= Math.min(n - 1, Math.ceil(b.to / per)); i++) {
      const p = road.samples[i];
      if (p.y - macro(p.x, p.z) > 3) raw[i] = 1;
    }
  // 去掉零碎的短段（小於 30 m），再往外擴一點
  for (let i = 0; i < n; ) {
    if (!raw[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && raw[j]) j++;
    if ((j - i) * per >= 30) out.fill(1, Math.max(0, i - 6), Math.min(n, j + 6));
    i = j;
  }
  return out;
}

/** 沿路的結冰程度；lean 是往右側（負的是左側）偏多少 */
export type Ice = Float32Array & { lean?: Float32Array };

/**
 * 每個道路取樣點的結冰程度 0~1：南側有高坡擋住陽光的路段。z 向南為正。
 */
export function shadedIce(road: RoadPath, terrain: TerrainField | null, glaze: [number, number][] = []): Ice {
  const raw = road.samples.map((p) => {
    if (!terrain) return 0;
    let slope = -1;
    for (const d of [22, 45, 80]) slope = Math.max(slope, (terrain.sample(p.x, p.z + d).height - p.y) / d);
    let k = smoothstep(0.1, 0.32, slope);
    // 「水晶宮」這種整段背陽的路：到處都有冰，厚薄不一
    for (const [a, b] of glaze) k = Math.max(k, smoothstep(0, 60, Math.min(p.s - a, b - p.s)) * (0.5 + 0.5 * fbm(p.s * 0.02, 3.7, 2)));
    return k;
  });
  const ice: Ice = Float32Array.from(raw, (_, i) => {
    let s = 0;
    for (let j = -6; j <= 6; j++) s += raw[clamp(i + j, 0, raw.length - 1)] / 13;
    return s;
  });
  // 曬不到太陽的是靠山壁、靠南的那一側
  ice.lean = Float32Array.from(road.samples, (p) => {
    if (!terrain) return 0;
    const at = (o: number) => terrain.sample(p.x + p.rx * o, p.z + p.rz * o).height;
    return clamp(clamp((at(14) - at(-14)) / 14, -1, 1) * 0.5 + p.rz * 0.3 + (fbm(p.s * 0.045, 9.1, 2) - 0.5) * 0.4, -0.8, 0.8);
  });
  return ice;
}

/** 橫向 lateral（-1 左緣～1 右緣）的結冰程度：兩側厚薄不同 */
export const frostAt = (ice: Ice, i: number, lateral: number): number => clamp((ice[i] ?? 0) * (1 + (ice.lean?.[i] ?? 0) * lateral), 0, 1);
