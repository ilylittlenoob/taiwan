import type { DriverMounts } from '../../driver/types';
import type { ZeroBuild } from '../custom/parts';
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
  /** 雙離合變速箱：換檔時另一組離合器已經接上，動力幾乎不中斷 */
  dct?: boolean;
  /** 選用：設定成自排時改用這組變速箱（例如手排車的八速自排版本） */
  auto?: Gearbox;
  /** 變速箱名稱，車庫顯示用，例如「6 速手排」 */
  gearboxLabel?: string;
  /** 引擎位置，車庫顯示用 */
  layout?: 'front' | 'mid' | 'rear';
  /** 選用：四輪轉向。高速時後輪與前輪同向轉 ratio 倍，車速 from～full（m/s）之間逐漸加入 */
  rearSteer?: { ratio: number; from: number; full: number };

  drive: DriveSpec;
  suspension: {
    /** 靜止時的壓縮量；越小越硬 */
    sag: number;
    /** 阻尼比 */
    damping: number;
    /** 防傾桿 N/m */
    rollFront: number;
    rollRear: number;
    /** 選用：可升降懸吊，各驅動模式的車高變化（公尺） */
    lift?: Record<DiffMode, number>;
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
  /**
   * 選用：輪胎與煞車要暖到工作溫度（賽車）。cold 是常溫時剩下的抓地比例；
   * tyre、brake 是工作溫度的範圍（攝氏），低於或高於都會變差。沒有填的車不受溫度影響。
   */
  warmup?: { cold: number; tyre: [number, number]; brake: [number, number] };
  /** 選用：底板離地的高度（公尺），被壓到底會磨地、冒火花並拖慢車速 */
  floorGap?: number;
  /** 選用：引擎過熱。load 是全油門紅線時的發熱，長時間超過 1 會掉馬力 */
  cooling?: { load: number };
  /** 選用：車身比原本高（正）或低（負）多少公尺 */
  ride?: number;
  /** Zero Custom：這台車的改裝內容 */
  custom?: ZeroBuild;
  /** 車身穩定輔助的強度倍率，預設 1 */
  stability?: number;

  sound: SoundSpec;
  /** 1~10，車庫的雷達圖 */
  ratings: { accel: number; top: number; handling: number; brake: number; drift: number };
  paints: Paint[];
  shape: Shape;
  /** 電動車：單速直驅、沒有離合器與怠速。regen：放開油門時的回充扭力（佔最大扭力的比例） */
  electric?: { regen: number };
  /** 換成外部模型時填入 public/ 下的路徑，例如 'models/yoruha-{lod}.glb'（{lod} 換成 0~3 級）；命名規則見 glbCar.ts */
  modelUrl?: string;
  /** 外部模型：駕駛眼睛、頭燈（左側）的位置 [x, 離地高度, z] */
  eye?: [number, number, number];
  lamp?: [number, number, number];
  /** Yoke 方向盤：打到底時轉的角度（弧度）；沒有填就是一般方向盤 */
  yoke?: number;
  /** 外部模型的座艙：螢幕版面、車門、儀表光 */
  cabin?: GlbCabin;
  /** 駕駛的掛載點；沒有的車不顯示駕駛 */
  driver?: DriverMounts;
  /** 油電混合：曲線是引擎加馬達的總輸出；regen 是放開油門時的回充扭力（佔最大扭力的比例） */
  hybrid?: { regen: number };
}

/** Blender 車款的座艙（glbCar.ts、ui/headunit/carScreens.ts） */
export interface GlbCabin {
  /** 儀表螢幕的版面：弧形全景、類比儀表中間的小方塊、映像管、軍規多螢幕；analog 是一般車的指針儀表（有些車中間有小螢幕）；formula 只有方向盤上的螢幕；volt 整塊數位儀表（顯示四個輪子的扭力）；race 賽車數位儀表 */
  screen: 'jet' | 'street' | 'crt' | 'mil' | 'analog' | 'formula' | 'volt' | 'race';
  /** 轉速表的最大值（rpm）；沒有填就依紅線決定 */
  tacho?: number;
  /** 車門：剪刀門往上掀，或一般往外開；單座賽車沒有車門、玻璃與雨刷 */
  doors: 'scissor' | 'swing' | 'none';
  /** 儀表與氣氛燈照亮車內：線性顏色、三個發光點（y 是離地高度）、車室範圍 [半寬, 後, 前] */
  glow: { color: [number, number, number]; at: [number, number, number][]; room: [number, number, number] };
  /** 底盤燈的顏色（線性），照在車子底下的路面 */
  under?: [number, number, number];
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
  awd?: {
    front: number;
    center: Record<DiffMode, number>;
    yaw: number;
    /** 電子分配：後輪比前輪打滑時，前輪扭力往 max 增加；rate 是每秒能改變的比例（分配速度） */
    active?: { max: number; rate: number };
    /** 選用：每輪一具馬達，各自依抓地力分配扭力；沒有差速器，打滑的那一輪自己收力 */
    quad?: boolean;
    /** 選用：各模式的名稱與前輪基本分配；rwd 為 true 時前輪完全脫開（兩驅模式） */
    modes?: Partial<Record<DiffMode, { label: string; front?: number; rwd?: boolean }>>;
  };
}

/** 一組變速箱：前進檔齒比、終傳比、換檔時間 */
export interface Gearbox {
  gears: number[];
  finalDrive: number;
  shiftTime: number;
  dct?: boolean;
  label?: string;
}

/** 這台車在某個差速器模式下的名稱 */
export const diffLabel = (car: CarSpec, mode: DiffMode): string => car.drive.awd?.modes?.[mode]?.label ?? DIFF_LABEL[mode];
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
  /** 兩排汽缸各自排氣的時間差（點火間隔的比例），水平對臥與 V 型引擎的低沉起伏 */
  banks?: number;
  /** 電動馬達：用平滑的電磁音，不用汽缸爆發 */
  motor?: boolean;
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
  /** 前、後葉子板高出引擎蓋與行李箱的量（公尺）：跑車的蛙眼、寬體 */
  fenders?: P2;
  /**
   * 貼在車身表面的圖形：頭燈、水箱罩、進氣口、尾燈、飾條。有設定時取代 lamps、mouths、tail 的簡易造型。
   * front／rear：車頭、車尾展開圖，u 是從中央沿車身輪廓量的距離（正為 +X 側），y 是離地高度。
   * hood／deck：俯視座標 (x, z)，貼在引擎蓋、行李箱上。
   */
  graphics?: Graphic[];
  /** 後照鏡：z 位置、高度（離腰線）、造型 */
  mirror?: { z: number; y?: number; style: 'classic' | 'aero' | 'stalk' };
  /** 內裝 */
  interior?: Interior;
}

export type GraphicMat = 'lens' | 'tail' | 'reverse' | 'amber' | 'drl' | 'black' | 'gloss' | 'chrome' | 'paint' | 'grille' | 'carbon';

export interface Graphic {
  on: 'front' | 'rear' | 'hood' | 'deck';
  /** 多邊形頂點（展開圖座標）；或 circle：[中心 u, 中心 y, 半徑] */
  pts?: P2[];
  circle?: [number, number, number];
  /** 多邊形轉角的圓角半徑 */
  round?: number;
  mat: GraphicMat;
  /** 離車身表面的距離（公尺），越大的疊在越上面；預設 0.004 */
  out?: number;
  /** 左右對稱各一個（預設）；false 時只畫一個（通常在中央） */
  mirror?: boolean;
}

/** 內裝造型：儀表板形式、內裝顏色、座椅、方向盤 */
export interface Interior {
  dash: 'retro' | 'modern' | 'race';
  /** 內裝主色、座椅顏色、飾板顏色 */
  color: number;
  seat: number;
  trim: number;
  seats: 'cloth' | 'bucket' | 'sport';
  /** 方向盤：三幅、四幅、賽車（平底） */
  wheel: 'three' | 'four' | 'flat';
  /** 中控台：手排桿、自排桿或旋鈕 */
  shifter: 'manual' | 'auto';
  /** 防滾籠 */
  cage?: boolean;
}
