import { windName, type WeatherService } from '../../env/WeatherService';
import type { Place } from '../../city/search';
import type { InputManager } from '../../input/InputManager';
import { canPickFolder } from '../../media/library';
import type { MusicPlayer } from '../../media/MusicPlayer';
import { WebPlayer } from '../../media/WebPlayer';
import type { MenuItem } from '../Menu';
import { TURN_ICON } from '../nav';
import { DASH_H, DASH_W, quadMatrix, clock, duration, Gps, metres, nextStop, type UnitFrame } from './frame';
import { BOOT, DAY, drawBoot, drawMap, NIGHT, UnitScreen, type PageId } from './screen';

export interface UnitHost {
  input: InputManager;
  /** 音樂音量 0~100 */
  volume(): number;
  /** 網路影音的輸出音量 0~1（已乘上總音量） */
  level(): number;
  changeVolume(steps: number): void;
  toggleWindow(): void;
  close(): void;
  tick(confirm: boolean): void;
  /** 導航：可以選的目的地、搜尋、出發、結束 */
  nav: {
    hint(): string;
    suggest(): Place[];
    search(text: string): Promise<Place[]>;
    /** 回傳是否找得到路線 */
    go(p: Place): boolean;
    stop(): void;
  };
  /** 天氣與時間的選項 */
  sky(): MenuItem[];
}

const icon = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const PAGES: { id: PageId; label: string; icon: string }[] = [
  { id: 'music', label: '音樂', icon: icon('M9 18V5l11-2v13M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zm11-2a3 3 0 1 1-3-3 3 3 0 0 1 3 3z') },
  { id: 'video', label: '影音', icon: icon('M3 6h18v12H3zM10 9.5v5l4.5-2.5z') },
  { id: 'nav', label: '導航', icon: icon('M12 3l7 18-7-4-7 4z') },
  { id: 'car', label: '車輛', icon: icon('M3 16v-4l2-1 2-5h10l2 5 2 1v4M5 11h14M6 16v2m12-2v2M3 16h18') },
  { id: 'weather', label: '天氣', icon: icon('M7 18a4 4 0 0 1 0-8 5.5 5.5 0 0 1 10.5 1.5A3.3 3.3 0 0 1 17.5 18z') },
];
const REPEAT = { off: '不重複', all: '全部重複', one: '單曲重複' } as const;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** 車機：中控台螢幕的貼圖，以及按 M／View 開啟的 2D 操作介面。 */
export class HeadUnit {
  readonly screen = new UnitScreen();
  readonly gps = new Gps();
  page: PageId = 'music';
  private readonly el = document.createElement('section');
  readonly web: WebPlayer;
  /** 播放視窗獨立於車機面板：關掉車機後縮到角落繼續播，搬動 iframe 會讓它重新載入 */
  private readonly player = document.createElement('section');
  private readonly slot: HTMLElement;
  private musicOn = false;
  private readonly boot: CanvasRenderingContext2D;
  private readonly map: CanvasRenderingContext2D;
  private bootTime = 0;
  private wait = 0;
  private zoom = 1;
  private listed: { tracks: unknown; read: number } = { tracks: null, read: -1 };

  constructor(
    root: HTMLElement,
    private readonly host: UnitHost,
    readonly music: MusicPlayer,
    readonly weather: WeatherService,
  ) {
    this.el.className = 'unit';
    this.el.hidden = true;
    this.el.setAttribute('aria-label', '車機');
    this.el.innerHTML = `
      <div class="unit-face">
        <nav class="unit-rail">${PAGES.map((p) => `<button data-page="${p.id}">${p.icon}<span>${p.label}</span></button>`).join('')}</nav>
        <header class="unit-bar"><time></time><p class="unit-place"></p><p class="unit-volume"></p><button data-do="close" aria-label="關閉車機">✕</button></header>
        <div class="unit-pages">
          <div data-view="music" class="unit-music">
            <div class="unit-now">
              <div class="unit-cover">${PAGES[0].icon}</div>
              <h2></h2><p class="unit-artist"></p>
              <input type="range" min="0" max="1000" value="0" data-do="seek" aria-label="播放進度">
              <p class="unit-time"><span></span><span></span></p>
              <div class="unit-keys">
                <button data-do="shuffle">隨機</button><button data-do="previous" aria-label="上一首">⏮</button>
                <button data-do="toggle" class="main" aria-label="播放或暫停">▶</button><button data-do="next" aria-label="下一首">⏭</button>
                <button data-do="repeat"></button>
              </div>
              <label class="unit-level">音量<input type="range" min="0" max="100" step="5" data-do="volume"></label>
            </div>
            <div class="unit-list">
              <div class="unit-source"><button data-do="folder">選擇音樂資料夾</button><button data-do="files">選擇檔案</button></div>
              <button data-do="authorize" class="unit-grant" hidden></button>
              <p class="unit-note" role="status"></p>
              <ol></ol>
            </div>
          </div>
          <div data-view="video" class="unit-video">
            <form><input type="text" data-do="url" placeholder="貼上任何影片、音樂或網頁的網址" aria-label="影音網址" autocomplete="off" spellcheck="false"><button data-do="open" type="button">播放</button><button data-do="stop" type="button" hidden>停止</button><button data-do="external" type="button" hidden>在新分頁開啟</button><button data-do="local" type="button">電腦裡的影片</button></form>
            <p class="unit-note" role="status"></p>
            <div class="unit-slot"><p>可以貼 YouTube、Vimeo、Twitch、影音檔或其他網頁的網址，<br>或按「電腦裡的影片」播放自己的影片（聲音走車內音響）。<br>關掉車機後會縮到畫面角落繼續播放。</p></div>
          </div>
          <div data-view="nav" class="unit-nav">
            <canvas width="1400" height="900"></canvas>
            <div class="unit-card"><svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg><div><h2></h2><p class="unit-alt"></p><p class="unit-next"></p></div></div>
            <aside class="unit-find">
              <input type="text" data-do="find" aria-label="目的地" autocomplete="off" spellcheck="false">
              <p class="unit-note" role="status"></p>
              <ol></ol>
              <button data-do="stopNav" hidden>結束導航</button>
            </aside>
            <p class="unit-gps" hidden></p>
            <div class="unit-zoom"><button data-do="zoomIn" aria-label="放大">＋</button><button data-do="zoomOut" aria-label="縮小">－</button></div>
          </div>
          <div data-view="car" class="unit-car">
            <dl></dl>
            <figure><figcaption>胎溫</figcaption><div class="unit-tyres"><b></b><b></b><b></b><b></b></div></figure>
            <button data-do="window"></button>
          </div>
          <div data-view="weather" class="unit-weather"><div class="unit-now-weather"></div><ul class="unit-sky"></ul></div>
        </div>
        <canvas class="unit-boot" width="1024" height="600"></canvas>
      </div>`;
    this.player.className = 'web-player';
    this.player.hidden = true;
    this.player.innerHTML = '<div class="web-frame"></div><p><span></span><button aria-label="停止播放">停止 ✕</button></p>';
    root.append(this.el, this.player);
    this.slot = this.$('.unit-slot');
    this.boot = this.$<HTMLCanvasElement>('.unit-boot').getContext('2d')!;
    this.map = this.$<HTMLCanvasElement>('.unit-nav canvas').getContext('2d')!;
    const frame = this.player.querySelector<HTMLElement>('.web-frame')!;
    this.web = new WebPlayer(frame, () => {
      this.place();
      const r = frame.getBoundingClientRect();
      return !document.hidden && r.width > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1;
    });
    this.web.onChange = () => this.renderWeb();
    this.web.onPlay = () => music.pause(); // 兩邊不同時出聲
    music.onChange = () => {
      if (music.playing && !this.musicOn) this.web.pause();
      this.musicOn = music.playing;
      this.renderMusic();
    };
    this.player.querySelector('button')!.addEventListener('click', () => {
      this.web.stop();
      this.release();
    });
    // 點了播放器後鍵盤會被它拿走，要還給遊戲；車機開著時的其他網頁可能要打字，不搶
    window.addEventListener('blur', () =>
      setTimeout(() => {
        if (document.activeElement instanceof HTMLIFrameElement && !(this.isOpen && this.web.media?.kind === 'page')) this.release();
      }),
    );

    this.el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!b) return;
      this.host.tick(true);
      if (b.dataset.page) this.show(b.dataset.page as PageId);
      else if (b.dataset.track) music.play(Number(b.dataset.track));
      else if (b.dataset.place) this.depart(Number(b.dataset.place));
      else if (b.dataset.sky) {
        const [i, d] = b.dataset.sky.split(':').map(Number);
        this.host.sky()[i]?.change?.(d as 1 | -1);
        this.wait = 0;
        this.renderSky();
        this.$(`[data-sky="${b.dataset.sky}"]`)?.focus();
      }
      else this.act(b.dataset.do ?? '');
    });
    this.el.addEventListener('input', (e) => {
      const i = e.target as HTMLInputElement;
      if (i.dataset.do === 'seek') music.seek((Number(i.value) / 1000) * music.duration);
      if (i.dataset.do === 'find') void this.lookUp();
      if (i.dataset.do === 'volume') this.host.changeVolume((Number(i.value) - this.host.volume()) / 5);
    });
    this.$('[data-do="url"]').addEventListener('keydown', (e) => {
      if (e.key === 'Escape') (e.target as HTMLElement).blur();
    });
    this.$('[data-do="find"]').addEventListener('keydown', (e) => {
      if (e.isComposing) return; // 注音、拼音選字中
      if (e.key === 'Escape') (e.target as HTMLElement).blur();
      else if (e.key === 'ArrowDown') this.$('.unit-find li button')?.focus();
      else if (e.key === 'Enter') void this.lookUp(true);
      else return;
      e.preventDefault();
    });
    this.$('form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.act('open');
    });
    this.show('music');
    this.renderMusic();
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  /** 換車或重新開始時重新開機 */
  restart(): void {
    this.bootTime = 0;
    this.gps.reset();
  }

  open(): void {
    this.el.hidden = false;
    this.wait = 0;
    this.weather.start();
    this.$(`[data-page="${this.page}"]`).focus({ preventScroll: true });
    this.renderMusic();
    this.renderSky();
    void this.lookUp();
  }

  /** 關閉面板；網路影音縮到角落繼續播 */
  close(): void {
    this.release();
    this.el.hidden = true;
    this.place();
  }

  /** 照片模式等不能顯示播放器的時候：先暫停再收起來 */
  set concealed(v: boolean) {
    if (v) this.web.pause();
    this.player.classList.toggle('concealed', v);
  }

  /** 把鍵盤還給遊戲 */
  private release(): void {
    (document.activeElement as HTMLElement | null)?.blur();
    window.focus();
  }

  /** 車內視角看得到中控台螢幕時，螢幕四角在畫面上的位置 */
  private dash: number[] | null = null;

  /** 播放視窗的位置：在影音頁時貼齊頁面；車內視角時貼在中控台螢幕上；其他時候在角落 */
  private place(): void {
    const { web, player, slot } = this;
    const docked = this.isOpen && this.page === 'video';
    player.hidden = !web.media || (!docked && !web.picture);
    const onDash = !docked && !this.isOpen && !!this.dash;
    player.classList.toggle('dash', onDash);
    if (onDash && !player.hidden) {
      player.classList.remove('mini', 'over-unit');
      this.el.classList.remove('beside-player');
      return void Object.assign(player.style, { left: '0', top: '0', width: `${DASH_W}px`, height: `${DASH_H}px`, transform: `matrix3d(${quadMatrix(DASH_W, DASH_H, this.dash!).join(',')})` });
    }
    player.classList.toggle('mini', !docked);
    player.classList.toggle('over-unit', this.isOpen && !docked);
    this.el.classList.toggle('beside-player', !player.hidden && !docked);
    slot.classList.toggle('wide', web.media?.kind === 'page');
    if (!docked || player.hidden) return void player.removeAttribute('style');
    const r = slot.getBoundingClientRect();
    Object.assign(player.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, transform: '' });
  }

  /** 正在播放的歌名，顯示在駕駛畫面上 */
  get nowPlaying(): string {
    const { music, web } = this;
    if (music.playing && music.current) return `♪ ${music.current.title}${music.current.artist ? `　${music.current.artist}` : ''}`;
    return web.media?.kind === 'file' && web.playing ? `♪ ${web.media.title}` : '';
  }

  show(page: PageId): void {
    if (page === 'weather') this.renderSky();
    this.page = page;
    this.wait = 0;
    this.el.querySelectorAll<HTMLElement>('[data-view]').forEach((v) => (v.hidden = v.dataset.view !== page));
    this.el.querySelectorAll<HTMLElement>('[data-page]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.page === page)));
  }

  /** 每幀呼叫。cockpit：中控台螢幕看得到，需要更新貼圖 */
  update(dt: number, f: UnitFrame, cockpit: boolean, dash: number[] | null = null): void {
    this.bootTime += dt;
    this.web.volume = this.host.level();
    this.dash = dash;
    this.place();
    this.gps.update(dt, f);
    if (cockpit) this.screen.update(dt, this.page, f, this.gps, this.music, this.weather.current, this.bootTime, this.host.volume(), this.web.media?.title ?? null, this.weather.place.name);
    if (!this.isOpen) return;
    const booting = this.bootTime < BOOT;
    this.boot.canvas.hidden = !booting;
    if (booting) drawBoot(this.boot, 1024, 600, this.bootTime);
    this.navigate();
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = 0.1;
    this.render(f);
  }

  // ── 操作 ─────────────────────────────────────

  private act(what: string): void {
    const m = this.music;
    const actions: Record<string, () => unknown> = {
      close: () => this.host.close(),
      toggle: () => m.toggle(), next: () => m.next(), previous: () => m.previous(),
      shuffle: () => m.toggleShuffle(), repeat: () => m.cycleRepeat(),
      folder: () => m.chooseFolder(), files: () => m.chooseFiles(), authorize: () => m.reauthorize(),
      open: () => this.web.open(this.$<HTMLInputElement>('[data-do="url"]').value),
      stop: () => this.web.stop(),
      external: () => this.web.media && window.open(this.web.media.source, '_blank', 'noopener'),
      url: () => this.$('[data-do="url"]').focus(),
      local: () => this.pickVideo(),
      zoomIn: () => (this.zoom = Math.min(3, this.zoom * 1.4)), zoomOut: () => (this.zoom = Math.max(0.12, this.zoom / 1.4)),
      window: () => this.host.toggleWindow(),
      find: () => this.$('[data-do="find"]').focus(),
      stopNav: () => {
        this.host.nav.stop();
        this.$('.unit-find [data-do="find"]').focus();
      },
    };
    actions[what]?.();
    this.wait = 0;
  }

  /** 選一個電腦裡的影片檔 */
  private pickVideo(): void {
    const el = document.createElement('input');
    el.type = 'file';
    el.accept = 'video/*,.mkv,.mov,.m4v,.webm,.mp4';
    el.onchange = () => {
      const f = el.files?.[0];
      if (f) this.web.openLocal(f);
      this.release();
    };
    el.click();
  }

  private found: Place[] = [];
  private query = 0;

  /** 依輸入的文字列出目的地；first：直接選第一個 */
  private async lookUp(first = false): Promise<void> {
    const { nav } = this.host;
    const input = this.$<HTMLInputElement>('[data-do="find"]');
    const note = this.$('.unit-find .unit-note');
    const id = ++this.query;
    input.placeholder = nav.hint();
    const text = input.value.trim();
    if (text && !this.found.length) note.textContent = '搜尋中…';
    let list: Place[];
    try {
      list = text ? await nav.search(text) : nav.suggest();
    } catch {
      if (id === this.query) note.textContent = '地址資料下載失敗，請再試一次';
      return;
    }
    if (id !== this.query) return; // 又打了新的字
    this.found = list;
    note.textContent = list.length ? (text ? '' : '常用與最近的目的地') : `找不到「${text}」`;
    this.$('.unit-find ol').innerHTML = list.map((p, i) => `<li><button data-place="${i}"><span>${esc(p.name)}</span>${p.note ? `<small>${esc(p.note)}</small>` : ''}</button></li>`).join('');
    if (first && list.length) this.depart(0);
  }

  private depart(i: number): void {
    const p = this.found[i];
    if (!p) return;
    if (!this.host.nav.go(p)) return void (this.$('.unit-find .unit-note').textContent = `找不到開到「${p.name}」的路線`);
    this.$<HTMLInputElement>('[data-do="find"]').value = '';
    void this.lookUp();
    this.wait = 0;
    this.$('[data-page="nav"]').focus();
  }

  /** 天氣頁的選項 */
  private renderSky(): void {
    this.$('.unit-sky').innerHTML = this.host.sky().map((it, i) => `<li><span>${it.label}</span><button data-sky="${i}:-1" aria-label="${it.label}：上一個">‹</button><output>${it.value!()}</output><button data-sky="${i}:1" aria-label="${it.label}：下一個">›</button></li>`).join('');
  }

  /** 鍵盤與搖桿：在按鈕之間移動；左右鍵調整滑桿，肩鍵換頁 */
  private navigate(): void {
    const { input } = this.host;
    const m = input.menu;
    const at = document.activeElement as HTMLElement | null;
    const typing = at instanceof HTMLInputElement && at.type === 'text';
    const turn = (input.gamepad.buttonPressed(5) ? 1 : 0) - (input.gamepad.buttonPressed(4) ? 1 : 0);
    if (turn) {
      const i = PAGES.findIndex((p) => p.id === this.page);
      this.show(PAGES[(i + turn + PAGES.length) % PAGES.length].id);
      this.$(`[data-page="${this.page}"]`).focus();
      return;
    }
    if (m.back) {
      if (typing) at.blur();
      else if (at && this.el.contains(at) && !at.dataset.page) this.$(`[data-page="${this.page}"]`).focus();
      else this.host.close();
      return;
    }
    if (m.x && at instanceof HTMLInputElement && at.type === 'range') {
      at.value = String(Number(at.value) + m.x * (at.dataset.do === 'seek' ? 25 : 5));
      at.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (m.x || m.y) {
      this.move(m.x, m.y, at && this.el.contains(at) ? at : null);
      this.host.tick(false);
    } else if (m.confirm && at && this.el.contains(at)) at.click();
  }

  /** 往指定方向找最近的按鈕 */
  private move(x: number, y: number, from: HTMLElement | null): void {
    const list = [...this.el.querySelectorAll<HTMLElement>('button, input')].filter((b) => b.offsetParent !== null);
    if (!from) return list[0]?.focus();
    const a = from.getBoundingClientRect();
    let best: HTMLElement | null = null;
    let score = Infinity;
    for (const b of list) {
      if (b === from) continue;
      const r = b.getBoundingClientRect();
      // 用邊界的距離，長條按鈕才不會因為中心太遠而選不到
      const ahead = x ? (x > 0 ? r.left - a.right : a.left - r.right) : y > 0 ? r.top - a.bottom : a.top - r.bottom;
      if (ahead < -4) continue;
      const gap = (lo: number, hi: number, l: number, h: number) => Math.max(0, l - hi, lo - h);
      const side = x ? gap(a.top, a.bottom, r.top, r.bottom) : gap(a.left, a.right, r.left, r.right);
      const s = Math.max(0, ahead) + side * 2.5;
      if (s < score) [score, best] = [s, b];
    }
    best?.focus();
    best?.scrollIntoView({ block: 'nearest' });
  }

  // ── 畫面 ─────────────────────────────────────

  private $<T extends HTMLElement = HTMLElement>(s: string): T {
    return this.el.querySelector<T>(s)!;
  }

  private render(f: UnitFrame): void {
    const w = this.weather.current;
    const dark = f.night > 0.5 || f.tunnel > 0.5;
    this.el.classList.toggle('night', dark);
    this.$('.unit-bar time').textContent = clock(f.hour);
    this.$('.unit-place').textContent = this.gps.lost ? (this.gps.searching ? 'GPS 搜尋中' : 'GPS 訊號中斷') : f.place;
    this.$('.unit-volume').textContent = `${w ? `${Math.round(w.temperature)}°　` : ''}音量 ${this.host.volume()}`;

    if (this.page === 'music') this.renderTime();
    else if (this.page === 'nav') {
      const { canvas } = this.map;
      const [cw, ch] = [canvas.clientWidth, canvas.clientHeight].map((v) => Math.round(v * devicePixelRatio));
      if (cw && (canvas.width !== cw || canvas.height !== ch)) [canvas.width, canvas.height] = [cw, ch];
      drawMap(this.map, canvas.width, canvas.height, f, this.gps, dark ? NIGHT : DAY, this.zoom);
      const fix = this.gps.fix!;
      const next = nextStop(f, fix.index);
      const a = this.gps.lost ? null : f.guide;
      this.$('.unit-card').classList.toggle('guiding', !!a);
      this.$('[data-do="stopNav"]').hidden = !f.guide;
      if (a) this.$('.unit-card path').setAttribute('d', TURN_ICON[a.kind]);
      this.$('.unit-card h2').textContent = a ? metres(a.distance) : fix.place;
      this.$('.unit-alt').textContent = a ? a.text : fix.altitude === null ? f.level : `海拔 ${Math.round(fix.altitude)} m`;
      this.$('.unit-next').textContent = a ? `${a.goal}　${metres(a.remain)}　約 ${a.minutes} 分鐘` : next ? `前往 ${next.name}，${metres(next.distance)}` : '';
      const gps = this.$('.unit-gps');
      gps.hidden = !this.gps.lost;
      gps.textContent = this.gps.searching ? '重新定位中…' : 'GPS 訊號中斷，顯示最後的位置';
    } else if (this.page === 'car') this.renderCar(f);
    else if (this.page === 'weather') this.renderWeather();
  }

  private renderWeb(): void {
    const { media, message } = this.web;
    this.$('.unit-video .unit-note').textContent = message;
    this.$('[data-do="stop"]').hidden = !media;
    this.$('[data-do="external"]').hidden = !media?.source;
    this.player.querySelector('span')!.textContent = media?.title ?? '';
    this.place();
  }

  private renderMusic(): void {
    const m = this.music;
    const now = m.current;
    this.$('.unit-now h2').textContent = now?.title ?? '尚未選擇音樂';
    this.$('.unit-artist').textContent = now ? [now.artist ?? '未知歌手', now.album].filter(Boolean).join('　') : '支援 MP3、FLAC、AAC、OGG、WAV';
    this.$('.unit-cover').style.backgroundImage = m.cover ? `url(${m.cover})` : '';
    this.$('.unit-cover svg').style.display = m.cover ? 'none' : '';
    this.$('[data-do="toggle"]').textContent = m.playing ? '❚❚' : '▶';
    this.$('[data-do="shuffle"]').setAttribute('aria-pressed', String(m.queue.shuffle));
    const repeat = this.$('[data-do="repeat"]');
    repeat.textContent = REPEAT[m.queue.repeat];
    repeat.setAttribute('aria-pressed', String(m.queue.repeat !== 'off'));
    const grant = this.$('[data-do="authorize"]');
    grant.hidden = !m.pending;
    grant.textContent = `重新授權「${m.pending ?? ''}」資料夾`;
    this.$('.unit-list .unit-note').textContent = m.loading
      ? '讀取中…'
      : m.message || (m.pending ? '瀏覽器需要你再同意一次，才能讀取上次的資料夾' : m.tracks.length ? `${m.folder}，${m.tracks.length} 首` : canPickFolder() ? '下次開遊戲會記得這個資料夾' : '這個瀏覽器無法記住資料夾，每次都要重新選擇');

    const read = m.tracks.filter((t) => t.read).length;
    const list = this.$('.unit-list ol');
    if (this.listed.tracks !== m.tracks || this.listed.read !== read) {
      const focused = (document.activeElement as HTMLElement | null)?.dataset.track;
      this.listed = { tracks: m.tracks, read };
      list.innerHTML = m.tracks.map((t, i) => `<li><button data-track="${i}"><span>${esc(t.title)}</span><small>${esc(t.artist ?? '')}</small></button></li>`).join('');
      if (focused) list.querySelector<HTMLElement>(`[data-track="${focused}"]`)?.focus({ preventScroll: true });
    }
    list.querySelector('[aria-current="true"]')?.removeAttribute('aria-current');
    list.querySelector(`[data-track="${m.queue.current}"]`)?.setAttribute('aria-current', 'true');
    this.renderTime();
  }

  private renderTime(): void {
    const m = this.music;
    const seek = this.$<HTMLInputElement>('[data-do="seek"]');
    if (!seek.matches(':active')) seek.value = String(m.duration ? Math.round((m.time / m.duration) * 1000) : 0);
    const [a, b] = this.el.querySelectorAll('.unit-time span');
    a.textContent = duration(m.time);
    b.textContent = duration(m.duration);
    const level = this.$<HTMLInputElement>('[data-do="volume"]');
    if (!level.matches(':active')) level.value = String(this.host.volume());
  }

  private renderCar(f: UnitFrame): void {
    const s = f.status;
    const instant = s.instant(f.sim.speed);
    // 電動車：同一份能量計算換成電量（1 公升汽油做的功約 2.6 度電）
    const kwh = 2.6;
    const rows: [string, string][] = f.spec.electric ? [
      ['車款', f.spec.name],
      ['電池溫度', `${Math.round(s.coolant * 0.45)} °C`],
      ['馬達溫度', `${Math.round(s.oil)} °C`],
      ['瞬間電耗', instant === null ? `${(s.rate * kwh).toFixed(1)} kW` : `${Math.min(99, instant * kwh).toFixed(1)} kWh/100km`],
      ['平均電耗', s.average === null ? '行駛後計算' : `${(s.average * kwh).toFixed(1)} kWh/100km`],
      ['電量', `${Math.round(s.level * 100)}%，約 ${Math.round(s.range)} km`],
      ['本次行駛', `${(s.distance / 1000).toFixed(1)} km`],
    ] : [
      ['車款', f.spec.name],
      ['冷卻水溫', `${Math.round(s.coolant)} °C`],
      ['機油溫度', `${Math.round(s.oil)} °C`],
      ['瞬間油耗', instant === null ? `${s.rate.toFixed(1)} L/h` : `${Math.min(99, instant).toFixed(1)} L/100km`],
      ['平均油耗', s.average === null ? '行駛後計算' : `${s.average.toFixed(1)} L/100km`],
      ['油量', `${Math.round(s.level * 100)}%，約 ${Math.round(s.range)} km`],
      ['本次行駛', `${(s.distance / 1000).toFixed(1)} km`],
    ];
    this.$('.unit-car dl').innerHTML = rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
    this.el.querySelectorAll('.unit-tyres b').forEach((b, i) => {
      b.textContent = `${Math.round(s.tyres[i])}°`;
      b.classList.toggle('hot', s.tyres[i] > 105);
    });
    const win = this.$('[data-do="window"]');
    win.hidden = !!f.spec.shape.open;
    win.textContent = f.windowOpen ? '關上車窗' : '搖下車窗';
  }

  private renderWeather(): void {
    const w = this.weather.current;
    const el = this.$('.unit-now-weather');
    const place = this.weather.place.name;
    if (!w) {
      el.innerHTML = `<p>${this.weather.failed ? '無法連上天氣服務，稍後會自動重試。' : `正在取得${place}天氣…`}</p>`;
      return;
    }
    const at = new Date(w.updated).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' });
    const rows = [
      ['風', `${windName(w.windDirection)} ${Math.round(w.windSpeed)} km/h`], ['降水', `${w.precipitation} mm`], ['能見度', `${(w.visibility / 1000).toFixed(1)} km`],
      ['雲量', `${Math.round(w.cloudCover)}%`], ['日出', w.sunrise], ['日落', w.sunset],
    ];
    el.innerHTML = `<h2>${Math.round(w.temperature)}°<span>${w.kind}</span></h2><p>${place}天氣 ${at} 更新${this.weather.failed ? '（目前無法連線，顯示上次的資料）' : ''}</p>
      <dl>${rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl><p>Weather data by Open-Meteo.com</p>`;
  }
}
