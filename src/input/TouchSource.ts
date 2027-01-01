import { approach } from '../core/math';
import { neutralInput, type DriveInput, type InputSettings, type PressAction } from './bindings';
import { steerToward } from './KeyboardSource';

/** 畫面按鈕能做的事：按住的駕駛動作，加上按一下的動作 */
export type TouchAction = 'steerLeft' | 'steerRight' | 'throttle' | 'brake' | 'handbrake' | 'clutch' | PressAction;

/** 觸控裝置：有觸控點，或主要指標是手指，任一成立 */
export function isTouchDevice(): boolean {
  const points = typeof navigator === 'undefined' ? 0 : (navigator.maxTouchPoints ?? 0);
  return points > 0 || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
}

/** 網址的 ?touch=1 強制顯示、?touch=0 強制隱藏，優先於設定 */
export function touchOverride(search: string): 'on' | 'off' | null {
  const v = new URLSearchParams(search).get('touch');
  return v === '1' ? 'on' : v === '0' ? 'off' : null;
}

/** 畫面上的觸控按鈕。只管狀態，按鈕的外觀與手指在 ui/TouchControls.ts。 */
export class TouchSource {
  readonly drive: DriveInput = neutralInput();
  /** 這台裝置可以觸控 */
  present = false;
  /** 網址參數的強制設定 */
  override: 'on' | 'off' | null = null;
  /** 改用搖桿或鍵盤後淡出，手指再碰螢幕就恢復 */
  faded = false;

  /** 下車走動的搖桿：x 往右、y 往前，-1～1；推到底是跑 */
  readonly stick = { x: 0, y: 0 };

  private held = new Set<TouchAction>();
  /** 上次更新後按下的，避免漏掉比一幀還短的點按 */
  private readonly fresh = new Set<TouchAction>();
  private pressed = new Set<TouchAction>();

  constructor(private readonly settings: InputSettings) {}

  get mode(): 'auto' | 'on' | 'off' {
    return this.override ?? this.settings.touch;
  }

  /** 要有觸控按鈕（可能暫時淡出） */
  get enabled(): boolean {
    return this.mode === 'on' || (this.mode === 'auto' && this.present);
  }

  get visible(): boolean {
    return this.enabled && (this.mode === 'on' || !this.faded);
  }

  /** 目前所有手指按著的按鈕 */
  hold(actions: Set<TouchAction>): void {
    for (const a of actions) if (!this.held.has(a)) this.fresh.add(a);
    this.held = new Set(actions);
  }

  release(): void {
    this.stick.x = this.stick.y = 0;
    this.held.clear();
    this.fresh.clear();
  }

  /** slide：甩尾時反打的方向與程度，和鍵盤共用 */
  update(dt: number, slide: number): void {
    this.pressed = new Set(this.fresh);
    this.fresh.clear();
    const on = (a: TouchAction) => this.held.has(a) || this.pressed.has(a);
    const d = this.drive;
    d.throttle = approach(d.throttle, on('throttle') ? 1 : 0, dt * (on('throttle') ? 4 : 8));
    d.brake = approach(d.brake, on('brake') ? 1 : 0, dt * (on('brake') ? 5 : 10));
    d.clutch = approach(d.clutch, on('clutch') ? 1 : 0, dt * (on('clutch') ? 12 : 3.5));
    d.steer = steerToward(d.steer, (on('steerRight') ? 1 : 0) - (on('steerLeft') ? 1 : 0), dt, slide, this.settings.steerSensitivity);
    d.handbrake = on('handbrake');
  }

  wasPressed(action: PressAction): boolean {
    return this.pressed.has(action);
  }
}
