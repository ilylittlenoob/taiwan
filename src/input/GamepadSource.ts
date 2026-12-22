import { clamp } from '../core/math';
import { neutralInput, type DriveInput, type InputSettings, type PadAction, type PressAction } from './bindings';

const TRIGGER_DEADZONE = 0.04;
const STEER_AXIS = 0;
/** 長按車機鍵多久算「回到路上」（秒） */
const LONG_PRESS = 0.6;

/** 去掉死區並重新縮放，讓死區邊緣從 0 平滑開始。 */
export function applyDeadzone(v: number, deadzone: number): number {
  const m = Math.abs(v);
  if (m <= deadzone) return 0;
  return Math.sign(v) * clamp((m - deadzone) / (1 - deadzone), 0, 1);
}

/** 轉向曲線：中段略為細膩，兩端仍是 ±1。車輛端已把行程對應到抓地力，這裡不用太彎。 */
export function steerCurve(v: number, sensitivity: number): number {
  return Math.sign(v) * Math.pow(Math.abs(v), clamp(1.35 / sensitivity, 1, 2.7));
}

/**
 * 按鈕的類比值。不能直接用 pressed：Chrome 在扳機剛壓下時 pressed 就是 true，
 * 那樣就沒有半油門了。只有完全不回報 value 的手把才退回 pressed。
 */
export function buttonValue(b: GamepadButton | undefined): number {
  if (!b) return 0;
  return b.value === 0 && b.pressed ? 1 : b.value;
}

export function padKind(id: string): 'xbox' | 'ps' {
  return /054c|dualshock|dualsense|playstation|wireless controller/i.test(id) && !/xbox/i.test(id) ? 'ps' : 'xbox';
}

export class GamepadSource {
  readonly drive: DriveInput = neutralInput();
  active = false;
  /** 目前使用的手把；每幀重新讀取，因為 Chrome 回傳的是快照 */
  pad: Gamepad | null = null;
  onConnect?: (pad: Gamepad) => void;
  onDisconnect?: (pad: Gamepad, wasInUse: boolean) => void;

  private index = -1;
  private prevButtons = new Map<number, boolean[]>();
  private pressed = new Set<number>();
  /** 車機鍵已按住的秒數；-1 為沒按或已經算過長按 */
  private holding = -1;
  private tapped = false;
  private longPressed = false;

  constructor(
    private readonly settings: InputSettings,
    private readonly getPads: () => (Gamepad | null)[] = () =>
      typeof navigator !== 'undefined' && navigator.getGamepads ? [...navigator.getGamepads()] : [],
  ) {}

  attach(target: Window): void {
    target.addEventListener('gamepadconnected', (e) => {
      if (this.index < 0) this.index = e.gamepad.index;
      this.onConnect?.(e.gamepad);
    });
    target.addEventListener('gamepaddisconnected', (e) => {
      const inUse = e.gamepad.index === this.index;
      this.prevButtons.delete(e.gamepad.index);
      if (inUse) this.release();
      this.onDisconnect?.(e.gamepad, inUse);
    });
  }

  update(dt = 1 / 60): void {
    this.pressed.clear();
    this.active = false;

    const pads = this.getPads().filter((p): p is Gamepad => !!p && p.connected);
    for (const p of pads) {
      const now = p.buttons.map((b) => buttonValue(b) > 0.5);
      const before = this.prevButtons.get(p.index);
      const edges = before ? now.flatMap((v, i) => (v && !before[i] ? [i] : [])) : [];
      this.prevButtons.set(p.index, now);

      const used =
        now.some(Boolean) ||
        p.buttons.some((b) => buttonValue(b) > 0.15) ||
        p.axes.slice(0, 4).some((a) => Math.abs(a) > 0.35);
      if (used) {
        this.index = p.index; // 多支手把時，以正在操作的為準
        this.active = true;
      }
      if (this.index === p.index) edges.forEach((i) => this.pressed.add(i));
    }

    this.pad = pads.find((p) => p.index === this.index) ?? pads[0] ?? null;
    if (!this.pad) {
      this.release();
      return;
    }
    this.index = this.pad.index;

    const { pad: bind, deadzone, steerSensitivity } = this.settings;
    const b = this.pad.buttons;
    this.drive.throttle = applyDeadzone(buttonValue(b[bind.throttle]), TRIGGER_DEADZONE);
    this.drive.brake = applyDeadzone(buttonValue(b[bind.brake]), TRIGGER_DEADZONE);
    this.drive.clutch = buttonValue(b[bind.clutch]);
    this.drive.steer = steerCurve(applyDeadzone(this.pad.axes[STEER_AXIS] ?? 0, deadzone), steerSensitivity);
    this.drive.handbrake = buttonValue(b[bind.handbrake]) > 0.5;
    this.updateHold(dt);
  }

  /** 「回到路上」沒有自己的按鈕時：短按車機鍵開車機，長按回到路上 */
  private updateHold(dt: number): void {
    this.tapped = this.longPressed = false;
    const { unit } = this.settings.pad;
    if (this.pressed.has(unit)) this.holding = 0;
    else if (this.holding >= 0 && !this.held('unit')) {
      this.tapped = true;
      this.holding = -1;
    } else if (this.holding >= 0) {
      this.holding += dt;
      if (this.holding < LONG_PRESS) return;
      this.longPressed = true;
      this.holding = -1;
    }
  }

  held(action: PadAction): boolean {
    return buttonValue(this.pad?.buttons[this.settings.pad[action]]) > 0.5;
  }

  wasPressed(action: PressAction): boolean {
    if (this.settings.pad.reset < 0) {
      if (action === 'reset') return this.longPressed;
      if (action === 'unit') return this.tapped;
    }
    return this.pressed.has(this.settings.pad[action]);
  }

  buttonPressed(index: number): boolean {
    return this.pressed.has(index);
  }

  pressedButtons(): number[] {
    return [...this.pressed];
  }

  /** 選單方向：十字鍵或左類比 */
  menuAxis(axis: number, negative: number, positive: number): -1 | 0 | 1 {
    const b = this.pad?.buttons;
    if (!b) return 0;
    const v = this.pad?.axes[axis] ?? 0;
    if (buttonValue(b[negative]) > 0.5 || v < -0.6) return -1;
    if (buttonValue(b[positive]) > 0.5 || v > 0.6) return 1;
    return 0;
  }

  private release(): void {
    this.index = -1;
    this.pad = null;
    this.holding = -1;
    this.tapped = this.longPressed = false;
    Object.assign(this.drive, neutralInput());
  }
}
