import { clamp, lerp, smoothstep } from '../core/math';

export type RGB = [number, number, number];

/** 某一時刻的光線。強度為相對單位：正午陽光 5 約等於 10 萬 lux。 */
export interface LightState {
  /** 主光（太陽或月亮）方向，指向光源 */
  dir: RGB;
  /** 太陽真正的方向，夜間在地平線下 */
  sunDir: RGB;
  color: RGB;
  intensity: number;
  hemiSky: RGB;
  hemiGround: RGB;
  hemi: number;
  /** 地平線與霧的顏色 */
  horizon: RGB;
  exposure: number;
  /** 0 白天、1 夜晚 */
  night: number;
}

interface Key {
  h: number;
  color: RGB;
  intensity: number;
  sky: RGB;
  ground: RGB;
  hemi: number;
  horizon: RGB;
  exposure: number;
}

const NIGHT: Omit<Key, 'h'> = { color: [0.5, 0.66, 1], intensity: 0.16, sky: [0.16, 0.24, 0.45], ground: [0.05, 0.06, 0.09], hemi: 0.4, horizon: [0.012, 0.02, 0.042], exposure: 1.5 };

/** 清晨偏藍轉金、正午白、黃昏橘金、夜晚淡藍 */
const KEYS: Key[] = [
  { h: 0, ...NIGHT },
  { h: 4.9, ...NIGHT },
  { h: 5.6, color: [0.6, 0.72, 1], intensity: 0.03, sky: [0.35, 0.5, 0.85], ground: [0.12, 0.13, 0.17], hemi: 0.45, horizon: [0.2, 0.25, 0.4], exposure: 1.35 },
  { h: 6.5, color: [1, 0.73, 0.5], intensity: 3, sky: [0.62, 0.65, 0.74], ground: [0.32, 0.27, 0.23], hemi: 1.15, horizon: [0.56, 0.5, 0.52], exposure: 1.12 },
  { h: 8, color: [1, 0.84, 0.66], intensity: 4.2, sky: [0.6, 0.67, 0.8], ground: [0.32, 0.29, 0.23], hemi: 1.0, horizon: [0.56, 0.66, 0.78], exposure: 1 },
  { h: 12, color: [1, 0.97, 0.92], intensity: 5, sky: [0.64, 0.71, 0.82], ground: [0.3, 0.28, 0.22], hemi: 0.8, horizon: [0.6, 0.71, 0.83], exposure: 0.92 },
  { h: 16, color: [1, 0.86, 0.66], intensity: 4.2, sky: [0.62, 0.66, 0.76], ground: [0.28, 0.24, 0.18], hemi: 0.7, horizon: [0.6, 0.65, 0.72], exposure: 1 },
  { h: 17.6, color: [1, 0.52, 0.2], intensity: 2.9, sky: [0.45, 0.46, 0.68], ground: [0.26, 0.17, 0.12], hemi: 0.55, horizon: [0.66, 0.42, 0.3], exposure: 1.12 },
  { h: 18.4, color: [1, 0.42, 0.25], intensity: 0.03, sky: [0.3, 0.34, 0.62], ground: [0.12, 0.1, 0.13], hemi: 0.42, horizon: [0.24, 0.19, 0.28], exposure: 1.35 },
  { h: 19.2, ...NIGHT },
  { h: 24, ...NIGHT },
];

const mix3 = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

const unit = (v: RGB): RGB => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** 太陽從東（+X）升起、經過南（+Z）方天空、由西落下。 */
export function sunDirection(hour: number): RGB {
  const a = ((hour - 6) / 12) * Math.PI;
  return [Math.cos(a), Math.sin(a) * Math.cos(0.5), Math.sin(a) * Math.sin(0.5)];
}

/** sky：真實的太陽與月亮（hour 是 solar.ts 的 lightHour）；省略時用固定的軌道 */
export function lightAt(hour: number, overcast = 0, sky?: { sun: RGB; moon: RGB; lit: number }): LightState {
  const h = ((hour % 24) + 24) % 24;
  const i = Math.max(1, KEYS.findIndex((k) => k.h > h));
  const [a, b] = [KEYS[i - 1], KEYS[i]];
  const t = clamp((h - a.h) / (b.h - a.h), 0, 1);
  const sunDir = sky?.sun ?? sunDirection(h);
  const moonlit = h < 5.6 || h > 18.4;
  const night = 1 - smoothstep(-0.16, 0.05, sunDir[1]);
  const grey = (c: RGB, amount: number): RGB => {
    const l = c[0] * 0.3 + c[1] * 0.55 + c[2] * 0.15;
    return mix3(c, [l * 0.94, l, l * 1.04], amount);
  };
  // 太陽貼近地平線時稍微抬高，陰影才不會無限長
  const low: RGB = [sunDir[0], Math.max(sunDir[1], 0.09), sunDir[2]];
  const l = Math.hypot(...low);
  // 月亮升起時照著地面，越圓越亮；沒有月亮時只剩微弱的天光
  const moon = sky && sky.moon[1] > 0.08 ? sky.moon : null;
  const moonDir: RGB = moon ? unit([moon[0], Math.max(moon[1], 0.3), moon[2]]) : [0.38, 0.8, 0.46];
  const glow = !moonlit || !sky ? 1 : moon ? 0.4 + 0.9 * sky.lit : 0.3;
  return {
    dir: moonlit ? moonDir : [low[0] / l, low[1] / l, low[2] / l],
    sunDir,
    color: mix3(a.color, b.color, t),
    intensity: lerp(a.intensity, b.intensity, t) * glow * (1 - overcast * 0.88),
    hemiSky: grey(mix3(a.sky, b.sky, t), overcast * 0.8),
    hemiGround: mix3(a.ground, b.ground, t),
    hemi: lerp(a.hemi, b.hemi, t) * (1 + overcast * 0.9),
    horizon: grey(mix3(a.horizon, b.horizon, t), overcast * 0.85),
    exposure: lerp(a.exposure, b.exposure, t),
    night,
  };
}
