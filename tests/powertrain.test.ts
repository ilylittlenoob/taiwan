import { describe, expect, it } from 'vitest';
import { airDensity, airFactor } from '../src/vehicle/Powertrain';
import { carById, CARS } from '../src/vehicle/cars';
import { DT, skidpad } from './helpers';

/** 同級實車 0-100 km/h 的約略秒數 */
const REAL: Record<string, number> = { 'dirt-hunter': 3.4, 'volt-x': 2.3, 'zero-custom': 7.8, 'apex-f': 1.9, /* 比真的方程式賽車還黏（使用者要求） */
  kaze86: 8.5, 'kaze-roadster': 8.8, 'hayate-sport': 7.3, raijin70: 7.0, raijin80: 5.3, 'tsumuji-r': 5.2, 'rai-evo9': 4.9,
  'kaiju-r35': 2.9, 'kaiju-r32': 5.3, 'bayern-m4': 3.5, 'bayern-m2': 4.1, 'stuttgart-gt3': 3.4, 'stuttgart-gt4': 4.4,
  yoruha: 3.3, akarai: 4.0, gale: 6.2, genbu: 4.5, // 原創車：以規格相近的實車為準
};

describe('傳動系統', () => {
  it('Kaze 86 平地全油門，每一檔都拉到紅線 7600', async () => {
    const { car, run, step } = await skidpad();
    car.options.transmission = 'manual';
    for (let gear = 1; gear <= 5; gear++) {
      let peak = 0;
      for (let t = 0; t < 60 && peak < 7600; t += DT) {
        step({ throttle: 1 });
        if (car.gear === gear && !car.power.shifting) peak = Math.max(peak, car.rpm);
      }
      expect(peak, `${gear} 檔`).toBeGreaterThanOrEqual(7600);
      if (gear === 1) run(1, { throttle: 1 });
      car.requestShift(1);
    }
  });

  it('全油門時轉速不會停在固定值（不再卡在 4000）', async () => {
    const { car, run, step } = await skidpad();
    car.options.transmission = 'manual';
    run(4, { throttle: 0.5 });
    car.requestShift(1);
    run(0.4);
    car.requestShift(1);
    run(1, { throttle: 0.3 });
    const from = car.rpm;
    expect(from).toBeLessThan(3500);
    let last = from;
    for (let i = 0; i < 4; i++) {
      run(1, { throttle: 1 });
      expect(car.rpm).toBeGreaterThan(last + 60);
      last = car.rpm;
    }
    step();
  });

  it('紅線斷油時轉速在紅線附近彈跳；放開油門在空檔會降回怠速', async () => {
    const { car, run, step } = await skidpad();
    let cuts = 0;
    car.power.onLimiter = () => cuts++;
    car.options.transmission = 'manual';
    car.requestShift(-1);
    run(3, { throttle: 1 });
    let lo = 1e9;
    let hi = 0;
    for (let i = 0; i < 120; i++) {
      step({ throttle: 1 });
      lo = Math.min(lo, car.rpm);
      hi = Math.max(hi, car.rpm);
    }
    expect(car.gear).toBe(0);
    expect(cuts).toBeGreaterThan(5);
    expect(lo).toBeGreaterThan(7000);
    expect(hi).toBeLessThan(8200);
    expect(hi - lo).toBeGreaterThan(80);
    run(6);
    expect(car.rpm).toBeGreaterThan(750);
    expect(car.rpm).toBeLessThan(1100);
  });

  it('輕油門提早升檔', async () => {
    const at = async (throttle: number) => {
      const { car, step } = await skidpad();
      let rpm = 0;
      for (let t = 0; t < 20 && car.gear === 1; t += DT) {
        rpm = car.rpm;
        step({ throttle });
      }
      return rpm;
    };
    expect(await at(0.3)).toBeLessThan(4500);
    expect(await at(1)).toBeGreaterThan(7300);
  });

  it('手動離合：踩下離合器後動力中斷、引擎可以空轉', async () => {
    const { car, run } = await skidpad();
    car.options.transmission = 'manual';
    car.options.clutch = 'manual';
    run(3, { throttle: 0.5 });
    expect(car.requestShift(1)).toBe(false);
    expect(car.requestShift(1, 1)).toBe(true);
    const v = car.speed;
    run(1, { throttle: 1, clutch: 1 });
    expect(car.power.clutch).toBe('分離');
    expect(car.speed).toBeLessThan(v);
    expect(car.rpm).toBeGreaterThan(car.power.wheelRpm + 1500);
  });

  it('武嶺空氣稀薄約 28%：自然進氣掉馬力，渦輪影響小', () => {
    const rho = airDensity(3275);
    expect(rho / airDensity(0)).toBeCloseTo(0.72, 2);
    expect(airFactor(carById('kaze86'), rho)).toBeCloseTo(0.72, 2);
    expect(airFactor(carById('raijin80'), rho)).toBeGreaterThan(0.9);
  });

  it('0-100 km/h 與同級實車相差不到 15%', async () => {
    const out: string[] = [];
    for (const c of CARS) {
      const { car, run, step } = await skidpad(c.id);
      run(1);
      run(2, { throttle: 1, handbrake: true }); // 先拉轉速再起步
      if (c.warmup) car.tyreHeat.fill(c.warmup.tyre[0]); // 賽車的數字都是熱胎量的
      let t = 0;
      while (car.speed < 100 / 3.6 && t < 20) {
        step({ throttle: 1 });
        t += DT;
      }
      out.push(`${c.name.padEnd(14)} ${t.toFixed(2)} s（實車約 ${REAL[c.id]} s）`);
      console.log(out.at(-1));
      expect(Math.abs(t / REAL[c.id] - 1), out.at(-1)).toBeLessThan(0.15);
    }
    process.env.OUT && (await import('node:fs')).writeFileSync(process.env.OUT, out.join('\n'));
  });
});
