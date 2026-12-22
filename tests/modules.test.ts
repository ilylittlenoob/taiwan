import { describe, expect, it } from 'vitest';
import { DT, skidpad } from './helpers';

const DEG = 180 / Math.PI;

/** 40 km/h 定圓（ESC 關閉），車尾滑出 15° 需要的最小油門；越小越好甩 */
async function breakaway(id: string) {
  for (const throttle of [0.5, 0.6, 0.7, 0.8, 0.9, 1]) {
    const { car, step } = await skidpad(id);
    car.options.esc = 'off';
    while (car.speed < 40 / 3.6) step({ throttle: 0.6 });
    for (let t = 0; t < 1.5; t += DT) step({ throttle: 0.15, steer: 0.3 });
    for (let t = 0; t < 2; t += DT) {
      step({ throttle, steer: 0.3 });
      if (Math.abs(car.slipAngle) * DEG > 15) return throttle;
    }
  }
  return Infinity;
}

describe('驅動模組', () => {
  it('四輪轉向：高速時後輪和前輪同向，低速時不轉', async () => {
    const { car, step } = await skidpad('kaiju-r32');
    for (let t = 0; t < 1; t += DT) step({ throttle: 0.3, steer: 0.5 });
    expect(Math.abs(car.rearAngle)).toBeLessThan(0.002);
    while (car.speed < 90 / 3.6) step({ throttle: 1 });
    for (let t = 0; t < 0.3; t += DT) step({ throttle: 0.5, steer: 0.3 });
    expect(car.rearAngle).toBeGreaterThan(0);
    expect(car.rearAngle / car.steerAngle).toBeGreaterThan(0.04);
  });

  it('雙離合換檔時動力幾乎不中斷，手排會中斷', async () => {
    const gap = async (id: string) => {
      const { car, step } = await skidpad(id);
      car.options.transmission = 'manual';
      while (car.speed < 40 / 3.6) step({ throttle: 1 });
      let min = Infinity;
      car.requestShift(1);
      for (let t = 0; t < 0.4; t += DT) {
        step({ throttle: 1 });
        min = Math.min(min, car.power.wheelNm);
      }
      return min;
    };
    expect(await gap('kaiju-r35')).toBeGreaterThan(500);
    expect(await gap('bayern-m2')).toBeLessThan(100);
  });

  it('Bayern M4：2WD 模式前輪完全脫開，4WD 模式前輪有扭力', async () => {
    const { car, step } = await skidpad('bayern-m4');
    car.diffMode = 'snow'; // 這台車的 2WD
    for (let t = 0; t < 1; t += DT) step({ throttle: 1 });
    expect(car.frontShare).toBe(0);
    car.diffMode = 'tarmac';
    for (let t = 0; t < 0.5; t += DT) step({ throttle: 1 });
    expect(car.frontShare).toBeGreaterThan(0.25);
  });

  it('Kaiju R35：平常幾乎全給後輪，全油門起步時分到前輪', async () => {
    const { car, step } = await skidpad('kaiju-r35');
    while (car.speed < 60 / 3.6) step({ throttle: 0.5 });
    for (let t = 0; t < 1; t += DT) step({ throttle: 0.15 });
    expect(car.frontShare).toBeLessThan(0.1);
    const { car: b, step: s2 } = await skidpad('kaiju-r35');
    for (let t = 0; t < 0.4; t += DT) s2({ throttle: 1 });
    expect(b.frontShare).toBeGreaterThan(0.3);
  });

  it('Bayern M2 最好甩：比其他車用更少油門就能把車尾甩出來；輕油門定圓不會自己打滑', async () => {
    const m2 = await breakaway('bayern-m2');
    expect(m2).toBeLessThan(1);
    for (const other of ['bayern-m4', 'stuttgart-gt4', 'stuttgart-gt3', 'raijin80', 'tsumuji-r']) expect(m2, other).toBeLessThan(await breakaway(other));
  }, 30000);
});
