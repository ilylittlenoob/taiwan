import { describe, expect, it, vi } from 'vitest';
import { bindKey, bindPad, defaultInputSettings } from '../src/input/bindings';
import { applyDeadzone, padKind, steerCurve } from '../src/input/GamepadSource';
import { mergeSettings } from '../src/core/Settings';
import { InputManager } from '../src/input/InputManager';

const fakePad = (id = 'Xbox 360 Controller (STANDARD GAMEPAD)') => ({
  id,
  index: 0,
  connected: true,
  mapping: 'standard',
  axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  vibrationActuator: undefined as unknown,
});

function setup(pad: ReturnType<typeof fakePad> | null = null) {
  const pads = [pad as unknown as Gamepad | null];
  const input = new InputManager(defaultInputSettings(), () => pads);
  const win = new EventTarget() as unknown as Window;
  input.attach(win);
  return { input, pads, win };
}
const DT = 1 / 60;

describe('搖桿', () => {
  it('死區內為 0，邊緣連續，打到底為 ±1', () => {
    expect(applyDeadzone(0.11, 0.12)).toBe(0);
    expect(applyDeadzone(0.13, 0.12)).toBeLessThan(0.02);
    expect(applyDeadzone(-1, 0.12)).toBe(-1);
  });

  it('轉向曲線讓小角度變細膩，且不影響最大值', () => {
    expect(steerCurve(0.3, 1)).toBeLessThan(0.22);
    expect(steerCurve(-1, 1)).toBe(-1);
    expect(steerCurve(0.3, 1.5)).toBeGreaterThan(steerCurve(0.3, 0.5));
  });

  it('扳機剛壓下（pressed 已是 true）仍是類比值', () => {
    const pad = fakePad();
    const { input } = setup(pad);
    pad.buttons[7] = { pressed: true, touched: true, value: 0.5 };
    input.update(DT);
    expect(input.drive.throttle).toBeGreaterThan(0.4);
    expect(input.drive.throttle).toBeLessThan(0.55);
  });

  it('按住只觸發一次', () => {
    const pad = fakePad();
    const { input } = setup(pad);
    input.update(DT);
    pad.buttons[3] = { pressed: true, touched: true, value: 1 };
    input.update(DT);
    expect(input.wasPressed('camera')).toBe(true);
    input.update(DT);
    expect(input.wasPressed('camera')).toBe(false);
  });

  it('辨識 PS 與 Xbox', () => {
    expect(padKind('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)')).toBe('ps');
    expect(padKind('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e)')).toBe('xbox');
  });

  it('拔除後輸入歸零，並通知正在使用的手把已斷線', () => {
    const pad = fakePad();
    const { input, pads, win } = setup(pad);
    pad.buttons[7] = { pressed: true, touched: true, value: 1 };
    input.update(DT);
    expect(input.drive.throttle).toBe(1);
    const gone = vi.fn();
    input.gamepad.onDisconnect = gone;
    pads[0] = null;
    win.dispatchEvent(Object.assign(new Event('gamepaddisconnected'), { gamepad: pad }));
    input.update(DT);
    expect(input.drive.throttle).toBe(0);
    expect(gone).toHaveBeenCalledWith(pad, true);
    expect(input.device).toBe('keyboard');
  });

  it('震動：不支援時不出錯，關閉時不呼叫，失敗時吞掉', () => {
    const pad = fakePad();
    const { input } = setup(pad);
    input.update(DT);
    expect(() => input.haptics.rumble(1, 1, 100)).not.toThrow();
    const playEffect = vi.fn(() => Promise.reject(new Error('x')));
    pad.vibrationActuator = { playEffect };
    input.settings.vibration = false;
    input.haptics.rumble(1, 1, 100);
    expect(playEffect).not.toHaveBeenCalled();
    input.settings.vibration = true;
    input.haptics.rumble(1, 1, 100);
    expect(playEffect).toHaveBeenCalledOnce();
  });
});

describe('鍵盤與裝置切換', () => {
  it('按住漸增到 1，放開歸零', () => {
    const { input } = setup();
    input.keyboard.keyDown('KeyW');
    input.keyboard.keyDown('ArrowLeft');
    input.update(DT);
    expect(input.drive.throttle).toBeGreaterThan(0);
    expect(input.drive.throttle).toBeLessThan(0.2);
    for (let i = 0; i < 60; i++) input.update(DT);
    expect(input.drive.throttle).toBe(1);
    expect(input.drive.steer).toBe(-1);
    input.keyboard.releaseAll();
    for (let i = 0; i < 60; i++) input.update(DT);
    expect(input.drive.steer).toBe(0);
  });

  it('比一幀還短的點按不會漏掉', () => {
    const { input } = setup();
    input.keyboard.keyDown('KeyC');
    input.keyboard.keyUp('KeyC');
    input.update(DT);
    expect(input.wasPressed('camera')).toBe(true);
  });

  it('提示裝置跟著最後使用的裝置切換，靜止的手把不搶', () => {
    const pad = fakePad('DualSense Wireless Controller');
    const { input } = setup(pad);
    input.keyboard.keyDown('KeyW');
    input.update(DT);
    expect(input.device).toBe('keyboard');
    input.keyboard.keyUp('KeyW');
    pad.axes[0] = 0.8;
    input.update(DT);
    expect(input.device).toBe('ps');
    pad.axes[0] = 0.05;
    input.update(DT);
    expect(input.device).toBe('ps');
  });
});

describe('選單與重新綁定', () => {
  const press = (pad: ReturnType<typeof fakePad>, i: number, on = true) =>
    (pad.buttons[i] = { pressed: on, touched: on, value: on ? 1 : 0 });

  it('十字鍵移動一格，按住一段時間後連續移動', () => {
    const pad = fakePad();
    const { input } = setup(pad);
    input.update(DT);
    press(pad, 13);
    let moves = 0;
    for (let i = 0; i < 60; i++) {
      input.update(DT);
      moves += input.menu.y;
      if (i === 10) expect(moves).toBe(1);
    }
    expect(moves).toBeGreaterThan(4);
  });

  it('A 確認、B 返回；離開選單後要放開 A 才會有手煞車', () => {
    const pad = fakePad();
    const { input } = setup(pad);
    input.update(DT);
    press(pad, 0);
    input.update(DT);
    expect(input.menu.confirm).toBe(true);
    input.leaveMenu();
    input.update(DT);
    expect(input.drive.handbrake).toBe(false);
    press(pad, 0, false);
    input.update(DT);
    press(pad, 0);
    input.update(DT);
    expect(input.drive.handbrake).toBe(true);
    press(pad, 1);
    input.update(DT);
    expect(input.menu.back).toBe(true);
  });

  it('擷取按鍵時不會同時操作選單，Esc 可取消', () => {
    const pad = fakePad();
    const { input } = setup(pad);
    input.update(DT);
    const got = vi.fn();
    input.capture('pad', got);
    press(pad, 1);
    input.update(DT);
    expect(input.menu.back).toBe(false);
    expect(got).toHaveBeenCalledWith({ device: 'pad', button: 1 });
    const cancelled = vi.fn();
    input.capture('pad', cancelled);
    input.keyboard.keyDown('Escape');
    input.update(DT);
    expect(cancelled).toHaveBeenCalledWith(null);
    expect(input.wasPressed('pause')).toBe(false);
  });

  it('綁定衝突時對調，不會有動作失去按鍵', () => {
    const s = defaultInputSettings();
    bindPad(s.pad, 'handbrake', 5);
    expect([s.pad.handbrake, s.pad.shiftUp]).toEqual([5, 0]);
    bindKey(s.keys, 'handbrake', 'KeyE');
    expect(s.keys.handbrake).toEqual(['KeyE']);
    expect(s.keys.shiftUp).toEqual(['Space']);
    bindKey(s.keys, 'camera', 'KeyW');
    expect(s.keys.throttle).toEqual(['ArrowUp']);
  });

  it('壞掉的存檔欄位會被忽略', () => {
    const s = mergeSettings({ volume: 999, quality: 'x', lsd: false, input: { deadzone: 'a', pad: { pause: -3, camera: 2 }, keys: { pause: [] } } });
    expect(s.volume).toBe(70);
    expect(s.quality).toBe('high');
    expect(s.lsd).toBe(false);
    expect(s.input.deadzone).toBe(0.12);
    expect([s.input.pad.pause, s.input.pad.camera]).toEqual([9, 2]);
    expect(s.input.keys.pause).toEqual(['Escape', 'KeyP']);
    expect(mergeSettings({ car: 'no-such-car', paints: { kaze86: 'nope', raijin80: 'white' } })).toMatchObject({ car: 'kaze86', paints: { raijin80: 'white' } });
  });
});
