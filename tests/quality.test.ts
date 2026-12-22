import { describe, expect, it } from 'vitest';
import { mergeSettings } from '../src/core/Settings';
import { activeOption, CUSTOM, customOptions, pickQuality, QUALITY, QUALITY_ORDER, ResolutionGovernor, resolveQuality, type CustomKey } from '../src/core/quality';

describe('畫質分級', () => {
  it('等級越高，陰影、視距與草叢越多', () => {
    for (let i = 1; i < QUALITY_ORDER.length; i++) {
      const [a, b] = [QUALITY[QUALITY_ORDER[i - 1]], QUALITY[QUALITY_ORDER[i]]];
      expect(b.cascades * b.shadowMap).toBeGreaterThan(a.cascades * a.shadowMap);
      expect(b.viewDistance).toBeGreaterThan(a.viewDistance);
      expect(b.grass).toBeGreaterThan(a.grass);
      expect(b.scale.max).toBeGreaterThan(a.scale.max);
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
    expect([q.aa, q.post]).toEqual(['smaa', true]);
    expect(q.viewDistance).toBe(QUALITY.low.viewDistance);
    for (const k of Object.keys(CUSTOM) as CustomKey[])
      for (const o of Object.keys(customOptions(k))) expect(activeOption(k, 'high', { [k]: o })).toBe(o);
  });

  it('存檔中的未知畫質項目會被丟棄', () => {
    expect(mergeSettings({ graphics: { grass: 'full', aa: 'xxx', nope: 'on' } }).graphics).toEqual({ grass: 'full' });
  });

  it('動態解析度：慢就降、有餘裕就升，且不超出範圍', () => {
    const g = new ResolutionGovernor(QUALITY.high);
    for (let i = 0; i < 2000; i++) g.update(1 / 30);
    expect(g.scale).toBeCloseTo(QUALITY.high.scale.min);
    for (let i = 0; i < 6000; i++) g.update(1 / 120);
    expect(g.scale).toBeCloseTo(QUALITY.high.scale.max);
  });
});
