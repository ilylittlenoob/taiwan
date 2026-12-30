import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { checkCar, checkFull } from '../src/vehicle/carCheck';
import { CARS } from '../src/vehicle/cars';

describe('車輛模型穿模檢查', () => {
  it('每台車紅色 0', async () => {
    const all = await Promise.all(CARS.map((c) => checkFull(c, (f) => readFile(`public/${f}`))));
    const red = all.flat().filter((i) => i.level === 'red');
    expect(red.map((i) => `${i.car} ${i.kind} ${i.part}：${i.detail}`)).toEqual([]);
  }, 120000);

  it('檢查本身抓得到問題：輪拱太小、座艙太窄', () => {
    const base = CARS.find((c) => c.id === 'kaze86')!;
    const broken = { ...base, shape: { ...base.shape, arch: base.shape.arch - 0.08, cabin: [base.shape.cabin[0] - 0.2, base.shape.cabin[1] - 0.2] as [number, number] } };
    const kinds = new Set(checkCar(broken).filter((i) => i.level === 'red').map((i) => i.kind));
    expect(kinds.has('wheel')).toBe(true);
    expect(kinds.has('interior')).toBe(true);
  }, 30000);
});
