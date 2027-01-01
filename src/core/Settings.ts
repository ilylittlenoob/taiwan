import { defaultSky, SPEEDS, WEATHER_KINDS, type SkySettings } from '../env/SkyControl';
import { defaultInputSettings, restorePad, TOUCH_MODES, type InputSettings } from '../input/bindings';
import { restoreWheel } from '../input/WheelSource';
import { GROUPS, type GroupVolumes } from '../audio/groups';
import { OUTPUT_MODES, type OutputMode } from '../audio/spatial';
import { CARS, DEFAULT_CAR } from '../vehicle/cars';
import { decodeLook, PRESETS } from '../driver/look';
import { PILOT_STYLES, type PilotStyle } from '../nav/pilot';
import { COUNTER_LEVELS, ESC_MODES, type CounterLevel, type EscMode } from '../vehicle/VehicleSim';
import { CUSTOM, customOptions, type CustomGraphics, type CustomKey, type QualityId } from './quality';
import { RESOLUTION_MODES, type ResolutionMode } from './resolution';

export interface GameSettings {
  input: InputSettings;
  transmission: 'auto' | 'manual';
  clutch: 'auto' | 'manual';
  lsd: boolean;
  /** 車身穩定控制 */
  esc: EscMode;
  /** 反打輔助 */
  counter: CounterLevel;
  /** 目前選用的車 */
  car: string;
  /** 每台車各自的塗裝 */
  paints: Record<string, string>;
  /** 駕駛是誰：現成角色的代號，或自訂角色的編碼（driver/look.ts） */
  driver: string;
  spoiler: boolean;
  flames: boolean;
  /** 0~100 */
  volume: number;
  /** 各混音群組的音量 0~100 */
  groups: GroupVolumes;
  output: OutputMode;
  quality: QualityId;
  /** 「自訂」覆蓋的項目，空物件代表完全使用預設 */
  graphics: CustomGraphics;
  /** 渲染解析度，和畫質等級無關 */
  resolution: ResolutionMode;
  dynamicResolution: boolean;
  showFps: boolean;
  /** 駕駛時的導航小地圖 */
  navMap: boolean;
  /** 自動駕駛的風格 */
  pilot: PilotStyle;
  /** 自動緊急煞車 */
  aeb: boolean;
  /** 天氣與時間 */
  sky: SkySettings;
}

export const defaultSettings = (): GameSettings => ({
  input: defaultInputSettings(),
  transmission: 'auto',
  clutch: 'auto',
  lsd: true,
  esc: 'on',
  counter: 'low',
  car: DEFAULT_CAR,
  paints: {},
  driver: PRESETS[0].id,
  spoiler: true,
  flames: true,
  volume: 70,
  groups: { engine: 100, tyre: 100, ambient: 100, music: 70, ui: 60 },
  output: 'headphones',
  quality: 'high',
  graphics: {},
  resolution: 'balanced',
  dynamicResolution: false,
  showFps: false,
  navMap: true,
  pilot: 'normal',
  aeb: false,
  sky: defaultSky(),
});

const KEY = 'taiwan-mountain-roads';

const CHOICES: Partial<Record<keyof GameSettings, readonly string[]>> = {
  transmission: ['auto', 'manual'],
  clutch: ['auto', 'manual'],
  car: CARS.map((c) => c.id),
  esc: ESC_MODES,
  counter: COUNTER_LEVELS,
  output: OUTPUT_MODES,
  resolution: RESOLUTION_MODES,
  quality: ['low', 'medium', 'high', 'ultra'],
  pilot: Object.keys(PILOT_STYLES),
};

/** 把存檔併入預設值。型別或範圍不對的欄位一律丟棄，舊版或壞掉的存檔才不會讓遊戲開不起來。 */
export function mergeSettings(saved: unknown): GameSettings {
  const out = defaultSettings();
  if (!saved || typeof saved !== 'object') return out;
  const s = saved as Record<string, unknown>;
  const target = out as unknown as Record<string, unknown>;
  for (const k of Object.keys(out) as (keyof GameSettings)[]) {
    if (k === 'input' || k === 'graphics' || k === 'paints' || k === 'groups' || k === 'sky' || typeof s[k] !== typeof out[k]) continue;
    if (CHOICES[k] && !CHOICES[k].includes(s[k] as string)) continue;
    if (k === 'driver' && !decodeLook(s[k] as string)) continue;
    target[k] = s[k];
  }
  // 舊版只有一個「駕駛輔助」開關
  if (s.assist === false && s.esc === undefined) out.esc = 'off';
  for (const [k, v] of Object.entries((s.graphics as object) ?? {}))
    if (k in CUSTOM && typeof v === 'string' && v in customOptions(k as CustomKey)) out.graphics[k as CustomKey] = v;
  const paints = (s.paints ?? {}) as Record<string, unknown>;
  for (const c of CARS) if (c.paints.some((p) => p.id === paints[c.id])) out.paints[c.id] = paints[c.id] as string;
  const range = (v: unknown, lo: number, hi: number, fallback: number) =>
    typeof v === 'number' && v >= lo && v <= hi ? v : fallback;
  out.volume = range(out.volume, 0, 100, 70);
  const groups = (s.groups ?? {}) as Record<string, unknown>;
  for (const g of GROUPS) out.groups[g] = range(groups[g], 0, 100, out.groups[g]);

  const sky = (s.sky ?? {}) as Record<string, unknown>;
  if (['level', 'live', ...WEATHER_KINDS].includes(sky.weather as string)) out.sky.weather = sky.weather as SkySettings['weather'];
  if (['level', 'live', 'custom'].includes(sky.time as string)) out.sky.time = sky.time as SkySettings['time'];
  if ((SPEEDS as readonly unknown[]).includes(sky.speed)) out.sky.speed = sky.speed as number;
  out.sky.hour = range(sky.hour, 0, 23.5, out.sky.hour);

  const i = (s.input ?? {}) as Partial<Record<keyof InputSettings, unknown>>;
  out.input.deadzone = range(i.deadzone, 0, 0.4, out.input.deadzone);
  out.input.steerSensitivity = range(i.steerSensitivity, 0.5, 1.5, out.input.steerSensitivity);
  const look = (i.look ?? {}) as Record<string, unknown>;
  const l = out.input.look;
  l.x = range(look.x, 0.3, 2.5, l.x);
  l.y = range(look.y, 0.3, 2.5, l.y);
  l.returnDelay = range(look.returnDelay, 0, 5, l.returnDelay);
  l.deadzone = range(look.deadzone, 0, 0.4, l.deadzone);
  if (typeof look.invertY === 'boolean') l.invertY = look.invertY;
  if (typeof look.apex === 'boolean') l.apex = look.apex;
  if (typeof i.vibration === 'boolean') out.input.vibration = i.vibration;
  if ((TOUCH_MODES as readonly unknown[]).includes(i.touch)) out.input.touch = i.touch as InputSettings['touch'];
  const keys = (i.keys ?? {}) as Record<string, unknown>;
  for (const a of Object.keys(out.input.keys) as (keyof InputSettings['keys'])[]) {
    const v = keys[a];
    if (Array.isArray(v) && v.length && v.every((c) => typeof c === 'string')) out.input.keys[a] = v;
  }
  out.input.pad = restorePad((i.pad ?? {}) as Record<string, unknown>);
  out.input.wheel = restoreWheel(i.wheel);
  return out;
}

export function loadSettings(): GameSettings {
  try {
    return mergeSettings(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return defaultSettings();
  }
}

export function hasSavedSettings(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

export function saveSettings(s: GameSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 無痕模式等情況存不了，設定只在這次有效 */
  }
}
