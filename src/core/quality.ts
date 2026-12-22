import { clamp } from './math';

export type QualityId = 'ultra' | 'high' | 'medium' | 'low';

/** 一個物件控制全部的畫質參數；其他檔案只讀這裡，不自行寫死數值。 */
export interface Quality {
  label: string;
  /** 渲染解析度相對 CSS 像素的倍率；動態解析度只在 min~max 之間調整 */
  scale: { min: number; max: number };
  /** 目標與上限 fps；0 為不鎖 */
  targetFps: number;
  fpsCap: number;
  dynamicScale: boolean;

  cascades: number;
  shadowMap: number;
  shadowFar: number;
  shadowRadius: number;
  lampShadows: boolean;

  /** 關閉時直接畫到畫面，只做色調映射 */
  post: boolean;
  ao: 'off' | 'half' | 'full';
  aa: 'off' | 'fxaa' | 'smaa' | 'taa';
  /** 螢幕空間反射的步進次數，0 為關閉；只作用在濕或結冰的路面 */
  ssrSteps: number;
  godRays: boolean;
  /** 體積霧與體積雲的步進次數，0 為關閉 */
  fogSteps: number;
  cloudSteps: number;
  motionBlur: boolean;
  flare: boolean;
  depthOfField: boolean;

  /** 近處物體之間的反彈光（SSGI）與接觸陰影 */
  ssgi: boolean;
  contactShadows: boolean;
  /** 空氣透視：遠山變藍變淡 */
  aerial: boolean;
  /** 色差、底片顆粒、擋風玻璃眩光 */
  lens: boolean;

  /** 路面：0 單純顆粒、1 PBR 細節與貼花、2 加上視差凹凸 */
  road: 0 | 1 | 2;
  /** 地表依坡度混合岩石、碎石、泥土，並使用高精度岩塊 */
  terrainDetail: boolean;
  /** 鏡頭附近的 3D 草葉密度，0 為關閉 */
  blades: number;
  /** 近處高精度冷杉、遠處 impostor */
  detailedTrees: boolean;
  /** 車漆金屬片與髒污 */
  carDetail: boolean;

  /** 雲海：步進次數大於 0 時用 ray-march，否則用切片 */
  cloudSeaSteps: number;
  /** 雲海切片數 */
  cloudSeaLayers: number;
  rainDrops: number;
  /** 草叢密度 0~1，0 只剩地表貼圖 */
  grass: number;
  /** 樹、石頭、遊客等路邊物件密度 0~1 */
  props: number;
  viewDistance: number;
  /** 長路線分段載入的半徑（公尺）；更遠只剩粗地形與遠山 */
  stream: number;
  /** 地形網格的格子倍率，越大越粗 */
  terrainCell: number;
  /** 改用 MeshLambertMaterial */
  cheapMaterials: boolean;
  /** 車身即時反射：每隔幾幀更新一面，0 為使用天空烘焙貼圖 */
  carReflection: number;
  anisotropy: number;

  /** HRTF 與環境殘響；關閉時只用左右聲像 */
  spatialAudio: boolean;
  /** 同時發聲的聲源上限 */
  voices: number;
}

export const QUALITY: Record<QualityId, Quality> = {
  ultra: {
    label: '超高', scale: { min: 1, max: 1.25 }, targetFps: 60, fpsCap: 0, dynamicScale: true,
    cascades: 4, shadowMap: 4096, shadowFar: 1800, shadowRadius: 2, lampShadows: true,
    post: true, ao: 'half', aa: 'taa', ssrSteps: 44, godRays: true, fogSteps: 24, cloudSteps: 36, motionBlur: true, flare: true, depthOfField: true,
    ssgi: true, contactShadows: true, aerial: true, lens: true, road: 2, terrainDetail: true, blades: 1, detailedTrees: true, carDetail: true, cloudSeaSteps: 26,
    cloudSeaLayers: 1, rainDrops: 6000, grass: 1, props: 1, viewDistance: 16000, stream: 2600, terrainCell: 1, cheapMaterials: false, carReflection: 1, anisotropy: 16, spatialAudio: true, voices: 40,
  },
  high: {
    label: '高', scale: { min: 0.75, max: 1 }, targetFps: 60, fpsCap: 0, dynamicScale: true,
    cascades: 3, shadowMap: 2048, shadowFar: 900, shadowRadius: 1.5, lampShadows: true,
    post: true, ao: 'half', aa: 'smaa', ssrSteps: 26, godRays: true, fogSteps: 14, cloudSteps: 0, motionBlur: true, flare: true, depthOfField: false,
    ssgi: false, contactShadows: false, aerial: false, lens: false, road: 1, terrainDetail: false, blades: 0, detailedTrees: false, carDetail: true, cloudSeaSteps: 0,
    cloudSeaLayers: 14, rainDrops: 4000, grass: 0.5, props: 0.8, viewDistance: 9000, stream: 2200, terrainCell: 1, cheapMaterials: false, carReflection: 0, anisotropy: 8, spatialAudio: true, voices: 32,
  },
  medium: {
    label: '中', scale: { min: 0.6, max: 0.85 }, targetFps: 60, fpsCap: 60, dynamicScale: true,
    cascades: 2, shadowMap: 1024, shadowFar: 260, shadowRadius: 1, lampShadows: false,
    post: true, ao: 'off', aa: 'fxaa', ssrSteps: 0, godRays: false, fogSteps: 0, cloudSteps: 0, motionBlur: false, flare: false, depthOfField: false,
    ssgi: false, contactShadows: false, aerial: false, lens: false, road: 0, terrainDetail: false, blades: 0, detailedTrees: false, carDetail: false, cloudSeaSteps: 0,
    cloudSeaLayers: 8, rainDrops: 2000, grass: 0.2, props: 0.5, viewDistance: 5000, stream: 1600, terrainCell: 1.5, cheapMaterials: false, carReflection: 0, anisotropy: 4, spatialAudio: true, voices: 22,
  },
  low: {
    label: '低', scale: { min: 0.5, max: 0.75 }, targetFps: 30, fpsCap: 30, dynamicScale: true,
    cascades: 1, shadowMap: 1024, shadowFar: 34, shadowRadius: 1, lampShadows: false,
    post: false, ao: 'off', aa: 'off', ssrSteps: 0, godRays: false, fogSteps: 0, cloudSteps: 0, motionBlur: false, flare: false, depthOfField: false,
    ssgi: false, contactShadows: false, aerial: false, lens: false, road: 0, terrainDetail: false, blades: 0, detailedTrees: false, carDetail: false, cloudSeaSteps: 0,
    cloudSeaLayers: 4, rainDrops: 800, grass: 0, props: 0.25, viewDistance: 2200, stream: 1000, terrainCell: 2, cheapMaterials: true, carReflection: 0, anisotropy: 1, spatialAudio: false, voices: 12,
  },
};

export const QUALITY_ORDER: QualityId[] = ['low', 'medium', 'high', 'ultra'];

type Option<T extends Partial<Quality> = Partial<Quality>> = { label: string; set: T };

/** 「自訂」可個別調整的項目。選了就覆蓋 preset 的對應欄位。 */
export const CUSTOM = {
  shadows: {
    label: '陰影品質',
    options: {
      low: { label: '低', set: { cascades: 1, shadowMap: 1024, shadowFar: 34 } },
      medium: { label: '中', set: { cascades: 2, shadowMap: 1024, shadowFar: 260 } },
      high: { label: '高', set: { cascades: 3, shadowMap: 2048, shadowFar: 900 } },
      ultra: { label: '超高', set: { cascades: 4, shadowMap: 4096, shadowFar: 1800 } },
    },
  },
  detail: {
    label: '路面與植被細節',
    options: {
      off: { label: '關', set: { road: 0, terrainDetail: false, blades: 0, detailedTrees: false } },
      on: { label: '開', set: { road: 2, terrainDetail: true, blades: 1, detailedTrees: true } },
    },
  },
  bounce: {
    label: '反彈光與接觸陰影',
    options: { off: { label: '關', set: { ssgi: false, contactShadows: false } }, on: { label: '開', set: { ssgi: true, contactShadows: true, post: true } } },
  },
  reflections: { label: '濕路面反射', options: { off: { label: '關', set: { ssrSteps: 0 } }, on: { label: '開', set: { ssrSteps: 26, post: true } } } },
  volumetric: {
    label: '體積霧與光柱',
    options: { off: { label: '關', set: { fogSteps: 0, godRays: false, cloudSteps: 0 } }, on: { label: '開', set: { fogSteps: 14, godRays: true, post: true } } },
  },
  grass: {
    label: '草叢密度',
    options: { off: { label: '關', set: { grass: 0 } }, low: { label: '20%', set: { grass: 0.2 } }, half: { label: '50%', set: { grass: 0.5 } }, full: { label: '100%', set: { grass: 1 } } },
  },
  view: {
    label: '視距',
    options: {
      short: { label: '2 km', set: { viewDistance: 2200 } },
      mid: { label: '5 km', set: { viewDistance: 5000 } },
      far: { label: '9 km', set: { viewDistance: 9000 } },
      max: { label: '16 km', set: { viewDistance: 16000 } },
    },
  },
  aa: { label: '抗鋸齒', options: { off: { label: '關', set: { aa: 'off' } }, fxaa: { label: 'FXAA', set: { aa: 'fxaa', post: true } }, smaa: { label: 'SMAA', set: { aa: 'smaa', post: true } }, taa: { label: 'TAA', set: { aa: 'taa', post: true } } } },
  motionBlur: { label: '動態模糊', options: { off: { label: '關', set: { motionBlur: false } }, on: { label: '開', set: { motionBlur: true, post: true } } } },
  scale: {
    label: '渲染解析度',
    options: {
      s60: { label: '60%', set: { scale: { min: 0.6, max: 0.6 } } },
      s80: { label: '80%', set: { scale: { min: 0.8, max: 0.8 } } },
      s100: { label: '100%', set: { scale: { min: 1, max: 1 } } },
      s150: { label: '150%', set: { scale: { min: 1.5, max: 1.5 } } },
    },
  },
  fps: {
    label: 'FPS 上限',
    options: {
      f30: { label: '30', set: { fpsCap: 30, targetFps: 30 } },
      f60: { label: '60', set: { fpsCap: 60, targetFps: 60 } },
      f120: { label: '120', set: { fpsCap: 120, targetFps: 120 } },
      free: { label: '不鎖', set: { fpsCap: 0, targetFps: 60 } },
    },
  },
} satisfies Record<string, { label: string; options: Record<string, Option> }>;
export type CustomKey = keyof typeof CUSTOM;
export type CustomGraphics = Partial<Record<CustomKey, string>>;

export const customOptions = (k: CustomKey): Record<string, Option> => CUSTOM[k].options;

export function resolveQuality(id: QualityId, custom: CustomGraphics = {}): Quality {
  const q = { ...QUALITY[id] };
  for (const k of Object.keys(CUSTOM) as CustomKey[]) Object.assign(q, customOptions(k)[custom[k] ?? '']?.set);
  return q;
}

/** 某個自訂項目目前生效的選項：值與 preset 相同的那一個 */
export function activeOption(k: CustomKey, id: QualityId, custom: CustomGraphics): string | null {
  if (custom[k]) return custom[k];
  const q = QUALITY[id] as unknown as Record<string, unknown>;
  const hit = Object.entries(customOptions(k)).find(([, o]) =>
    Object.entries(o.set).every(([f, v]) => (f === 'post' ? true : typeof v === 'number' && f !== 'grass' && k !== 'fps' && k !== 'view' ? !!v === !!q[f] && (k !== 'shadows' || v === q[f]) : JSON.stringify(v) === JSON.stringify(q[f]))),
  );
  return hit?.[0] ?? null;
}

/** 需要重建場景（而不只是後製與燈光）的欄位 */
export const needsScene = (a: Quality, b: Quality) =>
  a.road !== b.road || a.terrainDetail !== b.terrainDetail || a.blades !== b.blades || a.detailedTrees !== b.detailedTrees ||
  a.grass !== b.grass || a.props !== b.props || a.viewDistance !== b.viewDistance || a.terrainCell !== b.terrainCell || a.cheapMaterials !== b.cheapMaterials;

/** 依顯示卡資訊選擇起始畫質。tier 與 fps 來自 detect-gpu 的跑分資料。 */
export function pickQuality(gpu: { tier: number; isMobile?: boolean; fps?: number; gpu?: string }): QualityId {
  if (gpu.isMobile) return gpu.tier >= 3 ? 'medium' : 'low';
  const name = gpu.gpu ?? '';
  if (/rtx\s*(4070|4080|4090|50[789]0|3080|3090)|rx\s*(7800|7900|90\d0)/i.test(name)) return 'ultra';
  if (gpu.tier >= 3) return 'high';
  return gpu.tier === 2 ? 'medium' : 'low';
}

/** 動態解析度：連續偏慢就降、明顯有餘裕才升，兩者之間不動以免來回跳。 */
export class ResolutionGovernor {
  scale: number;
  private avg = 0;
  private wait = 0;
  /** 剛載入時會編譯 shader，前 2 秒不採計 */
  private warmup = 2;

  constructor(private readonly q: Pick<Quality, 'scale' | 'targetFps' | 'dynamicScale'>) {
    this.scale = q.scale.max;
  }

  /** 回傳解析度是否改變 */
  update(dt: number): boolean {
    if (!this.q.dynamicScale || dt <= 0 || dt > 0.25) return false; // 分頁在背景時不採計
    if ((this.warmup -= dt) > 0) return false;
    this.avg = this.avg ? this.avg + (dt - this.avg) * 0.05 : dt;
    this.wait -= dt;
    if (this.wait > 0) return false;
    const budget = 1 / this.q.targetFps;
    let next = this.scale;
    if (this.avg > budget * 1.12) next *= clamp(Math.sqrt(budget / this.avg), 0.85, 0.97);
    else if (this.avg < budget * 1.03) next *= 1.03;
    next = clamp(next, this.q.scale.min, this.q.scale.max);
    if (Math.abs(next - this.scale) < 0.005) return false;
    this.scale = next;
    this.wait = 0.8;
    return true;
  }
}
