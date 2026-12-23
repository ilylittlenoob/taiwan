import { describe, expect, it } from 'vitest';
import { mergeSettings } from '../src/core/Settings';
import { applyConditions, fogFor, fromLive, KINDS } from '../src/env/conditions';
import { CLEAR_DAY } from '../src/env/presets';
import { hourOf, lightHour, moonAt, starTime, sunAt, sunTimes } from '../src/env/solar';
import { mountainStation, stationAt } from '../src/env/stations';

const [LAT, LNG] = [24.81, 120.98];
const deg = (v: number) => (v * 180) / Math.PI;

describe('太陽與月亮', () => {
  it('新竹的日出、日落', () => {
    // 夏至約 05:05、18:47；冬至約 06:36、17:12
    const s = sunTimes(Date.UTC(2026, 5, 21, 4), LAT, LNG);
    expect(s.rise).toBeCloseTo(5.08, 0);
    expect(s.set).toBeCloseTo(18.78, 0);
    const w = sunTimes(Date.UTC(2026, 11, 22, 4), LAT, LNG);
    expect(Math.abs(w.rise - 6.6)).toBeLessThan(0.1);
    expect(Math.abs(w.set - 17.2)).toBeLessThan(0.1);
  });

  it('方向：早上在東、中午在南、傍晚在西；夏至中午幾乎在頭頂', () => {
    const at = (h: number, m = 11, d = 22) => sunAt(Date.UTC(2026, m, d, h - 8), LAT, LNG);
    expect(at(8)[0]).toBeGreaterThan(0.6);
    expect(at(12)[2]).toBeGreaterThan(0.6);
    expect(at(16)[0]).toBeLessThan(-0.6);
    expect(deg(Math.asin(at(12, 5, 21)[1]))).toBeGreaterThan(87);
    expect(Math.hypot(...at(9))).toBeCloseTo(1, 9);
  });

  it('月相：2026-08-12 日食是新月，2026-08-28 月食是滿月', () => {
    expect(moonAt(Date.UTC(2026, 7, 12, 17, 46), LAT, LNG).lit).toBeLessThan(0.01);
    expect(moonAt(Date.UTC(2026, 7, 28, 4, 13), LAT, LNG).lit).toBeGreaterThan(0.99);
  });

  it('恆星時：春分午夜約 12 時', () => {
    expect(Math.abs(starTime(Date.UTC(2026, 2, 20, 16), 120) - 11.9)).toBeLessThan(0.2);
  });

  it('光線時刻：日出 6、日落 18，全天連續', () => {
    const t = { rise: 6.6, set: 17.2 };
    expect(lightHour(6.6, t)).toBeCloseTo(6);
    expect(lightHour(17.2, t)).toBeCloseTo(18);
    for (let h = 0; h < 24; h += 0.1) {
      const step = (lightHour((h + 0.1) % 24, t) - lightHour(h, t) + 24) % 24;
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(0.2);
    }
    expect(hourOf(Date.UTC(2026, 0, 1, 16))).toBe(0);
  });
});

describe('天氣', () => {
  const base = CLEAR_DAY;
  it('慢慢變化，不改到關卡原本的設定；依關卡時回到原樣', () => {
    const p = { ...base };
    const before = JSON.stringify(base);
    applyConditions(p, base, KINDS['大雨'], 1);
    expect(p.rain).toBeGreaterThan(base.rain);
    expect(p.rain).toBeLessThan(0.5);
    for (let i = 0; i < 120; i++) applyConditions(p, base, KINDS['大雨'], 1);
    expect(p.rain).toBeGreaterThan(0.95);
    expect(p.wet).toBeGreaterThan(0.9);
    // 雨停一分鐘，路面還沒乾
    for (let i = 0; i < 60; i++) applyConditions(p, base, KINDS['晴'], 1);
    expect(p.rain).toBeLessThan(0.05);
    expect(p.wet).toBeGreaterThan(0.5);
    applyConditions(p, base, null, 0, true);
    for (const k of ['rain', 'wet', 'snow', 'fogDensity', 'cloudCover', 'overcast', 'cloudShadow'] as const) expect(p[k]).toBeCloseTo(base[k], 6);
    expect(p.grade).toEqual({ ...base.grade, saturation: base.grade.saturation * (1 - 0.14 * base.overcast) });
    expect(JSON.stringify(base)).toBe(before);
  });

  it('即時資料：雨量與能見度', () => {
    const w = { kind: '中雨' as const, temperature: 20, precipitation: 4, cloudCover: 100, visibility: 3000, windSpeed: 10, windDirection: 0, isDay: true, sunrise: '', sunset: '', updated: 0 };
    const c = fromLive(w as never);
    expect(c.rain).toBeGreaterThan(0.5);
    expect(c.fog).toBeCloseTo(1.73 / 3000, 6);
    expect(fogFor(24000)).toBe(0);
  });

  it('觀測點是固定地點，依位置與海拔', () => {
    expect(stationAt(250000, 2745000).id).toBe('hsinchu');
    expect(stationAt(218000, 2670000).id).toBe('taichung');
    expect(stationAt(180000, 2505000).id).toBe('kaohsiung');
    expect([mountainStation(3200).id, mountainStation(1800).id]).toEqual(['wuling', 'cingjing']);
  });

  it('設定：壞掉的值用預設', () => {
    expect(mergeSettings({ sky: { weather: '大雨', time: 'custom', hour: 5, speed: 60 } }).sky).toEqual({ weather: '大雨', time: 'custom', hour: 5, speed: 60 });
    expect(mergeSettings({ sky: { weather: 'x', time: 3, hour: 99, speed: 7 } }).sky).toMatchObject({ weather: 'level', time: 'level', speed: -1 });
    expect(mergeSettings({ sky: null }).sky.weather).toBe('level');
  });
});
