import type { MenuInput } from '../input/bindings';
import type { InputManager } from '../input/InputManager';
import { menuPromptsHtml } from './glyphs';

export interface MenuItem {
  label: string;
  /** 目前的值；有 change 時以左右調整 */
  value?: () => string;
  change?: (direction: 1 | -1) => void;
  confirm?: () => void;
  /** 選到時顯示在下方的說明 */
  hint?: string;
}

export interface MenuPage {
  title: string;
  items: MenuItem[];
  /** 照片模式：小面板，不蓋住畫面 */
  compact?: boolean;
  /** 標題頁用大標題版面 */
  hero?: string;
  /** 固定顯示的內容，例如「關於」 */
  body?: string;
  /** 每幀更新的即時內容，例如搖桿預覽 */
  live?: (el: HTMLElement) => void;
  /** 離開這一頁回上一頁時呼叫 */
  leave?: () => void;
  /** 返回鍵；省略時回上一頁 */
  back?: () => void;
}

/** 所有選單共用的介面。鍵盤、搖桿、滑鼠都能操作，頁面內容由呼叫端提供。 */
export class Menu {
  private readonly el = document.createElement('nav');
  private stack: { build: () => MenuPage; index: number }[] = [];
  private page: MenuPage | null = null;
  private device = '';

  constructor(
    root: HTMLElement,
    private readonly input: InputManager,
    /** 選擇或確認時的提示聲 */
    private readonly tick: (confirm: boolean) => void = () => {},
  ) {
    this.el.className = 'menu';
    this.el.hidden = true;
    root.append(this.el);
    this.el.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return; // 手指滑動是在捲動
      const i = this.indexOf(e.target);
      if (i !== null && i !== this.top.index) this.select(i);
    });
    this.el.addEventListener('click', (e) => {
      if (input.isCapturing) return;
      const i = this.indexOf(e.target);
      if (i === null) {
        if ((e.target as HTMLElement).closest('.menu-back')) this.back();
        return;
      }
      this.select(i);
      const arrow = (e.target as HTMLElement).closest<HTMLElement>('[data-dir]');
      const item = this.page!.items[i];
      this.tick(true);
      if (item.change) this.adjust(arrow ? (Number(arrow.dataset.dir) as 1 | -1) : 1);
      else item.confirm?.();
    });
  }

  get isOpen(): boolean {
    return this.stack.length > 0;
  }

  /** 以新的頁面取代整個堆疊 */
  open(build: () => MenuPage): void {
    this.stack = [{ build, index: 0 }];
    this.render();
  }

  push(build: () => MenuPage): void {
    this.stack.push({ build, index: 0 });
    this.render();
  }

  close(): void {
    this.stack = [];
    this.page = null;
    this.el.hidden = true;
  }

  back(): void {
    if (this.page?.back) this.page.back();
    else if (this.stack.length > 1) {
      this.page?.leave?.();
      this.stack.pop();
      this.render();
    }
  }

  /** 重新產生目前頁面，例如重新綁定之後 */
  refresh(): void {
    if (this.isOpen) this.render();
  }

  update(m: MenuInput): void {
    if (!this.page) return;
    if (this.device !== this.input.device) this.renderPrompts();
    const live = this.el.querySelector<HTMLElement>('.menu-live');
    if (live) this.page.live?.(live);
    if (this.input.isCapturing) return;
    const n = this.page.items.length;
    if (m.x || m.y) this.tick(false);
    else if (m.confirm || m.back) this.tick(true);
    if (m.y && n) this.select((this.top.index + m.y + n) % n);
    const item = this.page.items[this.top.index];
    if (m.x && item?.change) this.adjust(m.x);
    else if (m.confirm && item) {
      if (item.confirm) item.confirm();
      else if (item.change) this.adjust(1);
    } else if (m.back) this.back();
  }

  private get top() {
    return this.stack[this.stack.length - 1];
  }

  private adjust(dir: 1 | -1): void {
    const page = this.page;
    page!.items[this.top.index].change!(dir);
    if (this.page === page) this.render(true); // 其他項目的值可能跟著變
  }

  private indexOf(target: EventTarget | null): number | null {
    const li = (target as HTMLElement).closest<HTMLElement>('li[data-i]');
    return li ? Number(li.dataset.i) : null;
  }

  private select(i: number): void {
    this.top.index = i;
    this.el.querySelectorAll('li[data-i]').forEach((li, k) => li.classList.toggle('on', k === i));
    this.el.querySelector('li.on')?.scrollIntoView({ block: 'nearest' });
    const hint = this.el.querySelector('.menu-hint');
    if (hint) hint.textContent = this.page!.items[i]?.hint ?? '';
  }

  /** keep：同一頁重畫，保留捲動位置 */
  private render(keep = false): void {
    const scroll = keep ? [this.el.scrollTop, this.el.querySelector('ul')?.scrollTop ?? 0] : [0, 0];
    const page = (this.page = this.top.build());
    this.el.hidden = false;
    this.el.classList.toggle('hero', !!page.hero);
    this.el.classList.toggle('compact', !!page.compact);
    this.el.innerHTML = `
      <header>${page.hero ? `<h1>${page.hero}</h1><p>${page.title}</p>` : `<h2>${page.title}</h2>`}</header>
      ${page.body ? `<div class="menu-body">${page.body}</div>` : ''}
      ${page.live ? '<div class="menu-live"></div>' : ''}
      <ul>${page.items
        .map(
          (it, i) =>
            `<li data-i="${i}"><span>${it.label}</span>${
              it.value ? `<output>${it.change ? '<b data-dir="-1">‹</b>' : ''}<em>${it.value()}</em>${it.change ? '<b data-dir="1">›</b>' : ''}</output>` : ''
            }</li>`,
        )
        .join('')}</ul>
      <p class="menu-hint"></p>
      <footer></footer>`;
    this.renderPrompts();
    this.el.scrollTop = scroll[0];
    this.el.querySelector('ul')!.scrollTop = scroll[1];
    this.select(Math.min(this.top.index, Math.max(0, page.items.length - 1)));
  }

  private renderPrompts(): void {
    this.device = this.input.device;
    const canBack = this.stack.length > 1 || !!this.page?.back;
    this.el.querySelector('footer')!.innerHTML = menuPromptsHtml(this.input.device, canBack);
  }
}
