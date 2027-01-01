export type QualityId = 'ultra' | 'high' | 'medium' | 'low';

/**
 * 一個物件控制全部的畫質參數；其他檔案只讀這裡，不自行寫死數值。
 * 等級只決定畫多少東西、畫得多細；渲染解析度在 resolution.ts，和等級無關，不可放進來。
 */
export interface Quality {
  label: string;
  /** 目標與上限 fps；0 為不鎖 */
  targetFps: number;
  fpsCap: number;

  cascades: number;
  shadowMap: number;
  shadowFar: number;
  shadowRadius: number;
  /** 靜態物體的陰影烘焙成一張（半徑公尺），走一段路才重畫；0 為關閉。近處的即時陰影另外算 */
  bakedShadow: number;
  lampShadows: boolean;

  /** 光暈 */
  bloom: boolean;
  ao: 'off' | 'half' | 'full';
  /** 每個等級都要有抗鋸齒，最少 FXAA */
  aa: 'fxaa' | 'smaa' | 'taa';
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
  /** Blender 模型的精細度：0 約 43 萬面、1 約 16 萬、2 約 7 萬、3 約 3 萬（手機） */
  carLod: 0 | 1 | 2 | 3;

  /** 雲海：步進次數大於 0 時用 ray-march，否則用切片 */
  cloudSeaSteps: number;
  /** 雲海切片數 */
  cloudSeaLayers: number;
  rainDrops: number;
  /** 草叢密度 0~1，0 只剩地表貼圖 */
  grass: number;
  /** 樹、石頭、遊客等路邊物件密度 0~1 */
  props: number;
  /** 雨雪、排氣、輪胎煙的數量 0~1 */
  particles: number;
  /** AI 車流的數量 0~1 */
  traffic: number;
  /** 路上的車用最精細、中等模型的距離（公尺），再遠用最粗的 */
  trafficLod: [number, number];
  /** 路人的精細度用到幾公尺；crowd 是車子附近的路人數 */
  crowdLod: [number, number];
  crowd: number;
  /** 城市的街景（招牌、冷氣機、電線、機車、近處的樹）顯示半徑，公尺 */
  streetRange: number;
  /** 關閉時街景只留路燈、電線桿與停著的車，建築是方塊加窗戶 */
  streetDetail: boolean;
  /** 視距；更遠的地方由霧遮住（fogWall） */
  viewDistance: number;
  /** 用霧遮住視距以外，只留下淡淡的遠山剪影 */
  fogWall: boolean;
  /** 長路線分段載入的半徑（公尺）；更遠只剩粗地形與遠山 */
  stream: number;
  /** 地形網格的格子倍率，越大越粗 */
  terrainCell: number;
  /** 改用 MeshLambertMaterial */
  cheapMaterials: boolean;
  /** 車身即時反射：每隔幾幀更新一面，0 為使用天空烘焙貼圖 */
  carReflection: number;
  anisotropy: number;

  /** 新竹 2087：每個像素最多算幾盞招牌燈（0 改用預先烘焙的光）、街燈投影的盞數、路面即時鏡像、招牌圖集寬度、模型細節 0～2 */
  neonLights: number;
  neonShadows: number;
  neonMirror: boolean;
  neonSigns: number;
  neonDetail: 0 | 1 | 2;
  /** 2087：精細店面的半徑（公尺） */
  neonRange: number;

  /** HRTF 與環境殘響；關閉時只用左右聲像 */
  spatialAudio: boolean;
  /** 同時發聲的聲源上限 */
  voices: number;
}

export const QUALITY: Record<QualityId, Quality> = {
  ultra: {
    label: '超高', targetFps: 100, fpsCap: 0,
    cascades: 4, shadowMap: 4096, shadowFar: 4000, shadowRadius: 2, bakedShadow: 0, lampShadows: true,
    bloom: true, ao: 'half', aa: 'taa', ssrSteps: 44, godRays: true, fogSteps: 24, cloudSteps: 36, motionBlur: true, flare: true, depthOfField: false,
    ssgi: true, contactShadows: true, aerial: true, lens: true, road: 2, terrainDetail: true, blades: 1, detailedTrees: true, carDetail: true, cloudSeaSteps: 26,
    cloudSeaLayers: 1, rainDrops: 6000, grass: 1, props: 1, particles: 1, traffic: 1, trafficLod: [45, 150], crowdLod: [14, 45], crowd: 90, streetRange: 640, streetDetail: true, viewDistance: 8000, fogWall: false,
    stream: 2600, terrainCell: 1, cheapMaterials: false, carLod: 0, carReflection: 2, anisotropy: 16, neonLights: 12, neonShadows: 2, neonMirror: true, neonSigns: 4096, neonDetail: 2, neonRange: 170,
    spatialAudio: true, voices: 40,
  },
  high: {
    label: '高', targetFps: 60, fpsCap: 0,
    cascades: 3, shadowMap: 2048, shadowFar: 900, shadowRadius: 1.5, bakedShadow: 0, lampShadows: true,
    bloom: true, ao: 'half', aa: 'smaa', ssrSteps: 26, godRays: false, fogSteps: 14, cloudSteps: 0, motionBlur: false, flare: true, depthOfField: false,
    ssgi: false, contactShadows: false, aerial: false, lens: false, road: 1, terrainDetail: false, blades: 0, detailedTrees: false, carDetail: true, cloudSeaSteps: 0,
    cloudSeaLayers: 14, rainDrops: 4200, grass: 0.6, props: 0.6, particles: 0.7, traffic: 0.8, trafficLod: [30, 110], crowdLod: [10, 34], crowd: 64, streetRange: 450, streetDetail: true, viewDistance: 5000, fogWall: false,
    stream: 2200, terrainCell: 1, cheapMaterials: false, carLod: 1, carReflection: 0, anisotropy: 16, neonLights: 8, neonShadows: 2, neonMirror: false, neonSigns: 4096, neonDetail: 2, neonRange: 150,
    spatialAudio: true, voices: 32,
  },
  medium: {
    label: '中', targetFps: 60, fpsCap: 60,
    cascades: 2, shadowMap: 1024, shadowFar: 200, shadowRadius: 1, bakedShadow: 0, lampShadows: false,
    bloom: true, ao: 'off', aa: 'fxaa', ssrSteps: 0, godRays: false, fogSteps: 0, cloudSteps: 0, motionBlur: false, flare: false, depthOfField: false,
    ssgi: false, contactShadows: false, aerial: false, lens: false, road: 0, terrainDetail: false, blades: 0, detailedTrees: false, carDetail: false, cloudSeaSteps: 0,
    cloudSeaLayers: 8, rainDrops: 2400, grass: 0.3, props: 0.3, particles: 0.4, traffic: 0.5, trafficLod: [18, 70], crowdLod: [6, 22], crowd: 36, streetRange: 220, streetDetail: true, viewDistance: 3000, fogWall: true,
    stream: 1600, terrainCell: 1.5, cheapMaterials: false, carLod: 2, carReflection: 0, anisotropy: 8, neonLights: 0, neonShadows: 0, neonMirror: false, neonSigns: 2048, neonDetail: 1, neonRange: 110,
    spatialAudio: true, voices: 22,
  },
  low: {
    label: '低', targetFps: 60, fpsCap: 60,
    cascades: 1, shadowMap: 1024, shadowFar: 50, shadowRadius: 1, bakedShadow: 260, lampShadows: false,
    bloom: false, ao: 'off', aa: 'fxaa', ssrSteps: 0, godRays: false, fogSteps: 0, cloudSteps: 0, motionBlur: false, flare: false, depthOfField: false,
    ssgi: false, contactShadows: false, aerial: false, lens: false, road: 0, terrainDetail: false, blades: 0, detailedTrees: false, carDetail: false, cloudSeaSteps: 0,
    cloudSeaLayers: 4, rainDrops: 1200, grass: 0.06, props: 0.15, particles: 0.2, traffic: 0.2, trafficLod: [8, 36], crowdLod: [0, 10], crowd: 18, streetRange: 130, streetDetail: false, viewDistance: 1500, fogWall: true,
    stream: 1100, terrainCell: 2, cheapMaterials: true, carLod: 3, carReflection: 0, anisotropy: 8, neonLights: 0, neonShadows: 0, neonMirror: false, neonSigns: 2048, neonDetail: 0, neonRange: 70,
    spatialAudio: false, voices: 12,
  },
};

export const QUALITY_ORDER: QualityId[] = ['low', 'medium', 'high', 'ultra'];

type Option<T extends Partial<Quality> = Partial<Quality>> = { label: string; set: T };

/** 「自訂」可個別調整的項目。選了就覆蓋 preset 的對應欄位。 */
export const CUSTOM = {
  shadows: {
    label: '陰影品質',
    options: {
      low: { label: '低', set: { cascades: 1, shadowMap: 1024, shadowFar: 50, bakedShadow: 260 } },
      medium: { label: '中', set: { cascades: 2, shadowMap: 1024, shadowFar: 200, bakedShadow: 0 } },
      high: { label: '高', set: { cascades: 3, shadowMap: 2048, shadowFar: 900, bakedShadow: 0 } },
      ultra: { label: '超高', set: { cascades: 4, shadowMap: 4096, shadowFar: 4000, bakedShadow: 0 } },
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
    options: { off: { label: '關', set: { ssgi: false, contactShadows: false } }, on: { label: '開', set: { ssgi: true, contactShadows: true } } },
  },
  reflections: { label: '濕路面反射', options: { off: { label: '關', set: { ssrSteps: 0 } }, on: { label: '開', set: { ssrSteps: 26 } } } },
  neon: {
    label: '2087 路面鏡像與街燈陰影',
    options: { off: { label: '關', set: { neonMirror: false, neonShadows: 0 } }, on: { label: '開', set: { neonMirror: true, neonShadows: 2 } } },
  },
  volumetric: {
    label: '體積霧與光柱',
    options: { off: { label: '關', set: { fogSteps: 0, godRays: false, cloudSteps: 0 } }, on: { label: '開', set: { fogSteps: 14, godRays: true } } },
  },
  grass: {
    label: '草叢密度',
    options: { off: { label: '關', set: { grass: 0 } }, low: { label: '30%', set: { grass: 0.3 } }, half: { label: '60%', set: { grass: 0.6 } }, full: { label: '100%', set: { grass: 1 } } },
  },
  view: {
    label: '視距',
    options: {
      short: { label: '1.5 km', set: { viewDistance: 1500, fogWall: true } },
      mid: { label: '3 km', set: { viewDistance: 3000, fogWall: true } },
      far: { label: '5 km', set: { viewDistance: 5000, fogWall: false } },
      max: { label: '8 km', set: { viewDistance: 8000, fogWall: false } },
    },
  },
  aa: { label: '抗鋸齒', options: { fxaa: { label: 'FXAA', set: { aa: 'fxaa' } }, smaa: { label: 'SMAA', set: { aa: 'smaa' } }, taa: { label: 'TAA', set: { aa: 'taa' } } } },
  motionBlur: { label: '動態模糊', options: { off: { label: '關', set: { motionBlur: false } }, on: { label: '開', set: { motionBlur: true } } } },
  fps: {
    label: 'FPS 上限',
    options: {
      f30: { label: '30', set: { fpsCap: 30, targetFps: 30 } },
      f60: { label: '60', set: { fpsCap: 60, targetFps: 60 } },
      f120: { label: '120', set: { fpsCap: 120, targetFps: 120 } },
      free: { label: '不鎖', set: { fpsCap: 0 } },
    },
  },
} satisfies Record<string, { label: string; options: Record<string, Option> }>;
export type CustomKey = keyof typeof CUSTOM;
export type CustomGraphics = Partial<Record<CustomKey, string>>;

export const customOptions = (k: CustomKey): Record<string, Option> => CUSTOM[k].options;

/** mobile：手機與平板的低、中畫質鎖 30 fps，穩定比較重要，也比較不燙 */
export function resolveQuality(id: QualityId, custom: CustomGraphics = {}, mobile = false): Quality {
  const q = { ...QUALITY[id] };
  if (mobile && (id === 'low' || id === 'medium')) q.fpsCap = q.targetFps = 30;
  for (const k of Object.keys(CUSTOM) as CustomKey[]) Object.assign(q, customOptions(k)[custom[k] ?? '']?.set);
  return q;
}

/** 某個自訂項目目前生效的選項：值與 preset 相同的那一個 */
export function activeOption(k: CustomKey, id: QualityId, custom: CustomGraphics): string | null {
  if (custom[k]) return custom[k];
  const q = QUALITY[id] as unknown as Record<string, unknown>;
  const hit = Object.entries(customOptions(k)).find(([, o]) =>
    Object.entries(o.set).every(([f, v]) =>
      // 開關類的步數（例如反射）只看有沒有開
      typeof v === 'number' && /^(ssrSteps|fogSteps|cloudSteps|blades|road)$/.test(f) ? !!v === !!q[f] : v === q[f]),
  );
  return hit?.[0] ?? null;
}

/** 需要重建場景（而不只是後製與燈光）的欄位 */
export const needsScene = (a: Quality, b: Quality) =>
  a.road !== b.road || a.terrainDetail !== b.terrainDetail || a.blades !== b.blades || a.detailedTrees !== b.detailedTrees ||
  a.grass !== b.grass || a.props !== b.props || a.viewDistance !== b.viewDistance || a.terrainCell !== b.terrainCell || a.stream !== b.stream ||
  a.streetRange !== b.streetRange || a.streetDetail !== b.streetDetail || a.traffic !== b.traffic || a.trafficLod[0] !== b.trafficLod[0] || a.crowdLod[1] !== b.crowdLod[1] || a.crowd !== b.crowd || a.cheapMaterials !== b.cheapMaterials ||
  a.neonLights !== b.neonLights || a.neonShadows !== b.neonShadows || a.neonMirror !== b.neonMirror || a.neonSigns !== b.neonSigns || a.neonDetail !== b.neonDetail || a.neonRange !== b.neonRange;

/** 依顯示卡資訊選擇起始畫質。tier 與 fps 來自 detect-gpu 的跑分資料。 */
export function pickQuality(gpu: { tier: number; isMobile?: boolean; fps?: number; gpu?: string }): QualityId {
  if (gpu.isMobile) return gpu.tier >= 3 ? 'medium' : 'low';
  const name = gpu.gpu ?? '';
  if (/rtx\s*(4070|4080|4090|50[789]0|3080|3090)|rx\s*(7800|7900|90\d0)/i.test(name)) return 'ultra';
  if (gpu.tier >= 3) return 'high';
  return gpu.tier === 2 ? 'medium' : 'low';
}
