import { describe, expect, it } from 'vitest';
import { mergeSettings } from '../src/core/Settings';
import { defaultInputSettings } from '../src/input/bindings';
import { InputManager } from '../src/input/InputManager';
import { Calibration, HAT, isWheel, pedalValue, wheelKey, wheelTurn } from '../src/input/WheelSource';
import { skidpad } from './helpers';

const G29 = 'G29 Driving Force Racing Wheel (Vendor: 046d Product: c24f)';
const fake = (id = G29, axes = 10) => ({
  id, index: 1, connected: true, mapping: '', axes: Array.from({ length: axes }, (_, i): number => (i === 9 ? 1.28 : 0)),
  buttons: Array.from({ length: 25 }, () => ({ pressed: false, touched: false, value: 0 })),
});
function setup(pad = fake()) {
  const settings = defaultInputSettings();
  const input = new InputManager(settings, () => [null, pad as unknown as Gamepad]);
  input.update(1 / 60);
  return { settings, input, pad, tick: () => input.update(1 / 60) };
}

describe('方向盤', () => {
  it('認得出常見的方向盤，不會把手把當成方向盤', () => {
    for (const id of [G29, 'Logitech G920 Driving Force Racing Wheel for Xbox One (Vendor: 046d Product: c262)', '046d-c24f-G29 Driving Force Racing Wheel', 'Thrustmaster T300RS Racing wheel (Vendor: 044f Product: b66e)', 'FANATEC CSL DD (Vendor: 0eb7 Product: 0020)', 'MOZA R5 Base (Vendor: 346e Product: 0004)', 'PXN V9 (Vendor: 11ff Product: 0511)'])
      expect(isWheel(id), id).toBe(true);
    for (const id of ['Xbox 360 Controller (XInput STANDARD GAMEPAD)', 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', 'Logitech Dual Action (STANDARD GAMEPAD Vendor: 046d Product: c216)', 'T.16000M (Vendor: 044f Product: b10a)'])
      expect(isWheel(id), id).toBe(false);
  });

  it('Chrome 與 Firefox 的名稱指向同一份設定', () => {
    expect(wheelKey(G29)).toBe('046d-c24f');
    expect(wheelKey('46d-c24f-G29 Driving Force Racing Wheel')).toBe('046d-c24f');
  });

  it('還沒踩過的踏板回報 0 時，不可當成踩一半', () => {
    const { input, pad, tick } = setup();
    tick();
    expect(input.drive.throttle).toBe(0);
    pad.axes[2] = 0.9;
    tick();
    expect(input.drive.throttle).toBeLessThan(0.06);
    pad.axes[2] = -1;
    tick();
    expect(input.drive.throttle).toBe(1);
    expect(input.drive.brake).toBe(0);
    expect(input.device).toBe('wheel');
  });

  it('轉的角度直接對應前輪：900 度的方向盤，540 度打到底', () => {
    const { input, pad, tick } = setup();
    pad.axes[0] = 0.3; // 右轉 135 度，540 度的一半是 270
    tick();
    expect(input.drive.direct).toBe(true);
    expect(input.drive.steer).toBeCloseTo(0.5, 5);
    pad.axes[0] = -0.8;
    tick();
    expect(input.drive.steer).toBe(-1);
  });

  it('改用鍵盤轉向時，不再直接對應', () => {
    const { input, pad, tick } = setup();
    pad.axes[0] = 0.1;
    tick();
    input.keyboard.keyDown('KeyD');
    for (let i = 0; i < 10; i++) tick();
    expect(input.drive.direct).toBe(false);
    expect(input.drive.steer).toBeGreaterThan(0.2);
    input.keyboard.keyUp('KeyD');
    for (let i = 0; i < 60; i++) tick();
    expect(input.drive.direct).toBe(false);
    expect(input.drive.steer).toBe(0);
  });

  it('撥片換檔、十字鍵操作選單與音量', () => {
    const { input, pad, tick } = setup();
    pad.buttons[4] = { pressed: true, touched: true, value: 1 };
    tick();
    expect(input.wasPressed('shiftUp')).toBe(true);
    tick();
    expect(input.wasPressed('shiftUp')).toBe(false);
    pad.axes[9] = -1; // 上
    tick();
    expect(input.menu.y).toBe(-1);
    expect(input.wasPressed('volumeUp')).toBe(true);
    pad.axes[9] = 1 / 7; // 下
    tick();
    expect(input.menu.y).toBe(1);
    expect(input.wasPressed('volumeDown')).toBe(true);
  });

  it('H 檔把：排進檔位與退回空檔各通知一次', () => {
    const { input, pad, tick } = setup();
    const p = input.wheel.edit()!;
    p.gears = [18, 12, 13];
    const press = (b: number, on: boolean) => (pad.buttons[b] = { pressed: on, touched: on, value: +on });
    press(13, true);
    tick();
    expect(input.wheel.slot).toBe(2);
    tick();
    expect(input.wheel.slot).toBeNull();
    press(13, false);
    tick();
    expect(input.wheel.slot).toBe(0);
    press(18, true);
    tick();
    expect(input.wheel.slot).toBe(-1);
  });

  it('校正精靈：陌生的裝置依步驟做完就能用', () => {
    const run = new Calibration(null);
    const axes = [0, 1, 1, 0, 0, -1];
    const hold = (n = 40, pressed: number[] = [], skip = false) => {
      for (let i = 0; i < n; i++) run.update(axes, i ? [] : pressed, skip && !i, 1 / 60);
    };
    hold(1, [], true);
    axes[0] = -0.6;
    hold();
    expect(run.now.id).toBe('right');
    axes[0] = 0.6;
    hold();
    axes[0] = 0;
    axes[5] = 1; // 油門：放開是 -1
    hold();
    expect(run.now.id).toBe('brake');
    hold(60); // 還踩著油門，不可當成煞車
    expect(run.now.id).toBe('brake');
    axes[5] = -1;
    axes[1] = -1;
    hold();
    axes[1] = 1;
    hold(1, [], true); // 沒有離合器
    hold(1, [1]);
    hold(1, [0]);
    expect(run.done).toBe(true);
    const r = run.result;
    expect(r.steer).toEqual({ axis: 0, left: -1, center: 0, right: 1 });
    expect(r.throttle).toEqual({ axis: 5, rest: -1, full: 1 });
    expect(r.brake).toEqual({ axis: 1, rest: 1, full: -1 });
    expect(r.clutch).toBeNull();
    expect([r.buttons.shiftUp, r.buttons.shiftDown]).toEqual([1, 0]);
    expect(pedalValue(r.throttle, 0)).toBeCloseTo(0.5, 1);
  });

  it('只轉四分之一圈校正時，角度仍然正確', () => {
    // 右轉時軸往負的方向也沒問題
    expect(wheelTurn({ axis: 0, left: 1, center: 0, right: -1 }, -0.5)).toBe(0.5);
    expect(wheelTurn({ axis: 0, left: -1, center: 0.02, right: 1 }, 0.02)).toBeCloseTo(0);
  });

  it('設定存檔後讀得回來，壞掉的資料會被忽略', () => {
    const { settings, input } = setup();
    input.wheel.edit()!.buttons.lights = HAT + 1;
    settings.wheel.lock = 360;
    const back = mergeSettings(JSON.parse(JSON.stringify({ input: settings }))).input.wheel;
    expect(back.lock).toBe(360);
    expect(back.profiles['046d-c24f']).toEqual(settings.wheel.profiles['046d-c24f']);
    expect(mergeSettings({ input: { wheel: { range: 7, profiles: { x: { steer: 3 }, y: null } } } } as never).input.wheel).toEqual({ range: 900, lock: 540, profiles: {} });
  });

  it('高速時前輪轉角等於手上的角度，不受搖桿的速度限制', async () => {
    const { car, run } = await skidpad();
    run(8, { throttle: 1 });
    expect(car.speed).toBeGreaterThan(20);
    run(0.1, { throttle: 0.5, steer: 0.3, direct: true });
    expect(car.steerAngle).toBeCloseTo(0.3 * car.car.steer.max, 3);
  });
});
