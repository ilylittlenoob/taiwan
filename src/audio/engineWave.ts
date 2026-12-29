import { rng } from '../core/math';
import type { SoundSpec } from '../vehicle/cars';

/**
 * 合成一小段可無縫循環的引擎聲：每次點火是一個圓滑的壓力脈衝，再通過排氣管的共鳴。
 * 做法參考 Baldan 等人的物理引擎聲模型（engine-sound-generator，MIT）。
 * 與「疊加諧波」相比，高頻自然衰減，不會有刺耳的電子音。
 */
export function engineLoop(sampleRate: number, rpm: number, s: SoundSpec, seed: number): Float32Array {
  const cycles = Math.max(6, Math.round(rpm / 150)); // 約 0.8 秒，長到聽不出重複
  const n = Math.round((cycles * 120 * sampleRate) / rpm);
  const interval = n / (cycles * s.firings);
  if (s.motor) return motorLoop(n, cycles, seed);
  const r = rng(seed);
  const cylinder = Array.from({ length: s.firings }, () => 1 + (r() - 0.5) * 2 * s.uneven);

  const dry = new Float32Array(n);
  const width = Math.max(8, interval * s.pulse);
  for (let k = 0; k < cycles * s.firings; k++) {
    // 兩排汽缸的排氣管長度不同，左右排的脈衝錯開一點
    const at = (k + (s.banks && k % 2 ? s.banks : 0) + (r() - 0.5) * 0.05) * interval;
    const amp = cylinder[k % s.firings] * (1 + (r() - 0.5) * 0.12);
    for (let i = Math.ceil(at); i < at + width; i++) {
      const u = (i - at) / width;
      dry[((i % n) + n) % n] += amp * Math.sin(Math.PI * u) ** 2 * (1.5 - u);
    }
  }
  const mean = dry.reduce((a, v) => a + v, 0) / n;
  for (let i = 0; i < n; i++) dry[i] -= mean;

  const out = dry.map((v) => v * 0.7);
  for (const [hz, gain, ms] of s.resonance) {
    // 二階共振器，繞迴圈兩次讓首尾的狀態一致
    const a = Math.exp(-1000 / (ms * sampleRate));
    const b1 = 2 * a * Math.cos((2 * Math.PI * hz) / sampleRate);
    const b2 = -a * a;
    const wet = new Float32Array(n);
    let y1 = 0;
    let y2 = 0;
    let energy = 0;
    for (let i = 0; i < n * 2; i++) {
      const y = dry[i % n] + b1 * y1 + b2 * y2;
      y2 = y1;
      y1 = y;
      if (i >= n) {
        wet[i - n] = y;
        energy += y * y;
      }
    }
    const k = (gain * 0.4) / Math.sqrt(energy / n || 1);
    for (let i = 0; i < n; i++) out[i] += wet[i] * k;
  }

  // 輕微飽和後再濾掉高頻，最後把響度拉到一致
  let level = Math.sqrt(out.reduce((a, v) => a + v * v, 0) / n);
  for (let i = 0; i < n; i++) out[i] = Math.tanh((out[i] / level) * 0.6);
  const k = 1 - Math.exp((-2 * Math.PI * 2800) / sampleRate);
  for (let pass = 0; pass < 2; pass++) {
    let y = 0;
    for (let i = 0; i < n * 2; i++) {
      y += (out[i % n] - y) * k;
      if (i >= n) out[i - n] = y;
    }
  }
  level = Math.sqrt(out.reduce((a, v) => a + v * v, 0) / n);
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const norm = Math.min(0.32 / level, 0.9 / peak);
  return out.map((v) => v * norm);
}

/** 電動馬達：極低頻的轉子聲，疊上齒輪與電磁的幾個諧波；沒有爆發的脈衝，也沒有刺耳的高頻 */
function motorLoop(n: number, cycles: number, seed: number): Float32Array {
  const r = rng(seed);
  const turns = cycles * 2; // 四行程的一個循環是兩轉
  const parts = [[1, 0.5], [2, 0.42], [3, 0.2], [4, 0.34], [6, 0.12], [8, 0.1]].map(([k, a]) => ({ k: k * turns, a, p: r() * Math.PI * 2 }));
  const out = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    // 緩慢的強弱起伏，聽起來是兩具馬達稍微不同步
    const beat = 1 + 0.14 * Math.sin(t * 3 + 1);
    let v = 0;
    for (const q of parts) v += q.a * Math.sin(t * q.k + q.p);
    out[i] = v * beat;
    peak = Math.max(peak, Math.abs(out[i]));
  }
  const level = Math.sqrt(out.reduce((a, v) => a + v * v, 0) / n);
  const k = Math.min(0.24 / level, 0.9 / peak);
  return out.map((v) => v * k);
}

/** 各層引擎聲在某轉速下的音量，相鄰兩層等功率交叉淡化。 */
export function layerGains(rpm: number, bases: readonly number[]): number[] {
  const g = bases.map(() => 0);
  const last = bases.length - 1;
  if (rpm <= bases[0]) g[0] = 1;
  else if (rpm >= bases[last]) g[last] = 1;
  else {
    const i = bases.findIndex((b) => b > rpm) - 1;
    const t = (rpm - bases[i]) / (bases[i + 1] - bases[i]);
    g[i] = Math.cos((t * Math.PI) / 2);
    g[i + 1] = Math.sin((t * Math.PI) / 2);
  }
  return g;
}
