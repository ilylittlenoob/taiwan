import { clamp, lerp, rng } from '../core/math';
import { ROAD, type RoadPath } from './RoadPath';

/** 路面貼花的種類，順序與貼圖圖集相同。gloss 為蓋上後的粗糙度。 */
export const DECALS = {
  skid: { cell: 0, gloss: 0.7 },
  oil: { cell: 1, gloss: 0.32 },
  patch: { cell: 2, gloss: 0.9 },
  seal: { cell: 3, gloss: 0.45 },
  puddle: { cell: 4, gloss: 0.05 },
  mud: { cell: 5, gloss: 1 },
} as const;
export type DecalKind = keyof typeof DECALS;

export interface Decal {
  kind: DecalKind;
  /** 起點里程與長度（公尺） */
  s: number;
  length: number;
  /** 起點與終點的橫向位置 */
  from: number;
  to: number;
  width: number;
  /** 旋轉貼圖，避免看起來重複 */
  flip: boolean;
}

/** 依彎道與路段決定路面上的痕跡。固定種子，每次相同。 */
export function planDecals(road: RoadPath): Decal[] {
  const out: Decal[] = [];
  const r = rng(2024);
  const limit = ROAD.edge - 0.2;
  const add = (kind: DecalKind, s: number, length: number, from: number, to: number, width: number) => {
    if (s < 0 || s + length > road.length) return;
    const half = width / 2;
    out.push({ kind, s, length, from: clamp(from, half - limit, limit - half), to: clamp(to, half - limit, limit - half), width, flip: r() < 0.5 });
  };
  for (let s = 6; s < road.length; s += 9) {
    const k = road.at(road.nearestS(s)).k;
    const lane = r() < 0.5 ? 1.75 : -1.75;
    const bend = clamp(Math.abs(k) * 22, 0, 1);
    // 急彎前後的煞車痕與甩尾痕：左右兩條，往外側偏
    if (r() < 0.05 + bend * 0.5) {
      const length = 5 + r() * 14;
      const start = lane + (r() - 0.5) * 0.7;
      const drift = -Math.sign(k) * bend * r() * 1.6;
      for (const w of [-0.72, 0.72]) add('skid', s, length, start + w, start + w + drift, 0.24);
    }
    if (r() < 0.1) add('oil', s + r() * 5, 0.5 + r() * 0.9, lane + (r() - 0.5), lane + (r() - 0.5), 0.5 + r() * 0.7);
    if (r() < 0.09) {
      const at = lerp(-3, 3, r());
      add('patch', s + r() * 5, 0.9 + r() * 1.6, at, at, 0.8 + r() * 1.1);
    }
    if (r() < 0.16) {
      const at = lerp(-3.2, 3.2, r());
      add('seal', s, 4 + r() * 5, at, at + (r() - 0.5), 0.9);
    }
    const side = r() < 0.5 ? -1 : 1;
    if (r() < 0.07) add('puddle', s, 1.2 + r() * 2, side * 4.2, side * 4.3, 0.9 + r() * 0.6);
    if (r() < 0.2) add('mud', s, 2 + r() * 5, side * 4.6, side * 4.6, 1 + r() * 0.8);
  }
  return out;
}
