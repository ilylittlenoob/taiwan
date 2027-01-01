import { defaultWheel, type WheelSettings } from './WheelSource';

export type DeviceKind = 'keyboard' | 'xbox' | 'ps' | 'touch' | 'wheel';

/** 按一下觸發一次的動作。 */
export type PressAction = 'camera' | 'pause' | 'reset' | 'shiftUp' | 'shiftDown' | 'lights' | 'diff' | 'window' | 'unit' | 'volumeUp' | 'volumeDown' | 'trackNext' | 'trackPrev' | 'teleport' | 'exit' | 'pilot' | 'cruise';
export type KeyAction = 'throttle' | 'brake' | 'clutch' | 'steerLeft' | 'steerRight' | 'handbrake' | 'lookBack' | PressAction;
export type PadAction = 'throttle' | 'brake' | 'clutch' | 'handbrake' | 'lookBack' | PressAction;

export type KeyBindings = Record<KeyAction, string[]>;
export type PadBindings = Record<PadAction, number>;

/** 遊戲邏輯看到的駕駛輸入，不分裝置。 */
export interface DriveInput {
  /** 0~1 */
  throttle: number;
  /** 0~1；自排停下後持續按住為倒車 */
  brake: number;
  /** -1（左）~ 1（右） */
  steer: number;
  handbrake: boolean;
  /** 離合踏板 0~1，只有手動離合時有作用 */
  clutch: number;
  /** 真的方向盤：steer 直接對應前輪轉角，不經過搖桿用的速度限制與自動回正 */
  direct?: boolean;
}

/** 選單操作，每個欄位只在觸發的那一幀為真。 */
export interface MenuInput {
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
  confirm: boolean;
  back: boolean;
}

export const neutralInput = (): DriveInput => ({ throttle: 0, brake: 0, steer: 0, handbrake: false, clutch: 0 });
export const neutralMenu = (): MenuInput => ({ x: 0, y: 0, confirm: false, back: false });

/** KeyboardEvent.code，與鍵盤語系、輸入法無關。 */
export const defaultKeys = (): KeyBindings => ({
  throttle: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  steerLeft: ['KeyA', 'ArrowLeft'],
  steerRight: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'],
  clutch: ['ShiftLeft'],
  shiftUp: ['KeyE'],
  shiftDown: ['KeyQ'],
  lights: ['KeyL'],
  diff: ['KeyX'],
  camera: ['KeyC'],
  lookBack: ['KeyB'],
  reset: ['KeyR'],
  pause: ['Escape', 'KeyP'],
  window: ['KeyV'],
  unit: ['KeyM'],
  volumeUp: ['Equal', 'NumpadAdd'],
  volumeDown: ['Minus', 'NumpadSubtract'],
  trackNext: ['BracketRight'],
  trackPrev: ['BracketLeft'],
  teleport: ['KeyT'],
  exit: ['KeyF'],
  pilot: ['KeyG'],
  cruise: ['KeyH'],
});

/** 沒有指定按鈕 */
export const UNBOUND = -1;

/** standard mapping 的按鈕編號。 */
export const defaultPad = (): PadBindings => ({
  throttle: 7, // RT / R2
  brake: 6, // LT / L2
  handbrake: 0, // A / ✕
  clutch: 2, // X / □
  shiftUp: 5, // RB / R1
  shiftDown: 4, // LB / L1
  lights: 1, // B / ○
  diff: 10, // L3
  camera: 3, // Y / △
  lookBack: 11, // R3，按住看後方
  reset: UNBOUND, // 沒有指定時是長按車機鍵
  pause: 9, // Start / Options
  window: UNBOUND, // 車機的「車輛」頁也能開關
  unit: 8, // View / Share
  volumeUp: 12, // 十字鍵，比照方向盤快捷鍵
  volumeDown: 13,
  trackNext: 15,
  trackPrev: 14,
  teleport: UNBOUND, // 在暫停選單
  exit: UNBOUND, // 沒有指定時是長按視角鍵
  pilot: UNBOUND, // 在暫停選單
  cruise: UNBOUND,
});

/** 視角操作 */
export interface LookSettings {
  /** 左右、上下靈敏度，1 為標準 */
  x: number;
  y: number;
  invertY: boolean;
  /** 放開後幾秒回正；0 表示不自動回正 */
  returnDelay: number;
  deadzone: number;
  /** 車內視角：甩尾時頭自動看向車子行進的方向 */
  apex: boolean;
}

export const TOUCH_MODES = ['auto', 'on', 'off'] as const;
export type TouchMode = (typeof TOUCH_MODES)[number];

export interface InputSettings {
  look: LookSettings;
  deadzone: number;
  /** 0.5~1.5；越高，小角度反應越大。打到底永遠是 1。 */
  steerSensitivity: number;
  vibration: boolean;
  /** 觸控按鈕：自動（觸控裝置才有）、永遠顯示、隱藏 */
  touch: TouchMode;
  keys: KeyBindings;
  pad: PadBindings;
  wheel: WheelSettings;
}

export const defaultInputSettings = (): InputSettings => ({
  look: { x: 1, y: 1, invertY: false, returnDelay: 1.5, deadzone: 0.15, apex: true },
  deadzone: 0.12,
  steerSensitivity: 1,
  vibration: true,
  touch: 'auto',
  keys: defaultKeys(),
  pad: defaultPad(),
  wheel: defaultWheel(),
});

/**
 * 讀回存檔的搖桿配置。加入車機後 View 與十字鍵改給車機使用，
 * 舊存檔裡占用這些按鈕的動作改回新的預設位置。
 * 之後 R3 又改成看後方，原本用 R3 的「回到路上」改為長按車機鍵。
 */
export function restorePad(saved: Record<string, unknown>): PadBindings {
  const out = defaultPad();
  const old = saved.unit === undefined;
  const beforeLook = saved.lookBack === undefined;
  const reserved = [out.unit, out.volumeUp, out.volumeDown, out.trackNext, out.trackPrev];
  for (const a of Object.keys(out) as PadAction[]) {
    const v = saved[a];
    if (!Number.isInteger(v) || (v as number) >= 32 || (v as number) < UNBOUND) continue;
    if (old && reserved.includes(v as number)) continue;
    if (beforeLook && a === 'reset' && v === out.lookBack) continue;
    out[a] = v as number;
  }
  // 改位置後可能撞到使用者自訂的按鈕，換到沒人用的
  if (old)
    for (const a of ['lights', 'diff'] as const) {
      if (!Object.entries(out).some(([b, v]) => b !== a && v === out[a])) continue;
      const free = [1, 10, 2, 16].find((v) => !Object.values(out).includes(v));
      if (free !== undefined) out[a] = free;
    }
  // R3 已被使用者指定給其他動作時，不搶走
  if (beforeLook && Object.entries(out).some(([a, v]) => a !== 'lookBack' && v === out.lookBack)) out.lookBack = UNBOUND;
  return out;
}

/** 重新綁定搖桿按鈕；已被其他動作使用時兩者對調，不會有動作失去按鍵。 */
export function bindPad(pad: PadBindings, action: PadAction, button: number): void {
  const other = (Object.keys(pad) as PadAction[]).find((a) => a !== action && pad[a] === button);
  if (other) pad[other] = pad[action];
  pad[action] = button;
}

export function bindKey(keys: KeyBindings, action: KeyAction, code: string): void {
  const previous = keys[action];
  for (const a of Object.keys(keys) as KeyAction[]) {
    if (a === action || !keys[a].includes(code)) continue;
    const rest = keys[a].filter((c) => c !== code);
    keys[a] = rest.length ? rest : previous;
  }
  keys[action] = [code];
}
