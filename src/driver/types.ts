/**
 * 駕駛在車上的掛載點（CarSpec.driver）。座標和 Blender 腳本相同：x 往左、y 離地高度、z 往車頭，公尺。
 * 建車腳本加上 --driver 會印出這些數字。方向盤在哪一邊、排檔桿在哪一邊由座標決定：左駕用右手排檔，右駕用左手。
 */
type P3 = readonly [number, number, number];

export interface DriverMounts {
  /** 駕駛艙地板 */
  floor: number;
  /** 兩側髖關節的中點（座椅在原位、身高 1.75 m 時）與椅背後傾的角度（度） */
  hip: P3;
  recline: number;
  /** 座椅前後可以移動的範圍 [往後, 往前] */
  slide: readonly [number, number];
  /** 車頂內襯的高度（駕駛頭頂上方） */
  roof: number;
  /** 方向盤：中心、後傾角度（度）、半徑、握把粗細（半徑）；握點是 9 點與 3 點鐘再往上抬的角度（度） */
  wheel: { at: P3; lean: number; r: number; tube: number; grip?: number };
  /** 排檔桿：支點與桿頭；gate 是各檔位 [左右, 前後]，左右 -1 最左、1 最右，前後 1 往前、-1 往後 */
  shift?: { kind: 'manual' | 'auto'; pivot: P3; knob: P3; r: number; gate: Record<number, readonly [number, number]>; throw: readonly [number, number] };
  /** 換檔撥片（方向盤座標：x、y、z，右側；左側對稱） */
  paddles?: P3;
  handbrake?: { pivot: P3; grip: P3; tip: P3; r: number };
  /** 踏板面的中心 */
  pedals: { clutch?: P3; brake: P3; throttle: P3 };
  footrest: P3;
  /** 戴上車子附的全罩安全帽（模型的 helmet 節點），頭髮與臉收起來 */
  helmet?: boolean;
  /** 車機螢幕 */
  unit?: P3;
}

/** 五速：一檔左前、五檔右前、倒檔右後 */
export const GATE_5 = { 1: [-1, 1], 2: [-1, -1], 3: [0, 1], 4: [0, -1], 5: [1, 1], [-1]: [1, -1] } as const;
/** 六速：倒檔在一檔的左邊 */
export const GATE_6 = { 1: [-1, 1], 2: [-1, -1], 3: [0, 1], 4: [0, -1], 5: [1, 1], 6: [1, -1], [-1]: [-1.9, 1] } as const;
