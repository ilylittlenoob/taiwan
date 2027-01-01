import { describe, expect, it } from 'vitest';
import { sector } from './pilot';
import { skidpad } from './helpers';
import { road } from './wulingRoad';

const wuling = road();
const hairpins = (id: string, ay: number, grip: number) => sector(wuling, id, 2130, 2450, ay, grip, (c) => { c.diffMode = grip < 0.6 ? 'snow' : grip < 1 ? 'gravel' : 'tarmac'; });
/** 一路加大過彎速度，取沒有撞護欄的最快秒數 */
const best = async (id: string, grip: number, tries: number[]) => Math.min(...(await Promise.all(tries.map((a) => hairpins(id, a, grip)))).filter(Number.isFinite));

describe('Dirt Hunter', () => {
  it('雪地與濕滑山路比其他四驅快', async () => {
    for (const [grip, tries] of [[0.5, [4.5, 5.5, 6.5]], [0.76, [7.5, 8.5, 9.5]]] as const) {
      const [dirt, evo] = [await best('dirt-hunter', grip, [...tries]), await best('rai-evo9', grip, [...tries])];
      expect(dirt, `抓地 ${grip}：${dirt.toFixed(1)}／${evo.toFixed(1)}`).toBeLessThan(evo);
    }
  }, 60000);
});

describe('Volt X', () => {
  it('0-100 最快，但煞車距離比輕的跑車長', async () => {
    const launch = async (id: string) => { const { car, step, run } = await skidpad(id); run(1); let t = 0; for (; car.speed < 27.8 && t < 20; t += 1 / 120) step({ throttle: 1 }); return t; };
    const [volt, gtr, yoruha] = [await launch('volt-x'), await launch('kaiju-r35'), await launch('yoruha')];
    expect(volt).toBeLessThan(2.4);
    expect(volt).toBeLessThan(Math.min(gtr, yoruha));
    const stop = async (id: string) => { const { car, step } = await skidpad(id); while (car.speed < 42) step({ throttle: 1 }); const z = car.position.z; while (car.speed > 0.5) step({ brake: 1 }); return Math.abs(car.position.z - z); };
    expect(await stop('volt-x')).toBeGreaterThan(await stop('stuttgart-gt3'));
  }, 60000);

  it('過彎時外側輪的扭力比內側大；全油門打滿方向盤不會失控', async () => {
    const { car, step } = await skidpad('volt-x');
    while (car.speed < 14) step({ throttle: 1 });
    for (let i = 0; i < 60; i++) step({ throttle: 0.6, steer: 0.7 });
    const [fl, fr, rl, rr] = car.wheels.map((w) => w.torque);
    expect(fl + rl).toBeGreaterThan((fr + rr) * 1.2);
    for (let i = 0; i < 360; i++) step({ throttle: 1, steer: 1 });
    expect(car.uprightness).toBeGreaterThan(0.9);
    expect(Math.abs(car.slipAngle)).toBeLessThan(0.6);
  });
});
