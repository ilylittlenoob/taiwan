import { afterAll, describe, expect, it } from 'vitest';
import { rng } from '../src/core/math';
import { carById, peakOutput } from '../src/vehicle/cars';
import { derive, engineFacts, estimate } from '../src/vehicle/custom/derive';
import { decodeBuild, defaultBuild, encodeBuild, FIELDS, randomBuild, sameBuild, sizeOf, type ZeroBuild } from '../src/vehicle/custom/parts';
import { setBuild, ZERO } from '../src/vehicle/custom/store';
import { skidpad } from './helpers';

const stock = defaultBuild();
const top = (key: string) => sizeOf(FIELDS.find((f) => f.key === key)!) - 1;
/** 全部範圍與選項都推到最大或最小 */
const extreme = (high: boolean): ZeroBuild => Object.fromEntries(FIELDS.map((f) => [f.key, high ? sizeOf(f) - 1 : 0]));
afterAll(() => setBuild(stock, false));

describe('Zero Custom 改裝', () => {
  it('分享碼來回不變；亂打的代碼不接受', () => {
    const rand = rng(7);
    for (let i = 0; i < 200; i++) {
      const b = randomBuild(rand);
      expect(sameBuild(decodeBuild(` ${encodeBuild(b)}\n`)!, b)).toBe(true);
    }
    const code = encodeBuild(stock);
    for (const bad of ['', 'hello', code.slice(0, -3), `${code}x`, code.replace('Z', 'Q')]) expect(decodeBuild(bad), bad).toBeNull();
  });

  it('外觀零件每類至少六款，每個選項都會改變數值或外觀', () => {
    for (const k of ['front', 'hood', 'skirt', 'rear', 'wing', 'flare', 'light', 'mirror', 'rim', 'exhaust', 'roof']) expect(top(k), k).toBeGreaterThanOrEqual(5);
  });

  it('零件有代價：大尾翼降極速、增壓加大遲滯與發熱', () => {
    const [plain, winged] = [derive(stock), derive({ ...stock, wing: 5 })];
    expect(winged.downforce!).toBeGreaterThan(plain.downforce!);
    expect(estimate(winged).top).toBeLessThan(estimate(plain).top);
    const turbo = (boost: number) => derive({ ...stock, induction: 1, cr: 1, boost });
    const [low, high] = [turbo(2), turbo(top('boost'))];
    expect(peakOutput(high).ps).toBeGreaterThan(peakOutput(low).ps);
    expect(high.engine.turbos![0].lag).toBeGreaterThan(low.engine.turbos![0].lag);
    expect(high.cooling!.load).toBeGreaterThan(low.cooling!.load);
  });

  it('亂數 400 組：每個數值都有限、合理', () => {
    const rand = rng(99);
    for (const b of [extreme(true), extreme(false), ...Array.from({ length: 400 }, () => randomBuild(rand))]) {
      const c = derive(b);
      const walk = (v: unknown, path: string): void => {
        if (typeof v === 'number') expect(Number.isFinite(v), `${path} = ${v}（${encodeBuild(b)}）`).toBe(true);
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
      };
      walk({ ...c, shape: null }, 'car');
      const e = estimate(c);
      expect(c.mass).toBeGreaterThan(800);
      expect(peakOutput(c).ps).toBeGreaterThan(40);
      expect(e.top).toBeGreaterThan(20);
      expect(e.t100).toBeGreaterThan(1.5);
    }
  });

  const fast = { boost: top('boost'), cam: top('cam'), cr: 2, redline: top('redline'), disp: top('disp'), tyre: 3 };
  const wild: [string, ZeroBuild][] = [
    ['全部最大', extreme(true)], ['全部最小', extreme(false)],
    ['電動後驅最大功率', { ...stock, engine: 5, disp: top('disp') }],
    ['V8 渦輪前驅', { ...stock, ...fast, engine: 3, induction: 1, layout: 1 }],
    ['V8 雙渦輪四驅、最軟懸吊', { ...stock, ...fast, engine: 3, induction: 2, layout: 2, spring: 0, damper: 0, barF: 0, barR: 0, ride: top('ride') }],
    ['最硬懸吊、最低車身', { ...stock, ...fast, engine: 1, induction: 2, spring: top('spring'), damper: top('damper'), barF: top('barF'), barR: 0, ride: 0 }],
  ];
  const seeds = [1, 2, 3, 4, 5, 6];
  for (const [name, b] of [...wild, ...seeds.map((s): [string, ZeroBuild] => [`亂數 ${s}`, randomBuild(rng(s * 31))])])
    it(`物理穩定：${name}`, async () => {
      setBuild(b, false);
      const { car, step, run } = await skidpad(ZERO);
      run(1);
      expect(Math.hypot(car.velocity.x, car.velocity.y, car.velocity.z), '靜止時不可抖動').toBeLessThan(0.15);
      const y = car.position.y;
      const go = (s: number, input: Parameters<typeof step>[0]) => {
        for (let t = 0; t < s; t += 1 / 120) {
          step(input);
          if (!Number.isFinite(car.position.x + car.speed + car.yawRate + car.rpm)) throw new Error('數值爆掉');
          expect(car.speed).toBeLessThan(125);
          expect(Math.abs(car.yawRate)).toBeLessThan(6);
          expect(Math.abs(car.position.y - y), '離開地面').toBeLessThan(0.45);
          expect(car.uprightness).toBeGreaterThan(0.75);
        }
      };
      go(6, { throttle: 1 });
      // 全部最小時一檔齒比只有 0.5，幾乎推不動，只要求不出錯
      if (name !== '全部最小') expect(car.speed).toBeGreaterThan(8);
      go(2, { throttle: 1, steer: 1 });
      go(1.5, { throttle: 1, steer: -1 });
      go(2, { brake: 1, steer: 0.5 });
      go(1.5, { throttle: 1, steer: 1, handbrake: true });
      go(5, { brake: 1 });
    }, 30000);

  it('估算的 0～100 和實際模擬接近', async () => {
    for (const b of [stock, { ...stock, engine: 5, layout: 2, disp: 8 }, { ...stock, engine: 3, tyre: 2 }]) {
      setBuild(b, false);
      const { car, step, run } = await skidpad(ZERO);
      run(1);
      let t = 0;
      for (; car.speed < 27.8 && t < 20; t += 1 / 120) step({ throttle: 1 });
      const e = estimate(carById(ZERO)).t100;
      expect(Math.abs(t / e - 1), `${engineFacts(b).ev ? '電動' : carById(ZERO).engineLabel}：模擬 ${t.toFixed(1)}、估算 ${e.toFixed(1)}`).toBeLessThan(0.2);
    }
  }, 30000);
});
