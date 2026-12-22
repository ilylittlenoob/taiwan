/** 武嶺的即時天氣（Open-Meteo）。座標固定，不會送出玩家的任何資料。 */

export type WeatherKind = '晴' | '多雲' | '陰' | '濃霧' | '小雨' | '中雨' | '大雨' | '小雪' | '大雪' | '雷雨';

export interface Weather {
  kind: WeatherKind;
  /** 攝氏 */
  temperature: number;
  /** 毫米／小時 */
  precipitation: number;
  /** 公分／小時 */
  snowfall: number;
  /** 0~100 */
  cloudCover: number;
  /** 公尺 */
  visibility: number;
  /** 公里／小時 */
  windSpeed: number;
  /** 風從哪個方向來，度 */
  windDirection: number;
  isDay: boolean;
  /** 「05:42」 */
  sunrise: string;
  sunset: string;
  /** 取得資料的時間（毫秒） */
  updated: number;
}

const URL_ =
  'https://api.open-meteo.com/v1/forecast?latitude=24.137&longitude=121.276&elevation=3275&timezone=Asia%2FTaipei&forecast_days=1' +
  '&current=weather_code,temperature_2m,precipitation,rain,snowfall,cloud_cover,visibility,wind_speed_10m,wind_direction_10m,is_day&daily=sunrise,sunset';
const KEY = 'taiwan-mountain-roads-weather';
const INTERVAL = 15 * 60 * 1000;

/** WMO 天氣代碼 → 遊戲的天氣種類 */
export function kindOf(code: number, precipitation: number, snowfall: number): WeatherKind {
  if (code >= 95) return '雷雨';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return snowfall > 1 || code === 75 || code === 86 ? '大雪' : '小雪';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return precipitation > 7.5 || code === 65 || code === 82 ? '大雨' : precipitation > 2.5 || code === 63 || code === 81 ? '中雨' : '小雨';
  if (code === 45 || code === 48) return '濃霧';
  return code === 3 ? '陰' : code === 2 ? '多雲' : '晴';
}

/** 把回應轉成 Weather；欄位不對就回傳 null */
export function parseWeather(json: unknown, now: number): Weather | null {
  const j = json as { current?: Record<string, unknown>; daily?: { sunrise?: unknown[]; sunset?: unknown[] } } | null;
  const c = j?.current;
  if (!c) return null;
  const num = (k: string, fallback: number) => (typeof c[k] === 'number' && Number.isFinite(c[k]) ? (c[k] as number) : fallback);
  if (!Number.isFinite(num('weather_code', NaN)) || !Number.isFinite(num('temperature_2m', NaN))) return null;
  const clock = (v: unknown, fallback: string) => (typeof v === 'string' && /T\d\d:\d\d/.test(v) ? v.slice(11, 16) : fallback);
  const [precipitation, snowfall] = [num('precipitation', 0), num('snowfall', 0)];
  return {
    kind: kindOf(num('weather_code', 0), precipitation, snowfall),
    temperature: num('temperature_2m', 10), precipitation, snowfall,
    cloudCover: num('cloud_cover', 0), visibility: num('visibility', 24000),
    windSpeed: num('wind_speed_10m', 0), windDirection: num('wind_direction_10m', 0), isDay: num('is_day', 1) === 1,
    sunrise: clock(j?.daily?.sunrise?.[0], '--:--'), sunset: clock(j?.daily?.sunset?.[0], '--:--'),
    updated: now,
  };
}

const COMPASS = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'];
export const windName = (deg: number) => `${COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]}風`;

/** 每 15 分鐘更新，失敗時沿用上次的資料。 */
export class WeatherService {
  current: Weather | null = null;
  /** 最近一次更新失敗 */
  failed = false;
  private started = false;

  constructor() {
    try {
      const w = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Weather | null;
      if (w && typeof w.temperature === 'number' && typeof w.updated === 'number') this.current = w;
    } catch {
      /* 沒有快取就等第一次更新 */
    }
  }

  /** 第一次需要天氣時呼叫，之後自動更新 */
  start(): void {
    if (this.started) return;
    this.started = true;
    const age = Date.now() - (this.current?.updated ?? 0);
    if (age > INTERVAL) void this.refresh();
    setInterval(() => void this.refresh(), INTERVAL);
  }

  private async refresh(): Promise<void> {
    try {
      const res = await fetch(URL_, { signal: AbortSignal.timeout(10000), referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const w = parseWeather(await res.json(), Date.now());
      if (!w) throw new Error('回應格式不符');
      this.current = w;
      this.failed = false;
      localStorage.setItem(KEY, JSON.stringify(w));
    } catch (err) {
      this.failed = true;
      console.warn('無法更新武嶺天氣', err);
    }
  }
}
