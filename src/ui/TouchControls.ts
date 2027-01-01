import type { InputManager } from '../input/InputManager';
import type { TouchAction } from '../input/TouchSource';

const svg = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const button = (action: TouchAction, label: string, face = label, cls = '') =>
  `<div role="button" class="tc ${cls}" data-touch="${action}" aria-label="${label}">${face}</div>`;

export interface TouchState {
  /** 正在駕駛；選單、車機打開時收起來 */
  driving: boolean;
  manual: boolean;
  clutch: boolean;
  awd: boolean;
  /** 下車走動：null 是在車上，true 是車門就在旁邊 */
  foot: boolean | null;
}

/** 駕駛畫面的觸控按鈕：獨立的 HTML 圖層，疊在畫布與 HUD 上方。 */
export class TouchControls {
  readonly el = document.createElement('div');
  /** 每根手指目前按著的按鈕 */
  private readonly fingers = new Map<number, HTMLElement>();
  private state = '';

  constructor(
    private readonly input: InputManager,
    private readonly ui: HTMLElement,
  ) {
    this.el.className = 'touch-layer';
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="tc-top">
        ${button('exit', '下車／上車', '下車', 'exit')}${button('diff', '差速器', '四驅', 'awd')}${button('reset', '回到路上', '回路')}${button('teleport', '快速傳送', '傳送')}${button('pilot', '自動駕駛', '自駕', 'pilot')}${button('lights', '車燈')}${button('camera', '視角')}${button('unit', '車機')}
        ${button('pause', '暫停', svg('M8 5v14M16 5v14'))}
      </div>
      <div class="tc-left">${button('steerLeft', '左轉', svg('M15 4l-8 8 8 8'), 'big')}${button('steerRight', '右轉', svg('M9 4l8 8-8 8'), 'big')}</div>
      <div class="tc-stick" aria-label="走動"><i></i></div>
      <div class="tc-right">
        <div class="tc-row">${button('clutch', '離合器', '離合', 'clutch')}${button('shiftDown', '降檔', '降檔', 'manual')}${button('shiftUp', '升檔', '升檔', 'manual')}${button('handbrake', '手煞車', '手煞')}</div>
        <div class="tc-row">${button('brake', '煞車／倒車', '煞車', 'big brake')}${button('throttle', '油門', '油門', 'big gas')}</div>
      </div>`;
    document.body.append(this.el);

    // 觸控的 pointer 會一直送給最初碰到的元素，所以在圖層上收、再自己找手指底下的按鈕
    this.el.addEventListener('pointerdown', (e) => {
      if (this.input.touch.visible || e.pointerType !== 'mouse') this.move(e, true);
    });
    this.el.addEventListener('pointermove', (e) => {
      if (this.thumb === e.pointerId) this.push(e);
      else if (this.fingers.has(e.pointerId)) this.move(e);
    });
    const pad = this.el.querySelector<HTMLElement>('.tc-stick')!;
    pad.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.input.onTouch();
      this.thumb = e.pointerId;
      this.push(e);
    });
    for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, (e) => this.lift(e.pointerId));
    window.addEventListener('blur', () => this.release());
    // iOS 長按會跳出放大鏡與選取
    this.el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    Object.assign(window, { touchReport: () => this.report('手動') });
  }

  update(s: TouchState): void {
    const { touch } = this.input;
    const show = s.driving && touch.enabled;
    const key = [show, touch.visible, touch.present, s.manual, s.clutch, s.awd, s.foot].join();
    if (key === this.state) return;
    const first = this.state === '';
    this.state = key;
    if (!show) this.release();
    if (s.foot === null) this.drop();
    this.el.hidden = !show;
    this.el.classList.toggle('faded', !touch.visible);
    this.el.classList.toggle('is-manual', s.manual);
    this.el.classList.toggle('is-clutch', s.manual && s.clutch);
    this.el.classList.toggle('is-awd', s.awd && s.foot === null);
    this.el.classList.toggle('is-foot', s.foot !== null);
    this.el.classList.toggle('is-near', s.foot === true);
    this.el.querySelector('.exit')!.textContent = s.foot === null ? '下車' : s.foot ? '上車' : '回車上';
    this.ui.classList.toggle('touching', show && touch.visible);
    document.documentElement.classList.toggle('touch', touch.enabled);
    this.report(first ? '啟動' : s.driving ? '駕駛中' : '選單');
  }

  /** 印出判斷依據。手機上用 ?eruda=1 開主控台看，或輸入 touchReport() */
  report(when: string): void {
    const { touch, gamepad, device } = this.input;
    const box = (e: Element) => {
      const r = e.getBoundingClientRect();
      return `${Math.round(r.width)}×${Math.round(r.height)} @ ${Math.round(r.left)},${Math.round(r.top)}`;
    };
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    console.info(
      `[觸控診斷] ${when}\n` +
        [
          ['navigator.maxTouchPoints', navigator.maxTouchPoints],
          ['pointer: coarse', matchMedia('(pointer: coarse)').matches],
          ['判斷為觸控裝置', touch.present],
          ['目前使用的裝置', device],
          ['偵測到的搖桿', `${pads.length}${pads.map((p) => `（${p!.id}）`).join('')}，${gamepad.awake ? '有真的輸入過' : '還沒有真的輸入'}`],
          ['觸控按鈕設定', `${touch.mode}${touch.override ? '（網址 ?touch= 指定）' : ''}`],
          ['觸控 UI 已建立', this.el.isConnected],
          ['隱藏', this.el.hidden],
          ['因改用搖桿或鍵盤而淡出', touch.enabled && !touch.visible],
          ['z-index', getComputedStyle(this.el).zIndex],
          ['圖層大小', box(this.el)],
          ...[...this.el.querySelectorAll('.big')].map((b) => [`按鈕「${b.getAttribute('aria-label')}」`, box(b)]),
          ['畫面', `${innerWidth}×${innerHeight}，像素比 ${devicePixelRatio}`],
        ]
          .map(([k, v]) => `  ${k}：${v}`)
          .join('\n'),
    );
  }

  /** 手指移到別的按鈕上就換成那一個；滑出按鈕外仍算按著原本的，開車時不會突然放開 */
  private move(e: PointerEvent, first = false): void {
    const at = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-touch]');
    const now = this.fingers.get(e.pointerId);
    if (!at || at === now) return;
    // 只有同一組的大按鈕之間可以滑動切換，不會滑過去就按到暫停
    if (!first && !(at.classList.contains('big') && at.parentElement === now?.parentElement)) return;
    this.fingers.set(e.pointerId, at);
    this.apply();
  }

  /** 走動的搖桿：哪根手指、推到哪裡 */
  private thumb: number | null = null;
  private push(e: PointerEvent): void {
    const pad = this.el.querySelector<HTMLElement>('.tc-stick')!;
    const r = pad.getBoundingClientRect();
    const [x, y] = [(e.clientX - r.left) / r.width - 0.5, (e.clientY - r.top) / r.height - 0.5].map((v) => v * 2.4);
    const l = Math.max(1, Math.hypot(x, y));
    Object.assign(this.input.touch.stick, { x: x / l, y: -y / l });
    (pad.firstElementChild as HTMLElement).style.translate = `${(x / l) * 42}% ${(y / l) * 42}%`;
  }

  private drop(): void {
    this.thumb = null;
    Object.assign(this.input.touch.stick, { x: 0, y: 0 });
    (this.el.querySelector('.tc-stick i') as HTMLElement).style.translate = '';
  }

  private lift(id: number): void {
    if (this.thumb === id) this.drop();
    if (this.fingers.delete(id)) this.apply();
  }

  private release(): void {
    this.fingers.clear();
    this.apply();
    this.input.touch.release();
  }

  private apply(): void {
    const on = new Set(this.fingers.values());
    this.el.querySelectorAll<HTMLElement>('[data-touch]').forEach((b) => b.classList.toggle('on', on.has(b)));
    this.input.touch.hold(new Set([...on].map((b) => b.dataset.touch as TouchAction)));
  }
}
