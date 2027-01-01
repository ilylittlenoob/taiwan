import { smoothstep } from '../core/math';
import type { RGB } from './lighting';

export type Season = 'spring' | 'autumn' | 'winter';

/** 畫面色調，套在色調映射之後 */
export interface Grade {
  /** 乘在暗部與亮部的顏色 */
  shadows: RGB;
  highlights: RGB;
  saturation: number;
  contrast: number;
}

export interface EnvironmentPreset {
  /** 開始的時刻（24 小時制） */
  hour: number;
  /** 每真實秒前進的遊戲分鐘數 */
  timeScale: number;
  season: Season;
  /** 0~1：雲量，會壓低陽光 */
  overcast: number;
  /** 0~1：雨勢與路面濕潤（雨停但路面仍濕時只設 wet） */
  rain: number;
  wet: number;
  /** 地上的積雪 */
  snow: number;
  /** 正在下的雪；省略時為 snow × 0.35 */
  snowfall?: number;
  /** 風力倍率，省略為 1 */
  wind?: number;
  /** 天空散射：高海拔 turbidity 低、rayleigh 高，天空更藍更清 */
  turbidity: number;
  rayleigh: number;
  cloudCover: number;
  /** 雲影在山坡上移動的強度 */
  cloudShadow: number;
  fogDensity: number;
  /** 谷地濃霧：y 以下最濃 */
  valleyFog?: { y: number; density: number; falloff: number };
  /** 遠方的山脈剪影，沒有遠景地形的關卡使用 */
  silhouettes?: boolean;
  cloudSea?: { y: number; thickness: number; bankDensity: number };
  /** 一路從三千公尺開到海邊的關卡：雲、霧、積雪依車子的高度連續變化。low、high 是積雪開始與全白的高度（世界 y） */
  descent?: { low: number; high: number };
  /** 午後上坡霧：雲海沿山谷湧升，能見度忽高忽低 */
  upslope?: boolean;
  godRays: number;
  /** 夜裡城市的光照亮雲層與霧：加在地平線與天光上 */
  cityGlow?: RGB;
  /** 關卡原本的天氣就有閃電 */
  storm?: boolean;
  grade: Grade;
}

const NEUTRAL: Grade = { shadows: [1, 1, 1], highlights: [1, 1, 1], saturation: 1.05, contrast: 1.04 };

export const BASE: EnvironmentPreset = {
  hour: 15.6, timeScale: 0.04, season: 'spring', overcast: 0, rain: 0, wet: 0, snow: 0,
  turbidity: 3, rayleigh: 1.2, cloudCover: 0.4, cloudShadow: 0.45, fogDensity: 0.0008, godRays: 0.5, grade: NEUTRAL,
};

export const CLEAR_DAY: EnvironmentPreset = { ...BASE, silhouettes: true };

/** 武嶺的三種模式。高海拔空氣稀薄，天空比平地更深更藍。 */
const ALPINE: EnvironmentPreset = {
  ...BASE, turbidity: 0.8, rayleigh: 2.1, cloudCover: 0.3, cloudShadow: 0.55, fogDensity: 0.00006,
  valleyFog: { y: 0, density: 0.0035, falloff: 0.03 },
  cloudSea: { y: -30, thickness: 60, bankDensity: 0.008 },
};
export const WULING_DAWN: EnvironmentPreset = {
  ...ALPINE, hour: 6.6, godRays: 0.8,
  grade: { shadows: [0.98, 0.99, 1.03], highlights: [1.04, 1.0, 0.95], saturation: 1.12, contrast: 1.06 },
};
export const WULING_AFTERNOON: EnvironmentPreset = {
  ...ALPINE, hour: 14.6, season: 'autumn', overcast: 0.45, cloudCover: 0.65, cloudShadow: 0.3, upslope: true,
  cloudSea: { y: -30, thickness: 80, bankDensity: 0.03 },
  grade: { shadows: [0.98, 1, 1.04], highlights: [1, 1, 1], saturation: 0.94, contrast: 1 },
};
/** 冬天到春天的凌晨，銀河從東南方升起 */
export const WULING_NIGHT: EnvironmentPreset = {
  ...ALPINE, hour: 2.6, timeScale: 0.1, cloudCover: -0.3, cloudShadow: 0, godRays: 0,
  grade: { shadows: [0.96, 0.99, 1.06], highlights: [1, 1, 1], saturation: 1.05, contrast: 1.05 },
};
export const WULING_WINTER: EnvironmentPreset = {
  ...ALPINE, hour: 9.2, season: 'winter', snow: 1, cloudCover: 0.35,
  grade: { shadows: [0.93, 0.98, 1.09], highlights: [1, 1, 1.02], saturation: 0.96, contrast: 1.05 },
};

/** 武嶺關卡的世界 y = 0 是海拔 2749 m */
const WULING_DATUM = 2749;
/** 武嶺的光影搬到跨海拔的長路：雲海放在同樣的海拔，積雪從 1,700 m 開始。datum 是世界 y = 0 的海拔 */
export const descend = (env: EnvironmentPreset, datum: number): EnvironmentPreset => ({
  ...env,
  descent: { low: 1700 - datum, high: 2500 - datum },
  ...(env.cloudSea && { cloudSea: { ...env.cloudSea, y: env.cloudSea.y + WULING_DATUM - datum } }),
});
/** 這個高度積了多少雪 0~1（乘上 preset.snow） */
export const snowAt = (env: EnvironmentPreset, y: number): number => (env.descent ? smoothstep(env.descent.low, env.descent.high, y) : 1);

/**
 * 尚未製作場景的關卡，先備好光影設定；場景完成後放進 LevelDefinition.env 即可。
 */
export const PLANNED: Record<'beiyi' | 'alishan' | 'taroko' | 'qingshui', EnvironmentPreset> = {
  /** 九彎十八拐：雨後午後，濕路、綠調、偶爾露出陽光 */
  beiyi: { ...BASE, hour: 15, overcast: 0.35, wet: 0.85, cloudCover: 0.6, cloudShadow: 0.8, fogDensity: 0.0025, godRays: 0.7, grade: { shadows: [0.92, 1.05, 0.96], highlights: [0.99, 1.03, 0.97], saturation: 1.08, contrast: 1.05 } },
  /** 阿里山：清晨濃霧，光束穿過柳杉 */
  alishan: { ...BASE, hour: 6.8, cloudCover: 0.2, cloudShadow: 0, fogDensity: 0.012, godRays: 1, grade: { shadows: [0.93, 1.02, 1.05], highlights: [1.06, 1.01, 0.92], saturation: 0.98, contrast: 1.02 } },
  /** 太魯閣：正午陽光只照到峽谷頂端，隧道內為橘色鈉燈 */
  taroko: { ...BASE, hour: 12.4, fogDensity: 0.0012, godRays: 0.8, grade: { shadows: [0.92, 0.98, 1.06], highlights: [1.03, 1.01, 0.96], saturation: 1, contrast: 1.12 } },
  /** 清水斷崖：黃昏，海面映著夕陽 */
  qingshui: { ...BASE, hour: 17.4, turbidity: 5, rayleigh: 2.4, cloudCover: 0.45, fogDensity: 0.0006, godRays: 0.9, grade: { shadows: [0.98, 0.95, 1.08], highlights: [1.09, 0.99, 0.88], saturation: 1.14, contrast: 1.06 } },
};
