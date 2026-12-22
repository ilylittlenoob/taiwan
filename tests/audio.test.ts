import { describe, expect, it } from 'vitest';
import { carById, CARS } from '../src/vehicle/cars';
import { engineLoop, layerGains } from '../src/audio/engineWave';

const RATE = 44100;
const sound = carById('kaze86').sound;
/** 頻譜重心：越高聽起來越尖銳 */
function centroid(d: Float32Array): number {
  let num = 0;
  let den = 0;
  for (let hz = 50; hz < 8000; hz += 50) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < d.length; i++) {
      re += d[i] * Math.cos((2 * Math.PI * hz * i) / RATE);
      im += d[i] * Math.sin((2 * Math.PI * hz * i) / RATE);
    }
    const m = Math.hypot(re, im);
    num += m * hz;
    den += m;
  }
  return num / den;
}

describe('引擎聲合成', () => {
  it('循環首尾相接，不會有爆音', () => {
    const d = engineLoop(RATE, 3000, sound, 12);
    let step = 0;
    for (let i = 1; i < d.length; i++) step = Math.max(step, Math.abs(d[i] - d[i - 1]));
    expect(Math.abs(d[0] - d[d.length - 1])).toBeLessThanOrEqual(step);
    expect(Math.max(...d)).toBeLessThanOrEqual(0.9);
  });

  it('高轉的聲音比低轉尖銳', () => {
    expect(centroid(engineLoop(RATE, 7200, sound, 14))).toBeGreaterThan(centroid(engineLoop(RATE, 1400, sound, 11)) * 1.3);
  });

  it('任何轉速的總能量都一致', () => {
    const bases = [1400, 3000, 5000, 7200];
    for (let rpm = 800; rpm < 8000; rpm += 130)
      expect(layerGains(rpm, bases).reduce((s, g) => s + g * g, 0)).toBeCloseTo(1, 5);
  });

  it('每台車在紅線都不刺耳：頻譜重心低於 1.2 kHz，3 kHz 以上的能量低於 1%', () => {
    for (const c of CARS) {
      const d = engineLoop(RATE, c.engine.redline, c.sound, 7).slice(0, 8192);
      let high = 0;
      let all = 0;
      for (let hz = 40; hz < 10000; hz += 40) {
        let re = 0;
        let im = 0;
        for (let i = 0; i < d.length; i++) {
          const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / d.length);
          re += d[i] * hann * Math.cos((2 * Math.PI * hz * i) / RATE);
          im += d[i] * hann * Math.sin((2 * Math.PI * hz * i) / RATE);
        }
        const e = re * re + im * im;
        all += e;
        if (hz > 3000) high += e;
      }
      expect(centroid(d), c.name).toBeLessThan(1200);
      expect(high / all, c.name).toBeLessThan(0.01);
    }
  });
});
