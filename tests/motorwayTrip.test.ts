import { describe, expect, it } from 'vitest';
import { MotorwayTrip, fineFor } from '../src/core/MotorwayTrip';

const drive = (trip: MotorwayTrip, from: number, to: number, kmh: number, gantries: { s: number }[], cameras: { s: number; limit: number }[] = []) => {
  const events = [];
  const v = kmh / 3.6;
  for (let s = from; s <= to; s += v / 10) events.push(...trip.update(0.1, s, kmh, gantries, cameras));
  return events;
};

describe('國道行程', () => {
  it('前 20 公里免費，之後每公里 1.2 元', () => {
    const trip = new MotorwayTrip();
    const gantries = Array.from({ length: 8 }, (_, k) => ({ s: 1000 + k * 10000 }));
    drive(trip, 0, 80000, 110, gantries);
    // 經過 8 個門架，計費 70 km，扣掉 20 km 免費
    expect(trip.toll).toBe(60);
    expect(trip.distance).toBeGreaterThan(79900);
    expect(trip.average).toBeGreaterThan(105);
  });

  it('超速 10 km/h 以內不開罰，超過才拍', () => {
    const cams = [{ s: 500, limit: 110 }];
    const ok = new MotorwayTrip();
    expect(drive(ok, 0, 1000, 119, [], cams)).toHaveLength(0);
    const fast = new MotorwayTrip();
    const ev = drive(fast, 0, 1000, 150, [], cams);
    expect(ev).toEqual([{ type: 'ticket', speed: 150, limit: 110, fine: fineFor(40) }]);
    expect(fast.fines).toBe(4000);
  });

  it('換段（位置跳動）不算里程，同一個門架不重複收費', () => {
    const trip = new MotorwayTrip();
    const g = [{ s: 30000 }, { s: 60000 }];
    drive(trip, 25000, 61000, 100, g);
    const toll = trip.toll;
    trip.update(0.1, 0, 100, g, []);
    trip.update(0.1, 59990, 100, g, []);
    drive(trip, 59990, 60100, 100, g);
    expect(trip.toll).toBe(toll);
  });
});

describe('守法模式', () => {
  const calm = { speedKmh: 100, limit: 110, shoulder: false, impact: false };
  it('守法時不扣分', () => {
    const trip = new MotorwayTrip();
    for (let t = 0; t < 600; t++) expect(trip.judge(0.1, calm)).toHaveLength(0);
    expect(trip.score).toBe(100);
  });
  it('持續超速每 3 秒扣分，路肩與擦撞也扣', () => {
    const trip = new MotorwayTrip();
    for (let t = 0; t < 100; t++) trip.judge(0.1, { ...calm, speedKmh: 140 });
    expect(trip.score).toBe(100 - 3 * 2);
    const b = new MotorwayTrip();
    for (let t = 0; t < 25; t++) b.judge(0.1, { ...calm, shoulder: true });
    b.judge(0.1, { ...calm, impact: true });
    b.judge(0.1, { ...calm, impact: true });
    expect(b.score).toBe(100 - 3 - 5);
  });
  it('被拍到扣 10 分', () => {
    const trip = new MotorwayTrip();
    drive(trip, 0, 1000, 150, [], [{ s: 500, limit: 110 }]);
    trip.judge(0.1, calm);
    expect(trip.score).toBe(90);
  });
});
