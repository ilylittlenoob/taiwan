import type { City } from '../city/CityData';
import { CITY_IDS, citySetup, NEON, type CityId } from '../city/landmarks';
import { tm2 } from '../city/home';
import { StreetPaths } from '../city/navMap';
import type { SpawnOptions } from '../core/Game';
import type { InputManager } from '../input/InputManager';
import { FAR, HIDE, NoMap, toEN, toLatLng, type Area, type Atlas, type EN, type Preview } from '../nav/atlas';
import type { Finder } from '../nav/Finder';
import { Chain, LEVEL_NOTE, Nominatim, type GeoHit, type Geocoder } from '../nav/geocode';
import { clearHistory, recentSpots, searchCache } from '../nav/history';
import { LocalGeocoder } from '../nav/localGeocoder';
import { MOUNTAIN } from '../nav/journey';
import { CLASS_NAMES, compass } from '../nav/spawn';
import TAIWAN from '../nav/taiwan.json';
import { ROUTES } from '../levels/highway';
import { metres } from './headunit/frame';

export interface StartMapHost {
  /** 車子現在的位置；主選單時是 null */
  here(): { at: EN; heading: number } | null;
  go(lat: number, lng: number, heading: number | undefined, o: SpawnOptions): void;
  /** 計時挑戰中：傳送後成績作廢 */
  timed(): boolean;
  canReturn(): boolean;
  goBack(): void;
  reset(): void;
  closed(): void;
  tick(confirm: boolean): void;
}

interface Choice {
  at: EN;
  name?: string;
  heading?: number;
  special?: boolean;
  home?: boolean;
  /** 只找到路名之類的提醒 */
  note?: string | null;
}

/** 按得到的東西：滑鼠點、搖桿上下選 */
interface Row {
  label: string;
  note?: string;
  act: () => void;
  main?: boolean;
  off?: boolean;
}

interface Job {
  state: 'idle' | 'busy' | 'done' | 'failed';
  text: string;
}

/** 街道畫到這個比例尺以上（每公尺幾個像素） */
const STREETS = 0.09;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const COLORS = { sea: '#16262e', land: '#2b3a37', done: '#4f8f6a', road: '#d8ddd6', edge: '#22302e', amber: '#ffb52e' };

/** 全螢幕地圖：選擇出發地點、快速傳送。只負責選，真正的傳送在 Game.spawnAt。 */
export class StartMap {
  readonly el = document.createElement('section');
  private readonly canvas = document.createElement('canvas');
  private readonly panel = document.createElement('div');
  private readonly mini = document.createElement('canvas');
  private mode: 'start' | 'teleport' = 'start';
  private center: EN = [235000, 2640000];
  /** 每公尺幾個像素 */
  private k = 0.0016;
  private dirty = true;
  private choice: Choice | null = null;
  private preview: Preview | null = null;
  private problem: { text: string; empty: boolean } | null = null;
  private busy = false;
  private job = 0;
  private special = false;
  private results: GeoHit[] | null = null;
  private searching = false;
  private message = '';
  private lots = false;
  private rows: Row[] = [];
  private focus = 0;
  private download: Job = { state: 'idle', text: '' };
  private polling: ReturnType<typeof setTimeout> | undefined;
  /** 畫在地圖上的街道；只留一座城市 */
  private streets: { id: string; paths: StreetPaths; city: City } | null = null;
  private wanted = '';
  private readonly online: Nominatim;
  private readonly geocoder: Geocoder;
  private readonly fingers = new Map<number, [number, number]>();
  private moved = 0;
  private dragging = false;
  private readonly outline = new Path2D();

  constructor(
    root: HTMLElement,
    private readonly input: InputManager,
    private readonly atlas: Atlas,
    finder: Finder,
    private readonly host: StartMapHost,
  ) {
    const near = (h: GeoHit) => !!h.home || (!!atlas.home && Math.hypot(...minus(toEN(h.lat, h.lng), atlas.home)) < HIDE);
    this.online = new Nominatim(searchCache(near));
    // 要換別家的地址查詢：在這裡換掉
    this.geocoder = new Chain([new LocalGeocoder(finder, atlas), this.online]);
    this.el.className = 'start-map';
    this.el.hidden = true;
    this.panel.className = 'start-panel';
    this.mini.className = 'start-mini';
    this.el.innerHTML = `
      <form class="start-search"><input type="text" enterkeyhint="search" autocomplete="off" placeholder="輸入地址或地名" aria-label="地址或地名"><button type="submit">搜尋</button></form>
      <div class="start-zoom"><button type="button" data-zoom="1" aria-label="放大">＋</button><button type="button" data-zoom="-1" aria-label="縮小">－</button></div>
      <i class="start-cross" hidden></i>
      <p class="start-credit">地圖資料 © OpenStreetMap 貢獻者　綠色是已完成的範圍</p>`;
    this.el.prepend(this.canvas);
    this.el.append(this.panel);
    root.append(this.el);
    for (const ring of TAIWAN as number[][]) {
      for (let i = 0; i < ring.length; i += 2) this.outline[i ? 'lineTo' : 'moveTo'](ring[i], -ring[i + 1]);
      this.outline.closePath();
    }
    const form = this.el.querySelector('form')!;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.search();
    });
    this.box.addEventListener('keydown', (e) => e.key === 'Escape' && this.box.blur());
    this.el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const zoom = t.closest<HTMLElement>('[data-zoom]');
      if (zoom) return this.zoom(Number(zoom.dataset.zoom) > 0 ? 1.8 : 1 / 1.8);
      const row = t.closest<HTMLElement>('[data-row]');
      if (row) this.press(Number(row.dataset.row));
    });
    this.pointer();
    window.addEventListener('resize', () => (this.dirty = true));
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  private get box(): HTMLInputElement {
    return this.el.querySelector('input')!;
  }

  open(mode: 'start' | 'teleport'): void {
    this.mode = mode;
    this.atlas.stay = mode === 'teleport';
    this.el.hidden = false;
    this.choice = this.preview = this.problem = this.results = null;
    this.message = '';
    this.lots = this.special = false;
    this.focus = 0;
    this.box.value = '';
    const here = this.host.here();
    if (here) [this.center, this.k] = [[...here.at], 0.2];
    else this.whole();
    this.render();
    this.dirty = true;
    this.atlas.ready().then(() => this.refresh(), () => this.fail('地圖資料下載失敗，請檢查網路'));
    void this.poll();
  }

  /** quiet：正在傳送，不用回到遊戲 */
  close(quiet = false): void {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.job++;
    clearTimeout(this.polling);
    this.box.blur();
    this.fingers.clear();
    this.streets = null;
    this.wanted = '';
    if (!quiet) {
      this.atlas.release();
      this.host.closed();
    }
  }

  /** 每幀：搖桿、鍵盤與重畫 */
  update(dt: number): void {
    const { menu, view } = this.input;
    if (document.activeElement !== this.box) {
      if (menu.back || this.input.keyboard.wasPressed('teleport')) return this.back();
      if (menu.y) this.move(menu.y);
      if (menu.confirm) this.press(this.focus);
    }
    const pad = this.input.device === 'xbox' || this.input.device === 'ps';
    this.el.querySelector<HTMLElement>('.start-cross')!.hidden = !pad;
    if (pad) {
      if (Math.hypot(view.x, view.y) > 0.05) this.pan(-view.x * 700 * dt, view.y * 700 * dt);
      const z = this.input.gamepad.drive.throttle - this.input.gamepad.drive.brake;
      if (Math.abs(z) > 0.1) this.zoom(Math.exp(z * 1.8 * dt));
    }
    if (this.dirty) this.draw();
  }

  private back(): void {
    this.host.tick(true);
    if (this.results || this.lots) {
      this.results = null;
      this.lots = false;
      this.message = '';
      this.render();
    } else this.close();
  }

  private move(d: number): void {
    const n = this.rows.length;
    if (!n) return;
    do this.focus = (this.focus + d + n) % n;
    while (this.rows[this.focus].off && this.rows.some((r) => !r.off));
    this.host.tick(false);
    this.mark();
  }

  private mark(): void {
    const pad = this.input.device !== 'touch';
    this.panel.querySelectorAll('[data-row]').forEach((b) => b.classList.toggle('on', pad && Number((b as HTMLElement).dataset.row) === this.focus));
    this.panel.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }

  private press(i: number): void {
    const r = this.rows[i];
    if (!r || r.off) return;
    this.focus = i;
    this.host.tick(true);
    r.act();
  }

  // ── 搜尋 ─────────────────────────────────────

  /** 只有按下「搜尋」才查，不可以邊打字邊查 */
  private async search(): Promise<void> {
    const text = this.box.value.trim();
    if (!text || this.searching) return;
    this.box.blur();
    this.searching = true;
    this.results = null;
    this.message = '查詢中…';
    this.render();
    try {
      this.results = await this.geocoder.search(text);
      this.message = this.results.length ? '' : '找不到這個地址或地名，換個寫法，或直接在地圖上點選';
    } catch (err) {
      this.message = `查詢失敗：${err instanceof Error && !/abort|timeout|fetch/i.test(err.message) ? err.message : '請檢查網路後再試'}`;
    }
    this.searching = false;
    this.focus = 0;
    this.render();
  }

  // ── 選擇地點 ─────────────────────────────────

  private pick(c: Choice, zoom = false): void {
    this.choice = c;
    if (zoom && !c.home) {
      this.center = [...c.at];
      this.k = Math.max(this.k, 0.35);
    }
    void this.compute();
  }

  private async compute(): Promise<void> {
    const c = this.choice;
    if (!c) return;
    const job = ++this.job;
    this.preview = this.problem = null;
    this.busy = true;
    this.dirty = true;
    this.render();
    if (!c.home)
      try {
        const p = await this.atlas.preview(c.at, c.heading, this.special || !!c.special);
        if (job !== this.job) return;
        this.preview = p;
      } catch (err) {
        if (job !== this.job) return;
        const known = err instanceof NoMap;
        if (!known) console.error(err);
        this.problem = { text: known ? err.message : '街道資料下載失敗，請檢查網路後再試', empty: known && err.message.includes('還沒有地圖') };
      }
    this.busy = false;
    this.dirty = true;
    this.render();
    const main = this.rows.findIndex((r) => r.main);
    if (main >= 0) this.focus = main;
    this.mark();
  }

  private start(): void {
    const c = this.choice!;
    const [lat, lng] = toLatLng(c.at);
    const { landing, target } = this.preview ?? {};
    // 沒有路名的小路只寫「小巷」認不出是哪裡，加上地區
    const area = landing && target?.kind === 'city' && (Object.values(CLASS_NAMES) as string[]).includes(landing.name) ? `${this.atlas.areas.find((a) => a.id === target.city)?.name ?? ''} ` : '';
    this.host.go(lat, lng, landing?.heading, {
      home: c.home, special: this.special || c.special, far: true, name: c.home ? undefined : (c.name ?? (landing && area + landing.name)),
    });
  }

  private fail(text: string): void {
    this.message = text;
    this.render();
  }

  private refresh(): void {
    if (!this.isOpen) return;
    this.dirty = true;
    this.render();
  }

  // ── 下載區域（只有本機開發伺服器） ─────────────

  private async poll(): Promise<void> {
    if (!import.meta.env.DEV) return;
    clearTimeout(this.polling);
    const was = this.download.state;
    try {
      this.download = ((await (await fetch('/__regions')).json()) as { job: Job }).job;
    } catch {
      return;
    }
    if (!this.isOpen) return;
    if (this.download.state === 'busy') this.polling = setTimeout(() => void this.poll(), 1500);
    if (was === 'busy' && this.download.state === 'done') {
      await this.atlas.refresh();
      this.dirty = true;
      if (this.choice) void this.compute();
    }
    if (was !== this.download.state || was === 'busy') this.render();
  }

  private async fetchRegion(): Promise<void> {
    const [lat, lng] = toLatLng(this.choice!.at);
    const r = await fetch('/__regions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lat, lng }) }).catch(() => null);
    this.download = r?.ok ? { state: 'busy', text: '準備下載…' } : { state: 'failed', text: '沒有辦法開始下載' };
    this.render();
    void this.poll();
  }

  // ── 面板 ─────────────────────────────────────

  private presets(): Row[] {
    if (this.mode === 'teleport' && this.atlas.future) return citySetup(NEON).places.map(([name, lat, lng]) => ({ label: name, act: () => this.pick({ at: toEN(lat, lng), name }, true) }));
    const m = this.atlas.mountain;
    const stop = (name: string): Row => ({
      label: name,
      act: () => {
        const s = m!.road.at(m!.road.nearestS(MOUNTAIN.find((p) => p.name === name)!.s));
        this.pick({ at: [m!.origin[0] + s.x, m!.origin[1] - s.z], name }, true);
      },
      off: !m,
    });
    return [
      { label: '家', act: () => this.pick({ at: this.atlas.home!, name: '家', home: true }), off: !this.atlas.home },
      ...['武嶺', '清境', '霧社'].map(stop),
      ...(this.atlas.trip?.places ?? []).filter((p) => ['大禹嶺', '梨山', '思源埡口', '宜蘭市'].includes(p.name)).map((p): Row => ({ label: p.name, act: () => this.pick({ at: this.atlas.tripAt(p.s), name: p.name }, true) })),
      { label: '國道服務區', act: () => { this.lots = true; this.focus = 0; this.render(); }, off: !this.atlas.routes.length },
    ];
  }

  private render(): void {
    this.rows = [];
    const row = (r: Row, cls = '') => {
      this.rows.push(r);
      return `<button type="button" class="${cls}${r.main ? ' main' : ''}" data-row="${this.rows.length - 1}"${r.off ? ' disabled' : ''}><span>${esc(r.label)}</span>${r.note ? `<small>${esc(r.note)}</small>` : ''}</button>`;
    };
    const teleport = this.mode === 'teleport';
    let html = `<header><h2>${teleport ? '快速傳送' : '選擇出發地點'}</h2>${row({ label: '關閉', act: () => this.close() }, 'plain')}</header>`;
    html += this.card(row);
    if (this.message) html += `<p class="start-note">${esc(this.message)}</p>`;
    if (this.results?.length) {
      html += `<h3>搜尋結果</h3>${this.results.map((h) => row({
        label: h.name,
        note: [h.home ? '' : h.note, LEVEL_NOTE[h.level]].filter(Boolean).join('　'),
        act: () => this.pick({ at: h.home ? this.atlas.home! : toEN(h.lat, h.lng), name: h.name, home: h.home, special: h.special, note: LEVEL_NOTE[h.level] }, true),
      })).join('')}<p class="start-source">${esc(this.geocoder.credit)}</p>`;
    } else if (this.lots) {
      html += `<h3>國道服務區</h3>${this.atlas.routes.flatMap((r) => r.services.map((v) => row({ label: v.name, note: ROUTES[r.route], act: () => this.pick({ at: this.atlas.service(r.route, v.s), name: v.name }, true) }))).join('')}`;
    } else if (!this.searching) {
      if (teleport) {
        html += row({ label: '重置到最近道路', note: '翻車或卡住時用，車頭方向不變', act: () => this.host.reset() });
        if (this.host.canReturn()) html += row({ label: '返回上一個位置', act: () => this.host.goBack() });
      }
      html += `<h3>常用地點</h3><div class="start-chips">${this.presets().map((r) => row(r)).join('')}</div>`;
      const recent = recentSpots();
      if (recent.length) {
        html += `<h3>最近的地點</h3>${recent.map((p) => row({ label: p.name, act: () => this.pick({ at: toEN(p.lat, p.lng), name: p.name, heading: p.heading, special: p.special }, true) })).join('')}`;
        html += row({ label: '清除搜尋紀錄與最近的地點', act: () => { clearHistory(); this.online.clear(); this.results = null; this.focus = 0; this.message = '已清除'; this.render(); } }, 'plain');
      }
    }
    html += row({ label: `國道、橋、隧道也可以：${this.special ? '開' : '關'}`, note: '平常只會放在一般道路上', act: () => { this.special = !this.special; this.render(); void this.compute(); } });
    html += row({ label: '把圖釘放在地圖中央', note: '搖桿：右類比移動地圖，扳機縮放', act: () => this.pick({ at: [...this.center] }) }, 'pad-only');
    const scroll = this.panel.scrollTop;
    this.panel.innerHTML = html;
    this.panel.scrollTop = scroll;
    this.panel.classList.toggle('pad', this.input.device === 'xbox' || this.input.device === 'ps');
    this.focus = Math.min(this.focus, this.rows.length - 1);
    this.mark();
    this.panel.querySelector('.start-slot')?.append(this.mini);
    this.drawMini();
  }

  /** 選好的地點：道路名稱、車頭方向、小地圖、反向、出發 */
  private card(row: (r: Row, cls?: string) => string): string {
    const c = this.choice;
    if (!c) return '<p class="start-tip">點地圖上任何地方，就從最近的道路出發。圖釘可以拖曳微調。</p>';
    const go = this.mode === 'teleport' ? '傳送' : '出發';
    const timed = this.host.timed() ? '<p class="start-warn">計時挑戰中：傳送後這次的成績作廢。</p>' : '';
    if (c.home) return `<div class="start-card"><b>家</b><p>從車庫出發</p>${timed}<div class="start-go">${row({ label: go, main: true, act: () => this.start() })}</div></div>`;
    if (this.busy) return '<div class="start-card"><p>正在找最近的道路…</p></div>';
    if (this.problem) {
      const { text, empty } = this.problem;
      const d = this.download;
      const local = import.meta.env.DEV && empty;
      return `<div class="start-card"><b>${esc(text)}</b>${local ? `<p>可以下載這裡半徑 2 公里的道路與建築，約需幾分鐘。</p>${d.text ? `<p class="start-note">${esc(d.text)}</p>` : ''}
        <div class="start-go">${row({ label: d.state === 'busy' ? '下載中…' : '下載此區域', main: true, off: d.state === 'busy', act: () => void this.fetchRegion() })}</div>` : empty ? '<p>線上版只開放地圖上綠色的範圍。</p>' : ''}</div>`;
    }
    const p = this.preview;
    if (!p) return '';
    const { landing: l, target } = p;
    const far = l.distance > FAR;
    const flat = target.kind === 'city' && this.atlas.areas.find((a) => a.id === target.city)?.flat;
    return `<div class="start-card"><div class="start-slot"></div><b>${esc(l.name)}</b>
      <p>車頭朝${compass(l.heading)}${l.oneway ? '（單行，只能這個方向）' : ''}　離圖釘 ${metres(l.distance)}</p>
      ${c.note ? `<p class="start-warn">${esc(c.note)}</p>` : ''}${flat ? '<p class="start-warn">地形非真實：這一區沒有 DTM，先用平地代替。</p>' : ''}
      ${far ? `<p class="start-warn">最近的道路在 ${metres(l.distance)}外，確定要從那裡出發嗎？</p>` : ''}${timed}
      <div class="start-go">${row({ label: '反向', off: l.oneway, act: () => { c.heading = (l.heading + 180) % 360; void this.compute(); } })}${row({ label: far ? `確定${go}` : go, main: true, act: () => this.start() })}</div></div>`;
  }

  // ── 地圖 ─────────────────────────────────────

  private size(): [number, number] {
    return [this.el.clientWidth, this.el.clientHeight];
  }

  /** 面板蓋住的部分不算，地圖中央要在看得到的地方 */
  private middle(): [number, number] {
    const [w, h] = this.size();
    const p = this.panel;
    return p.offsetHeight > h * 0.75 && w > 700 ? [(w - p.offsetWidth) / 2, h / 2] : [w / 2, Math.max(60, (h - p.offsetHeight) / 2)];
  }

  private whole(): void {
    this.center = [240000, 2612000];
    const [w, h] = this.size();
    this.k = Math.min((w > 700 ? w - 400 : w) / 235000, (w > 700 ? h : h * 0.5) / 400000) || 0.0016;
  }

  private toScreen([e, n]: EN): [number, number] {
    const [x, y] = this.middle();
    return [x + (e - this.center[0]) * this.k, y - (n - this.center[1]) * this.k];
  }

  private toMap(x: number, y: number): EN {
    const [mx, my] = this.middle();
    return [this.center[0] + (x - mx) / this.k, this.center[1] - (y - my) / this.k];
  }

  private pan(dx: number, dy: number): void {
    this.center = [Math.min(400000, Math.max(100000, this.center[0] - dx / this.k)), Math.min(2820000, Math.max(2400000, this.center[1] + dy / this.k))];
    this.dirty = true;
  }

  private zoom(f: number, at?: [number, number]): void {
    const p = at ?? this.middle();
    const fixed = this.toMap(...p);
    this.k = Math.min(3, Math.max(0.0009, this.k * f));
    const now = this.toMap(...p);
    this.center = [this.center[0] + fixed[0] - now[0], this.center[1] + fixed[1] - now[1]];
    this.dirty = true;
  }

  private pointer(): void {
    const c = this.canvas;
    const list = () => [...this.fingers.values()];
    c.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      this.box.blur();
      c.setPointerCapture(e.pointerId);
      this.fingers.set(e.pointerId, [e.offsetX, e.offsetY]);
      if (this.fingers.size === 1) {
        this.moved = 0;
        const pin = this.choice && !this.choice.home ? this.toScreen(this.choice.at) : null;
        // 圖釘的頭在點的上方
        this.dragging = !!pin && Math.hypot(e.offsetX - pin[0], e.offsetY - pin[1] + 16) < 30;
      } else this.dragging = false;
    });
    c.addEventListener('pointermove', (e) => {
      const old = this.fingers.get(e.pointerId);
      if (!old) return;
      const [dx, dy] = [e.offsetX - old[0], e.offsetY - old[1]];
      this.moved += Math.hypot(dx, dy);
      if (this.fingers.size === 2) {
        const [a, b] = list();
        const before = Math.hypot(a[0] - b[0], a[1] - b[1]);
        this.fingers.set(e.pointerId, [e.offsetX, e.offsetY]);
        const [p, q] = list();
        this.pan(dx / 2, dy / 2);
        this.zoom(Math.hypot(p[0] - q[0], p[1] - q[1]) / Math.max(1, before), [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
        return;
      }
      this.fingers.set(e.pointerId, [e.offsetX, e.offsetY]);
      if (this.dragging) {
        const at = this.choice!.at;
        this.choice = { at: [at[0] + dx / this.k, at[1] - dy / this.k] };
        this.preview = null;
        this.dirty = true;
      } else if (this.moved > 6) this.pan(dx, dy);
    });
    const lift = (e: PointerEvent, ok: boolean) => {
      if (!this.fingers.delete(e.pointerId) || this.fingers.size) return;
      if (this.dragging) {
        if (this.moved > 3) void this.compute();
      } else if (ok && this.moved <= 6) this.pick({ at: this.toMap(e.offsetX, e.offsetY) });
      this.dragging = false;
    };
    c.addEventListener('pointerup', (e) => lift(e, true));
    c.addEventListener('pointercancel', (e) => lift(e, false));
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(Math.exp(-e.deltaY * 0.0016), [e.offsetX, e.offsetY]);
    }, { passive: false });
  }

  /** 放大到看得見街道時，載入那座城市的路網 */
  private loadStreets(): void {
    if (this.k < STREETS || !this.atlas.home) return;
    const [e, n] = this.center;
    const area = [...this.atlas.areas].reverse().find(({ box: b }) => e > b[0] && e < b[2] && n > b[1] && n < b[3]);
    if (!area || this.wanted === area.id) return;
    this.wanted = area.id;
    this.atlas.city(area.id).then(({ city }) => {
      if (!this.isOpen || this.wanted !== area.id) return;
      this.streets = { id: area.id, paths: new StreetPaths(city), city };
      this.dirty = true;
    }).catch(() => {
      if (this.wanted === area.id) this.wanted = '';
    });
  }

  private draw(): void {
    this.dirty = false;
    const g = fit(this.canvas, ...this.size());
    const [w, h] = this.size();
    const { k } = this;
    const small = k < 0.004;
    g.fillStyle = COLORS.sea;
    g.fillRect(0, 0, w, h);
    const map = (f: () => void) => {
      const [x, y] = this.middle();
      g.save();
      g.translate(x - this.center[0] * k, y + this.center[1] * k);
      g.scale(k, k);
      f();
      g.restore();
    };
    map(() => {
      g.fillStyle = COLORS.land;
      g.fill(this.outline);
      for (const a of this.atlas.areas) this.area(g, a);
    });
    this.loadStreets();
    if (this.streets && k >= STREETS) {
      const o = this.streets.city.info.origin;
      map(() => {
        g.translate(o.x, -o.y);
        this.streets!.paths.draw(g, this.center[0] - o.x, o.y - this.center[1], Math.hypot(w, h) / k / 1.7, Math.max(7, 2 / k), COLORS.edge, COLORS.road);
      });
    }
    // 國道與山路
    const line = (pts: Iterable<EN>, color: string, width: number) => {
      g.beginPath();
      let first = true;
      for (const p of pts) {
        const [x, y] = this.toScreen(p);
        if (first) g.moveTo(x, y);
        else g.lineTo(x, y);
        first = false;
      }
      g.strokeStyle = color;
      g.lineWidth = width;
      g.lineJoin = 'round';
      g.stroke();
    };
    if (k < 0.3) for (const r of this.atlas.routes) line(r.outline.map(([x, z]): EN => [250000 + x, 2650000 - z]), r.route === 'n1s' ? '#5fae83' : '#6f9fd8', small ? 2 : 3);
    const m = this.atlas.mountain;
    if (m) {
      const every = k < 0.02 ? 60 : k < 0.2 ? 8 : 1;
      const pts = m.road.samples.filter((_, i) => i % every === 0).map((p): EN => [m.origin[0] + p.x, m.origin[1] - p.z]);
      line(pts, COLORS.done, small ? 4 : 9);
      line(pts, '#f1e2b8', small ? 1.5 : 3);
    }
    const t = this.atlas.trip;
    if (t) {
      const every = k < 0.02 ? 30 : k < 0.2 ? 4 : 1;
      const pts = t.points.filter((_, i) => i % every === 0 || i === t.points.length - 1).map((p): EN => [p[0], p[1]]);
      line(pts, COLORS.done, small ? 4 : 9);
      line(pts, '#f1e2b8', small ? 1.5 : 3);
    }
    this.labels(g, small);
    const here = this.host.here();
    if (here) arrow(g, ...this.toScreen(here.at), here.heading, '#58c7e8', 9);
    if (this.preview) arrow(g, ...this.toScreen(this.preview.at), this.preview.landing.heading, COLORS.amber, 11);
    if (this.choice && !this.choice.home) pin(g, ...this.toScreen(this.choice.at));
  }

  /** 已完成的範圍 */
  private area(g: CanvasRenderingContext2D, a: Area): void {
    const [w, s, e, n] = a.box;
    g.fillStyle = 'rgb(79 143 106 / 0.3)';
    g.fillRect(w, -n, e - w, n - s);
    g.strokeStyle = a.flat ? COLORS.amber : COLORS.done;
    g.lineWidth = 1.5 / this.k;
    g.setLineDash(a.flat ? [6 / this.k, 5 / this.k] : []);
    g.strokeRect(w, -n, e - w, n - s);
    g.setLineDash([]);
  }

  private labels(g: CanvasRenderingContext2D, small: boolean): void {
    g.font = `600 13px system-ui, 'Noto Sans TC', sans-serif`;
    g.textAlign = 'center';
    const used: [number, number, number][] = [];
    const [w, h] = this.size();
    const text = (t: string, at: EN, dot = false) => {
      const [x, top] = this.toScreen(at);
      const half = g.measureText(t).width / 2 + 4;
      if (x < -half || top < -20 || x > w + half || top > h + 20) return;
      // 和別的名稱撞在一起就往上下移一行
      const y = (dot ? [top] : [top, top + 19, top - 19]).find((v) => !used.some(([a, b, c]) => Math.abs(a - x) < half + c && Math.abs(b - v) < 18));
      if (y === undefined) return;
      used.push([x, y, half]);
      if (dot) {
        g.fillStyle = '#fff';
        g.beginPath();
        g.arc(x, y + 8, 2.5, 0, 7);
        g.fill();
      }
      g.lineWidth = 4;
      g.strokeStyle = 'rgb(12 18 20 / 0.85)';
      g.strokeText(t, x, y);
      g.fillStyle = '#eef1ec';
      g.fillText(t, x, y);
    };
    if (this.k < 0.03) for (const a of this.atlas.areas) text(a.flat ? `${a.name}（地形非真實）` : a.name, [(a.box[0] + a.box[2]) / 2, (a.box[1] + a.box[3]) / 2]);
    else for (const id of CITY_IDS as CityId[]) for (const [name, lat, lng] of citySetup(id).places) text(name, tm2(lat, lng), true);
    const m = this.atlas.mountain;
    if (m) for (const p of small ? MOUNTAIN.slice(-1) : MOUNTAIN) {
      const s = m.road.at(m.road.nearestS(p.s));
      text(p.name, [m.origin[0] + s.x, m.origin[1] - s.z], true);
    }
    for (const p of this.atlas.trip?.places ?? []) if (p.name !== '武嶺' && (!small || ['梨山', '宜蘭市'].includes(p.name))) text(p.name, this.atlas.tripAt(p.s), true);
    if (!small) for (const r of this.atlas.routes) for (const v of r.services) text(v.name, this.atlas.service(r.route, v.s), true);
  }

  /** 面板裡的小地圖：出發的車道與車頭方向 */
  private drawMini(): void {
    const p = this.preview;
    if (!p || !this.mini.isConnected) return;
    const [w, h] = [this.mini.clientWidth || 320, this.mini.clientHeight || 130];
    const g = fit(this.mini, w, h);
    g.fillStyle = COLORS.land;
    g.fillRect(0, 0, w, h);
    const k = p.city ? 0.9 : 0.35;
    g.save();
    g.translate(w / 2, h / 2);
    g.scale(k, k);
    if (p.city) {
      const { x, z } = p.landing;
      g.translate(-x, -z);
      const paths = this.streets?.city === p.city ? this.streets.paths : (this.streets = { id: p.city.info.id, city: p.city, paths: new StreetPaths(p.city) }).paths;
      this.wanted = p.city.info.id;
      paths.draw(g, x, z, 260, 9, COLORS.edge, COLORS.road);
    } else if (p.line) {
      g.beginPath();
      p.line.forEach(([e, n], i) => g[i ? 'lineTo' : 'moveTo'](e - p.at[0], p.at[1] - n));
      g.strokeStyle = COLORS.road;
      g.lineWidth = 12;
      g.stroke();
    }
    g.restore();
    arrow(g, w / 2, h / 2, p.landing.heading, COLORS.amber, 10);
  }
}

const minus = (a: EN, b: EN): EN => [a[0] - b[0], a[1] - b[1]];

/** 畫布大小跟著版面與螢幕像素比 */
function fit(c: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D {
  const r = Math.min(3, devicePixelRatio || 1);
  if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) [c.width, c.height] = [Math.round(w * r), Math.round(h * r)];
  const g = c.getContext('2d')!;
  g.setTransform(r, 0, 0, r, 0, 0);
  return g;
}

function arrow(g: CanvasRenderingContext2D, x: number, y: number, heading: number, color: string, r: number): void {
  g.save();
  g.translate(x, y);
  g.rotate((heading * Math.PI) / 180);
  g.beginPath();
  g.moveTo(0, -r * 1.3);
  g.lineTo(r * 0.85, r);
  g.lineTo(0, r * 0.45);
  g.lineTo(-r * 0.85, r);
  g.closePath();
  g.fillStyle = color;
  g.strokeStyle = '#14191b';
  g.lineWidth = 2;
  g.fill();
  g.stroke();
  g.restore();
}

function pin(g: CanvasRenderingContext2D, x: number, y: number): void {
  g.beginPath();
  g.moveTo(x, y);
  g.bezierCurveTo(x - 4, y - 10, x - 12, y - 14, x - 12, y - 24);
  g.arc(x, y - 24, 12, Math.PI, 0);
  g.bezierCurveTo(x + 12, y - 14, x + 4, y - 10, x, y);
  g.fillStyle = '#e8503a';
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  g.fill();
  g.stroke();
  g.beginPath();
  g.arc(x, y - 24, 4, 0, 7);
  g.fillStyle = '#fff';
  g.fill();
}
