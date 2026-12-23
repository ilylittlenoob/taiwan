import { clamp } from '../core/math';
import type { PhotoLook } from '../core/Renderer';
import type { Grade } from '../env/presets';
import type { MenuItem, MenuPage } from './Menu';

export interface PhotoState extends PhotoLook {
  fov: number;
  filter: number;
  /** 輸出圖片的寬度 */
  width: number;
}

/** 濾鏡；null 為關卡原本的色調 */
const FILTERS: { name: string; grade: Grade | null }[] = [
  { name: '原色', grade: null },
  { name: '底片', grade: { shadows: [1.02, 1.0, 1.06], highlights: [1.05, 1.0, 0.9], saturation: 0.86, contrast: 0.96 } },
  { name: '暖陽', grade: { shadows: [1.04, 0.98, 0.94], highlights: [1.1, 1.0, 0.84], saturation: 1.12, contrast: 1.05 } },
  { name: '冷冽', grade: { shadows: [0.88, 0.98, 1.14], highlights: [0.96, 1.0, 1.06], saturation: 0.9, contrast: 1.08 } },
  { name: '鮮豔', grade: { shadows: [1, 1, 1], highlights: [1, 1, 1], saturation: 1.35, contrast: 1.12 } },
  { name: '黑白', grade: { shadows: [1, 1, 1], highlights: [1, 1, 1], saturation: 0, contrast: 1.18 } },
];
const WIDTHS = [1920, 2560, 3840, 5760];

export const newPhoto = (focus: number): PhotoState => ({ exposure: 0, focus, aperture: 0, grade: null, vignette: 0.3, fov: 50, filter: 0, width: 3840 });

export interface PhotoActions {
  shoot(): void;
  hide(): void;
  leave(): void;
}

export function photoPage(p: PhotoState, a: PhotoActions): MenuPage {
  const slider = (label: string, get: () => number, set: (v: number) => void, step: number, lo: number, hi: number, show: (v: number) => string, hint?: string): MenuItem => ({
    label, hint, value: () => show(get()), change: (d) => set(clamp(Math.round((get() + d * step) * 100) / 100, lo, hi)),
  });
  return {
    title: '照片模式',
    compact: true,
    body: '<p>移動：WASD／左類比　升降：Q E／扳機<br>轉動：滑鼠拖曳／右類比　加速：Shift<br>觸控：在畫面上滑動轉動鏡頭</p>',
    leave: a.leave,
    items: [
      { label: '拍照', hint: '存成 PNG 圖檔，不含介面', confirm: a.shoot },
      { label: '圖片寬度', value: () => `${p.width} px`, change: (d) => { p.width = WIDTHS[(WIDTHS.indexOf(p.width) + d + WIDTHS.length) % WIDTHS.length]; } },
      slider('視角', () => p.fov, (v) => (p.fov = v), 2, 12, 100, (v) => `${v}°`, '越小越像望遠鏡頭'),
      slider('景深', () => p.aperture, (v) => (p.aperture = v), 0.5, 0, 6, (v) => (v ? v.toFixed(1) : '關'), '越大，焦點以外越模糊'),
      { label: '對焦距離', hint: '搭配景深使用', value: () => `${p.focus.toFixed(1)} m`, change: (d) => { p.focus = clamp(p.focus * (d > 0 ? 1.12 : 1 / 1.12), 0.6, 800); } },
      slider('曝光', () => p.exposure, (v) => (p.exposure = v), 0.25, -4, 4, (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV`),
      { label: '濾鏡', value: () => FILTERS[p.filter].name, change: (d) => { p.filter = (p.filter + d + FILTERS.length) % FILTERS.length; p.grade = FILTERS[p.filter].grade; } },
      slider('暗角', () => p.vignette, (v) => (p.vignette = v), 0.1, 0, 1, (v) => v.toFixed(1)),
      { label: '隱藏介面', hint: '按任意鍵、滑鼠右鍵，或用手指碰一下畫面恢復', confirm: a.hide },
    ],
  };
}
