import { clamp } from '../core/math';
import {
  defaultInputSettings,
  neutralInput,
  neutralMenu,
  type DeviceKind,
  type DriveInput,
  type InputSettings,
  type MenuInput,
  type PressAction,
} from './bindings';
import { applyDeadzone, GamepadSource, padKind } from './GamepadSource';
import { Haptics } from './Haptics';
import { KeyboardSource } from './KeyboardSource';
import { lookCurve } from '../vehicle/lookMath';

const REPEAT_DELAY = 0.38;
const REPEAT_RATE = 0.11;
const CAPTURE_TIMEOUT = 6;
/** 滑鼠拖曳多快等於類比推到底（像素／秒） */
const DRAG_FULL = 700;

/** 照片模式的自由鏡頭操作：移動為 -1~1，轉動為這一幀的弧度 */
export interface FreeLook {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  fast: boolean;
}

/** 轉動視角。x、y 為 -1~1，正值是往右、往上看 */
export interface LookInput {
  x: number;
  y: number;
  /** 正在用類比或滑鼠轉動；放開後為 null */
  by: 'stick' | 'drag' | null;
  /** 按住看後方 */
  back: boolean;
}

type CaptureResult = { device: 'pad'; button: number } | { device: 'keyboard'; code: string } | null;

/** 遊戲唯一的輸入出口。鍵盤與手把在這裡合併成同一組動作。 */
export class InputManager {
  readonly drive: DriveInput = neutralInput();
  /** 選單操作固定用十字鍵/類比、A/✕、B/○，不受重新綁定影響 */
  readonly menu: MenuInput = neutralMenu();
  /** 最後使用的裝置，決定畫面上的按鍵提示 */
  device: DeviceKind = 'keyboard';
  readonly keyboard: KeyboardSource;
  readonly gamepad: GamepadSource;
  readonly haptics: Haptics;

  /** 照片模式：WASD 與類比搖桿改為移動鏡頭，選單只用方向鍵與十字鍵 */
  freeCamera = false;
  readonly look: FreeLook = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fast: false };

  /** 駕駛時的視角操作：右類比，或按住滑鼠右鍵拖曳 */
  readonly view: LookInput = { x: 0, y: 0, by: null, back: false };
  private dragging = false;

  private mouse = { x: 0, y: 0 };
  private held = { x: 0, y: 0 };
  private repeat = 0;
  private suppressHandbrake = false;
  private capturing: { device: 'pad' | 'keyboard'; left: number; done: (r: CaptureResult) => void } | null = null;
  private swallowed = false;

  constructor(
    readonly settings: InputSettings = defaultInputSettings(),
    getPads?: () => (Gamepad | null)[],
  ) {
    this.keyboard = new KeyboardSource(settings);
    this.gamepad = new GamepadSource(settings, getPads);
    this.haptics = new Haptics(settings, () => this.gamepad.pad);
  }

  attach(target: Window): void {
    this.keyboard.attach(target);
    this.gamepad.attach(target);
    target.addEventListener('pointermove', (e) => {
      this.dragging = !this.freeCamera && (e.buttons & 2) > 0;
      if (!this.dragging && !(this.freeCamera && e.buttons & 1)) return;
      this.mouse.x += e.movementX;
      this.mouse.y += e.movementY;
    });
    const drop = () => (this.dragging = false);
    target.addEventListener('pointerdown', (e) => (this.dragging = !this.freeCamera && e.button === 2));
    target.addEventListener('pointerup', (e) => e.button === 2 && drop());
    target.addEventListener('pointercancel', drop);
    target.addEventListener('blur', drop);
    // 右鍵用來轉視角；輸入框與連結仍保留原本的選單
    target.addEventListener('contextmenu', (e) => {
      if (!(e.target as Element | null)?.closest?.('input, a')) e.preventDefault();
    });
  }

  /** 每個畫面幀呼叫一次，要在讀取任何輸入之前。 */
  update(dt: number): void {
    this.keyboard.update(dt);
    this.gamepad.update(dt);

    if (this.gamepad.active && this.gamepad.pad) this.device = padKind(this.gamepad.pad.id);
    else if (this.keyboard.active || !this.gamepad.pad) this.device = 'keyboard';

    // 兩種裝置隨時都能用，取操作幅度較大的一方
    const k = this.keyboard.drive;
    const g = this.gamepad.drive;
    this.drive.throttle = Math.max(k.throttle, g.throttle);
    this.drive.brake = Math.max(k.brake, g.brake);
    this.drive.clutch = Math.max(k.clutch, g.clutch);
    this.drive.steer = Math.abs(k.steer) > Math.abs(g.steer) ? k.steer : g.steer;
    this.drive.handbrake = k.handbrake || g.handbrake;
    if (this.suppressHandbrake) {
      if (this.drive.handbrake) this.drive.handbrake = false;
      else this.suppressHandbrake = false;
    }

    this.swallowed = false;
    this.updateLook(dt);
    this.updateView(dt);
    this.updateMenu(dt);
    this.updateCapture(dt);
  }

  wasPressed(action: PressAction): boolean {
    return !this.swallowed && (this.keyboard.wasPressed(action) || this.gamepad.wasPressed(action));
  }

  /** 離開選單時呼叫：確認鍵同時是手煞車，放開之前先忽略。 */
  leaveMenu(): void {
    this.suppressHandbrake = true;
  }

  get isCapturing(): boolean {
    return this.capturing !== null;
  }

  /** 等待下一個按鍵，用於重新綁定。Esc 或逾時會以 null 取消。 */
  capture(device: 'pad' | 'keyboard', done: (r: CaptureResult) => void): void {
    this.capturing = { device, left: CAPTURE_TIMEOUT, done };
  }

  private updateLook(dt: number): void {
    const l = this.look;
    Object.assign(l, { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fast: false });
    if (!this.freeCamera) return;
    const kb = this.keyboard;
    const pad = this.gamepad.pad;
    const stick = (i: number) => applyDeadzone(pad?.axes[i] ?? 0, Math.max(0.1, this.settings.deadzone));
    const pull = (i: number) => pad?.buttons[i]?.value ?? 0;
    l.x = kb.axis(['KeyA'], ['KeyD']) || stick(0);
    l.z = kb.axis(['KeyS'], ['KeyW']) || -stick(1);
    l.y = kb.axis(['KeyQ'], ['KeyE']) || pull(7) - pull(6);
    l.yaw = this.mouse.x * 0.004 + stick(2) * 1.9 * dt;
    l.pitch = this.mouse.y * 0.004 + stick(3) * 1.5 * dt;
    l.fast = kb.axis([], ['ShiftLeft', 'ShiftRight']) > 0 || pull(10) > 0.5;
    this.mouse.x = this.mouse.y = 0;
  }

  get lookX(): number {
    return this.view.x;
  }

  get lookY(): number {
    return this.view.y;
  }

  private updateView(dt: number): void {
    const v = this.view;
    Object.assign(v, { x: 0, y: 0, by: null, back: false });
    if (this.freeCamera) return;
    v.back = this.keyboard.held('lookBack') || this.gamepad.held('lookBack');
    const { deadzone, invertY } = this.settings.look;
    const axes = this.gamepad.pad?.axes;
    const stick = lookCurve(axes?.[2] ?? 0, -(axes?.[3] ?? 0), deadzone);
    if (stick.x || stick.y) {
      Object.assign(v, stick, { by: 'stick' });
      this.mouse.x = this.mouse.y = 0;
    } else if (this.dragging) {
      // 拖得太快時，超過上限的部分留到下一幀，位移不會不見
      const take = (axis: 'x' | 'y') => {
        const full = DRAG_FULL * Math.max(dt, 0.001);
        const used = clamp(this.mouse[axis], -full, full);
        this.mouse[axis] = clamp(this.mouse[axis] - used, -160, 160);
        return used / full;
      };
      Object.assign(v, { x: take('x'), y: -take('y'), by: 'drag' });
    } else this.mouse.x = this.mouse.y = 0;
    if (invertY) v.y = -v.y;
  }

  private updateMenu(dt: number): void {
    const kb = this.keyboard;
    const pad = this.gamepad;
    const free = this.freeCamera;
    const x = kb.axis(free ? ['ArrowLeft'] : ['ArrowLeft', 'KeyA'], free ? ['ArrowRight'] : ['ArrowRight', 'KeyD']) || pad.menuAxis(free ? -1 : 0, 14, 15);
    const y = kb.axis(free ? ['ArrowUp'] : ['ArrowUp', 'KeyW'], free ? ['ArrowDown'] : ['ArrowDown', 'KeyS']) || pad.menuAxis(free ? -1 : 1, 12, 13);
    const m = this.menu;
    m.x = m.y = 0;
    if (x !== this.held.x || y !== this.held.y) {
      this.held = { x, y };
      this.repeat = REPEAT_DELAY;
      m.x = x;
      m.y = y;
    } else if (x || y) {
      this.repeat -= dt;
      if (this.repeat <= 0) {
        this.repeat = REPEAT_RATE;
        m.x = x;
        m.y = y;
      }
    }
    m.confirm = kb.codePressed('Enter', 'NumpadEnter', 'Space') || pad.buttonPressed(0);
    m.back = kb.codePressed('Escape', 'Backspace') || pad.buttonPressed(1);
  }

  private updateCapture(dt: number): void {
    const c = this.capturing;
    if (!c) return;
    // 綁定期間的按鍵不能同時操作選單
    Object.assign(this.menu, neutralMenu());
    this.swallowed = true;
    c.left -= dt;
    const key = this.keyboard.pressedCodes()[0];
    const button = this.gamepad.pressedButtons()[0];
    let result: CaptureResult | undefined;
    if (key === 'Escape' || c.left <= 0) result = null;
    else if (c.device === 'pad' && button !== undefined) result = { device: 'pad', button };
    else if (c.device === 'keyboard' && key) result = { device: 'keyboard', code: key };
    if (result === undefined) return;
    this.capturing = null;
    c.done(result);
  }
}
