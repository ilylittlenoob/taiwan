import type { VehicleKind } from './Traffic';

/**
 * 路上 AI 車的車款：台灣路上常見的種類，名稱虛構。
 * 外型由 tools/blender/traffic_cars.py、traffic_heavy.py 建模，tools/build-traffic.mjs 打包，讀取在 baked.ts。
 * 尺寸給碰撞與跟車用，要和模型一致（modelCheck.ts 會比對）。改模型後跑 npm run scan-cars。
 */
export type ModelId = 'hatch' | 'sedan' | 'taxi' | 'ev' | 'crossover' | 'suv' | 'van' | 'minitruck' | 'truck' | 'semi' | 'bus';

export interface ModelSpec {
  kind: VehicleKind;
  /** 虛構名稱（只給說明用） */
  name: string;
  length: number;
  width: number;
  height: number;
  /** 在同一種車（kind）裡的比例 */
  share: number;
  /** 固定車色（計程車），沒有就隨機 */
  paint?: number;
  /** 這個車款常見的顏色；沒有就用一般車色 */
  paints?: number[];
}

const WORK = [0xf2f2f0, 0xf2f2f0, 0xe8e8e6, 0x8c9196, 0x2b3d5e];

export const MODELS: Record<ModelId, ModelSpec> = {
  hatch: { kind: 'car', name: 'Kaze Lito', length: 4.11, width: 1.7, height: 1.47, share: 0.27 },
  sedan: { kind: 'car', name: 'Kaze Arca', length: 4.62, width: 1.78, height: 1.43, share: 0.41 },
  taxi: { kind: 'car', name: 'Kaze Arca（計程車）', length: 4.62, width: 1.78, height: 1.5, share: 0.18, paint: 0xf2b81b },
  ev: { kind: 'car', name: 'Volta E', length: 4.69, width: 1.84, height: 1.42, share: 0.14 },
  crossover: { kind: 'suv', name: 'Kaze Arca Cross', length: 4.45, width: 1.83, height: 1.6, share: 0.42 },
  suv: { kind: 'suv', name: 'Raijin Terra', length: 4.59, width: 1.86, height: 1.69, share: 0.28 },
  van: { kind: 'suv', name: 'Hayate Cargo（廂型車）', length: 4.9, width: 1.9, height: 1.98, share: 0.14, paints: WORK },
  minitruck: { kind: 'suv', name: 'Komori（小貨車）', length: 4.1, width: 1.6, height: 1.88, share: 0.16, paints: WORK },
  truck: { kind: 'truck', name: '3.5 噸貨車', length: 8.5, width: 2.3, height: 3.3, share: 1 },
  semi: { kind: 'semi', name: '聯結車', length: 16.5, width: 2.45, height: 4.0, share: 1 },
  bus: { kind: 'bus', name: '國道客運', length: 12.2, width: 2.5, height: 3.6, share: 1 },
};

export const MODEL_LIST = Object.keys(MODELS) as ModelId[];

/** 依亂數 r（0~1）在同一種車裡挑車款 */
export function pickModel(kind: VehicleKind, r: number): ModelId {
  let acc = 0;
  let last: ModelId = 'sedan';
  for (const id of MODEL_LIST) {
    const m = MODELS[id];
    if (m.kind !== kind) continue;
    acc += m.share;
    last = id;
    if (r < acc) return id;
  }
  return last;
}

/** 這個車款的車色：r 是 0~1 的亂數，usual 是一般車色 */
export const paintOf = (id: ModelId, r: number, usual: readonly number[]): number => {
  const { paint, paints = usual } = MODELS[id];
  return paint ?? paints[Math.floor(r * paints.length)];
};
