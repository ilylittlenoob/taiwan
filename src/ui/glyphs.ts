import { builtin, HAT, wheelKey } from '../input/WheelSource';
import type { DeviceKind, InputSettings, KeyAction, PadAction } from '../input/bindings';

const pill = (l: string) => `<span class="pad pill">${l}</span>`;
const face = (cls: string, l: string) => `<span class="pad face ${cls}">${l}</span>`;

const XBOX = [face('x-a', 'A'), face('x-b', 'B'), face('x-x', 'X'), face('x-y', 'Y'), 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'L3', 'R3', '十字↑', '十字↓', '十字←', '十字→', 'Xbox'];
const PS = [face('ps-x', '✕'), face('ps-o', '○'), face('ps-s', '□'), face('ps-t', '△'), 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', '十字↑', '十字↓', '十字←', '十字→', 'PS'];

/** 搖桿按鈕編號 → 該品牌的圖示 */
export function padGlyph(device: DeviceKind, button: number): string {
  if (button < 0) return '未設定';
  if (device === 'wheel') return pill(button >= HAT ? '十字' + '↑↓←→'[button - HAT] : `鈕 ${button + 1}`);
  const l = (device === 'ps' ? PS : XBOX)[button] ?? `鈕 ${button}`;
  return l.startsWith('<') ? l : pill(l);
}

const NAMES: Record<string, string> = {
  Equal: '=', Minus: '-', BracketLeft: '[', BracketRight: ']',
  Space: '空白鍵', Escape: 'Esc', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', Backspace: '←Back',
  ShiftLeft: '左 Shift', ShiftRight: '右 Shift', ControlLeft: '左 Ctrl', ControlRight: '右 Ctrl', AltLeft: '左 Alt', AltRight: '右 Alt',
};
export const keyGlyph = (code: string) => `<kbd>${NAMES[code] ?? code.replace(/^(Key|Digit)/, '').replace(/^Numpad/, '數字鍵 ')}</kbd>`;

/** 依目前綁定產生某動作的提示 */
/** 目前使用的方向盤（id），提示要顯示它的按鈕 */
let wheelId = '';
export const setWheel = (id: string): void => void (wheelId = id);

export function glyph(device: DeviceKind, action: KeyAction & PadAction, s: InputSettings): string {
  if (device === 'wheel') return action === 'throttle' || action === 'brake' || action === 'clutch' ? pill('踏板') : padGlyph(device, (s.wheel.profiles[wheelKey(wheelId)] ?? builtin(wheelId))?.buttons[action] ?? -1);
  if (device !== 'keyboard' && action === 'reset' && s.pad.reset < 0) action = 'unit';
  return device === 'keyboard' ? keyGlyph(s.keys[action][0]) : padGlyph(device, s.pad[action]);
}

/** 上下車的按鍵；搖桿沒有指定時是長按視角鍵 */
export function exitGlyph(device: DeviceKind, s: InputSettings): string {
  if (device === 'xbox' || device === 'ps') return s.pad.exit < 0 ? `長按${padGlyph(device, s.pad.camera)}` : padGlyph(device, s.pad.exit);
  return glyph(device, 'exit', s);
}

/** 下車走動時的提示 */
export function footPromptsHtml(device: DeviceKind, s: InputSettings, near: boolean): string {
  if (device === 'touch') return '';
  const kb = device === 'keyboard';
  const wheel = device === 'wheel';
  const rows: [string, string][] = [
    [kb ? [s.keys.throttle, s.keys.steerLeft, s.keys.brake, s.keys.steerRight].map((k) => keyGlyph(k[0])).join('') : wheel ? pill('踏板') + pill('方向盤') : face('stick', 'L'), '走動'],
    [kb ? keyGlyph('ShiftLeft') : wheel ? pill('油門踩到底') : glyph(device, 'handbrake', s), '跑'],
    [kb ? pill('滑鼠右鍵拖曳') : face('stick', 'R'), '轉視角'],
    [glyph(device, 'camera', s), '遠近'],
    [near ? exitGlyph(device, s) : glyph(device, 'reset', s), near ? '上車' : '直接回車上'],
    [glyph(device, 'pause', s), '暫停'],
  ];
  return rows.filter(([g]) => !g.endsWith('未設定')).map(([g, label]) => `<li>${g}<span>${label}</span></li>`).join('');
}

export function promptsHtml(device: DeviceKind, s: InputSettings, manual: boolean, awd = false): string {
  if (device === 'touch') return ''; // 按鈕就在畫面上
  const steer = device === 'keyboard' ? keyGlyph(s.keys.steerLeft[0]) + keyGlyph(s.keys.steerRight[0]) : face('stick', 'L');
  const wheel = device === 'wheel';
  const rows: [string, string][] = [
    [wheel ? pill('方向盤') : steer, '轉向'],
    [glyph(device, 'throttle', s), '油門'],
    [glyph(device, 'brake', s), manual ? '煞車' : '煞車／倒車'],
    [glyph(device, 'handbrake', s), '手煞車'],
    ...(manual ? ([[glyph(device, 'shiftDown', s) + glyph(device, 'shiftUp', s), '降／升檔']] as [string, string][]) : []),
    ...(awd ? ([[glyph(device, 'diff', s), '差速器模式']] as [string, string][]) : []),
    [glyph(device, 'unit', s), '車機'],
    [glyph(device, 'lights', s), '車燈'],
    [glyph(device, 'camera', s), '視角'],
    [exitGlyph(device, s), '下車'],
    [glyph(device, 'pilot', s), '自動駕駛'],
    [glyph(device, 'cruise', s), '定速跟車'],
    ...(device === 'keyboard' || wheel ? [] : ([[face('stick', 'R'), '轉視角']] as [string, string][])),
    [glyph(device, 'reset', s), device !== 'keyboard' && !wheel && s.pad.reset < 0 ? '長按：回到路上' : '回到路上'],
    [glyph(device, 'pause', s), '暫停'],
  ];
  return rows.filter(([g]) => !g.endsWith('未設定')).map(([g, label]) => `<li>${g}<span>${label}</span></li>`).join('');
}

export function menuPromptsHtml(device: DeviceKind, canBack: boolean): string {
  if (device === 'touch') return canBack ? '<span class="menu-back" role="button">‹ 返回</span>' : '';
  const kb = device === 'keyboard' || device === 'wheel';
  const rows: [string, string][] = [
    [kb ? keyGlyph('ArrowUp') + keyGlyph('ArrowDown') : pill('十字鍵'), '選擇'],
    [kb ? keyGlyph('ArrowLeft') + keyGlyph('ArrowRight') : pill('← →'), '調整'],
    [kb ? keyGlyph('Enter') : padGlyph(device, 0), '確認'],
    ...(canBack ? ([[kb ? keyGlyph('Escape') : padGlyph(device, 1), '返回']] as [string, string][]) : []),
  ];
  return rows.map(([g, l]) => `<span class="${l === '返回' ? 'menu-back' : ''}">${g}${l}</span>`).join('');
}
