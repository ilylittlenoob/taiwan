import { describe, expect, it } from 'vitest';
import { attenuation, audible, dopplerRatio, outputChannels, speakerGains, thunderDelay } from '../src/audio/spatial';
import { sourcePositions } from '../src/audio/CarAudio';
import { enclosure, streams } from '../src/levels/acoustics';
import { RoadPath } from '../src/levels/RoadPath';
import { CARS, carById } from '../src/vehicle/cars';

const O = { x: 0, y: 0, z: 0 };
const power = (g: number[]) => g.reduce((s, v) => s + v * v, 0);

describe('空間音效', () => {
  it('環繞分配：正前方走中央、左後走左環繞，總功率不變', () => {
    expect(speakerGains({ x: 0, y: 0, z: -5 }, 6)[2]).toBeCloseTo(1);
    expect(speakerGains({ x: -5 * Math.sin(1.92), y: 0, z: -5 * Math.cos(1.92) }, 6)[4]).toBeCloseTo(1, 2);
    for (const n of [6, 8] as const)
      for (let a = 0; a < 360; a += 7) {
        const g = speakerGains({ x: Math.sin(a / 57.3) * 4, y: 0, z: -Math.cos(a / 57.3) * 4 }, n);
        expect(power(g)).toBeCloseTo(1, 5);
        expect(g[3]).toBe(0); // 重低音聲道另外送
        expect(Math.sign(g[1] - g[0])).toBe(Math.abs(Math.sin(a / 57.3)) < 0.01 || g[1] === g[0] ? Math.sign(g[1] - g[0]) : Math.sign(Math.sin(a / 57.3)));
      }
  });

  it('聲道不足時退回立體聲', () => {
    expect([outputChannels('surround', 2), outputChannels('surround', 6), outputChannels('surround', 8), outputChannels('headphones', 8)]).toEqual([2, 6, 8, 2]);
  });

  it('都卜勒：迎面而來音高變高，離開後變低', () => {
    const near = dopplerRatio(O, { x: 0, y: 0, z: 20 }, { x: 0, y: 0, z: 50 }, { x: 0, y: 0, z: -20 });
    const away = dopplerRatio(O, { x: 0, y: 0, z: 20 }, { x: 0, y: 0, z: -50 }, { x: 0, y: 0, z: -20 });
    expect(near).toBeCloseTo(363 / 323, 3);
    expect(away).toBeCloseTo(323 / 363, 3);
  });

  it('雷聲每 343 公尺晚一秒；距離越遠越小聲', () => {
    expect(thunderDelay(3430)).toBeCloseTo(10);
    expect(attenuation(2, 3)).toBe(1);
    expect(attenuation(30, 3)).toBeLessThan(attenuation(10, 3));
  });

  it('聲源過多時只留最響的，聽不見的不佔名額', () => {
    expect([...audible([0.1, 0.9, 0, 0.5, 0.0001], 2)].sort()).toEqual([1, 3]);
    expect(audible([0.1, 0, 0.0001], 8).size).toBe(1);
  });

  it('聲源在車上的正確位置：引擎在前、排氣在後，前中置引擎較靠後', () => {
    for (const c of CARS) {
      const p = sourcePositions(c);
      expect(p.engine.z, c.name).toBeGreaterThan(c.shape.cowl);
      expect(p.exhaust.z, c.name).toBeCloseTo(c.shape.rear);
      expect(p.speakers[0].x, c.name).toBeGreaterThan(0);
    }
    const back = (id: string) => (sourcePositions(carById(id)).engine.z - carById(id).shape.cowl) / (carById(id).shape.front - carById(id).shape.cowl);
    expect(back('tsumuji-r')).toBeLessThan(back('hayate-sport'));
    expect(back('kaze-roadster')).toBeLessThan(back('kaze86'));
  });
});

describe('環境殘響', () => {
  const road = new RoadPath(Array.from({ length: 12 }, (_, i) => [0, 0, i * 40] as [number, number, number]), false);
  const at = (h: (x: number) => number) => enclosure(road, { sample: (x) => ({ height: h(x) }) })[60];
  it('開闊的山頂沒有回音，單側山坡很少，峽谷明顯', () => {
    expect(at((x) => -Math.abs(x) * 0.5)).toBe(0);
    expect(at((x) => x * 0.9)).toBeLessThan(0.05);
    expect(at((x) => Math.abs(x) * 1.6)).toBeGreaterThan(0.8);
  });
  it('平地關卡沒有溪溝與回音', () => {
    expect(enclosure(road, null).every((v) => v === 0)).toBe(true);
    expect(streams(road, null)).toEqual([]);
  });
});
