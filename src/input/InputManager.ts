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
import { isTouchDevice, touchOverride, TouchSource } from './TouchSource';
import { HAT, WheelSource } from './WheelSource';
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

type CaptureResult = { device: 'wheel'; button: number } | { device: 'pad'; button: number } | { device: 'keyboard'; code: string } | null;

/** 遊戲唯一的輸入出口。鍵盤與手把在這裡合併成同一組動作。 */
export class InputManager {
  readonly drive: DriveInput = neutralInput();
  /** 選單操作固定用十字鍵/類比、A/✕、B/○，不受重新綁定影響 */
  readonly menu: MenuInput = neutralMenu();
  /** 最後使用的裝置，決定畫面上的按鍵提示 */
  device: DeviceKind = 'keyboard';
  readonly keyboard: KeyboardSource;
  readonly gamepad: GamepadSource;
  readonly wheel: WheelSource;
  readonly touch: TouchSource;
  readonly haptics: Haptics;

  /** 照片模式：WASD 與類比搖桿改為移動鏡頭，選單只用方向鍵與十字鍵 */
  freeCamera = false;
  readonly look: FreeLook = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fast: false };

  /** 駕駛時的視角操作：右類比，或按住滑鼠右鍵拖曳 */
  readonly view: LookInput = { x: 0, y: 0, by: null, back: false };
  /** 下車走動：x 往右、y 往前，-1～1；run 是跑 */
  readonly walk = { x: 0, y: 0, run: false };
  /** 「角色」頁：拖曳（左右鍵都可以）、右類比轉動人物，滾輪或兩指縮放 */
  studio = false;
  /** 車庫：只有右鍵拖曳（觸控是一指滑動）、右類比才會轉動車子 */
  showroom = false;
  readonly spin = { x: 0, y: 0, zoom: 0 };
  private wheelTurn = 0;
  private readonly pinch = new Map<number, { x: number; y: number }>();
  private dragging = false;
  /** 在畫面空白處滑動、用來轉視角的那根手指 */
  private finger: { id: number; x: number; y: number } | null = null;
  private touched = false;
  /** 正在用方向盤開：插著方向盤但改用鍵盤時，操控和平常一樣 */
  private wheeling = false;

  private mouse = { x: 0, y: 0 };
  private held = { x: 0, y: 0 };
  private repeat = 0;
  private suppressHandbrake = false;
  private capturing: { device: 'pad' | 'keyboard' | 'wheel'; left: number; done: (r: CaptureResult) => void } | null = null;
  private swallowed = false;

  constructor(
    readonly settings: InputSettings = defaultInputSettings(),
    getPads?: () => (Gamepad | null)[],
  ) {
    this.keyboard = new KeyboardSource(settings);
    const pads = getPads ?? (() => (typeof navigator !== 'undefined' && navigator.getGamepads ? [...navigator.getGamepads()] : []));
    this.wheel = new WheelSource(settings, pads);
    this.gamepad = new GamepadSource(settings, pads, (id) => this.wheel.owns(id));
    this.touch = new TouchSource(settings);
    this.haptics = new Haptics(settings, () => this.gamepad.pad);
  }

  attach(target: Window): void {
    this.keyboard.attach(target);
    this.gamepad.attach(target);
    this.touch.present = this.gamepad.guarded = isTouchDevice();
    this.touch.override = touchOverride(target.location?.search ?? '');
    if (this.touch.enabled) this.device = 'touch';
    target.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') {
        // 觸控的 movementX 各家瀏覽器不一致，自己算
        if (this.turning && this.pinch.has(e.pointerId)) {
          const spread = () => { const [a, b] = [...this.pinch.values()]; return b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; };
          const was = spread();
          this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (was) return void (this.wheelTurn += (was - spread()) / 30);
        }
        const f = this.finger;
        if (f?.id !== e.pointerId) return;
        this.mouse.x += e.clientX - f.x;
        this.mouse.y += e.clientY - f.y;
        [f.x, f.y] = [e.clientX, e.clientY];
        return;
      }
      this.dragging = !this.freeCamera && ((e.buttons & 2) > 0 || (this.studio && this.dragging && (e.buttons & 1) > 0));
      if (!this.dragging && !(this.freeCamera && e.buttons & 1)) return;
      this.mouse.x += e.movementX;
      this.mouse.y += e.movementY;
    });
    const drop = () => (this.dragging = false);
    target.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return void (this.dragging = !this.freeCamera && (e.button === 2 || (this.studio && !(e.target as Element | null)?.closest?.('li, .menu-body, button'))));
      this.onTouch();
      if (this.turning && !(e.target as Element | null)?.closest?.('.menu')) this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if ((e.target as Element | null)?.id === 'view') this.finger = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    const lift = (e: PointerEvent) => {
      this.pinch.delete(e.pointerId);
      if (this.finger?.id === e.pointerId) this.finger = null;
    };
    target.addEventListener('wheel', (e) => {
      if (this.turning && !(e.target as Element | null)?.closest?.('.menu ul, .menu-body')) this.wheelTurn += Math.sign(e.deltaY);
    }, { passive: true });
    target.addEventListener('pointerup', lift);
    target.addEventListener('pointercancel', lift);
    target.addEventListener('pointerup', (e) => (e.button === 2 || this.studio) && drop());
    target.addEventListener('pointercancel', drop);
    target.addEventListener('blur', drop);
    // 右鍵用來轉視角；輸入框與連結仍保留原本的選單
    target.addEventListener('contextmenu', (e) => {
      if (!(e.target as Element | null)?.closest?.('input, a')) e.preventDefault();
    });
  }

  /** 手指碰到螢幕任何地方：觸控按鈕立刻回來 */
  onTouch(): void {
    this.touch.present = this.gamepad.guarded = true;
    this.touch.faded = false;
    this.touched = true;
    this.gamepad.settle();
  }

  /** 每個畫面幀呼叫一次，要在讀取任何輸入之前。 */
  update(dt: number): void {
    this.keyboard.update(dt);
    this.gamepad.update(dt);
    this.wheel.update();

    this.touch.update(dt, this.keyboard.slide);
    // 只有真的操作了搖桿或鍵盤才淡出觸控按鈕，偵測到搖桿不算
    if (this.gamepad.stirred || this.keyboard.active || this.wheel.active) this.touch.faded = true;

    if (this.touched) this.device = 'touch';
    else if (this.wheel.active) this.device = 'wheel';
    else if (this.gamepad.active && this.gamepad.pad && !(this.device === 'touch' && !this.gamepad.stirred)) this.device = padKind(this.gamepad.pad.id);
    else if (this.keyboard.active) this.device = 'keyboard';
    else if (!this.gamepad.pad && !(this.wheel.pad && this.device === 'wheel') && this.device !== 'touch') this.device = this.touch.enabled && !this.touch.faded ? 'touch' : 'keyboard';
    this.touched = false;

    // 各種裝置隨時都能用，取操作幅度較大的一方
    const k = this.keyboard.drive;
    const g = this.gamepad.drive;
    const t = this.touch.drive;
    const w = this.wheel.drive;
    this.drive.throttle = Math.max(k.throttle, g.throttle, t.throttle, w.throttle);
    this.drive.brake = Math.max(k.brake, g.brake, t.brake, w.brake);
    this.drive.clutch = Math.max(k.clutch, g.clutch, t.clutch, w.clutch);
    this.drive.steer = [k.steer, t.steer].reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), g.steer);
    // 方向盤：直接對應前輪；同時按著鍵盤或推搖桿時，以那邊為準
    if (this.wheel.steering) this.wheeling = true;
    if (!this.wheel.profile || Math.abs(this.drive.steer) > 0.05) this.wheeling = false;
    this.drive.direct = this.wheeling;
    if (this.drive.direct) this.drive.steer = w.steer;
    this.drive.handbrake = k.handbrake || g.handbrake || t.handbrake || w.handbrake;
    if (this.suppressHandbrake) {
      if (this.drive.handbrake) this.drive.handbrake = false;
      else this.suppressHandbrake = false;
    }

    this.swallowed = false;
    this.updateWalk();
    this.updateLook(dt);
    this.updateSpin(dt);
    this.updateView(dt);
    this.updateMenu(dt);
    this.updateCapture(dt);
  }

  wasPressed(action: PressAction): boolean {
    return !this.swallowed && (this.keyboard.wasPressed(action) || this.gamepad.wasPressed(action) || this.wheel.wasPressed(action) || this.touch.wasPressed(action));
  }

  /** 離開選單時呼叫：確認鍵同時是手煞車，放開之前先忽略。 */
  leaveMenu(): void {
    this.suppressHandbrake = true;
  }

  get isCapturing(): boolean {
    return this.capturing !== null;
  }

  /** 等待下一個按鍵，用於重新綁定。Esc 或逾時會以 null 取消。 */
  capture(device: 'pad' | 'keyboard' | 'wheel', done: (r: CaptureResult) => void): void {
    this.capturing = { device, left: CAPTURE_TIMEOUT, done };
  }

  /** 走路沿用開車的按鍵：油門往前、煞車往後、轉向鍵往左右；跑步是 Shift、手煞車鍵、油門扳機，或把觸控搖桿推到底 */
  private updateWalk(): void {
    const { walk, keyboard: kb, touch } = this;
    const k = this.settings.keys;
    const { axes } = this.gamepad;
    const dead = Math.max(0.12, this.settings.deadzone);
    const w = this.wheel.drive;
    walk.x = kb.axis(k.steerLeft, k.steerRight) || applyDeadzone(axes[0] ?? 0, dead) || touch.stick.x || (w.throttle > 0.05 || w.brake > 0.05 ? clamp(w.steer * 2, -1, 1) : 0);
    walk.y = kb.axis(k.brake, k.throttle) || -applyDeadzone(axes[1] ?? 0, dead) || touch.stick.y || w.throttle - w.brake;
    const l = Math.hypot(walk.x, walk.y);
    if (l > 1) [walk.x, walk.y] = [walk.x / l, walk.y / l];
    walk.run = kb.axis([], ['ShiftLeft', 'ShiftRight', ...k.handbrake]) > 0 || this.gamepad.drive.throttle > 0.4 || this.gamepad.drive.handbrake || Math.hypot(touch.stick.x, touch.stick.y) > 0.92 || w.throttle > 0.7;
  }

  private updateLook(dt: number): void {
    const l = this.look;
    Object.assign(l, { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fast: false });
    if (!this.freeCamera) return;
    const kb = this.keyboard;
    const pad = this.gamepad.pad;
    const stick = (i: number) => applyDeadzone(this.gamepad.axes[i] ?? 0, Math.max(0.1, this.settings.deadzone));
    const pull = (i: number) => pad?.buttons[i]?.value ?? 0;
    l.x = kb.axis(['KeyA'], ['KeyD']) || stick(0);
    l.z = kb.axis(['KeyS'], ['KeyW']) || -stick(1);
    l.y = kb.axis(['KeyQ'], ['KeyE']) || pull(7) - pull(6);
    l.yaw = this.mouse.x * 0.004 + stick(2) * 1.9 * dt;
    l.pitch = this.mouse.y * 0.004 + stick(3) * 1.5 * dt;
    l.fast = kb.axis([], ['ShiftLeft', 'ShiftRight']) > 0 || pull(10) > 0.5;
    this.mouse.x = this.mouse.y = 0;
  }

  private updateSpin(dt: number): void {
    const s = this.spin;
    s.x = s.y = s.zoom = 0;
    if (!this.turning) return;
    const { axes } = this.gamepad;
    const stick = lookCurve(axes[2] ?? 0, -(axes[3] ?? 0), this.settings.look.deadzone);
    s.x = this.mouse.x * 0.008 + stick.x * 2.6 * dt;
    s.y = this.mouse.y * 0.005 - stick.y * 1.6 * dt;
    s.zoom = this.wheelTurn;
    this.mouse.x = this.mouse.y = this.wheelTurn = 0;
  }

  /** 展示台上的東西可以轉 */
  private get turning(): boolean {
    return this.studio || this.showroom;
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
    v.back = this.keyboard.held('lookBack') || this.gamepad.held('lookBack') || this.wheel.held('lookBack');
    const { deadzone, invertY } = this.settings.look;
    const { axes } = this.gamepad;
    const stick = lookCurve(axes[2] ?? 0, -(axes[3] ?? 0), deadzone);
    if (stick.x || stick.y) {
      Object.assign(v, stick, { by: 'stick' });
      this.mouse.x = this.mouse.y = 0;
    } else if (this.dragging || this.finger) {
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
    const x = kb.axis(free ? ['ArrowLeft'] : ['ArrowLeft', 'KeyA'], free ? ['ArrowRight'] : ['ArrowRight', 'KeyD']) || pad.menuAxis(free ? -1 : 0, 14, 15) || this.wheel.menuAxis(HAT + 2, HAT + 3);
    const y = kb.axis(free ? ['ArrowUp'] : ['ArrowUp', 'KeyW'], free ? ['ArrowDown'] : ['ArrowDown', 'KeyS']) || pad.menuAxis(free ? -1 : 1, 12, 13) || this.wheel.menuAxis(HAT, HAT + 1);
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
    m.confirm = kb.codePressed('Enter', 'NumpadEnter', 'Space') || pad.buttonPressed(0) || this.wheel.buttonPressed(0);
    m.back = kb.codePressed('Escape', 'Backspace') || pad.buttonPressed(1) || this.wheel.buttonPressed(1);
  }

  private updateCapture(dt: number): void {
    const c = this.capturing;
    if (!c) return;
    // 綁定期間的按鍵不能同時操作選單
    Object.assign(this.menu, neutralMenu());
    this.swallowed = true;
    c.left -= dt;
    const key = this.keyboard.pressedCodes()[0];
    const button = (c.device === 'wheel' ? this.wheel : this.gamepad).pressedButtons()[0];
    let result: CaptureResult | undefined;
    if (key === 'Escape' || c.left <= 0) result = null;
    else if (c.device !== 'keyboard' && button !== undefined) result = { device: c.device, button };
    else if (c.device === 'keyboard' && key) result = { device: 'keyboard', code: key };
    if (result === undefined) return;
    this.capturing = null;
    c.done(result);
  }
}
