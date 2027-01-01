import { clamp } from '../core/math';
import { neutralInput, type DriveInput, type InputSettings, type PadAction, type PadBindings, type PressAction } from './bindings';

/**
 * 賽車方向盤（Logitech、Thrustmaster、Fanatec、MOZA…）。瀏覽器把方向盤當成一般搖桿回報，
 * 但軸的順序、踏板的正負每一款都不同，所以每個裝置存一份校正；常見的羅技有內建的預設值。
 */

/** 一支踏板：哪個軸、放開與踩到底的數值 */
export interface Pedal {
  axis: number;
  rest: number;
  full: number;
}
export interface WheelProfile {
  steer: { axis: number; left: number; center: number; right: number };
  throttle: Pedal | null;
  brake: Pedal | null;
  clutch: Pedal | null;
  /** 有些方向盤的踏板沒有接在軸上：按鈕也能用 */
  buttons: PadBindings;
  /** H 檔把：各檔位的按鈕，依序是倒檔、1、2、3… ；沒有就是空的 */
  gears: number[];
}
export interface WheelSettings {
  /** 方向盤本身能轉的角度（驅動程式設定的範圍），左右合計 */
  range: number;
  /** 遊戲裡前輪打到底需要轉的角度，左右合計 */
  lock: number;
  profiles: Record<string, WheelProfile>;
}
export const RANGES = [180, 240, 270, 360, 450, 540, 720, 900, 1080] as const;

/** 十字鍵做成一個軸（八個方向）的方向盤：換成四個虛擬按鈕，編號從這裡開始：上、下、左、右 */
export const HAT = 100;

/** 廠商代號加上名稱：同一家也做飛行搖桿與手把，只看代號會認錯 */
const NAMES = /\bwheel\b|racing|driving force|\bg(25|27|29|920|923|pro)\b|\bt(80|128|150|248|300|500|818)\b|\btmx\b|\bt-?gt\b|\btx\b.*thrustmaster|ts-?(pc|xw)|fanatec|clubsport|\bcsl\b|podium|\bmoza\b|simagic|simucube|cammus|asetek|vrs direct|accuforce|\bpxn\b/i;
const IDS = /046d-(?:0*)(c24f|c262|c266|c267|c268|c26d|c26e|c29b|c294|c298|c299|c29a|ca03|ca04)|0eb7-|346e-/i;
const CHROME = /vendor:\s*([0-9a-f]{4}).*product:\s*([0-9a-f]{4})/i;
/** 同一款在 Chrome 與 Firefox 的名稱不同：都換成「廠商-產品」 */
export function wheelKey(id: string): string {
  const c = CHROME.exec(id) ?? /^([0-9a-f]{1,4})-([0-9a-f]{1,4})-/i.exec(id);
  return c ? `${c[1].padStart(4, '0')}-${c[2].padStart(4, '0')}`.toLowerCase() : id.slice(0, 80);
}
export const isWheel = (id: string): boolean => NAMES.test(id) || IDS.test(wheelKey(id) + '-');
export const wheelName = (id: string): string => id.split('(')[0].replace(/^[0-9a-f]{1,4}-[0-9a-f]{1,4}-/i, '').trim() || '方向盤';

const unset = (): PadBindings => ({
  throttle: -1, brake: -1, clutch: -1, handbrake: -1, shiftUp: 4, shiftDown: 5, lights: -1, diff: -1, camera: 3, lookBack: 2, reset: -1, pause: 9, window: -1, unit: 8,
  volumeUp: HAT, volumeDown: HAT + 1, trackPrev: HAT + 2, trackNext: HAT + 3, teleport: -1, exit: -1, pilot: -1, cruise: -1,
});
const pedal = (axis: number): Pedal => ({ axis, rest: 1, full: -1 });
const base = (throttle: number, brake: number, clutch: number, buttons: Partial<PadBindings> = {}): WheelProfile => ({
  steer: { axis: 0, left: -1, center: 0, right: 1 }, throttle: pedal(throttle), brake: pedal(brake), clutch: pedal(clutch), buttons: { ...unset(), ...buttons }, gears: [],
});
/** 內建的配置；其他款要先校正 */
export function builtin(id: string): WheelProfile | null {
  const key = wheelKey(id);
  // G29、G923（PlayStation 版）
  if (/^046d-(c24f|c266|c267)$/.test(key)) return base(2, 5, 1, { handbrake: 0, lights: 1, diff: 6, reset: 7, pause: 9, unit: 8 });
  // G920、G923（Xbox 版）
  if (/^046d-(c262|c26d|c26e)$/.test(key)) return base(1, 2, 5, { handbrake: 0, lights: 1, camera: 3, lookBack: 2, pause: 6, unit: 7, diff: 8, reset: 9 });
  return null;
}
export const blankProfile = (): WheelProfile => ({ ...base(-1, -1, -1), throttle: null, brake: null, clutch: null });

/** 踏板行程 0～1；頭尾各留 2%，才踩得到底、放得乾淨 */
export function pedalValue(p: Pedal | null, v: number | undefined): number {
  if (!p || v === undefined || Math.abs(p.full - p.rest) < 0.05) return 0;
  return clamp(((v - p.rest) / (p.full - p.rest) - 0.02) / 0.96, 0, 1);
}
/** 方向盤轉到哪裡 -1～1：1 是裝置的最大角度 */
export function wheelTurn(s: WheelProfile['steer'], v: number): number {
  const end = v - s.center > 0 === s.right > s.center ? s.right : s.left;
  const k = (v - s.center) / (end - s.center || 1);
  return clamp(k, 0, 1) * (end === s.right ? 1 : -1);
}

/** 八方向的十字鍵軸：-1 是上，順時針每格 2/7；放開時超出 -1～1 */
function hat(v: number | undefined): boolean[] {
  if (v === undefined || v < -1.01 || v > 1.01) return [false, false, false, false];
  const i = Math.round((v + 1) * 3.5);
  return [i === 7 || i <= 1, i >= 3 && i <= 5, i >= 5 && i <= 7, i >= 1 && i <= 3];
}

export class WheelSource {
  readonly drive: DriveInput = neutralInput();
  pad: Gamepad | null = null;
  /** 這一幀有明顯的操作 */
  active = false;
  onConnect?: (pad: Gamepad, ready: boolean) => void;
  onDisconnect?: () => void;
  /** 剛排進哪個檔位（H 檔把）；沒有變化時是 null */
  slot: number | null = null;
  /** 正在校正：按鈕不操作選單 */
  quiet = false;
  /** 這一幀有轉方向盤 */
  steering = false;

  private prev: boolean[] = [];
  private pressed = new Set<number>();
  private first: number[] = [];
  private moved = new Set<number>();
  private last: number[] = [];
  private gear = 0;

  constructor(private readonly settings: InputSettings, private readonly getPads: () => (Gamepad | null)[]) {}

  /** 這支裝置當成方向盤：自動認出來的，或校正過的 */
  owns(id: string): boolean {
    return isWheel(id) || wheelKey(id) in this.settings.wheel.profiles;
  }
  get profile(): WheelProfile | null {
    return this.pad && (this.settings.wheel.profiles[wheelKey(this.pad.id)] ?? builtin(this.pad.id));
  }
  /** 改設定之前：把內建的配置變成可以存的一份 */
  edit(): WheelProfile | null {
    if (!this.pad) return null;
    return (this.settings.wheel.profiles[wheelKey(this.pad.id)] ??= structuredClone(this.profile ?? blankProfile()));
  }

  update(): void {
    this.pressed.clear();
    this.active = this.steering = false;
    this.slot = null;
    const pad = this.getPads().find((p): p is Gamepad => !!p && p.connected && this.owns(p.id)) ?? null;
    if (!pad) {
      if (this.pad) this.onDisconnect?.();
      this.pad = null;
      Object.assign(this.drive, neutralInput());
      return;
    }
    if (this.pad?.index !== pad.index || this.pad.id !== pad.id) {
      this.first = [...pad.axes];
      this.last = [...pad.axes];
      this.moved.clear();
      this.prev = [];
      this.gear = 0;
      this.pad = pad;
      this.onConnect?.(pad, !!this.profile);
    }
    this.pad = pad;
    // 還沒動過的軸，Chrome 會回報 0：踏板會變成踩一半，所以動過才算數
    pad.axes.forEach((v, i) => {
      if (Math.abs(v - this.first[i]) > 0.02) this.moved.add(i);
      if (Math.abs(v - (this.last[i] ?? v)) <= 0.004) return;
      this.active = true;
      if (i === this.profile?.steer.axis) this.steering = true;
    });
    this.last = [...pad.axes];

    const now = this.buttons();
    const before = this.prev;
    if (before.length) now.forEach((v, i) => v && !before[i] && this.pressed.add(i));
    if (this.pressed.size) this.active = true;
    this.prev = now;

    const p = this.profile;
    if (!p) return void Object.assign(this.drive, neutralInput());
    const foot = (q: Pedal | null, button: number) => Math.max(q && this.moved.has(q.axis) ? pedalValue(q, pad.axes[q.axis]) : 0, now[button] ? 1 : 0);
    this.drive.throttle = foot(p.throttle, p.buttons.throttle);
    this.drive.brake = foot(p.brake, p.buttons.brake);
    this.drive.clutch = foot(p.clutch, p.buttons.clutch);
    this.drive.handbrake = !!now[p.buttons.handbrake];
    const { range, lock } = this.settings.wheel;
    this.drive.steer = clamp((this.turn * range) / Math.max(lock, 90), -1, 1);
    this.drive.direct = true;

    if (p.gears.length) {
      const i = p.gears.findIndex((b) => b >= 0 && now[b]);
      const gear = i < 0 ? 0 : i || -1;
      if (gear !== this.gear) this.slot = this.gear = gear;
    }
  }

  /** 方向盤的位置 -1～1，相對於裝置的最大角度 */
  get turn(): number {
    const s = this.profile?.steer;
    return s && this.pad ? wheelTurn(s, this.pad.axes[s.axis] ?? s.center) : 0;
  }
  get axes(): readonly number[] {
    return this.pad?.axes ?? [];
  }

  private buttons(): boolean[] {
    const pad = this.pad!;
    const out = pad.buttons.map((b) => b.value > 0.5 || b.pressed);
    if (pad.axes.length > 9 && this.profile?.steer.axis !== 9) hat(pad.axes[9]).forEach((v, i) => (out[HAT + i] = v));
    // 標準配置的十字鍵
    else if (pad.mapping === 'standard') for (let i = 0; i < 4; i++) out[HAT + i] = out[12 + i];
    return out;
  }

  held(action: PadAction): boolean {
    const b = this.profile?.buttons[action] ?? -1;
    return b >= 0 && !!this.prev[b];
  }
  wasPressed(action: PressAction): boolean {
    const b = this.profile?.buttons[action] ?? -1;
    return b >= 0 && this.pressed.has(b);
  }
  buttonPressed(index: number): boolean {
    return !this.quiet && this.pressed.has(index);
  }
  pressedButtons(): number[] {
    return [...this.pressed];
  }
  menuAxis(negative: number, positive: number): -1 | 0 | 1 {
    return this.quiet ? 0 : this.prev[negative] ? -1 : this.prev[positive] ? 1 : 0;
  }
}

/** 校正的步驟 */
export const CALIBRATION = [
  { id: 'rest', title: '準備', text: '方向盤轉到正中央，腳離開所有踏板，然後按 Enter 或方向盤上任一個按鈕。' },
  { id: 'left', title: '向左', text: '方向盤往左打到底（或轉至少四分之一圈），停住不動。' },
  { id: 'right', title: '向右', text: '方向盤往右打到底（或轉至少四分之一圈），停住不動。' },
  { id: 'throttle', title: '油門', text: '油門踩到底，停住。' },
  { id: 'brake', title: '煞車', text: '放開油門，煞車踩到底，停住。' },
  { id: 'clutch', title: '離合器', text: '放開煞車，離合器踩到底，停住。沒有離合器就按 Enter 跳過。' },
  { id: 'shiftUp', title: '升檔', text: '放開踏板，按右邊的換檔撥片。沒有就按 Enter 跳過。' },
  { id: 'shiftDown', title: '降檔', text: '按左邊的換檔撥片。沒有就按 Enter 跳過。' },
] as const;
export type CalibrationStep = (typeof CALIBRATION)[number]['id'];

/** 校正精靈的判斷：每一步看哪個軸動得最多，停住 0.5 秒就記下來。純計算 */
export class Calibration {
  step = 0;
  private rest: number[] = [];
  private from: number[] = [];
  private hold = 0;
  private best = -1;
  private at = 0;
  readonly result = blankProfile();

  constructor(old: WheelProfile | null) {
    if (old) Object.assign(this.result, { buttons: { ...old.buttons }, gears: [...old.gears] });
  }
  get done(): boolean {
    return this.step >= CALIBRATION.length;
  }
  get now() {
    return CALIBRATION[Math.min(this.step, CALIBRATION.length - 1)];
  }
  /** 目前的動作幅度與停住的進度，給畫面顯示 */
  progress = { travel: 0, hold: 0 };

  update(axes: readonly number[], pressed: readonly number[], skip: boolean, dt: number): void {
    if (this.done) return;
    const id = this.now.id;
    if (id === 'rest') {
      if (!skip && !pressed.length) return;
      this.rest = [...axes];
      return this.next(axes);
    }
    if (id === 'shiftUp' || id === 'shiftDown') {
      const b = pressed.find((q) => q < HAT);
      if (b !== undefined) this.result.buttons[id] = b;
      else if (!skip) return;
      return this.next(axes);
    }
    if (skip && id === 'clutch') return this.next(axes);
    const r = this.result;
    const taken = id === 'left' ? [] : [r.steer.axis, r.throttle?.axis, r.brake?.axis].filter((a) => a !== undefined);
    const free = (i: number) => (id === 'right' ? i === r.steer.axis : id === 'left' || !taken.includes(i)) && !(axes.length > 9 && i === 9);
    let axis = -1;
    axes.forEach((v, i) => {
      if (free(i) && (axis < 0 || Math.abs(v - this.from[i]) > Math.abs(axes[axis] - this.from[axis]))) axis = i;
    });
    if (axis < 0) return;
    const v = axes[axis];
    const travel = Math.abs(v - this.from[axis]);
    const steering = id === 'left' || id === 'right';
    const enough = travel > (steering ? 0.12 : 0.4) && (id !== 'right' || v - r.steer.center > 0 !== r.steer.left - r.steer.center > 0);
    if (enough && axis === this.best && Math.abs(v - this.at) < 0.012) this.hold += dt;
    else {
      this.hold = 0;
      this.best = axis;
      this.at = v;
    }
    this.progress = { travel, hold: clamp(this.hold / 0.5, 0, 1) };
    if (this.hold < 0.5) return;
    const end = (q: number) => (Math.abs(q) > 0.9 ? Math.sign(q) : q);
    // 軸的 ±1 就是裝置的最大角度，所以只要知道方向，不必真的打到底
    const center = Math.abs(this.rest[axis]) < 0.05 ? this.rest[axis] : 0;
    const way = Math.sign(v - this.rest[axis]);
    if (id === 'left') r.steer = { axis, left: way, center, right: -way };
    else if (id === 'right') r.steer.right = way;
    // 還沒踩過的踏板，靜止值可能誤報成 0：踩到底是 ±1 時，放開就是另一端
    else r[id as 'throttle' | 'brake' | 'clutch'] = { axis, rest: Math.abs(this.rest[axis]) < 0.01 && Math.abs(v) > 0.9 ? -Math.sign(v) : this.rest[axis], full: end(v) };
    this.next(axes);
  }
  private next(axes: readonly number[]): void {
    this.step++;
    this.hold = 0;
    this.best = -1;
    this.from = [...axes];
    this.progress = { travel: 0, hold: 0 };
    // 踏板從放開的位置量起，前一支踏板還沒放開也不會誤判
    if (!this.done && ['throttle', 'brake', 'clutch'].includes(this.now.id)) this.from = [...this.rest];
    else if (this.now.id === 'right' || this.now.id === 'left') this.from = [...this.rest];
  }
}

/** 讀回存檔的方向盤設定；格式不對的整份丟掉 */
export function restoreWheel(saved: unknown): WheelSettings {
  const out = defaultWheel();
  const s = (saved ?? {}) as Partial<Record<keyof WheelSettings, unknown>>;
  if ((RANGES as readonly unknown[]).includes(s.range)) out.range = s.range as number;
  if ((RANGES as readonly unknown[]).includes(s.lock)) out.lock = s.lock as number;
  const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi;
  for (const [key, v] of Object.entries((s.profiles ?? {}) as Record<string, WheelProfile>).slice(0, 12)) {
    const p = blankProfile();
    const t = v?.steer;
    if (!t || !num(t.axis, 0, 31) || ![t.left, t.center, t.right].every((q) => num(q, -2, 2))) continue;
    p.steer = { axis: t.axis, left: t.left, center: t.center, right: t.right };
    for (const k of ['throttle', 'brake', 'clutch'] as const) {
      const q = v[k];
      if (q && num(q.axis, 0, 31) && num(q.rest, -2, 2) && num(q.full, -2, 2)) p[k] = { axis: q.axis, rest: q.rest, full: q.full };
    }
    for (const a of Object.keys(p.buttons) as PadAction[]) if (num(v.buttons?.[a], -1, HAT + 3)) p.buttons[a] = v.buttons[a];
    if (Array.isArray(v.gears) && v.gears.length <= 9 && v.gears.every((g) => num(g, -1, 99))) p.gears = [...v.gears];
    out.profiles[key.slice(0, 80)] = p;
  }
  return out;
}
export const defaultWheel = (): WheelSettings => ({ range: 900, lock: 540, profiles: {} });
