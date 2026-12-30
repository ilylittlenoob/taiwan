import { describe, expect, it } from 'vitest';
import { mergeSettings } from '../src/core/Settings';
import { activeOption, CUSTOM, customOptions, pickQuality, QUALITY, QUALITY_ORDER, resolveQuality, type CustomKey } from '../src/core/quality';
import { pixelRatio, ResolutionGovernor, RESOLUTION_MODES, sharpness, type Screen } from '../src/core/resolution';

describe('畫質分級', () => {
  it('等級越高，陰影、視距與草叢越多', () => {
    for (let i = 1; i < QUALITY_ORDER.length; i++) {
      const [a, b] = [QUALITY[QUALITY_ORDER[i - 1]], QUALITY[QUALITY_ORDER[i]]];
      expect(b.cascades * b.shadowMap).toBeGreaterThan(a.cascades * a.shadowMap);
      expect(b.viewDistance).toBeGreaterThan(a.viewDistance);
      expect(b.grass).toBeGreaterThan(a.grass);
      expect(b.traffic).toBeGreaterThan(a.traffic);
      expect(b.particles).toBeGreaterThan(a.particles);
    }
  });

  it('依顯示卡挑選起始畫質', () => {
    expect(pickQuality({ tier: 3, gpu: 'nvidia geforce rtx 4070 super' })).toBe('ultra');
    expect(pickQuality({ tier: 3, gpu: 'nvidia geforce rtx 3060' })).toBe('high');
    expect(pickQuality({ tier: 1 })).toBe('low');
    expect(pickQuality({ tier: 2, isMobile: true })).toBe('low');
  });

  it('自訂項目覆蓋預設，選過的值會被顯示', () => {
    const q = resolveQuality('low', { grass: 'full', aa: 'smaa' });
    expect(q.grass).toBe(1);
    expect(q.aa).toBe('smaa');
    expect(q.viewDistance).toBe(QUALITY.low.viewDistance);
    for (const k of Object.keys(CUSTOM) as CustomKey[])
      for (const o of Object.keys(customOptions(k))) expect(activeOption(k, 'high', { [k]: o })).toBe(o);
  });

  it('存檔中的未知畫質項目會被丟棄', () => {
    expect(mergeSettings({ graphics: { grass: 'full', aa: 'xxx', nope: 'on' } }).graphics).toEqual({ grass: 'full' });
  });

  it('畫質等級不含解析度，每一級都有抗鋸齒；手機的低、中鎖 30 fps', () => {
    for (const id of QUALITY_ORDER) {
      expect(Object.keys(QUALITY[id]).filter((k) => /scale|ratio|resolution/i.test(k))).toEqual([]);
      expect(['fxaa', 'smaa', 'taa']).toContain(QUALITY[id].aa);
    }
    expect(QUALITY_ORDER.map((id) => resolveQuality(id, {}, true).fpsCap)).toEqual([30, 30, 0, 0]);
    expect(QUALITY_ORDER.map((id) => resolveQuality(id).targetFps)).toEqual([60, 60, 60, 100]);
  });
});

describe('解析度', () => {
  const screens: [string, Screen, number][] = [
    ['1080p 桌機', { dpr: 1, kind: 'desktop', width: 1920 }, 1],
    ['縮放 80% 的網頁', { dpr: 0.8, kind: 'desktop', width: 1920 }, 1],
    ['Retina 筆電', { dpr: 2, kind: 'desktop', width: 1512 }, 2],
    ['4K 螢幕縮放 200%', { dpr: 2, kind: 'desktop', width: 1920 }, 1.5],
    ['手機', { dpr: 3, kind: 'phone', width: 874 }, 2],
    ['平板', { dpr: 2, kind: 'tablet', width: 1180 }, 1.5],
  ];
  it.each(screens)('%s 的預設像素比', (_n, s, want) => {
    expect(pixelRatio('balanced', s)).toBe(want);
    for (const m of RESOLUTION_MODES) expect(pixelRatio(m, s)).toBeGreaterThanOrEqual(1);
    expect(pixelRatio('native', s)).toBe(Math.max(1, s.dpr));
    expect(pixelRatio('performance', s)).toBeLessThanOrEqual(want);
  });

  it('只有畫得比螢幕少時才銳化', () => {
    expect(sharpness(1, 1)).toBe(0);
    expect(sharpness(1.4, 2)).toBeGreaterThan(0.3);
  });

  it('動態解析度預設關閉；開啟時最多降到 85%，有餘裕就回到原本', () => {
    expect(mergeSettings({}).dynamicResolution).toBe(false);
    const off = new ResolutionGovernor(2, false, 60);
    for (let i = 0; i < 2000; i++) off.update(1 / 20);
    expect(off.ratio).toBe(2);
    const g = new ResolutionGovernor(2, true, 60);
    for (let i = 0; i < 2000; i++) g.update(1 / 20);
    expect(g.ratio).toBeCloseTo(1.7);
    for (let i = 0; i < 6000; i++) g.update(1 / 120);
    expect(g.ratio).toBeCloseTo(2);
    const one = new ResolutionGovernor(1, true, 60);
    for (let i = 0; i < 2000; i++) one.update(1 / 20);
    expect(one.ratio).toBe(1);
  });
});
