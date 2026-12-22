import type { EnvironmentPreset } from '../env/presets';

export interface LevelMode {
  id: string;
  name: string;
  description: string;
  env: EnvironmentPreset;
}

/** 路邊的停車場與觀景台：緊貼道路外緣的一塊平地 */
export interface Lot {
  kind: 'viewpoint' | 'rest' | 'summit';
  name: string;
  /** 中心的里程（公尺） */
  s: number;
  side: 1 | -1;
  length: number;
  depth: number;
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
  lots?: Lot[];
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
  /** npm run scan -- --fix 產生的修正（public/levels/<id>/fixes.json） */
  fixes?: LevelFixes;
}

export interface LevelFixes {
  /** 加深切削的路段：里程與長度（公尺） */
  cuts: { s: number; length: number }[];
  /** 路邊設施的高度修正，鍵為「種類:取樣點:側」 */
  props: Record<string, number>;
}
