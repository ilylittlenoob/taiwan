import { Matrix4, Vector3 } from 'three';
import { rng } from '../core/math';
import { GROUPS, type Group, type GroupVolumes } from './groups';
import { attenuation, audible, LFE, outputChannels, speakerGains, type OutputMode } from './spatial';

/** 聲音所在的空間：車外的聲音在車內視角會被車身悶住 */
type Space = 'outside' | 'inside';

export interface SpotOptions {
  group: Group;
  space?: Space;
  /** 位置是車身座標；否則是世界座標 */
  onCar?: boolean;
  /** 這個距離以內不衰減 */
  ref?: number;
  rolloff?: number;
  /** 送進環境殘響的比例 */
  echo?: number;
}

/** 目前的環境殘響強度，0~1 */
export interface Place {
  tunnel: number;
  canyon: number;
}

/** 3D 空間中的一個聲源。把聲音接到 input，每幀更新 at 與 level。 */
export class Spot {
  readonly at = new Vector3();
  /** 目前的大小 0~1，只用來決定聲源過多時先停掉誰 */
  level = 0;
  input!: GainNode;
  /** 鏡頭座標 */
  readonly local = new Vector3();
  live = false;
  panner: PannerNode | null = null;
  gains: GainNode[] = [];
  out!: AudioNode;
  send!: GainNode;

  constructor(readonly o: Required<SpotOptions>) {}

  get loudness(): number {
    return this.level * attenuation(this.local.length(), this.o.ref, this.o.rolloff);
  }
}

/**
 * 空間混音器。每個聲源先轉到鏡頭座標再定位，等於聽者跟著鏡頭移動；
 * 這樣車上的聲源相對位置幾乎不變，高速行駛時不會有雜音。
 *
 * 聲源 → 定位（HRTF／左右聲像／多聲道）→ 空間 × 群組 → 車身隔音 → 總音量
 */
export class Mixer {
  readonly ctx: AudioContext;
  readonly noise: AudioBuffer;
  /** 音效的總開關（暫停時關掉）；音樂與介面音不受影響 */
  private world!: GainNode;
  private master!: GainNode;
  private readonly buses = new Map<string, GainNode>();
  private readonly sends = new Map<Group, GainNode>();
  private muffle!: BiquadFilterNode;
  private muffleGain!: GainNode;
  private tunnel!: GainNode;
  private canyon!: GainNode;
  private readonly spots: Spot[] = [];
  private readonly shots = new Set<Spot>();
  private nodes: AudioNode[] = [];
  private channels: 2 | 6 | 8 = 2;
  private volumes: GroupVolumes = { engine: 1, tyre: 1, ambient: 1, music: 1, ui: 1 };
  private masterVolume = 0.7;
  private muted = true;
  /** 車內視角 0~1；車窗 0 關 1 開 */
  private cabin = 0;
  private window = 0;
  private place: Place = { tunnel: 0, canyon: 0 };
  private readonly toView = new Matrix4();
  private readonly carToView = new Matrix4();
  /** 重建輸出後，自己接線的系統（重低音、車廂殘響）在這裡重接 */
  readonly onRebuild: (() => void)[] = [];

  constructor(
    public mode: OutputMode = 'headphones',
    public simple = false,
    public voices = 32,
  ) {
    // 固定 48 kHz：Chrome 的 HRTF 在 192 kHz 的音效卡上會把每個聲源放大約 4 倍，整體爆音
    this.ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });
    this.noise = noiseBuffer(this.ctx, 3);
    this.build();
  }

  get maxChannels(): number {
    return this.ctx.destination.maxChannelCount;
  }

  /** 實際輸出的聲道數 */
  get outputs(): number {
    return this.channels;
  }

  /** 正在播放的聲源數量 */
  get active(): number {
    return this.spots.filter((s) => s.live).length;
  }

  configure(mode: OutputMode, simple: boolean, voices: number): void {
    this.voices = voices;
    if (mode === this.mode && simple === this.simple) return;
    this.mode = mode;
    this.simple = simple;
    this.build();
  }

  setVolumes(master: number, groups: GroupVolumes): void {
    this.masterVolume = master;
    this.volumes = { ...groups };
    this.applyVolumes();
  }

  setMuted(muted: boolean): void {
    if (muted === this.muted) return;
    this.muted = muted;
    this.world.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.04);
  }

  /** 群組的匯流排；不需要定位的聲音（介面音）直接接這裡 */
  bus(group: Group, space: Space): GainNode {
    return this.buses.get(`${space}/${group}`)!;
  }

  spot(o: SpotOptions): Spot {
    const s = new Spot({ space: 'outside', onCar: false, ref: 3, rolloff: 0.8, echo: 1, ...o });
    s.input = this.ctx.createGain();
    this.place3d(s);
    this.spots.push(s);
    return s;
  }

  /** 只響一次的聲音。同時響的太多時回傳 null。 */
  shot(o: SpotOptions, at: Vector3, seconds: number, level = 0.6): Spot | null {
    if (this.muted || this.ctx.state !== 'running') return null;
    if (this.shots.size >= Math.max(4, this.voices / 3)) return null;
    const s = this.spot(o);
    s.at.copy(at);
    s.level = level;
    this.shots.add(s);
    this.locate(s);
    this.connect(s);
    setTimeout(() => this.remove(s), seconds * 1000 + 200);
    return s;
  }

  private remove(s: Spot): void {
    this.shots.delete(s);
    const i = this.spots.indexOf(s);
    if (i >= 0) this.spots.splice(i, 1);
    this.disconnect(s);
    s.out.disconnect();
    s.send.disconnect();
  }

  /** 每幀呼叫：聽者、車子、環境 */
  update(view: Matrix4, car: Matrix4, place: Place, cabin: number, window: number): void {
    this.toView.copy(view);
    this.carToView.multiplyMatrices(view, car);
    for (const s of this.spots) this.locate(s);
    const keep = audible(this.spots.map((s) => s.loudness), this.voices);
    this.spots.forEach((s, i) => {
      if (keep.has(i)) this.connect(s);
      else if (!this.shots.has(s)) this.disconnect(s);
    });
    this.place = place;
    this.cabin = cabin;
    this.window = window;
    this.applyPlace(0.12);
  }

  private locate(s: Spot): void {
    const p = s.local;
    const [x, y, z] = [p.x, p.y, p.z];
    p.copy(s.at).applyMatrix4(s.o.onCar ? this.carToView : this.toView);
    const jump = Math.hypot(p.x - x, p.y - y, p.z - z);
    if (jump < 0.01 && s.live) {
      p.set(x, y, z); // 累積到夠大的位移才更新
      return;
    }
    const t = this.ctx.currentTime;
    // 切換視角時直接跳過去，平常平滑移動
    const smooth = s.live && jump < 3;
    const set = (a: AudioParam, v: number) => {
      a.cancelScheduledValues(t);
      if (smooth) a.setTargetAtTime(v, t, 0.02);
      else a.setValueAtTime(v, t);
    };
    if (s.panner) {
      set(s.panner.positionX, p.x);
      set(s.panner.positionY, p.y);
      set(s.panner.positionZ, p.z);
    } else {
      const k = attenuation(p.length(), s.o.ref, s.o.rolloff);
      speakerGains(p, this.channels as 6 | 8).forEach((g, i) => set(s.gains[i].gain, g * k));
    }
    set(s.send.gain, s.o.echo * attenuation(p.length(), s.o.ref * 2, s.o.rolloff));
  }

  private connect(s: Spot): void {
    if (s.live) return;
    s.live = true;
    if (s.panner) s.input.connect(s.panner);
    else for (const g of s.gains) s.input.connect(g);
    if (s.o.echo > 0) s.input.connect(s.send);
  }

  private disconnect(s: Spot): void {
    if (!s.live) return;
    s.live = false;
    s.input.disconnect();
  }

  /** 依輸出模式建立定位節點 */
  private place3d(s: Spot): void {
    const { ctx } = this;
    const bus = this.bus(s.o.group, s.o.space);
    if (this.channels === 2) {
      const p = ctx.createPanner();
      p.panningModel = this.mode === 'headphones' && !this.simple ? 'HRTF' : 'equalpower';
      p.distanceModel = 'inverse';
      p.refDistance = s.o.ref;
      p.rolloffFactor = s.o.rolloff;
      p.connect(bus);
      s.panner = p;
      s.gains = [];
      s.out = p;
    } else {
      const merge = ctx.createChannelMerger(this.channels);
      s.gains = Array.from({ length: this.channels }, (_, i) => {
        const g = ctx.createGain();
        g.gain.value = 0;
        g.channelCount = 1;
        g.channelCountMode = 'explicit';
        g.connect(merge, 0, i);
        return g;
      });
      merge.connect(bus);
      s.panner = null;
      s.out = merge;
    }
    s.send = ctx.createGain();
    s.send.gain.value = 0;
    s.send.connect(this.sends.get(s.o.group)!);
  }

  /** 建立匯流排與輸出；切換輸出模式時整個重來，聲源本身不會中斷 */
  private build(): void {
    const { ctx } = this;
    for (const s of this.spots) {
      this.disconnect(s);
      s.out.disconnect();
      s.send.disconnect();
    }
    for (const n of this.nodes) n.disconnect();
    this.nodes = [];
    this.channels = outputChannels(this.mode, this.maxChannels);
    const { destination } = ctx;
    destination.channelCount = Math.min(this.channels, this.maxChannels);
    destination.channelInterpretation = this.channels === 2 ? 'speakers' : 'discrete';

    const keep = <T extends AudioNode>(n: T): T => {
      this.nodes.push(n);
      return n;
    };
    const gain = (v: number, to?: AudioNode) => {
      const g = keep(ctx.createGain());
      g.gain.value = v;
      if (this.channels > 2) g.channelInterpretation = 'discrete';
      if (to) g.connect(to);
      return g;
    };

    // 壓縮器最多兩聲道，環繞改用柔和的削波避免爆音
    let limiter: AudioNode;
    if (this.channels === 2) {
      const c = keep(ctx.createDynamicsCompressor());
      c.threshold.value = -10;
      c.ratio.value = 8;
      limiter = c;
    } else {
      const w = keep(ctx.createWaveShaper());
      w.curve = softClip();
      limiter = w;
    }
    limiter.connect(destination);
    this.master = gain(this.masterVolume, limiter);
    this.world = gain(this.muted ? 0 : 1, this.master);

    this.muffleGain = gain(1, this.world);
    this.muffle = keep(ctx.createBiquadFilter());
    this.muffle.type = 'lowpass';
    this.muffle.Q.value = 0.4;
    this.muffle.frequency.value = 6500;
    if (this.channels > 2) this.muffle.channelInterpretation = 'discrete';
    this.muffle.connect(this.muffleGain);

    for (const g of GROUPS) {
      this.buses.set(`outside/${g}`, gain(1, this.muffle));
      // 暫停時音樂與介面音照常
      this.buses.set(`inside/${g}`, gain(1, g === 'music' || g === 'ui' ? this.master : this.world));
      this.sends.set(g, gain(1));
    }

    // 殘響：隧道又長又密；峽谷是幾次分開的回聲。低畫質省略
    this.tunnel = gain(0);
    this.canyon = gain(0);
    if (!this.simple) {
      for (const [input, buffer] of [[this.tunnel, tunnelImpulse(ctx)], [this.canyon, canyonImpulse(ctx)]] as const) {
        const c = keep(ctx.createConvolver());
        c.buffer = buffer;
        input.connect(c);
        this.spread(c, keep);
        for (const g of GROUPS) this.sends.get(g)!.connect(input);
      }
    }

    for (const s of this.spots) this.place3d(s);
    this.applyVolumes();
    this.applyPlace(0);
    for (const f of this.onRebuild) f();
  }

  /** 立體聲殘響在環繞模式同時送到後方 */
  private spread(from: AudioNode, keep: <T extends AudioNode>(n: T) => T): void {
    if (this.channels === 2) {
      from.connect(this.muffle);
      return;
    }
    const split = keep(this.ctx.createChannelSplitter(2));
    const merge = keep(this.ctx.createChannelMerger(this.channels));
    from.connect(split);
    for (const [src, dst] of [[0, 0], [1, 1], [0, 4], [1, 5]]) split.connect(merge, src, dst);
    merge.connect(this.muffle);
  }

  /** 重低音聲道；只有環繞模式有，否則回傳 null */
  subwoofer(group: Group, space: Space): AudioNode | null {
    if (this.channels === 2) return null;
    const merge = this.ctx.createChannelMerger(this.channels);
    const low = this.ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 100;
    low.channelCount = 1;
    low.channelCountMode = 'explicit';
    low.connect(merge, 0, LFE);
    merge.connect(this.bus(group, space));
    this.nodes.push(low, merge);
    return low;
  }

  private applyVolumes(): void {
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.masterVolume, t, 0.04);
    for (const g of GROUPS) for (const n of [this.bus(g, 'outside'), this.bus(g, 'inside'), this.sends.get(g)!]) n.gain.setTargetAtTime(this.volumes[g], t, 0.04);
  }

  /** 車身隔音：關窗時外面只剩低頻，開窗後變清楚 */
  private applyPlace(tau: number): void {
    const t = this.ctx.currentTime;
    const open = 1 - this.cabin * (1 - this.window);
    const set = (p: AudioParam, v: number) => (tau ? p.setTargetAtTime(v, t, tau) : p.setValueAtTime(v, t));
    set(this.muffle.frequency, 850 * (6500 / 850) ** open);
    set(this.muffleGain.gain, 0.5 + 0.5 * open);
    set(this.tunnel.gain, this.place.tunnel * 0.9);
    set(this.canyon.gain, this.place.canyon * 0.55);
  }
}

function noiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const b = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const d = b.getChannelData(0);
  const r = rng(5);
  for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1;
  return b;
}

function softClip(): Float32Array<ArrayBuffer> {
  const n = 2049;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    c[i] = a < 0.7 ? x : Math.sign(x) * (0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28));
  }
  return c;
}

/** 混凝土隧道：約 3 秒的殘響，越後面越悶 */
function tunnelImpulse(ctx: AudioContext): AudioBuffer {
  const n = Math.round(ctx.sampleRate * 3.4);
  const b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    const r = rng(40 + ch);
    let low = 0;
    for (let i = 0; i < n; i++) {
      const t = i / ctx.sampleRate;
      const k = Math.max(0.07, 0.7 - t * 0.4);
      low += (r() * 2 - 1 - low) * k;
      d[i] = low * Math.exp(-t * 2) * 0.5;
    }
    for (const [ms, a] of [[17, 0.8], [29, 0.6], [43, 0.5], [61, 0.35]]) d[Math.round(((ms + ch * 3) / 1000) * ctx.sampleRate)] += a;
  }
  return b;
}

/** 峽谷：對面山壁彈回來的幾次回聲，每次更悶更散 */
function canyonImpulse(ctx: AudioContext): AudioBuffer {
  const n = Math.round(ctx.sampleRate * 1.9);
  const b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    const r = rng(60 + ch);
    [[0.16, 0.5], [0.31, 0.42], [0.52, 0.3], [0.84, 0.2], [1.25, 0.12]].forEach(([at, amp], i) => {
      const start = Math.round((at + ch * 0.011 * (i % 2 ? -1 : 1)) * ctx.sampleRate);
      const len = Math.round((0.02 + i * 0.02) * ctx.sampleRate);
      let low = 0;
      for (let j = 0; j < len * 4 && start + j < n; j++) {
        low += (r() * 2 - 1 - low) * (0.4 - i * 0.06);
        d[start + j] += low * amp * Math.exp(-j / len);
      }
    });
  }
  return b;
}
