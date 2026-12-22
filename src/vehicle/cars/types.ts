/**
 * 一台車的全部資料。新增車輛＝在這個資料夾新增一個檔案並 default export 一個 CarSpec，
 * 物理、外型、聲音與車庫都只讀這裡，不需要改其他程式。
 * 單位：公尺、公斤、秒、牛頓·公尺、弧度。
 */
export interface CarSpec {
  id: string;
  name: string;
  /** 車庫中的順序 */
  order: number;
  description: string;
  engineLabel: string;

  mass: number;
  /** 前軸配重 0~1 */
  frontWeight: number;
  comHeight?: number;
  /** 偏航慣量倍率，越小轉向越靈活 */
  yawInertia: number;
  wheelBase: number;
  track: number;
  wheelRadius: number;
  wheelWidth: number;

  engine: EngineSpec;
  gears: number[];
  reverse: number;
  finalDrive: number;
  shiftTime: number;

  drive: DriveSpec;
  suspension: {
    /** 靜止時的壓縮量；越小越硬 */
    sag: number;
    /** 阻尼比 */
    damping: number;
    /** 防傾桿 N/m */
    rollFront: number;
    rollRear: number;
  };
  tire: {
    gripFront: number;
    gripRear: number;
    /** 抓地峰值時的側滑角 */
    peakFront: number;
    peakRear: number;
    /** 1.2~1.6：越小，超過峰值後越不會突然失去抓地 */
    falloff: number;
    /** 濕滑路面的抓地損失倍率，1 為一般 */
    slickLoss: number;
  };
  brake: { power: number; front: number };
  /** 手煞車時後輪的最大滑移率；越大越容易甩出去 */
  handbrakeSlip: number;
  steer: {
    max: number;
    /** 前輪轉動速度 rad/s */
    rate: number;
    /** 打滿時用到前輪峰值側滑角的幾倍 */
    reach: number;
  };
  /** 風阻係數與正面投影面積（m²） */
  aero: { cd: number; area: number };
  /** 空力下壓力 N/(m/s)²，讓高速彎更穩 */
  downforce?: number;
  /** 車身穩定輔助的強度倍率，預設 1 */
  stability?: number;

  sound: SoundSpec;
  /** 1~10，車庫的雷達圖 */
  ratings: { accel: number; top: number; handling: number; brake: number; drift: number };
  paints: Paint[];
  shape: Shape;
  /** 換成外部模型時填入 public/ 下的路徑，例如 'models/raijin80.glb'；命名規則見 buildCar.ts */
  modelUrl?: string;
}

export interface EngineSpec {
  /** 增壓全開時的扭力曲線 [rpm, N·m] */
  curve: [number, number][];
  idle: number;
  redline: number;
  limiter: number;
  inertia: number;
  turbos?: Turbo[];
}

export interface Turbo {
  /** 這顆渦輪貢獻的扭力比例 */
  share: number;
  /** 開始與完全建立增壓的轉速 */
  from: number;
  full: number;
  /** 建立增壓的時間常數 */
  lag: number;
}

export interface DriveSpec {
  type: 'FWD' | 'RWD' | 'AWD';
  /** 主要驅動軸的限滑：固定預載 N·m 與隨扭力增加的比例 */
  lsdPreload: number;
  lsdRatio: number;
  /** 四驅：分給前輪的扭力、中央差速器各模式的鎖定力、後軸左右扭力分配 */
  awd?: { front: number; center: Record<DiffMode, number>; yaw: number };
}
export const DIFF_MODES = ['tarmac', 'gravel', 'snow'] as const;
export type DiffMode = (typeof DIFF_MODES)[number];
export const DIFF_LABEL: Record<DiffMode, string> = { tarmac: '柏油', gravel: '砂石', snow: '雪地' };

export interface SoundSpec {
  /** 每次四行程循環的點火次數：四缸 4、六缸 6、雙轉子 4 */
  firings: number;
  /** 脈衝寬度佔點火間隔的比例；越寬越圓潤 */
  pulse: number;
  /** 各次點火的強弱差異 0~1，低轉的粗糙感 */
  uneven: number;
  /** 排氣管共鳴 [Hz, 強度, 衰減毫秒] */
  resonance: [number, number, number][];
  /** 全油門紅線時低通濾波的截止頻率 */
  cutoff: number;
  /** 進氣聲 0~1 */
  intake: number;
  /** 渦輪吸氣聲與洩壓閥 0~1 */
  turbo: number;
  /** 收油回火的機率 0~1 */
  crackle: number;
  /** 怠速時不規則抖動 0~1（轉子） */
  brap: number;
  /** 選用：真實錄音循環，依轉速排列。提供後取代合成聲。 */
  samples?: { rpm: number; url: string }[];
}

export interface Paint {
  id: string;
  label: string;
  upper: number;
  lower: number;
  metalness?: number;
}

type P2 = [number, number];
/** 車身產生器的參數。y = 0 為地面，z 向前。 */
export interface Shape {
  front: number;
  rear: number;
  /** 俯視圖四角圓弧半徑 */
  corner: number;
  halfWidth: number;
  taperFront: number;
  taperRear: number;
  /** 前後輪拱外擴 */
  flare?: P2;
  arch: number;
  /** 車頭車尾俯視的弧度 */
  bow: P2;
  /** 曲線用平滑內插（圓潤車身），否則為折線（80 年代的方正） */
  smooth: boolean;
  /** 腰線 [z, y] */
  belt: P2[];
  /** 座艙側面輪廓 [z, y]，由後往前 */
  roof: P2[];
  /** 座艙下緣與上緣的半寬 */
  cabin: P2;
  cowl: number;
  roofFront: number;
  roofRear: number;
  hatchEnd: number;
  /** 上下分色高度 */
  split: number;
  /** 側面往下與往上內縮 */
  tuck: P2;
  sill: number;
  hoodCrown: number;
  open?: boolean;
  /** 側窗，由前往後：[下緣前, 下緣後, 上緣前, 上緣後] */
  windows: [number, number, number, number][];
  /** 車門縫的 z */
  doors: number[];
  roofPaint: 'body' | 'black' | 'ttop';
  bumper: { black: boolean; front: P2; rear: P2; depth: number };
  popup?: { x: number; z: number; w: number; d: number };
  /** 固定式頭燈：高度範圍與左右範圍 */
  lamps?: { y: P2; x: P2 };
  /** 車頭開口：高度範圍、半寬；oval 為橢圓 */
  mouths: { y: P2; w: number; oval?: boolean; mesh?: boolean }[];
  tail: { style: 'bar' | 'blocks' | 'rounds'; y: P2; x: P2; xs?: number[] };
  wing: { style: 'lip' | 'hoop' | 'high'; y: number; z: number; w: number; h?: number } | null;
  hoodVents?: { x: number; z: number; w: number; d: number }[];
  splitter?: boolean;
  skirts?: boolean;
  exhausts: number[];
  plate: { front: number; rear: number };
  rim: { radius: number; spokes: number; color: number };
  waistline?: boolean;
  decal?: string;
}
