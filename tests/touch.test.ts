import { describe, expect, it, vi } from 'vitest';
import { mergeSettings } from '../src/core/Settings';
import { defaultInputSettings } from '../src/input/bindings';
import { InputManager } from '../src/input/InputManager';
import { isTouchDevice, touchOverride } from '../src/input/TouchSource';

const DT = 1 / 60;
const fakePad = () => ({
  id: 'Xbox 360 Controller', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
});

function phone(pad: ReturnType<typeof fakePad> | null = null, search = '') {
  vi.stubGlobal('navigator', { maxTouchPoints: 5 });
  const input = new InputManager(defaultInputSettings(), () => [pad as unknown as Gamepad | null]);
  const win = Object.assign(new EventTarget(), { location: { search } }) as unknown as Window;
  input.attach(win);
  vi.unstubAllGlobals();
  const run = (n = 1) => { for (let i = 0; i < n; i++) input.update(DT); };
  const tap = () => win.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch', pointerId: 1 }));
  return { input, run, tap };
}

describe('觸控', () => {
  it('觸控點或粗指標任一成立就是觸控裝置', () => {
    const check = (points: number, coarse: boolean) => {
      vi.stubGlobal('navigator', { maxTouchPoints: points });
      vi.stubGlobal('matchMedia', () => ({ matches: coarse }));
      const r = isTouchDevice();
      vi.unstubAllGlobals();
      return r;
    };
    expect([check(5, false), check(0, true), check(0, false)]).toEqual([true, true, false]);
  });

  it('左手轉向、右手油門同時有效', () => {
    const { input, run } = phone();
    input.touch.hold(new Set(['steerLeft', 'throttle']));
    run(60);
    expect(input.drive.throttle).toBe(1);
    expect(input.drive.steer).toBe(-1);
    input.touch.hold(new Set(['steerLeft']));
    run(60);
    expect(input.drive.throttle).toBe(0);
    expect(input.drive.steer).toBe(-1);
  });

  it('比一幀還短的點按不會漏掉，按住只觸發一次', () => {
    const { input, run } = phone();
    input.touch.hold(new Set(['pause']));
    input.touch.hold(new Set());
    run();
    expect(input.wasPressed('pause')).toBe(true);
    run();
    expect(input.wasPressed('pause')).toBe(false);
  });

  it('偵測到搖桿不會隱藏；真的有輸入才淡出，手指碰螢幕立刻回來', () => {
    const pad = fakePad();
    const { input, run, tap } = phone(pad);
    run(30);
    expect(input.touch.visible).toBe(true);
    pad.axes[0] = 0.8;
    run();
    expect(input.touch.visible).toBe(false);
    expect(input.device).toBe('xbox');
    expect(input.drive.steer).toBeGreaterThan(0.5);
    pad.axes[0] = 0;
    run(30);
    expect(input.touch.visible).toBe(false);
    tap();
    run();
    expect(input.touch.visible).toBe(true);
    expect(input.device).toBe('touch');
  });

  it('軸卡在固定值的假搖桿不會打方向盤、捲選單或隱藏按鈕', () => {
    const pad = fakePad();
    pad.axes = [-1, -1, 1, 1];
    pad.buttons[7].value = 1;
    const { input, run } = phone(pad);
    run(120);
    expect(input.touch.visible).toBe(true);
    expect(input.drive.steer).toBe(0);
    expect(input.drive.throttle).toBe(0);
    expect(input.menu.y).toBe(0);
    expect(input.view.x).toBe(0);
    expect(input.device).toBe('touch');
  });

  it('網址參數優先於設定；設定會存檔', () => {
    expect([touchOverride('?touch=1'), touchOverride('?touch=0'), touchOverride('')]).toEqual(['on', 'off', null]);
    expect(phone(null, '?touch=0').input.touch.enabled).toBe(false);
    const { input } = phone(null, '?touch=1');
    input.settings.touch = 'off';
    expect(input.touch.visible).toBe(true);
    expect(mergeSettings({ input: { touch: 'off' } }).input.touch).toBe('off');
    expect(mergeSettings({ input: { touch: '亂寫' } }).input.touch).toBe('auto');
  });
});
