import { smoothstep } from '../core/math';
import type { EnvironmentPreset } from '../env/presets';
import type { MotorwayInfo } from './highway';
import type { CityWorld } from './cities';
import type { RoadWidth } from './RoadPath';
import type { Scenery } from './scenery/data';

export interface LevelMode {
  id: string;
  name: string;
  description: string;
  env: EnvironmentPreset;
}

/** 路邊的停車場與觀景台：緊貼道路外緣的一塊平地 */
export interface Lot {
  kind: 'viewpoint' | 'rest' | 'service';
  name: string;
  /** 中心的里程（公尺） */
  s: number;
  side: 1 | -1;
  length: number;
  depth: number;
}

/** OSM 建築物輪廓（關卡區域座標），points 相對於 center */
export interface Building {
  town: string;
  /** 最近的道路里程（公尺） */
  s: number;
  levels: number;
  kind: string;
  name: string | null;
  points: [number, number][];
  center: [number, number];
}

/** 計時檢查點 */
export interface Checkpoint {
  id: string;
  name: string;
  /** 里程（公尺） */
  s: number;
  elevation: number;
}

/** 新增關卡就是新增一個 LevelDefinition。 */
export interface LevelDefinition {
  id: string;
  name: string;
  description?: string;
  /** CatmullRom 控制點 [x, 高度, z]，依行進方向排列。x 向東、z 向南。 */
  points: [number, number, number][];
  /** 環形，或有起點與終點 */
  closed: boolean;
  /** 沒有道路時的大地形高度。省略則為平地加路堤。 */
  macro?: (x: number, z: number) => number;
  terrain?: {
    /** 道路外近景地形的範圍（公尺） */
    margin: number;
    /** 道路整地影響範圍 [開始淡出, 結束] */
    blend: [number, number];
    /** 遠景地形 */
    far: { size: number; cell: number; height: (x: number, z: number) => number };
    /** 在大地形上加細節起伏的振幅 */
    rough: number;
  };
  /** 世界座標 y = 0 的海拔 */
  baseAltitude?: number;
  /** 起點里程（公里），有值時沿路放里程牌 */
  kmStart?: number;
  route?: string;
  /** 區域座標 (0, 0) 的 TWD97 TM2（東、北）；城市與國道有自己的原點，不用填 */
  origin?: [number, number];
  lots?: Lot[];
  /** 沿路的景點配置（sites.ts），由 sitesOn 找出來 */
  sites?: { id: string; name: string; s: number }[];
  /** 隘口兩端管制紅綠燈的停止線（公尺，由小到大）：車多時輪流放行 */
  gates?: [number, number];
  /** 背陽、整段結冰的路段（冬季）[起, 訖] 里程（公尺） */
  glaze?: [number, number][];
  /** 雪季管制點：牌子與柵欄放在哪裡、給哪個方向看、封閉到哪裡 */
  /** 馬路正中間有一根柱子（翠峰管制點的傘棚）：里程，車流經過時往外讓 */
  island?: number;
  closure?: { s: number; dir: 1 | -1; text: string };
  /** 登山口指示牌的里程 */
  trailheads?: { name: string; s: number }[];
  /** 隧道 [起, 訖] 里程（公尺） */
  tunnels?: [number, number][];
  /** 台灣高山公路細節：混用水泥護欄、排水溝、施工路段、單車騎士 */
  highway?: boolean;
  signs?: {
    /** 省道編號，例如「14甲」 */
    route: string;
    speedLimit: number;
    /** 每隔多少公尺海拔立一面標高牌 */
    altitudeStep?: number;
    /** 終點地標 */
    summit?: { title: string; subtitle: string };
  };
  modes: LevelMode[];
  /** 長路線：場景依車子位置分段載入與釋放 */
  stream?: {
    /** 一段的長度（公尺） */
    section: number;
  };
  /** 依序經過的計時檢查點（第一個是起點） */
  checkpoints?: Checkpoint[];
  /** 沿路的路段名稱（小地圖顯示）：從這個里程開始 */
  segments?: { name: string; s: number }[];
  /** 里程對照 [s, 公里]，有值時取代 kmStart + s 的換算 */
  kms?: [number, number][];
  buildings?: Building[];
  /** 途中換了省道的長路線：里程與路線牌依路段不同，優先於 kms、route */
  roads?: RoadSection[];
  /** 橋 [起, 訖] 里程（公尺）：底下不填土、立橋墩 */
  bridges?: [number, number][];
  /** 常年起霧的埡口：s 最濃，往兩邊 reach 公尺散開（陰天、午後才有） */
  fogs?: { s: number; reach: number; /** 晴天也有多少薄霧（0～1） */ always?: number }[];
  /** 前後接著別的關卡，開過去不用載入畫面 */
  leg?: LegInfo;
  /** 從這個里程出發；省略就是路的起點 */
  start?: number;
  /** 國道：多車道單向、中央分隔與隔音牆、交流道與設施，以及換段資訊 */
  motorway?: MotorwayInfo;
  /** 山路：有雙向來車 */
  traffic?: boolean;
  /** 國道兩旁的真實景觀：土地使用與建築 */
  scenery?: Scenery;
  /** 開放世界的城市：points 只是導航路線，場景由 src/city/ 建 */
  city?: CityWorld;
  /** 道路斷面；省略時是山路 */
  width?: RoadWidth;
  /** 新竹 2087（src/neon/）：場景全部自己建 */
  neon?: boolean;
  /** npm run scan -- --fix 產生的修正（public/levels/<id>/fixes.json） */
  fixes?: LevelFixes;
}

/** 一條路上由哪裡到哪裡是哪條省道；里程各算各的，可以遞減 */
export interface RoadSection {
  ref: string;
  from: number;
  to: number;
  kms: [number, number][];
}

/** 長路線的換段資訊（浮動原點）：開到 at 里程就換成那一段 */
export interface LegInfo {
  index: number;
  count: number;
  /** 這一段的里程 0 在整條路線上的里程 */
  from: number;
  prev: { id: string; at: number } | null;
  next: { id: string; at: number } | null;
}

export interface LevelFixes {
  /** 加深切削的路段：里程與長度（公尺） */
  cuts: { s: number; length: number }[];
  /** 路邊設施的高度修正，鍵為「種類:取樣點:側」 */
  props: Record<string, number>;
}

/** 里程 s 在哪條省道上 */
export const sectionAt = (def: Pick<LevelDefinition, 'roads'>, s: number): RoadSection | null => def.roads?.find((r) => s < r.to) ?? def.roads?.at(-1) ?? null;
/** 目前的路線編號 */
export const routeAt = (def: Pick<LevelDefinition, 'roads' | 'route'>, s: number): string => sectionAt(def, s)?.ref ?? def.route ?? '';

/** 里程 s（公尺）換成公里數；有里程對照表時用表內插（真實里程牌不一定等距） */
/** 這個里程的埡口霧有多濃 0~1 */
export const passFog = (def: LevelDefinition, s: number): number => Math.max(0, ...(def.fogs ?? []).map((f) => 1 - smoothstep(0.25, 1, Math.abs(s - f.s) / f.reach)));

export function kmAt(def: Pick<LevelDefinition, 'kmStart' | 'kms' | 'roads'>, s: number): number {
  const t = sectionAt(def, s)?.kms ?? def.kms;
  if (!t?.length) return (def.kmStart ?? 0) + s / 1000;
  let i = 0;
  while (i < t.length - 2 && t[i + 1][0] < s) i++;
  const [s0, k0] = t[i];
  const [s1, k1] = t[Math.min(i + 1, t.length - 1)];
  return s1 === s0 ? k0 + (s - s0) / 1000 : k0 + ((k1 - k0) * (s - s0)) / (s1 - s0);
}

/** kmAt 的反函數：公里數換成里程 s（公尺） */
export function sAtKm(def: Pick<LevelDefinition, 'kmStart' | 'kms'>, km: number): number {
  const t = def.kms;
  if (!t?.length) return (km - (def.kmStart ?? 0)) * 1000;
  // 國3 北上的里程是遞減的
  const dir = t[t.length - 1][1] < t[0][1] ? -1 : 1;
  let i = 0;
  while (i < t.length - 2 && dir * t[i + 1][1] < dir * km) i++;
  const [s0, k0] = t[i];
  const [s1, k1] = t[Math.min(i + 1, t.length - 1)];
  return k1 === k0 ? s0 + (km - k0) * 1000 : s0 + ((s1 - s0) * (km - k0)) / (k1 - k0);
}

/** 霧林帶：天氣好的時候也留著的薄霧 */
export const thinFog = (def: LevelDefinition, s: number): number => Math.max(0, ...(def.fogs ?? []).map((f) => (f.always ?? 0) * (1 - smoothstep(0.35, 1, Math.abs(s - f.s) / f.reach))));
