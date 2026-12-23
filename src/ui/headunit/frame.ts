import type { StreetPaths } from '../../city/navMap';
import type { Guidance } from '../nav';
import type { RoadPath } from '../../levels/RoadPath';
import type { CarSpec } from '../../vehicle/cars';
import type { CarStatus } from '../../vehicle/CarStatus';
import type { VehicleSim } from '../../vehicle/VehicleSim';

/** 每幀交給車機的車輛與環境狀態 */
export interface UnitFrame {
  /** 遊戲時刻，24 小時制 */
  hour: number;
  /** 0 白天～1 夜晚 */
  night: number;
  tunnel: number;
  altitude: number | null;
  /** 例如「台14甲 29.3K」 */
  place: string;
  level: string;
  road: RoadPath;
  index: number;
  x: number;
  z: number;
  yaw: number;
  /** 城市：路線以外的街道也畫出來 */
  streets?: StreetPaths;
  /** 沿途地點與里程（公尺） */
  stops: { name: string; s: number }[];
  /** 導航指引；沒有在導航時為 null */
  guide: Guidance | null;
  /** 目的地的位置，在地圖上畫圖釘 */
  goal: [number, number] | null;
  spec: CarSpec;
  sim: VehicleSim;
  status: CarStatus;
  windowOpen: boolean;
}

export const clock = (hour: number) => {
  const m = Math.floor((((hour % 24) + 24) % 24) * 60);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
export const duration = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export interface Fix {
  x: number;
  z: number;
  yaw: number;
  index: number;
  altitude: number | null;
  place: string;
}

/** 出隧道後重新定位需要的秒數 */
const REACQUIRE = 2.5;

/** GPS：進隧道後訊號中斷，畫面停在最後的位置；出隧道幾秒後才重新定位。 */
export class Gps {
  fix: Fix | null = null;
  lost = false;
  /** 出隧道後正在重新搜尋 */
  searching = false;
  private wait = 0;

  update(dt: number, f: Fix & { tunnel: number }): void {
    const covered = f.tunnel > 0.5;
    if (covered) this.wait = REACQUIRE;
    else this.wait = Math.max(0, this.wait - dt);
    this.lost = this.wait > 0;
    this.searching = this.lost && !covered;
    if (!this.lost || !this.fix) this.fix = { x: f.x, z: f.z, yaw: f.yaw, index: f.index, altitude: f.altitude, place: f.place };
  }

  /** 換關卡或重新開始 */
  reset(): void {
    this.fix = null;
    this.wait = 0;
    this.lost = this.searching = false;
  }
}

/** 前方下一個地點與距離（公尺） */
export function nextStop(f: UnitFrame, index: number): { name: string; distance: number } | null {
  const s = f.road.at(index).s;
  const ahead = f.stops.filter((p) => p.s > s + 20).sort((a, b) => a.s - b.s)[0];
  return ahead ? { name: ahead.name, distance: ahead.s - s } : null;
}

export const metres = (d: number) => (d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`);

/** 播放視窗的大小（CSS 像素），比例同中控台螢幕 0.25 × 0.1465 m */
export const DASH_W = 480;
export const DASH_H = Math.round((480 * 0.1465) / 0.25);

/**
 * 把 w×h 的元素貼到畫面上的四邊形（左上、右上、右下、左下，CSS 像素）。
 * 回傳 CSS matrix3d 的 16 個數字，transform-origin 要設在左上角。
 */
export function quadMatrix(w: number, h: number, q: readonly number[]): number[] {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = det ? (dx3 * dy2 - dx2 * dy3) / det : 0;
  const k = det ? (dx1 * dy3 - dx3 * dy1) / det : 0;
  const a = x1 - x0 + g * x1, b = x3 - x0 + k * x3;
  const d = y1 - y0 + g * y1, e = y3 - y0 + k * y3;
  return [a / w, d / w, 0, g / w, b / h, e / h, 0, k / h, 0, 0, 1, 0, x0, y0, 0, 1];
}
