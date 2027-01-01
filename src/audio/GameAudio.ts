import type { Matrix4, Vector3 } from 'three';
import { carById, DEFAULT_CAR, type CarSpec } from '../vehicle/cars';
import { Ambience, type AmbienceState } from './Ambience';
import { CabinSpeakers } from './CabinSpeakers';
import { CarAudio, type CarSound } from './CarAudio';
import { GROUPS, type GroupVolumes } from './groups';
import { Mixer, type Place } from './Mixer';
import type { OutputMode } from './spatial';

export interface AudioOptions {
  /** 0~100 */
  volume: number;
  groups: GroupVolumes;
  mode: OutputMode;
  /** 低畫質：只用左右聲像、沒有殘響 */
  simple: boolean;
  /** 同時發聲的聲源上限 */
  voices: number;
}

/** 每幀交給聲音系統的狀態 */
export interface AudioFrame {
  /** 世界 → 鏡頭 */
  view: Matrix4;
  /** 車身 → 世界 */
  body: Matrix4;
  place: Place;
  /** 0~1，車內視角與車窗開度 */
  cabin: number;
  window: number;
  /** 車機正在播音樂 */
  playing: boolean;
  /** 暫停時為 null，只維持音樂 */
  car: CarSound | null;
  ambience: AmbienceState | null;
}

/** 遊戲唯一的聲音出口。瀏覽器允許出聲之後才建立各個系統。 */
export class GameAudio {
  mix: Mixer | null = null;
  ambience: Ambience | null = null;
  cabin: CabinSpeakers | null = null;
  private car: CarAudio | null = null;
  /** 第一次允許出聲時呼叫 */
  onReady?: () => void;

  private spec: CarSpec = carById(DEFAULT_CAR);
  private options: AudioOptions | null = null;
  private streams: [number, number, number][] = [];
  private muted = true;

  /** 瀏覽器要求使用者先按過鍵盤或滑鼠才能出聲；手指則是放開的那一刻才算。 */
  attach(target: Window): void {
    for (const e of ['pointerdown', 'pointerup', 'touchend', 'keydown']) target.addEventListener(e, () => this.unlock());
  }

  get ready(): boolean {
    return this.mix?.ctx.state === 'running';
  }

  unlock(): void {
    try {
      if (!this.mix) this.build();
      if (this.mix!.ctx.state !== 'running') void this.mix!.ctx.resume().catch(() => {});
    } catch (err) {
      console.warn('無法啟用聲音', err);
    }
  }

  setCar(car: CarSpec): void {
    if (car === this.spec) return;
    this.spec = car;
    this.car?.setCar(car);
    this.cabin?.setCar(car);
  }

  setStreams(list: [number, number, number][]): void {
    this.streams = list;
    this.ambience?.setStreams(list);
  }

  apply(o: AudioOptions): void {
    this.options = o;
    if (!this.mix) return;
    this.mix.configure(o.mode, o.simple, o.voices);
    this.mix.setVolumes(o.volume / 100, Object.fromEntries(GROUPS.map((g) => [g, o.groups[g] / 100])) as GroupVolumes);
  }

  /** 選單與暫停時靜音；音樂與介面音不受影響 */
  setMuted(muted: boolean): void {
    this.muted = muted;
    this.mix?.setMuted(muted);
  }

  update(dt: number, f: AudioFrame): void {
    if (!this.mix) return;
    if (f.car) this.car!.update(f.car);
    if (f.ambience) this.ambience!.update(dt, f.ambience);
    this.cabin!.update(f.playing, f.cabin, f.window);
    this.mix.update(f.view, f.body, f.place, f.cabin, f.window);
  }

  pop(strength: number): void {
    this.car?.pop(strength);
  }

  fuelCut(): void {
    if (!this.muted) this.car?.fuelCut();
  }

  shift(): void {
    this.car?.shift();
  }

  impact(at: Vector3, strength: number): void {
    this.car?.impact(at, strength);
  }

  /** 別的車按喇叭；at 是世界座標。兩個音的低通方波，不刺耳 */
  horn(at: Vector3, scooter: boolean): void {
    const s = this.mix?.shot({ group: 'ambient', ref: 7, echo: 0.5 }, at, 0.9, 0.55);
    if (!s || !this.mix) return;
    const { ctx } = this.mix;
    const t = ctx.currentTime;
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    f.type = 'lowpass';
    f.frequency.value = scooter ? 1500 : 1200;
    f.Q.value = 0.7;
    const long = scooter ? 0.28 : 0.62;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.32, t + 0.02);
    g.gain.setValueAtTime(0.32, t + long);
    g.gain.exponentialRampToValueAtTime(0.0001, t + long + 0.07);
    for (const hz of scooter ? [470] : [349, 440]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz * (0.98 + ((Math.abs(at.x) * 7) % 1) * 0.04);
      o.connect(f);
      o.start(t);
      o.stop(t + long + 0.1);
    }
    f.connect(g).connect(s.input);
  }

  /** 腳步聲：鞋跟落地的悶聲加一點沙沙聲。soft 是草地、泥土 */
  footstep(at: Vector3, strength: number, soft: boolean): void {
    this.thud(at, soft ? 70 : 118, soft ? 900 : 1500, 0.07, strength * 0.5, strength * (soft ? 0.5 : 0.28));
  }

  /** 車門打開與關上 */
  door(at: Vector3, closing: boolean): void {
    this.thud(at, closing ? 82 : 190, closing ? 800 : 1700, closing ? 0.16 : 0.05, closing ? 1 : 0.35, closing ? 0.7 : 0.3);
  }

  private thud(at: Vector3, hz: number, tone: number, long: number, low: number, noise: number): void {
    const m = this.mix;
    const s = m?.shot({ group: 'tyre', ref: 3, echo: 0.4 }, at, 0.35, 0.6);
    if (!s || !m) return;
    const { ctx } = m;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(hz, t);
    o.frequency.exponentialRampToValueAtTime(hz * 0.45, t + long);
    g.gain.setValueAtTime(0.5 * low, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + long * 1.4);
    o.connect(g).connect(s.input);
    o.start(t);
    o.stop(t + long * 1.5);
    const n = ctx.createBufferSource();
    const f = ctx.createBiquadFilter();
    const v = ctx.createGain();
    n.buffer = m.noise;
    f.type = 'lowpass';
    f.frequency.value = tone;
    v.gain.setValueAtTime(0.4 * noise, t);
    v.gain.exponentialRampToValueAtTime(0.001, t + long);
    n.connect(f).connect(v).connect(s.input);
    n.start(t, (Math.abs(at.x * 7.3 + at.z) % 1) * 0.5);
    n.stop(t + long + 0.02);
  }

  /** 選單的輕點聲；確認時往上滑 */
  tick(confirm = false): void {
    const m = this.mix;
    if (!m || !this.ready) return;
    const t = m.ctx.currentTime;
    const o = m.ctx.createOscillator();
    const g = m.ctx.createGain();
    o.frequency.setValueAtTime(confirm ? 660 : 480, t);
    o.frequency.exponentialRampToValueAtTime(confirm ? 880 : 420, t + 0.05);
    g.gain.setValueAtTime(0.09, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (confirm ? 0.12 : 0.06));
    o.connect(g).connect(m.bus('ui', 'inside'));
    o.start(t);
    o.stop(t + 0.14);
  }

  private build(): void {
    const mix = (this.mix = new Mixer(this.options?.mode, this.options?.simple, this.options?.voices));
    this.car = new CarAudio(mix, this.spec);
    this.ambience = new Ambience(mix);
    this.ambience.setStreams(this.streams);
    this.cabin = new CabinSpeakers(mix, this.spec);
    if (this.options) this.apply(this.options);
    mix.setMuted(this.muted);
    this.onReady?.();
  }
}
