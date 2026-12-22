import { Vector3 } from 'three';
import { clamp, smoothstep } from '../core/math';
import type { Mixer, Spot, SpotOptions } from './Mixer';
import { thunderDelay } from './spatial';

export interface AmbienceState {
  camera: Vector3;
  /** 海拔，公尺；平地關卡為 0 */
  altitude: number;
  hour: number;
  rain: number;
  snow: number;
  tunnel: number;
  /** 車內視角 0~1 */
  cabin: number;
}

interface Loop {
  spot: Spot;
  gain: GainNode;
  tone: BiquadFilterNode;
}

/** 環境聲：山風、鳥叫、溪流、雨、雷。位置都在世界或車上，會隨鏡頭方向改變。 */
export class Ambience {
  private readonly wind: Loop[];
  private readonly grass: Loop[];
  private readonly rain: Loop[];
  private readonly roof: Loop;
  private readonly glass: Loop;
  private readonly stream: Loop;
  private streams: [number, number, number][] = [];
  private nextBird = 4;
  private time = 0;

  constructor(private readonly mix: Mixer) {
    const pair = (type: BiquadFilterType, hz: number, q: number) => [0, 1].map((i) => this.loop({ ref: 9, echo: 0 }, type, hz, q, i * 0.9));
    this.wind = pair('lowpass', 230, 0.4);
    this.grass = pair('bandpass', 1100, 0.7);
    this.rain = pair('bandpass', 1500, 0.4);
    // 雨打在車頂與擋風玻璃：在車內聽最明顯
    this.roof = this.loop({ space: 'inside', onCar: true, ref: 1, echo: 0 }, 'bandpass', 420, 0.8, 0.3);
    this.roof.spot.at.set(0, 0.95, -0.1);
    this.glass = this.loop({ space: 'inside', onCar: true, ref: 1, echo: 0 }, 'bandpass', 1150, 0.9, 1.4);
    this.glass.spot.at.set(0, 0.8, 0.75);
    this.stream = this.loop({ ref: 7, rolloff: 1.4, echo: 0.6 }, 'bandpass', 780, 0.6, 2);
  }

  /** 換關卡時設定溪溝位置 */
  setStreams(list: [number, number, number][]): void {
    this.streams = list;
  }

  update(dt: number, s: AmbienceState): void {
    this.time += dt;
    const t = this.time;
    const now = this.mix.ctx.currentTime;
    const out = 1 - s.tunnel;
    // 陣風：幾個不同週期疊加，聽不出重複
    const gust = clamp(0.5 + 0.28 * Math.sin(t * 0.37) + 0.22 * Math.sin(t * 0.83 + 1.7) + 0.16 * Math.sin(t * 1.61), 0, 1.2);
    const high = smoothstep(900, 3000, s.altitude);
    this.wind.forEach((w, i) => {
      w.spot.at.set(s.camera.x + (i ? 8 : -8), s.camera.y + 2, s.camera.z + (i ? -5 : 5));
      this.set(w, out * (0.03 + 0.11 * high) * (0.35 + gust));
      w.tone.frequency.setTargetAtTime(170 + 170 * gust, now, 0.3);
    });
    // 箭竹被風吹過的沙沙聲；積雪時草被蓋住
    this.grass.forEach((w, i) => {
      w.spot.at.set(s.camera.x + (i ? -9 : 9), s.camera.y - 0.5, s.camera.z + (i ? -7 : 7));
      this.set(w, out * high * (1 - 0.8 * s.snow) * gust ** 2 * 0.055);
    });
    this.rain.forEach((w, i) => {
      w.spot.at.set(s.camera.x + (i ? 6 : -6), s.camera.y + 1, s.camera.z);
      this.set(w, out * s.rain * 0.11);
    });
    this.set(this.roof, out * s.rain * s.cabin * 0.34 * (0.85 + 0.15 * Math.sin(t * 5.3)));
    this.set(this.glass, out * s.rain * s.cabin * 0.16);

    // 只播最近的一條溪溝
    let near: [number, number, number] | null = null;
    let best = 90;
    for (const p of this.streams) {
      const d = Math.hypot(p[0] - s.camera.x, p[2] - s.camera.z);
      if (d < best) [best, near] = [d, p];
    }
    if (near) this.stream.spot.at.set(...near);
    this.set(this.stream, near ? (1 - 0.7 * s.snow) * 0.3 * (1 - smoothstep(50, 90, best)) : 0);
    this.stream.tone.frequency.setTargetAtTime(740 + 90 * Math.sin(t * 3.1) + 60 * Math.sin(t * 7.7), now, 0.1);

    this.nextBird -= dt;
    if (this.nextBird <= 0) {
      this.nextBird = 4 + Math.random() * 11;
      if (s.hour > 5.3 && s.hour < 18 && s.rain < 0.2 && s.snow < 0.5 && s.tunnel < 0.1) this.bird(s.camera);
    }
  }

  /** 雷聲：閃電當下呼叫，依距離延遲；越遠越悶越長 */
  thunder(from: Vector3, distance: number): void {
    setTimeout(() => {
      const far = clamp(distance / 6000, 0, 1);
      const seconds = 2.5 + far * 4;
      const s = this.mix.shot({ group: 'ambient', ref: 400, rolloff: 0.5, echo: 0.8 }, from, seconds, 1);
      if (!s) return;
      const { ctx, noise } = this.mix;
      const t = ctx.currentTime;
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.setValueAtTime(900 - 700 * far, t);
      tone.frequency.exponentialRampToValueAtTime(70, t + seconds);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(1.6 - far, t + 0.03 + far * 0.7);
      for (let k = 2; k < 6; k++) g.gain.linearRampToValueAtTime((1.4 - far) * (0.25 + Math.random() * 0.6) * (1 - k / 7), t + (seconds * k) / 7);
      g.gain.exponentialRampToValueAtTime(0.0005, t + seconds);
      const n = ctx.createBufferSource();
      n.buffer = noise;
      n.loop = true;
      n.connect(tone).connect(g).connect(s.input);
      n.start(t, Math.random() * 2);
      n.stop(t + seconds);
    }, thunderDelay(distance) * 1000);
  }

  /** 遠方的鳥：兩三個下滑的短音。音高壓在 2.4 kHz 以下，不會刺耳 */
  private bird(camera: Vector3): void {
    const a = Math.random() * Math.PI * 2;
    const d = 18 + Math.random() * 30;
    const at = new Vector3(camera.x + Math.sin(a) * d, camera.y + 5 + Math.random() * 6, camera.z + Math.cos(a) * d);
    const s = this.mix.shot({ group: 'ambient', ref: 10, echo: 0.8 }, at, 1.6, 0.12);
    if (!s) return;
    const { ctx } = this.mix;
    const base = 1500 + Math.random() * 600;
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const t = ctx.currentTime + i * (0.19 + Math.random() * 0.06);
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.setValueAtTime(base * (1.12 - i * 0.05), t);
      o.frequency.exponentialRampToValueAtTime(base * (0.88 - i * 0.03), t + 0.13);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.11, t + 0.03);
      g.gain.linearRampToValueAtTime(0, t + 0.14);
      o.connect(g).connect(s.input);
      o.start(t);
      o.stop(t + 0.16);
    }
  }

  private set(l: Loop, v: number): void {
    l.spot.level = v;
    l.gain.gain.setTargetAtTime(v, this.mix.ctx.currentTime, 0.2);
  }

  private loop(o: Omit<SpotOptions, 'group'>, type: BiquadFilterType, hz: number, q: number, offset: number): Loop {
    const { ctx, noise } = this.mix;
    const spot = this.mix.spot({ group: 'ambient', ...o });
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(spot.input);
    const tone = ctx.createBiquadFilter();
    tone.type = type;
    tone.frequency.value = hz;
    tone.Q.value = q;
    tone.connect(gain);
    const s = ctx.createBufferSource();
    s.buffer = noise;
    s.loop = true;
    s.connect(tone);
    s.start(0, offset);
    return { spot, gain, tone };
  }
}
