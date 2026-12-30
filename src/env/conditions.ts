import { clamp, lerp, smoothstep } from '../core/math';
import type { EnvironmentPreset } from './presets';
import type { Weather, WeatherKind } from './WeatherService';

/** 天空與路面的天氣狀態。null 的項目沿用關卡原本的設定。 */
export interface Conditions {
  /** 雲量、烏雲 0~1 */
  cloud: number;
  overcast: number;
  /** 雨勢、雪勢 0~1 */
  rain: number;
  snow: number;
  /** 霧的最低濃度（FogExp2） */
  fog: number;
  /** 風力倍率 */
  wind: number;
  thunder: boolean;
}

/** 能見度（公尺）→ 指數平方霧的濃度：到能見度的距離剩 5% */
export const fogFor = (visibility: number) => (visibility >= 20000 ? 0 : clamp(1.73 / Math.max(120, visibility), 0, 0.0145));

export const KINDS: Record<WeatherKind, Conditions> = {
  晴: { cloud: 0.15, overcast: 0, rain: 0, snow: 0, fog: 0, wind: 0.8, thunder: false },
  多雲: { cloud: 0.6, overcast: 0.15, rain: 0, snow: 0, fog: 0, wind: 1, thunder: false },
  陰: { cloud: 1, overcast: 0.8, rain: 0, snow: 0, fog: 0.0002, wind: 1, thunder: false },
  濃霧: { cloud: 0.8, overcast: 0.6, rain: 0, snow: 0, fog: fogFor(180), wind: 0.3, thunder: false },
  小雨: { cloud: 0.95, overcast: 0.7, rain: 0.3, snow: 0, fog: 0.0005, wind: 1, thunder: false },
  中雨: { cloud: 1, overcast: 0.85, rain: 0.6, snow: 0, fog: 0.001, wind: 1.3, thunder: false },
  大雨: { cloud: 1, overcast: 1, rain: 1, snow: 0, fog: 0.0022, wind: 1.8, thunder: false },
  雷雨: { cloud: 1, overcast: 1, rain: 0.9, snow: 0, fog: 0.0016, wind: 2, thunder: true },
  小雪: { cloud: 0.95, overcast: 0.65, rain: 0, snow: 0.4, fog: 0.0009, wind: 0.8, thunder: false },
  大雪: { cloud: 1, overcast: 0.9, rain: 0, snow: 1, fog: 0.004, wind: 1.5, thunder: false },
};

/** 即時天氣：以觀測數字為主，種類補足數字沒說的 */
export function fromLive(w: Weather): Conditions {
  const k = KINDS[w.kind];
  const cover = clamp(w.cloudCover / 100, 0, 1);
  const wet = w.precipitation > 0 && !k.snow;
  return {
    cloud: Math.max(cover, k.rain || k.snow ? 0.8 : 0),
    overcast: Math.max(smoothstep(0.55, 1, cover) * 0.85, k.rain || k.snow ? k.overcast : 0),
    // 0.5 mm/h 毛毛雨、10 mm/h 以上是大雨
    rain: wet ? clamp(0.18 + Math.sqrt(w.precipitation / 10) * 0.8, 0.2, 1) : k.rain * 0.7,
    snow: k.snow,
    fog: fogFor(w.visibility),
    wind: clamp(0.5 + w.windSpeed / 20, 0.4, 2.5),
    thunder: k.thunder,
  };
}

/** 逐漸變化的速率（每秒走完剩下的比例）。路面乾得比濕得慢，積雪更慢 */
const EASE = { sky: 0.12, wetting: 0.045, drying: 0.006, settling: 0.012, melting: 0.004 };

/**
 * 把天氣套到環境設定 p 上（每幀呼叫）。base 是關卡原本的設定；c 為 null 時回到 base。
 * speed 是時間流速的倍率：縮時的時候天氣也變得快。instant：剛進關卡或剛選，不用等。
 */
export function applyConditions(p: EnvironmentPreset, base: EnvironmentPreset, c: Conditions | null, dt: number, instant = false): void {
  const go = (from: number, to: number, rate: number) => (instant ? to : lerp(to, from, Math.exp(-rate * dt)));
  const cloudy = c ? c.overcast : base.overcast;
  p.overcast = go(p.overcast, cloudy, EASE.sky);
  p.cloudCover = go(p.cloudCover, c ? lerp(-0.2, 0.7, c.cloud) : base.cloudCover, EASE.sky);
  p.cloudShadow = go(p.cloudShadow, c ? 0.75 * c.cloud * (1 - c.overcast) : base.cloudShadow, EASE.sky);
  p.fogDensity = go(p.fogDensity, c ? Math.max(base.rain ? 0.0008 : base.fogDensity, c.fog) : base.fogDensity, EASE.sky);
  p.rain = go(p.rain, c ? c.rain : base.rain, EASE.sky);
  // 下雪的量和地上的積雪分開：雪停了還會積著
  p.snowfall = go(p.snowfall ?? base.snow * 0.35, c ? c.snow * 0.7 : base.snow * 0.35, EASE.sky);
  const wet = c ? (c.rain > 0 ? clamp(0.45 + c.rain, 0, 1) : 0) : base.wet;
  p.wet = go(p.wet, wet, wet > p.wet ? EASE.wetting : EASE.drying);
  // 自己下的雪會積起來；沒下雪時維持關卡原本的積雪（冬季的山路）
  const snow = c ? Math.max(c.snow > 0 ? 0.35 + 0.65 * c.snow : 0, c.rain > 0 ? 0 : base.snow) : base.snow;
  p.snow = go(p.snow, snow, snow > p.snow ? EASE.settling : EASE.melting);
  p.wind = go(p.wind ?? 1, c ? c.wind : (base.wind ?? 1), EASE.sky);
  const g = base.grade;
  p.grade = { ...g, saturation: g.saturation * (1 - 0.14 * p.overcast), contrast: g.contrast };
}
