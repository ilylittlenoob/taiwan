import type { Environment } from './Environment';
import { applyConditions, fromLive, KINDS, type Conditions } from './conditions';
import { hourOf, TAIPEI } from './solar';
import type { Station } from './stations';
import type { WeatherKind, WeatherService } from './WeatherService';

export const WEATHER_KINDS = Object.keys(KINDS) as WeatherKind[];
/** 時間流速（真實時間的倍數）；-1 是依關卡 */
export const SPEEDS = [-1, 0, 1, 10, 60, 600] as const;

/** 天氣與時間的設定。level：依關卡原本的樣子 */
export interface SkySettings {
  weather: 'level' | 'live' | WeatherKind;
  time: 'level' | 'live' | 'custom';
  /** 自訂的時刻 0～23.5 */
  hour: number;
  speed: number;
}
export const defaultSky = (): SkySettings => ({ weather: 'level', time: 'level', hour: 12, speed: -1 });

const HOUR = 3600000;

/** 把設定變成這一刻的天空：決定時間、天氣，套到 Environment。 */
export class SkyControl {
  /** 目前的時間（毫秒）；依關卡時為 null */
  ms: number | null = null;
  private last: { env: Environment | null; key: string } = { env: null, key: '' };
  private strike = 6;

  constructor(
    private readonly settings: () => SkySettings,
    private readonly service: WeatherService,
    private readonly now: () => number = Date.now,
  ) {}

  /** 目前套用的天氣；依關卡，或還沒取得即時資料時為 null */
  get conditions(): Conditions | null {
    const { weather } = this.settings();
    if (weather === 'level') return null;
    if (weather !== 'live') return KINDS[weather];
    return this.service.current ? fromLive(this.service.current) : null;
  }

  /** onThunder：閃電的方位（弧度）與距離（公尺） */
  update(dt: number, env: Environment, place: Station, onThunder?: (angle: number, distance: number) => void): void {
    const s = this.settings();
    const speed = s.speed < 0 ? (s.time === 'level' ? env.base.timeScale * 60 : 1) : s.speed;
    // 換了時間設定：重新對時
    const mark = `${s.time}:${s.time === 'custom' ? s.hour : ''}:${s.time === 'live' ? speed : ''}`;
    if (mark !== this.mark) {
      this.mark = mark;
      const day = Math.floor((this.now() + TAIPEI) / (24 * HOUR)) * 24 * HOUR - TAIPEI;
      if (s.time === 'level' && this.ms !== null) env.hour = env.base.hour; // 從別的時間換回關卡原本的時刻
      this.ms = s.time === 'level' ? null : s.time === 'live' ? this.now() : day + s.hour * HOUR;
    }
    if (this.ms === null) {
      env.solar = null;
      env.preset.timeScale = speed / 60;
    } else {
      // 現在時間、正常流速：直接看時鐘，暫停後也不會慢
      this.ms = s.time === 'live' && speed === 1 ? this.now() : this.ms + dt * speed * 1000;
      env.solar = { ms: this.ms, lat: place.lat, lng: place.lng };
      env.hour = hourOf(this.ms);
    }

    const key = s.weather + (s.weather === 'live' && this.service.current ? '1' : '');
    const instant = this.last.env !== env || this.last.key !== key;
    this.last = { env, key };
    const c = this.conditions;
    applyConditions(env.preset, env.base, c, dt * Math.min(20, Math.max(1, speed / 10)), instant);

    if (!(c ? c.thunder : env.base.storm) || dt === 0) return;
    this.strike -= dt;
    if (this.strike > 0) return;
    this.strike = 5 + Math.random() * 16;
    const distance = 500 + Math.random() ** 1.6 * 6000;
    env.flash = 1.2 - distance / 8000;
    onThunder?.(Math.random() * Math.PI * 2, distance);
  }

  private mark = '';
}
