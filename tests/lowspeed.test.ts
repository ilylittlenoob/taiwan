import { expect, it } from 'vitest';
import { CARS } from '../src/vehicle/cars';
import { DT, skidpad } from './helpers';

const KMH = 3.6;

// 曾經：限滑差速器把後輪鎖死、循跡控制把前輪較大的轉彎半徑當成空轉，打滿方向盤全油門會卡在 9 km/h
it.each(CARS.map((c) => [c.name, c.id]))('%s：0～30 km/h、任何方向盤角度，全油門都能持續加速', async (_, id) => {
  for (const from of [0, 10, 20, 30]) for (const steer of [0, 0.5, 1]) {
    const { car, step } = await skidpad(id);
    for (let t = 0; t < 8 && car.speed * KMH < from; t += DT) step({ throttle: 0.5 });
    const start = car.speed * KMH;
    const name = `${from} km/h 方向盤 ${steer * 100}%`;
    let low = Infinity;
    let power = 1;
    let slide = 0;
    let top = 0;
    for (let t = 0; t < 3; t += DT) {
      step({ steer, throttle: 1 });
      slide = Math.max(slide, Math.abs(car.slipAngle));
      top = Math.max(top, car.speed * KMH);
      if (!car.power.shifting && t > 0.5 && t < 2) power = Math.min(power, car.load || 1);
      if (t > 1) low = Math.min(low, car.speed * KMH);
      if (t > 0.6 && t < 1 && car.speed * KMH < 30) expect(car.gear, name).toBeLessThanOrEqual(2);
    }
    // 打滿時車速最後停在輪胎側向抓地的極限（約 18～28 km/h），所以看的是有沒有上得去、會不會掉回來
    expect(top, name).toBeGreaterThan(Math.max(start + 5, 18));
    expect(low, name).toBeGreaterThan(Math.min(start + 3, 17));
    expect(power, `${name} 動力被切斷`).toBeGreaterThan(0.15);
    expect(slide, `${name} 打轉`).toBeLessThan(0.8);
  }
}, 30000);
