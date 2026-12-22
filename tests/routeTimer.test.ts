import { describe, expect, it } from 'vitest';
import { clock, RouteTimer } from '../src/core/RouteTimer';

const cps = [
  { id: 'a', name: '甲', s: 0, elevation: 0 },
  { id: 'b', name: '乙', s: 1000, elevation: 0 },
  { id: 'c', name: '丙', s: 2000, elevation: 0 },
];

describe('分段計時', () => {
  it('依里程通過檢查點，全程最後一點結束', () => {
    const t = new RouteTimer('x', 'm', cps, { from: 0, to: 2, free: false });
    expect(t.update(10, 500)).toBeNull();
    const split = t.update(5, 1001);
    expect(split?.type).toBe('split');
    expect(split?.time).toBeCloseTo(15);
    // 倒退再前進不會重算
    expect(t.update(1, 990)).toBeNull();
    expect(t.update(1, 1500)).toBeNull();
    const end = t.update(3, 2001);
    expect(end?.type).toBe('finish');
    expect(end?.time).toBeCloseTo(20);
    expect(t.update(1, 2500)).toBeNull();
  });

  it('單段挑戰從中間的檢查點出發，到下一點結束；從存檔繼續保留已用時間', () => {
    const t = new RouteTimer('x', 'm', cps, { from: 1, to: 2, free: false, elapsed: 30 });
    expect(t.startS).toBe(1000);
    expect(t.ahead(1200)).toEqual({ name: '丙', distance: 800 });
    const end = t.update(12, 2000);
    expect(end?.type).toBe('finish');
    expect(end?.time).toBeCloseTo(42);
  });

  it('自由駕駛不計時', () => {
    const t = new RouteTimer('x', 'm', cps, { from: 0, to: 2, free: true });
    expect(t.update(10, 1500)).toBeNull();
    expect(t.time).toBeNull();
    expect(clock(83.25)).toBe('1:23.3');
  });
});
