import { approach } from '../core/math';
import { neutralInput, type DriveInput, type InputSettings, type KeyAction, type PressAction } from './bindings';

/** 開關式的轉向（鍵盤、觸控按鈕）轉成平滑的方向盤。slide：甩尾時反打的方向與程度 */
export function steerToward(steer: number, target: number, dt: number, slide: number, sens: number): number {
  // 回正或反打要比打方向快，車子才跟手
  const returning = target === 0 || target * steer < 0;
  // 真人反打是用甩的，不會慢慢轉
  const counter = target * slide > 0.3;
  return approach(steer, target, dt * (counter ? (returning ? 16 : 7) : returning ? 6 : 2.8 * sens));
}

/** 鍵盤只有開與關，這裡把它轉成平滑的類比值。 */
export class KeyboardSource {
  readonly drive: DriveInput = neutralInput();
  /** 這一幀有按鍵動作 */
  active = false;
  /** 甩尾時反打的方向與程度 -1~1，由遊戲每幀填入；往這個方向打會加快 */
  slide = 0;

  private readonly down = new Set<string>();
  /** 上次更新後按下的鍵，避免漏掉比一幀還短的點按 */
  private readonly fresh = new Set<string>();
  private pressed = new Set<string>();

  constructor(private readonly settings: InputSettings) {}

  attach(target: Window): void {
    target.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return; // 保留瀏覽器快捷鍵
      if (typeof HTMLInputElement !== 'undefined' && e.target instanceof HTMLInputElement && e.target.type === 'text') return; // 正在輸入文字
      // 避免方向鍵、空白鍵捲動頁面，或 Enter 重複觸發按鈕
      if (this.isBound(e.code) || /^(Arrow|Enter|Space|Backspace)/.test(e.code)) e.preventDefault();
      if (!e.repeat) this.keyDown(e.code);
    });
    target.addEventListener('keyup', (e) => this.keyUp(e.code));
    // 切走視窗時收不到 keyup，要主動放開
    target.addEventListener('blur', () => this.releaseAll());
  }

  keyDown(code: string): void {
    this.down.add(code);
    this.fresh.add(code);
  }

  keyUp(code: string): void {
    this.down.delete(code);
  }

  releaseAll(): void {
    this.down.clear();
    this.fresh.clear();
  }

  heldCodes(): string[] {
    return [...this.down];
  }

  update(dt: number): void {
    this.pressed = new Set(this.fresh);
    this.fresh.clear();
    this.active = this.pressed.size > 0 || this.down.size > 0;

    const d = this.drive;
    const sens = this.settings.steerSensitivity;
    d.throttle = approach(d.throttle, this.held('throttle') ? 1 : 0, dt * (this.held('throttle') ? 4 : 8));
    d.brake = approach(d.brake, this.held('brake') ? 1 : 0, dt * (this.held('brake') ? 5 : 10));

    d.clutch = approach(d.clutch, this.held('clutch') ? 1 : 0, dt * (this.held('clutch') ? 12 : 3.5));

    const target = (this.held('steerRight') ? 1 : 0) - (this.held('steerLeft') ? 1 : 0);
    d.steer = steerToward(d.steer, target, dt, this.slide, sens);
    d.handbrake = this.held('handbrake');
  }

  codePressed(...codes: string[]): boolean {
    return codes.some((c) => this.pressed.has(c));
  }

  pressedCodes(): string[] {
    return [...this.pressed];
  }

  /** 選單方向：-1、0、1 */
  axis(negative: string[], positive: string[]): -1 | 0 | 1 {
    const on = (codes: string[]) => codes.some((c) => this.down.has(c) || this.pressed.has(c));
    return ((on(positive) ? 1 : 0) - (on(negative) ? 1 : 0)) as -1 | 0 | 1;
  }

  wasPressed(action: PressAction): boolean {
    return this.settings.keys[action].some((c) => this.pressed.has(c));
  }

  held(action: KeyAction): boolean {
    return this.settings.keys[action].some((c) => this.down.has(c) || this.pressed.has(c));
  }

  private isBound(code: string): boolean {
    return Object.values(this.settings.keys).some((codes) => codes.includes(code));
  }
}
