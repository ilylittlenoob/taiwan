import { clamp } from './math';

/** 渲染解析度和畫質等級無關：畫質只決定畫多少東西，清晰度由這裡決定。 */
export const RESOLUTION_MODES = ['native', 'balanced', 'performance'] as const;
export type ResolutionMode = (typeof RESOLUTION_MODES)[number];
export type DeviceKind = 'desktop' | 'phone' | 'tablet';

/** 任何情況都不低於這個像素比：再低文字與標線就會糊 */
export const MIN_RATIO = 1;
/** 動態解析度最多降到這個比例 */
export const DYNAMIC_FLOOR = 0.85;
/** 「效能」比「平衡」少畫的比例；少掉的清晰度由銳化補回一部分 */
const PERFORMANCE = 0.7;

export interface Screen {
  dpr: number;
  kind: DeviceKind;
  /** 螢幕寬度（CSS 像素） */
  width: number;
}

export function readScreen(): Screen {
  const coarse = matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0;
  const short = Math.min(screen.width, screen.height);
  return { dpr: devicePixelRatio || 1, kind: !coarse ? 'desktop' : short >= 600 ? 'tablet' : 'phone', width: Math.max(screen.width, screen.height) };
}

/** 「平衡」的上限：桌機與手機 2.0、平板 1.5；4K 桌機螢幕的像素已經夠密，用 1.5 */
export function ratioCap({ dpr, kind, width }: Screen): number {
  if (kind === 'tablet') return 1.5;
  return kind === 'desktop' && width * dpr >= 3800 ? 1.5 : 2;
}

/** 渲染像素比（實際像素 ÷ CSS 像素） */
export function pixelRatio(mode: ResolutionMode, s: Screen): number {
  const balanced = Math.max(MIN_RATIO, Math.min(s.dpr, ratioCap(s)));
  if (mode === 'native') return Math.max(MIN_RATIO, s.dpr);
  return mode === 'performance' ? Math.max(MIN_RATIO, balanced * PERFORMANCE) : balanced;
}

/** 銳化強度：只在畫得比螢幕少時使用 */
export const sharpness = (ratio: number, dpr: number): number => clamp((dpr / ratio - 1) * 1.4, 0, 0.8);

/** 動態解析度（預設關閉）：連續偏慢就降、明顯有餘裕才升，兩者之間不動以免來回跳。 */
export class ResolutionGovernor {
  ratio: number;
  private avg = 0;
  private wait = 0;
  /** 剛載入時會編譯 shader，前 2 秒不採計 */
  private warmup = 2;
  private readonly floor: number;

  constructor(private readonly base: number, private readonly dynamic: boolean, private readonly targetFps: number) {
    this.ratio = base;
    this.floor = Math.max(MIN_RATIO, base * DYNAMIC_FLOOR);
  }

  /** 回傳解析度是否改變 */
  update(dt: number): boolean {
    if (!this.dynamic || dt <= 0 || dt > 0.25) return false; // 分頁在背景時不採計
    if ((this.warmup -= dt) > 0) return false;
    this.avg = this.avg ? this.avg + (dt - this.avg) * 0.05 : dt;
    this.wait -= dt;
    if (this.wait > 0) return false;
    const budget = 1 / this.targetFps;
    let next = this.ratio;
    if (this.avg > budget * 1.12) next *= clamp(Math.sqrt(budget / this.avg), 0.85, 0.97);
    else if (this.avg < budget * 1.03) next *= 1.03;
    next = clamp(next, this.floor, Math.max(this.floor, this.base));
    if (Math.abs(next - this.ratio) < 0.005) return false;
    this.ratio = next;
    this.wait = 0.8;
    return true;
  }
}
