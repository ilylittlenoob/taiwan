import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { DriveInput } from '../src/input/bindings';
import { carById, DEFAULT_CAR } from '../src/vehicle/cars';
import { engineTorque } from '../src/vehicle/Powertrain';
import { tireCurve } from '../src/vehicle/VehicleSim';
import { autopilot, DT, rig, skidpad } from './helpers';

describe('車輛物理', () => {
  it('靜止時平穩停在路上，不會滑動或抖動', async () => {
    const { car, run } = await rig();
    run(2);
    const p = car.position.clone();
    run(5);
    expect(car.wheels.every((w) => w.grounded)).toBe(true);
    expect(car.position.distanceTo(p)).toBeLessThan(0.05);
    expect(car.uprightness).toBeGreaterThan(0.995);
  });

  it('0-80 km/h 與煞車距離符合一般小車', async () => {
    const { car, step, run } = await rig();
    run(1);
    let t = 0;
    while (car.speed < 80 / 3.6 && t < 20) {
      step({ throttle: 1 });
      t += DT;
    }
    const from = car.position.clone();
    for (let b = 0; car.speed > 0.5 && b < 10; b += DT) step({ brake: 1 });
    const dist = car.position.distanceTo(from);
    console.log(`0-80: ${t.toFixed(2)} s，80-0: ${dist.toFixed(1)} m`);
    expect(t).toBeGreaterThan(4);
    expect(t).toBeLessThan(9);
    expect(dist).toBeGreaterThan(22);
    expect(dist).toBeLessThan(40);
  });

  it('半油門明顯比全油門慢', async () => {
    const a = await rig();
    a.run(3, { throttle: 1 });
    const b = await rig();
    b.run(3, { throttle: 0.4 });
    expect(b.car.speed).toBeGreaterThan(2);
    expect(b.car.speed).toBeLessThan(a.car.speed * 0.75);
  });

  it('停下後按住煞車會倒車，再踩油門可前進', async () => {
    const { car, run } = await rig();
    run(1);
    run(2, { brake: 1 });
    expect(car.gear).toBe(-1);
    expect(car.speed).toBeLessThan(-2);
    run(3, { throttle: 1 });
    expect(car.speed).toBeGreaterThan(2);
  });

  it('steer > 0 往右轉', async () => {
    const { car, run, road } = await rig();
    run(1.5, { throttle: 0.5 });
    const before = road.nearest(car.position.x, car.position.z).offset;
    run(0.8, { throttle: 0.2, steer: 0.4 });
    expect(road.nearest(car.position.x, car.position.z).offset).toBeGreaterThan(before + 0.3);
  });

  it('撞上護欄會被擋住，不會衝出道路或翻車', async () => {
    const { car, run, road, hits } = await rig();
    run(4, { throttle: 1 });
    run(6, { throttle: 1, steer: 1 });
    const q = road.nearest(car.position.x, car.position.z);
    expect(hits()).toBeGreaterThan(0);
    expect(Math.abs(q.offset)).toBeLessThan(5.2);
    expect(car.uprightness).toBeGreaterThan(0.8);
  });

  it('自動駕駛能順暢跑完一圈，全程不碰護欄', async () => {
    const r = await rig();
    const { travelled, maxOff } = autopilot(r, r.road.samples.length, 200);
    expect(travelled).toBeGreaterThanOrEqual(r.road.samples.length);
    expect(r.hits()).toBe(0);
    expect(maxOff).toBeLessThan(1.8);
  });

  it('路面變滑時煞車距離變長', async () => {
    const stop = async (grip: number) => {
      const { car, run, step } = await rig();
      run(4, { throttle: 1 });
      car.gripScale = grip;
      const from = car.position.clone();
      const v = car.speed;
      for (let i = 0; i < 1500 && car.speed > 0.5; i++) step({ brake: 1 });
      return car.position.distanceTo(from) / (v * v);
    };
    expect(await stop(0.55)).toBeGreaterThan((await stop(1)) * 1.3);
  });

  it('抓地倍率不是數字時，車子的位置與速度仍然有效', async () => {
    const { car, run } = await rig();
    run(1, { throttle: 1 });
    car.gripScale = NaN;
    run(1, { throttle: 1, steer: 0.3 });
    expect([car.position.x, car.position.z, car.speed, car.rpm, ...car.wheels.map((w) => w.angularVelocity)].every(Number.isFinite)).toBe(true);
    expect(car.speed).toBeGreaterThan(3);
  });

  it('前後配重約 53:47', async () => {
    const { car, run } = await rig();
    run(3);
    const [a, b, c, d] = car.wheels.map((w) => w.load);
    expect((a + b) / (a + b + c + d)).toBeCloseTo(0.53, 1.7);
  });

  it('引擎峰值約 130 匹，輪胎過了峰值會失去抓地力', () => {
    const ps = [5000, 6000, 6600, 7200].map((r) => (engineTorque(carById(DEFAULT_CAR), r) * r * Math.PI) / 30 / 735.5);
    expect(Math.max(...ps)).toBeGreaterThan(126);
    expect(Math.max(...ps)).toBeLessThan(134);
    expect(tireCurve(1)).toBeCloseTo(1, 2);
    expect(tireCurve(5)).toBeLessThan(0.95);
    expect(tireCurve(5, 1.42)).toBeLessThan(tireCurve(5, 1.25)); // falloff 越大越容易突然失去抓地
  });

  it('手排：按了才換檔，超轉的降檔會被拒絕，停車可入倒車檔', async () => {
    const { car, run } = await rig();
    const shifts: number[] = [];
    car.power.onShift = (g) => shifts.push(g);
    car.options.transmission = 'manual';
    run(6, { throttle: 1 });
    expect(car.gear).toBe(1);
    expect(car.rpm).toBeGreaterThan(7000);
    car.requestShift(1);
    run(0.6, { throttle: 1 });
    expect(car.gear).toBe(2);
    expect(car.rpm).toBeLessThan(5500);
    run(3, { throttle: 1 });
    car.requestShift(-1);
    expect(car.gear).toBe(2);
    run(5, { brake: 1 });
    expect(Math.abs(car.speed)).toBeLessThan(0.3); // 手排踩煞車不會自動倒車
    car.requestShift(-1);
    run(0.4);
    car.requestShift(-1); // 空檔
    run(0.4);
    car.requestShift(-1);
    run(2, { throttle: 0.6 });
    expect(car.speed).toBeLessThan(-1);
    expect(shifts).toEqual([2, 1, 0, -1]);
  });

  /** 在空地上以約 60 km/h 轉向，量車身與行進方向的最大夾角（度） */
  const drift = async (entry: Partial<DriveInput>, after: Partial<DriveInput> = {}, assist = true, id = DEFAULT_CAR) => {
    const { car, run, step } = await skidpad(id);
    car.options.esc = assist ? 'on' : 'off';
    run(4, { throttle: 0.7 });
    let max = 0;
    for (let i = 0; i < 150; i++) {
      step(i < 60 ? { steer: 0.7, ...entry } : { steer: 0.7, ...after });
      const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation);
      const v = car.velocity;
      max = Math.max(max, Math.abs(Math.atan2(v.x * f.z - v.z * f.x, v.x * f.x + v.z * f.z)));
    }
    return (max * 180) / Math.PI;
  };

  it('純轉向穩定，循跡煞車讓車尾滑出', async () => {
    const [plain, trail] = [await drift({}), await drift({ brake: 0.7 })];
    expect(plain).toBeLessThan(7);
    expect(trail).toBeGreaterThan(plain * 1.3);
  });

  it('手煞車：點一下小幅滑出，拉久角度變大，放開後自己回正而不是打轉', async () => {
    const pull = async (seconds: number) => {
      const { car, run, step } = await skidpad();
      const angle = () => {
        const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation);
        const v = car.velocity;
        return (Math.abs(Math.atan2(v.x * f.z - v.z * f.x, v.x * f.x + v.z * f.z)) * 180) / Math.PI;
      };
      while (car.speed < 60 / 3.6) step({ throttle: 1 });
      let max = 0;
      for (let t = 0; t < seconds + 0.8; t += DT) {
        step(t < seconds ? { steer: 0.7, handbrake: true } : { throttle: 0.2 });
        max = Math.max(max, angle());
      }
      run(0.8, { throttle: 0.2 });
      return { max, end: angle() };
    };
    const [tap, hold] = [await pull(0.4), await pull(0.8)];
    expect(tap.max).toBeGreaterThan(5);
    expect(tap.max).toBeLessThan(20);
    expect(hold.max).toBeGreaterThan(tap.max * 1.5);
    expect(hold.max).toBeLessThan(45);
    expect(hold.end).toBeLessThan(6);
  });

  it('全油門出彎會動力滑胎，輔助能壓住一半', async () => {
    const full = { throttle: 1 };
    const [on, off] = [await drift(full, full, true, 'raijin80'), await drift(full, full, false, 'raijin80')];
    expect(off).toBeGreaterThan(15);
    expect(on).toBeLessThan(off * 0.7);
  });
});
