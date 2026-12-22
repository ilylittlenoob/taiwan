import { rng } from '../core/math';
import type { CarSpec } from '../vehicle/cars';
import { sourcePositions } from './CarAudio';
import type { Mixer, Spot } from './Mixer';

/**
 * 車內音響：左右聲道分到四個車門喇叭與中央喇叭，加上車廂的短殘響。
 * 從車外聽時悶在車裡，開窗後變清楚。
 */
export class CabinSpeakers {
  /** 車機的音樂接到這裡（立體聲） */
  readonly input: GainNode;
  private readonly spots: Spot[];
  private readonly muffle: BiquadFilterNode;
  private readonly level: GainNode;
  private readonly wet: GainNode;
  private readonly bass: BiquadFilterNode;

  constructor(
    private readonly mix: Mixer,
    car: CarSpec,
  ) {
    const { ctx } = mix;
    const gain = (v: number) => {
      const g = ctx.createGain();
      g.gain.value = v;
      return g;
    };
    this.input = gain(1);
    this.input.channelCount = 2;
    this.input.channelCountMode = 'explicit';
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 18000;
    this.level = gain(1);
    this.input.connect(this.muffle).connect(this.level);
    const split = ctx.createChannelSplitter(2);
    this.level.connect(split);
    // 左前、右前、左後、右後、中央
    this.spots = [0, 1, 2, 3, 4].map((i) => {
      const s = mix.spot({ group: 'music', space: 'inside', onCar: true, ref: 1.6, rolloff: 0.35, echo: 0 });
      const g = gain(i === 4 ? 0.14 : i > 1 ? 0.26 : 0.38);
      if (i === 4) {
        split.connect(g, 0);
        split.connect(g, 1);
      } else split.connect(g, i % 2);
      g.connect(s.input);
      return s;
    });
    // 低頻沒有方向感，直接補上，喇叭定位後才不會單薄
    this.bass = ctx.createBiquadFilter();
    this.bass.type = 'lowpass';
    this.bass.frequency.value = 110;
    this.level.connect(this.bass);
    const room = ctx.createConvolver();
    room.buffer = roomImpulse(ctx);
    this.wet = gain(0.22);
    this.level.connect(room).connect(this.wet);
    this.wire();
    mix.onRebuild.push(() => this.wire());
    this.setCar(car);
  }

  setCar(car: CarSpec): void {
    sourcePositions(car).speakers.forEach((p, i) => this.spots[i].at.copy(p));
  }

  /** playing：沒在播就不佔用聲源名額 */
  update(playing: boolean, cabin: number, window: number): void {
    for (const s of this.spots) s.level = playing ? 0.8 : 0;
    const t = this.mix.ctx.currentTime;
    this.muffle.frequency.setTargetAtTime(cabin > 0.5 ? 18000 : 1800 + 5000 * window, t, 0.12);
    this.level.gain.setTargetAtTime(Math.max(cabin, 0.5 + window * 0.3), t, 0.12);
    this.wet.gain.setTargetAtTime(0.22 * cabin, t, 0.12);
  }

  private wire(): void {
    const bus = this.mix.bus('music', 'inside');
    this.bass.disconnect();
    this.wet.disconnect();
    this.wet.connect(bus);
    this.bass.connect(this.mix.subwoofer('music', 'inside') ?? bus);
  }
}

/** 車廂：不到 0.2 秒，內裝吸掉高頻 */
function roomImpulse(ctx: AudioContext): AudioBuffer {
  const n = Math.round(ctx.sampleRate * 0.18);
  const b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    const r = rng(80 + ch);
    let low = 0;
    for (let i = 0; i < n; i++) {
      low += (r() * 2 - 1 - low) * 0.45;
      d[i] = low * Math.exp((-i / ctx.sampleRate) * 34) * 0.5;
    }
  }
  return b;
}
