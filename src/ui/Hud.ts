import type { DeviceKind, InputSettings } from '../input/bindings';
import { carById, DEFAULT_CAR, diffLabel, type CarSpec } from '../vehicle/cars';
import type { VehicleSim } from '../vehicle/VehicleSim';
import { exitGlyph, footPromptsHtml, promptsHtml } from './glyphs';

/** 錶面刻度到紅線之後約 1000 轉 */
const dialMax = (car: CarSpec) => Math.ceil((car.engine.redline + 900) / 1000) * 1000;
/** 指針角度：-215° 到 35° */
const angle = (rpm: number, max: number) => -215 + (Math.min(rpm, max) / max) * 250;
const polar = (deg: number, r: number) => `${(100 + Math.cos((deg * Math.PI) / 180) * r).toFixed(1)} ${(100 + Math.sin((deg * Math.PI) / 180) * r).toFixed(1)}`;
const arc = (from: number, to: number, r: number) => `M${polar(from, r)}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${polar(to, r)}`;

function dial(car: CarSpec): string {
  const max = dialMax(car);
  const { redline } = car.engine;
  let marks = '';
  for (let k = 0; k <= max; k += 500) {
    const a = angle(k, max);
    const major = k % 1000 === 0;
    marks += `<path d="M${polar(a, major ? 78 : 83)}L${polar(a, 89)}" class="${k >= redline - 100 ? 'hot' : ''}" stroke-width="${major ? 2.5 : 1.2}"/>`;
    if (major) marks += `<text x="${polar(a, 66).split(' ')[0]}" y="${polar(a, 66).split(' ')[1]}">${k / 1000}</text>`;
  }
  return `<svg viewBox="0 0 200 200" aria-hidden="true">
    <circle cx="100" cy="100" r="96" class="face-bg"/>
    <path d="${arc(angle(redline, max), angle(max, max), 92)}" class="zone"/>
    ${marks}
    ${car.engine.turbos ? `<path d="${arc(-215, -120, 52)}" class="boost-bg"/><path d="${arc(-215, -120, 52)}" class="boost" pathLength="1"/>` : ''}
    <path d="M100 104L98.6 100L${polar(0, 84).replace(/ .*/, '')} 100L98.6 100Z" class="needle"/>
    <circle cx="100" cy="100" r="7" class="hub"/>
  </svg>`;
}

export interface HudState {
  device: DeviceKind;
  input: InputSettings;
  manual: boolean;
  altitude: number | null;
  /** 例如「台14甲 29.3K」 */
  place: string;
  hour: number;
  lights: boolean;
  /** 正在播放的歌名，沒有時為空字串 */
  song: string;
  /** 車內視角：儀表板與車機已有的資訊不重複顯示 */
  cockpit: boolean;
  /** 下車走動：null 是在車上，true 是車門就在旁邊 */
  foot: boolean | null;
  /** 自動駕駛、定速跟車正在做什麼；沒開是空字串 */
  pilot: string;
  /** 自動緊急煞車正在作用 */
  saving: boolean;
}

/** 轉速表、車速、檔位、海拔與操作提示。 */
export class Hud {
  private readonly el = document.createElement('div');
  private readonly parts: Record<'speed' | 'gear' | 'mode' | 'info' | 'prompts' | 'toast' | 'dial' | 'door' | 'pilot', HTMLElement>;
  private needle!: SVGElement;
  private boost: SVGElement | null = null;
  private car!: CarSpec;
  private promptKey = '';
  private toastTimer = 0;
  private readonly card = document.createElement('div');
  private cardTimer = 0;
  private readonly flashEl = document.createElement('div');

  constructor(root: HTMLElement) {
    this.el.className = 'hud';
    this.el.innerHTML = `
      <div class="hud-left"><ul class="prompts"></ul></div>
      <p class="info"></p>
      <p class="door" hidden></p>
      <p class="pilot" hidden></p>
      <div class="dial"><div class="gauge"></div>
        <div class="readout"><strong class="gear">1</strong><small class="mode">AT</small><span class="speed">0</span><small>km/h</small></div>
      </div>`;
    const toast = document.createElement('p');
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    this.flashEl.className = 'flash';
    this.card.className = 'arrival';
    this.card.setAttribute('role', 'status');
    root.append(this.el, toast, this.card, this.flashEl);
    const $ = (s: string) => this.el.querySelector<HTMLElement>(s)!;
    this.parts = { speed: $('.speed'), gear: $('.gear'), mode: $('.mode'), info: $('.info'), prompts: $('.prompts'), dial: $('.dial'), door: $('.door'), pilot: $('.pilot'), toast };
    this.setCar(carById(DEFAULT_CAR));
    this.visible = false;
  }

  /** 左下角，小地圖放在這裡 */
  get corner(): HTMLElement {
    return this.el.querySelector<HTMLElement>('.hud-left')!;
  }

  /** 換車時重畫轉速表 */
  setCar(car: CarSpec): void {
    if (car === this.car) return;
    this.car = car;
    this.el.querySelector('.gauge')!.innerHTML = dial(car);
    this.needle = this.el.querySelector<SVGElement>('.needle')!;
    this.boost = this.el.querySelector<SVGElement>('.boost');
    this.promptKey = '';
  }

  set visible(v: boolean) {
    this.el.hidden = !v;
  }

  update(car: VehicleSim, s: HudState): void {
    const p = this.parts;
    this.el.classList.toggle('cockpit', s.cockpit);
    this.el.classList.toggle('on-foot', s.foot !== null);
    p.speed.textContent = String(Math.round(Math.abs(car.speed) * 3.6));
    p.gear.textContent = car.gear < 0 ? 'R' : car.gear === 0 ? 'N' : car.car.electric ? 'D' : String(car.gear);
    p.mode.textContent = car.car.electric ? 'EV' : s.manual ? 'MT' : 'AT';
    this.needle.style.transform = `rotate(${angle(car.rpm, dialMax(this.car)).toFixed(1)}deg)`;
    this.boost?.style.setProperty('stroke-dasharray', `${car.boost.toFixed(2)} 1`);
    const awd = !!this.car.drive.awd;
    p.dial.classList.toggle('shift-now', car.rpm > this.car.engine.redline - 350);
    const h = Math.floor(s.hour);
    const time = `${String(h).padStart(2, '0')}:${String(Math.floor((s.hour - h) * 60)).padStart(2, '0')}`;
    // 賽車的輪胎與煞車要暖到工作溫度，沒到之前要提醒
    const w = car.car.warmup;
    const state = (t: number, [lo, hi]: [number, number]) => `${Math.round(t)}°${t < lo * 0.85 ? '（冷）' : t > hi ? '（過熱）' : ''}`;
    const mean = (a: readonly number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    const heat = w ? `胎溫 ${state(mean(car.tyreHeat), w.tyre)}　煞車 ${state(car.brakeHeat[0], w.brake)}\n` : '';
    p.info.textContent = (s.song ? `${s.song}\n` : '') + heat + [s.place, s.altitude === null ? '' : `海拔 ${Math.round(s.altitude)} m`, time, s.lights ? '車燈' : '', awd ? `${car.car.drive.awd?.modes ? '' : '差速器 '}${diffLabel(car.car, car.diffMode)}` : ''].filter(Boolean).join('　');
    const note = s.saving ? '自動煞車！' : s.pilot;
    p.pilot.hidden = !note;
    if (p.pilot.textContent !== note) p.pilot.textContent = note;
    p.pilot.classList.toggle('saving', s.saving);
    const key = s.device + s.manual + JSON.stringify(s.input.pad) + JSON.stringify(s.input.keys) + s.foot;
    if (key !== this.promptKey) {
      this.promptKey = key;
      p.prompts.innerHTML = s.foot === null ? promptsHtml(s.device, s.input, s.manual, awd) : footPromptsHtml(s.device, s.input, s.foot);
      p.door.hidden = !s.foot || s.device === 'touch';
      if (s.foot) p.door.innerHTML = `${exitGlyph(s.device, s.input)}上車`;
    }
  }

  /** 測速照相的閃光 */
  flash(): void {
    const f = this.flashEl;
    f.classList.remove('on');
    void f.offsetWidth;
    f.classList.add('on');
  }

  /** 抵達景點的卡片 */
  arrive(name: string, elevation: number, intro: string, note: string): void {
    const c = this.card;
    c.replaceChildren(...([['strong', name], ['span', `海拔 ${elevation.toLocaleString('en-US')} m`], ['p', intro], ['small', note]] as const).map(([tag, text]) => Object.assign(document.createElement(tag), { textContent: text })));
    c.classList.add('show');
    clearTimeout(this.cardTimer);
    this.cardTimer = window.setTimeout(() => this.dismiss(), 7000);
  }

  dismiss(): void {
    this.card.classList.remove('show');
  }

  toast(text: string): void {
    const t = this.parts.toast;
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('show'), 3500);
  }
}
