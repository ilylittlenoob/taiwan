import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { bytes, CHECK_HUMAN, seatIn } from '../src/driver/check';
import { REGRIP, type Driver, type DriverInput } from '../src/driver/Driver';
import kaze from '../src/vehicle/cars/kaze86';
import { modelPath, parseGlbCar } from '../src/vehicle/glbCar';

/** 駕駛的動作（穿模與搆不搆得到由 carCheck 檢查） */
let car: Uint8Array;
let human: Uint8Array;
beforeAll(async () => {
  [car, human] = await Promise.all([readFile(`public/${modelPath(kaze, 3)}`), readFile(`public/${CHECK_HUMAN}`)]);
});
const input = (o: Partial<DriverInput> = {}): DriverInput => ({ wheel: 0, throttle: 0.3, brake: 0, clutch: null, handbrake: false, gear: 1, shiftTime: kaze.shiftTime, speed: 15, lateral: 0, accel: 0, ...o });
const seat = async (): Promise<Driver> => (await seatIn(await parseGlbCar(kaze, bytes(car)), kaze.driver!, bytes(human), 1.75)).driver;
const run = (d: Driver, i: DriverInput, time: number, each?: () => void) => {
  for (let t = 0; t < time; t += 1 / 120) {
    d.update(1 / 120, i);
    each?.();
  }
};

describe('駕駛', () => {
  it('換檔：踩離合、手握排檔桿、每個檔位的位置都不同，離合器在變速箱換好後很快放開', async () => {
    const d = await seat();
    const i = input();
    run(d, i, 2);
    const seen = new Set<string>();
    for (const g of [2, 3, 4, 5, -1]) {
      i.gear = g;
      let pressed = 0;
      run(d, i, kaze.shiftTime + 0.3, () => (pressed = Math.max(pressed, d.controls.clutch)));
      expect(pressed, `${g} 檔要踩離合`).toBeGreaterThan(0.95);
      expect(d.controls.clutch, `${g} 檔換完要放離合`).toBeLessThan(0.05);
      expect(d.hands.R.hold, '連續換檔時手停在排檔桿上').toBe('shift');
      expect(d.hands.L.hold).toBe('rim');
      // 手真的在桿頭上
      expect(d.hands.R.pose.wrist.distanceTo(d.knobAt())).toBeLessThan(0.13);
      seen.add(`${d.controls.lever.x.toFixed(2)},${d.controls.lever.z.toFixed(2)}`);
    }
    expect(seen.size).toBe(5);
    run(d, i, 1.4);
    expect(d.hands.R.hold, '換完一陣子手回方向盤').toBe('rim');
  });

  it('方向盤：120 度以內雙手不放開，再多就換手；回正後兩手在 9 點與 3 點', async () => {
    const d = await seat();
    const i = input();
    run(d, i, 2);
    let regrips = 0;
    const sweep = (from: number, to: number, time: number) => {
      let t = 0;
      run(d, i, time, () => {
        t += 1 / 120;
        i.wheel = from + (to - from) * Math.min(1, t / time);
        if (d.hands.L.busy || d.hands.R.busy) regrips++;
      });
    };
    sweep(0, REGRIP - 0.15, 0.6);
    expect(regrips).toBe(0);
    sweep(REGRIP - 0.15, 4.2, 0.6);
    expect(regrips).toBeGreaterThan(5);
    sweep(4.2, 0, 0.8);
    run(d, i, 0.8);
    for (const h of [d.hands.L, d.hands.R]) expect(Math.abs(h.grip + d.wheelShown - h.base)).toBeLessThan(0.25);
  });

  it('手不會瞬間移動，姿勢沒有無效的數字', async () => {
    const d = await seat();
    const i = input();
    const last = { L: d.hands.L.pose.wrist.clone(), R: d.hands.R.pose.wrist.clone() };
    let t = 0;
    run(d, i, 8, () => {
      t += 1 / 120;
      i.wheel = 4 * Math.sin(t * 2.1) * Math.sin(t * 0.7);
      i.gear = 1 + (Math.floor(t * 1.7) % 5);
      i.handbrake = t % 3 > 2.6;
      i.brake = t % 2 > 1.5 ? 0.8 : 0;
      for (const s of ['L', 'R'] as const) {
        const w = d.hands[s].pose.wrist;
        expect(Number.isFinite(w.x + w.y + w.z)).toBe(true);
        expect(w.distanceTo(last[s]), `${t.toFixed(2)} 秒 ${s} ${d.hands[s].hold}`).toBeLessThan(0.075);
        last[s].copy(w);
      }
    });
  });

  it('腳踩踏板的深度和輸入一致；手煞車由手拉起', async () => {
    const d = await seat();
    const i = input({ throttle: 0.6 });
    run(d, i, 1);
    expect(d.controls.throttle).toBeCloseTo(0.6, 1);
    Object.assign(i, { brake: 0.7, throttle: 0, handbrake: true });
    run(d, i, 0.8);
    expect(d.controls.brake).toBeCloseTo(0.7, 1);
    expect(d.controls.throttle).toBeLessThan(0.02);
    expect(d.controls.handbrake).toBeCloseTo(1, 1);
    expect(d.hands.R.hold).toBe('handbrake');
  });
});
