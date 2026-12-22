import { describe, expect, it } from 'vitest';
import { clamp } from '../src/core/math';
import { defaultInputSettings } from '../src/input/bindings';
import { InputManager } from '../src/input/InputManager';
import type { VehicleOptions } from '../src/vehicle/VehicleSim';
import { DT, rig, skidpad } from './helpers';

const DEG = 180 / Math.PI;
type Device = 'keyboard' | 'pad';

/** 經過真正的輸入路徑開車：鍵盤只有按與放，搖桿是類比值。 */
function hands(device: Device) {
  const pad = {
    id: 'Xbox', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  };
  const input = new InputManager(defaultInputSettings(), () => (device === 'pad' ? [pad as unknown as Gamepad] : []));
  const key = (code: string, on: boolean) => {
    const held = input.keyboard.heldCodes().includes(code);
    if (on && !held) input.keyboard.keyDown(code);
    else if (!on && held) input.keyboard.keyUp(code);
  };
  return (car: { slipAngle: number; sliding: number }, steer: number, throttle: number, handbrake = false, brake = 0) => {
    if (device === 'pad') {
      pad.axes[0] = clamp(steer, -1, 1);
      pad.buttons[7].value = throttle;
      pad.buttons[6].value = brake;
      pad.buttons[0] = { pressed: handbrake, touched: false, value: handbrake ? 1 : 0 };
    } else {
      key('KeyA', steer < -0.35);
      key('KeyD', steer > 0.35);
      key('KeyW', throttle > 0.4);
      key('KeyS', brake > 0.4);
      key('Space', handbrake);
    }
    input.keyboard.slide = Math.sign(car.slipAngle) * car.sliding;
    input.update(DT);
    return { ...input.drive };
  };
}

describe('甩尾與反打', () => {
  const recover = async (device: Device, options: Partial<VehicleOptions>, id = 'tsumuji-r') => {
    const { car, step } = await skidpad(id);
    Object.assign(car.options, options);
    const drive = hands(device);
    while (car.speed < 70 / 3.6) step({ throttle: 1 });
    let max = 0;
    let caught = 0;
    for (let t = 0; t < 4; t += DT) {
      step(t < 0.7 ? drive(car, 1, 0, true) : drive(car, caught ? 0 : -1, 0));
      max = Math.max(max, Math.abs(car.slipAngle) * DEG);
      if (!caught && t > 0.8 && Math.abs(car.slipAngle) * DEG < 8) caught = t - 0.7;
    }
    return { max, caught, end: Math.abs(car.slipAngle) * DEG };
  };

  it('擬真模式全部關閉時，手煞車甩出 35 度以上仍能靠反打救回來', async () => {
    for (const device of ['keyboard', 'pad'] as const) {
      const r = await recover(device, { esc: 'off', counter: 'off' });
      expect(r.max, device).toBeGreaterThan(30);
      expect(r.max, device).toBeLessThan(60);
      expect(r.caught, device).toBeGreaterThan(0);
      expect(r.caught, device).toBeLessThan(1.2);
      expect(r.end, device).toBeLessThan(3);
    }
  });

  it('滑動時解除轉向限制，前輪能打到全角度；沒滑動時高速會限制', async () => {
    const { car, step, run } = await skidpad('tsumuji-r');
    Object.assign(car.options, { esc: 'off', counter: 'off' });
    while (car.speed < 90 / 3.6) step({ throttle: 1 });
    run(0.25, { steer: 1 });
    expect(car.steerLimit).toBeLessThan(car.car.steer.max * 0.3);
    run(0.7, { steer: 1, handbrake: true });
    expect(car.sliding).toBe(1);
    expect(car.steerLimit).toBeCloseTo(car.car.steer.max);
    run(0.25, { steer: -1 });
    expect(car.steerAngle).toBeCloseTo(-car.car.steer.max, 1);
  });

  it('甩尾時放開方向盤，前輪會自己轉向行進方向', async () => {
    const { car, step, run } = await skidpad('tsumuji-r');
    Object.assign(car.options, { esc: 'off', counter: 'off' });
    while (car.speed < 70 / 3.6) step({ throttle: 1 });
    run(0.55, { steer: 1, handbrake: true });
    expect(car.steerAngle).toBeGreaterThan(0.2); // 還打在彎內
    run(0.35);
    expect(car.steerAngle * car.slipAngle).toBeGreaterThan(0); // 已轉成反打方向
    expect(Math.abs(car.steerAngle)).toBeGreaterThan(0.2);
  });

  /** 在測試環道的長右彎甩尾一次。cfg 是駕駛的習慣：進彎速度、目標角度、修正力道 */
  const cornerDrift = async (device: Device, cfg: { entry: number; pull: number; want: number; angle: number; yaw: number; line: number }, options: Partial<VehicleOptions>) => {
    const r = await rig(undefined, 'tsumuji-r');
    const { car, road, step } = r;
    Object.assign(car.options, options);
    const drive = hands(device);
    let hint = 50; // 長右彎之前的直線
    const [x, y, z] = road.point(hint, 0);
    car.place(x, y, z, Math.atan2(road.at(hint).fx, road.at(hint).fz));
    let phase: 'in' | 'pull' | 'hold' | 'out' = 'in';
    let timer = 0;
    let sustained = 0;
    let countered = false;
    let peak = 0;
    for (let t = 0; t < 16 && !(phase === 'out' && timer > 2.5); t += DT) {
      hint = road.nearest(car.position.x, car.position.z, hint).index;
      const v = car.velocity.length();
      const angle = -car.slipAngle * DEG; // 右彎甩尾時為正
      timer += DT;
      const look = road.point(hint + Math.round((5 + v * 0.35) / 2), 0);
      const course = Math.atan2(car.velocity.x, car.velocity.z);
      const toward = Math.atan2(look[0] - car.position.x, look[2] - car.position.z);
      const err = v < 1 ? 0 : Math.atan2(Math.sin(course - toward), Math.cos(course - toward)); // 要往右為正
      let input;
      if (phase === 'in') {
        input = drive(car, err * 5, v < cfg.entry ? 1 : 0);
        if (hint >= cfg.pull) [phase, timer] = ['pull', 0];
      } else if (phase === 'pull') {
        input = drive(car, 1, 0, true);
        if (angle > 12) [phase, timer] = ['hold', 0];
      } else if (phase === 'hold') {
        const steer = (cfg.want - angle) * cfg.angle + (v * road.at(hint + 2).k + err * cfg.line - car.yawRate) * cfg.yaw;
        input = drive(car, steer, angle < cfg.want + 10 && v < cfg.entry ? 1 : 0);
        if (angle > 10) sustained += DT;
        if (angle > 10 && car.steerAngle < -0.05) countered = true;
        if (sustained > 1.8 || timer > 4) [phase, timer] = ['out', 0];
      } else input = drive(car, angle > 6 ? -angle * 0.05 : err * 4, 0.2);
      step(input);
      peak = Math.max(peak, Math.abs(angle));
    }
    return { phase, sustained, countered, peak, hits: r.hits(), end: Math.abs(car.slipAngle) * DEG };
  };

  it('Tsumuji R 測試彎道：手煞車甩出 → 反打 → 油門維持 → 回正出彎，鍵盤與搖桿都做得到', async () => {
    const habit = { entry: 24, pull: 106, want: 22, angle: 0.03, yaw: 0.8, line: 2 };
    for (const device of ['keyboard', 'pad'] as const)
      for (const counter of ['off', 'low'] as const) {
        const r = await cornerDrift(device, habit, { esc: 'off', counter });
        const name = `${device} 反打輔助 ${counter}`;
        expect(r.phase, name).toBe('out');
        expect(r.countered, name).toBe(true);
        expect(r.sustained, name).toBeGreaterThan(1.8);
        expect(r.peak, name).toBeLessThan(60);
        expect(r.hits, name).toBe(0);
        expect(r.end, name).toBeLessThan(5);
      }
  });
});
