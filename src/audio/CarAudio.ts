import { Vector3 } from 'three';
import { clamp, lerp, smoothstep } from '../core/math';
import { groundOf, type CarSpec } from '../vehicle/cars';
import { engineLoop, layerGains } from './engineWave';
import type { Mixer, Spot } from './Mixer';

export interface TyreSound {
  /** 滑動程度 0~1 */
  slip: number;
  slideSpeed: number;
  /** 0~1，壓在路肩碎石上的程度 */
  gravel: number;
  grounded: boolean;
  /** 懸吊壓縮速度 m/s */
  bump: number;
  /** 車身座標 */
  x: number;
  y: number;
  z: number;
}

export interface CarSound {
  rpm: number;
  /** 引擎負載 0~1 */
  load: number;
  /** 渦輪增壓 0~1 */
  boost: number;
  speed: number;
  tyres: TyreSound[];
  /** 0~1，在隧道裡的程度 */
  tunnel: number;
  /** 0~1，車內視角 */
  cabin: number;
  /** 刮擦護欄的速度 m/s 與位置（車身座標） */
  scrape: number;
  scrapeAt: Vector3;
}

/** 各層相對於紅線的轉速 */
const LAYERS = [0.13, 0.28, 0.46, 0.68, 0.95];

interface Layer {
  rpm: number;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

interface TyreVoice {
  spot: Spot;
  squeal: GainNode;
  low: BiquadFilterNode;
  high: BiquadFilterNode;
  gravel: GainNode;
  roll: GainNode;
  thudAt: number;
}

/** 車上聲源的位置（車身座標，+X 是車的左邊） */
export function sourcePositions(car: CarSpec) {
  const s = car.shape;
  const y = groundOf(car);
  // 前中置引擎（前後配重接近 50:50）靠近駕駛艙，前重的車靠近車頭
  const engine = new Vector3(0, y + 0.6, lerp(s.cowl, s.front, car.frontWeight > 0.52 ? 0.62 : 0.34));
  const roof = Math.max(...s.roof.map((p) => p[1]));
  return {
    engine,
    intake: new Vector3(-0.35, y + 0.65, s.front - 0.45),
    turbo: new Vector3(0.35, y + 0.6, engine.z + 0.1),
    exhaust: new Vector3(s.exhausts.reduce((a, b) => a + b, 0) / Math.max(1, s.exhausts.length), y + 0.3, s.rear),
    /** 車頂、左後照鏡、右後照鏡 */
    wind: [new Vector3(0, y + roof, s.cowl - 0.5), new Vector3(s.halfWidth, y + 0.95, s.cowl - 0.2), new Vector3(-s.halfWidth, y + 0.95, s.cowl - 0.2)],
    /** 車門喇叭：左前、右前、左後、右後，以及中央 */
    speakers: [
      new Vector3(0.62, y + 0.5, s.cowl - 0.45),
      new Vector3(-0.62, y + 0.5, s.cowl - 0.45),
      new Vector3(0.6, y + 0.65, s.cowl - 1.5),
      new Vector3(-0.6, y + 0.65, s.cowl - 1.5),
      new Vector3(0, y + 0.9, s.cowl - 0.25),
    ],
  };
}

/** 車輛聲音：以 Web Audio 合成，每個聲源放在車上的真實位置。 */
export class CarAudio {
  private layers: Layer[] = [];
  private boost = 0;
  private ventAt = 0;
  private readonly engine: GainNode;
  private readonly tone: BiquadFilterNode;
  /** 第二級低通，合起來是 24 dB/oct */
  private readonly tone2: BiquadFilterNode;
  private readonly body: BiquadFilterNode;
  private readonly boom: GainNode;
  private readonly spots: Record<'bay' | 'exhaust' | 'intake' | 'turbo' | 'scrape', Spot>;
  private readonly intake: GainNode;
  private readonly intakeTone: BiquadFilterNode;
  private readonly turbo: GainNode;
  private readonly turboTone: BiquadFilterNode;
  private readonly scrape: GainNode;
  private readonly winds: { spot: Spot; gain: GainNode }[];
  private readonly tyres: TyreVoice[];

  constructor(
    private readonly mix: Mixer,
    private car: CarSpec,
  ) {
    // 引擎：同一組波形分到引擎室與排氣管，排氣較低沉
    this.engine = this.gain(0);
    this.tone2 = this.filter('lowpass', 1800, 0.5, this.engine);
    this.tone = this.filter('lowpass', 1200, 0.6, this.tone2);
    this.body = this.filter('lowshelf', 180, 0.7, this.tone);
    const bay = mix.spot({ group: 'engine', onCar: true, ref: 3.4, rolloff: 0.7 });
    const exhaust = mix.spot({ group: 'engine', onCar: true, ref: 3.4, rolloff: 0.7 });
    this.engine.connect(this.gain(0.62, bay.input));
    const pipe = this.filter('lowshelf', 160, 0.7, exhaust.input);
    pipe.gain.value = 4;
    this.engine.connect(this.gain(0.7, pipe));
    // 車內視角：車身共振的低頻
    this.boom = this.gain(0);
    this.engine.connect(this.filter('lowpass', 130, 0.9, this.boom));
    this.wire();
    mix.onRebuild.push(() => this.wire());

    const intake = mix.spot({ group: 'engine', onCar: true, ref: 2.6 });
    this.intake = this.gain(0, intake.input);
    this.intakeTone = this.filter('bandpass', 600, 1.4, this.intake);
    this.loop(this.intakeTone);
    const turbo = mix.spot({ group: 'engine', onCar: true, ref: 2.6 });
    this.turbo = this.gain(0, turbo.input);
    this.turboTone = this.filter('bandpass', 900, 5, this.turbo);
    this.loop(this.turboTone);

    // 護欄刮擦：低沉的摩擦加上一點金屬共鳴
    const scrape = mix.spot({ group: 'tyre', onCar: true, ref: 3 });
    this.scrape = this.gain(0, scrape.input);
    this.loop(this.filter('bandpass', 520, 1.2, this.scrape));
    this.loop(this.filter('bandpass', 1250, 7, this.gain(0.8, this.scrape)));
    this.spots = { bay, exhaust, intake, turbo, scrape };

    this.winds = [0, 1, 2].map((i) => {
      const spot = mix.spot({ group: 'ambient', onCar: true, ref: 2.4, echo: 0.1 });
      const gain = this.gain(0, spot.input);
      this.loop(this.filter('lowpass', i ? 620 : 420, 0.3, gain), i * 0.7);
      return { spot, gain };
    });

    this.tyres = [0, 1, 2, 3].map((i) => {
      const spot = mix.spot({ group: 'tyre', onCar: true, ref: 3.2, rolloff: 0.7 });
      const squeal = this.gain(0, spot.input);
      const low = this.filter('bandpass', 300, 1.6, this.gain(1.3, squeal));
      const high = this.filter('bandpass', 700, 9, this.gain(1.5, squeal));
      const rub = this.loop(low, i * 0.6);
      rub.connect(high);
      const gravel = this.gain(0, spot.input);
      rub.connect(this.filter('bandpass', 900, 0.7, gravel));
      const roll = this.gain(0, spot.input);
      rub.connect(this.filter('lowpass', 240, 0.4, roll));
      return { spot, squeal, low, high, gravel, roll, thudAt: 0 };
    });
    this.setCar(car);
  }

  setCar(car: CarSpec): void {
    this.car = car;
    this.boost = 0;
    const p = sourcePositions(car);
    this.spots.bay.at.copy(p.engine);
    this.spots.exhaust.at.copy(p.exhaust);
    this.spots.intake.at.copy(p.intake);
    this.spots.turbo.at.copy(p.turbo);
    this.winds.forEach((w, i) => w.spot.at.copy(p.wind[i]));
    this.buildLayers();
  }

  update(s: CarSound): void {
    const t = this.mix.ctx.currentTime;
    const set = (p: AudioParam, v: number, tau = 0.03) => p.setTargetAtTime(v, t, tau);
    const { sound, engine } = this.car;
    const rev = clamp(s.rpm / engine.redline, 0, 1.05);

    // 轉子怠速的不規則抖動
    const rough = sound.brap * clamp(1 - (s.rpm - engine.idle) / 1800, 0, 1);
    const lope = rough * (Math.sin(t * 41) * 0.5 + Math.sin(t * 27.3) * 0.5);
    layerGains(s.rpm, this.layers.map((l) => l.rpm)).forEach((v, i) => {
      set(this.layers[i].gain.gain, v);
      set(this.layers[i].source.playbackRate, (s.rpm * (1 + lope * 0.035)) / this.layers[i].rpm, 0.015);
    });
    // 隧道牆面把聲音反射回來，直接聲也比較大
    const level = (0.3 + 0.45 * s.load) * (0.6 + 0.4 * rev) * (1 + lope * 0.45) * (1 + 0.35 * s.tunnel);
    set(this.engine.gain, level, rough > 0.05 ? 0.012 : 0.03);
    // 收油時變悶；全油門時稍微打開，但永遠不超過每台車的上限
    const open = lerp(420, sound.cutoff * 0.62, rev) + s.load * sound.cutoff * (0.12 + 0.26 * rev);
    set(this.tone.frequency, open);
    set(this.tone2.frequency, open * 1.5);
    set(this.body.gain, 2 + 4 * s.load);
    set(this.boom.gain, s.cabin * 0.85, 0.1);
    this.spots.bay.level = this.spots.exhaust.level = 1;

    const intake = sound.intake * s.load * (0.05 + 0.16 * rev);
    set(this.intake.gain, intake);
    set(this.intakeTone.frequency, 220 + 420 * rev);
    this.spots.intake.level = intake;

    // 渦輪：柔和的氣流聲，收油時洩壓
    const turbo = sound.turbo * s.boost ** 2 * 0.1;
    set(this.turbo.gain, turbo, 0.08);
    set(this.turboTone.frequency, 700 + 1100 * s.boost * (0.5 + 0.5 * rev), 0.08);
    this.spots.turbo.level = turbo;
    if (this.boost > 0.55 && s.load < 0.15 && t > this.ventAt) {
      this.ventAt = t + 0.6;
      this.vent(sound.turbo * this.boost);
      this.boost = 0;
    }
    this.boost = s.load < 0.15 ? this.boost * 0.96 : s.boost;

    s.tyres.forEach((w, i) => {
      const v = this.tyres[i];
      v.spot.at.set(w.x, w.y, w.z);
      // 以低沉的摩擦聲為主，只有大滑動時才有一點叫聲
      const slide = Math.pow(w.slip, 1.2) * clamp(w.slideSpeed / 6, 0, 1) * 0.24;
      set(v.squeal.gain, slide, 0.07);
      const pitch = 430 + clamp(w.slideSpeed, 0, 14) * 14 + i * 9;
      set(v.low.frequency, pitch * 0.62, 0.08);
      set(v.high.frequency, pitch * 1.45 + Math.sin(t * 19 + i) * 14, 0.05);
      const gravel = w.grounded ? w.gravel * smoothstep(1, 14, s.speed) * 0.3 * (0.75 + 0.25 * Math.sin(t * 57 + i * 2)) : 0;
      set(v.gravel.gain, gravel, 0.04);
      const roll = w.grounded ? smoothstep(2, 40, s.speed) * 0.12 : 0;
      set(v.roll.gain, roll, 0.08);
      v.spot.level = slide + gravel + roll;
      if (w.bump > 0.55 && t > v.thudAt) {
        v.thudAt = t + 0.18;
        this.thump(v.spot.at, clamp((w.bump - 0.4) / 1.6, 0.1, 0.8));
      }
    });

    const air = Math.pow(clamp(s.speed / 45, 0, 1), 1.7);
    this.winds.forEach((w, i) => {
      const g = air * (i ? 0.13 : 0.16);
      set(w.gain.gain, g, 0.1);
      w.spot.level = g;
    });

    const rub = smoothstep(0.5, 14, s.scrape) * 0.4;
    set(this.scrape.gain, rub, 0.04);
    this.spots.scrape.at.copy(s.scrapeAt);
    this.spots.scrape.level = rub;
  }

  /** 收油回火：從排氣管發出，一聲短促的爆裂加上低頻的悶響 */
  pop(strength = 1): void {
    const s = this.mix.shot({ group: 'engine', onCar: true, ref: 4 }, this.spots.exhaust.at, 0.2, strength);
    if (!s) return;
    this.burst(s.input, 'bandpass', 380 + Math.random() * 620, 0.8, 0.8 * strength, 0.05 + Math.random() * 0.04);
    this.drop(s.input, 170, 55, 0.5 * strength, 0.1);
  }

  /** 紅線斷油：一聲短促低沉的「噠」 */
  fuelCut(): void {
    this.pop(0.28);
    const t = this.mix.ctx.currentTime;
    this.engine.gain.cancelScheduledValues(t);
    this.engine.gain.setTargetAtTime(0.1, t, 0.008);
  }

  /** 換檔時的機械聲 */
  shift(): void {
    const s = this.mix.shot({ group: 'engine', onCar: true, ref: 3 }, new Vector3(0, this.spots.bay.at.y - 0.2, 0.2), 0.1, 0.35);
    if (s) this.burst(s.input, 'lowpass', 700, 0.7, 0.35, 0.06);
  }

  /** 碰撞：在撞到的位置發聲。at 是車身座標 */
  impact(at: Vector3, strength: number): void {
    const s = this.mix.shot({ group: 'tyre', onCar: true, ref: 4 }, at, 0.6, strength);
    if (!s) return;
    this.drop(s.input, 120, 42, 0.9 * strength, 0.22);
    this.burst(s.input, 'lowpass', 900, 0.6, 0.8 * strength, 0.16);
    this.burst(s.input, 'bandpass', 640, 6, 0.7 * strength, 0.4);
  }

  /** 懸吊到底或壓過路面起伏 */
  private thump(at: Vector3, strength: number): void {
    const s = this.mix.shot({ group: 'tyre', onCar: true, ref: 3, echo: 0.3 }, at, 0.2, strength * 0.5);
    if (!s) return;
    this.drop(s.input, 95, 48, 0.4 * strength, 0.12);
    this.burst(s.input, 'lowpass', 420, 0.5, 0.25 * strength, 0.07);
  }

  /** 洩壓閥 */
  private vent(strength: number): void {
    if (strength < 0.05) return;
    const s = this.mix.shot({ group: 'engine', onCar: true, ref: 3 }, this.spots.turbo.at, 0.4, 0.2 * strength);
    if (!s) return;
    const { ctx, noise } = this.mix;
    const t = ctx.currentTime;
    const v = this.gain(0.0001, s.input);
    v.gain.setValueAtTime(0.0001, t);
    v.gain.exponentialRampToValueAtTime(0.24 * strength, t + 0.02);
    v.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
    const f = this.filter('bandpass', 1900, 0.9, v);
    f.frequency.setValueAtTime(1900, t);
    f.frequency.exponentialRampToValueAtTime(650, t + 0.3);
    const air = ctx.createBufferSource();
    air.buffer = noise;
    air.connect(f);
    air.start(t, Math.random(), 0.36);
  }

  /** 一小段濾過的噪音 */
  private burst(to: AudioNode, type: BiquadFilterType, hz: number, q: number, level: number, seconds: number): void {
    const { ctx, noise } = this.mix;
    const t = ctx.currentTime;
    const g = this.gain(level, to);
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + seconds);
    const n = ctx.createBufferSource();
    n.buffer = noise;
    n.connect(this.filter(type, hz, q, g));
    n.start(t, Math.random() * 2, seconds + 0.02);
  }

  /** 往下滑的低音 */
  private drop(to: AudioNode, from: number, end: number, level: number, seconds: number): void {
    const { ctx } = this.mix;
    const t = ctx.currentTime;
    const g = this.gain(level, to);
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + seconds);
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(end, t + seconds * 0.8);
    o.connect(g);
    o.start(t);
    o.stop(t + seconds + 0.02);
  }

  /** 接到匯流排；輸出模式改變後要重接 */
  private wire(): void {
    this.boom.disconnect();
    this.boom.connect(this.mix.bus('engine', 'inside'));
    const sub = this.mix.subwoofer('engine', 'outside');
    if (sub) this.engine.connect(sub);
  }

  /** 依目前車輛重建各轉速層；有錄音就載入錄音，載入前先用合成聲。 */
  private buildLayers(): void {
    const { car } = this;
    const { ctx } = this.mix;
    const replace = (list: { rpm: number; buffer: AudioBuffer }[]) => {
      for (const l of this.layers) {
        l.source.stop();
        l.source.disconnect();
        l.gain.disconnect();
      }
      this.layers = list.map(({ rpm, buffer }) => {
        const gain = this.gain(0, this.body);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.connect(gain);
        source.start();
        return { rpm, source, gain };
      });
    };
    replace(
      LAYERS.map((k, i) => {
        const rpm = Math.max(car.engine.idle, Math.round(car.engine.redline * k));
        const data = engineLoop(ctx.sampleRate, rpm, car.sound, 11 + i);
        const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
        buffer.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
        return { rpm, buffer };
      }),
    );
    const samples = car.sound.samples;
    if (!samples?.length) return;
    Promise.all(samples.map(async ({ rpm, url }) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(url);
      return { rpm, buffer: await ctx.decodeAudioData(await res.arrayBuffer()) };
    }))
      .then((list) => { if (this.car === car) replace(list); })
      .catch((err) => console.warn('錄音載入失敗，改用合成引擎聲', err));
  }

  private gain(v: number, to?: AudioNode): GainNode {
    const g = this.mix.ctx.createGain();
    g.gain.value = v;
    if (to) g.connect(to);
    return g;
  }

  private filter(type: BiquadFilterType, hz: number, q: number, to: AudioNode): BiquadFilterNode {
    const f = this.mix.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = hz;
    f.Q.value = q;
    f.connect(to);
    return f;
  }

  private loop(to: AudioNode, offset = 0): AudioBufferSourceNode {
    const s = this.mix.ctx.createBufferSource();
    s.buffer = this.mix.noise;
    s.loop = true;
    s.connect(to);
    s.start(0, offset);
    return s;
  }
}
