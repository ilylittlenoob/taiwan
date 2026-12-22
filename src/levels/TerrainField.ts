import { clamp, fbm, lerp, smoothstep } from '../core/math';
import { ROAD, type RoadPath } from './RoadPath';
import type { LevelDefinition } from './types';

/** 道路兩側由路邊坡面負責的範圍；更遠才交給地形網格 */
export const VERGE_OUTER = 16;
const CORRIDOR = 11.5;
const BIN = 80;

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
  private readonly macro: (x: number, z: number) => number;
  private readonly blend: [number, number];
  private readonly rough: number;
  private readonly lots;

  constructor(
    private readonly road: RoadPath,
    def: Pick<LevelDefinition, 'macro' | 'terrain' | 'lots'>,
  ) {
    const macro = (this.macro = def.macro!);
    this.blend = def.terrain?.blend ?? [150, 500];
    this.rough = def.terrain?.rough ?? 26;
    this.picked = road.samples.flatMap((p, index) =>
      index % 2 ? [] : [{ x: p.x, z: p.z, residual: p.y - macro(p.x, p.z), index }],
    );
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
      if (Math.abs(near - l.center) > half + 14 || distance > ROAD.edge + l.depth + 14) continue;
      const q = this.road.nearest(x, z, near);
      const off = q.offset * l.side;
      if (off < 0) continue;
      const out = Math.max((Math.abs(q.index - l.center) - half) * 2, off - (ROAD.edge + l.depth));
      const k = 1 - smoothstep(1.5, 16, Math.max(0, out));
      if (k > 0) return { y: this.road.point(q.index, l.side * ROAD.edge)[1] - 0.06, k };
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
      list = this.picked.flatMap((p, k) => (Math.hypot(p.x - cx, p.z - cz) < r ? [k] : []));
      this.bins.set(key, list);
    }
    return list;
  }
}

/**
 * 每個道路取樣點的結冰程度 0~1：南側有高坡擋住陽光的路段。z 向南為正。
 */
export function shadedIce(road: RoadPath, terrain: TerrainField | null): Float32Array {
  const raw = road.samples.map((p) => {
    if (!terrain) return 0;
    let slope = -1;
    for (const d of [22, 45, 80]) slope = Math.max(slope, (terrain.sample(p.x, p.z + d).height - p.y) / d);
    return smoothstep(0.1, 0.32, slope);
  });
  return Float32Array.from(raw, (_, i) => {
    let s = 0;
    for (let j = -6; j <= 6; j++) s += raw[clamp(i + j, 0, raw.length - 1)] / 13;
    return s;
  });
}
