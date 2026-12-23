import { SPEEDS, WEATHER_KINDS, type SkySettings } from '../env/SkyControl';
import type { MenuItem } from './Menu';

const cycle = <T>(list: readonly T[], v: T, d: number): T => list[(list.indexOf(v) + d + list.length) % list.length];
const TIMES = ['level', 'live', 'custom'] as const;
const TIME_LABEL = { level: '依關卡', live: '台灣現在時間', custom: '自訂' } as const;
const speedLabel = (v: number) => (v < 0 ? '自動' : v === 0 ? '停住' : v === 1 ? '真實速度' : v === 600 ? '600 倍（縮時）' : `${v} 倍`);

/** 天氣與時間的選項：設定頁、暫停選單與車機天氣頁共用 */
export function skyItems(sky: () => SkySettings, apply: () => void): MenuItem[] {
  const s = sky();
  const set = (f: () => void) => {
    f();
    apply();
  };
  return [
    {
      label: '天氣', hint: '即時同步：附近城市現在的真實天氣（Open-Meteo），路面濕滑與能見度都會跟著變',
      value: () => (s.weather === 'level' ? '依關卡' : s.weather === 'live' ? '即時同步' : s.weather),
      change: (d) => set(() => (s.weather = cycle(['level', 'live', ...WEATHER_KINDS] as const, s.weather, d))),
    },
    {
      label: '時間', hint: '台灣現在時間與自訂時刻，會依今天的日期算出真實的太陽、月亮與星星位置',
      value: () => TIME_LABEL[s.time], change: (d) => set(() => (s.time = cycle(TIMES, s.time, d))),
    },
    ...(s.time === 'custom'
      ? [{
          label: '時刻', hint: '每次調整 30 分鐘', value: () => `${String(Math.floor(s.hour)).padStart(2, '0')}:${s.hour % 1 ? '30' : '00'}`,
          change: (d: 1 | -1) => set(() => (s.hour = (s.hour + d * 0.5 + 24) % 24)),
        }]
      : []),
    {
      label: '時間流速', hint: '600 倍：一天約 2 分半鐘，可以看日出到星空的縮時',
      value: () => speedLabel(s.speed), change: (d) => set(() => (s.speed = cycle(SPEEDS, s.speed, d))),
    },
  ];
}
