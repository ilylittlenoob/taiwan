import type { Gps, UnitFrame } from './headunit/frame';
import { metres } from './headunit/frame';
import { drawMap, NIGHT } from './headunit/screen';
import { TURN_ICON } from './nav';

const [W, H] = [250, 190];

/** 駕駛畫面左下角的導航小地圖：車頭朝上，上方是下一個轉彎。 */
export class NavMap {
  private readonly el = document.createElement('figure');
  private readonly banner = document.createElement('figcaption');
  private readonly goal = document.createElement('p');
  private readonly canvas = document.createElement('canvas');
  private wait = 0;
  private shown = '';

  constructor(root: HTMLElement) {
    this.el.className = 'navmap';
    this.el.hidden = true;
    this.banner.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg><strong></strong><span></span>';
    [this.canvas.width, this.canvas.height] = [W, H].map((v) => v * Math.max(2, Math.ceil(devicePixelRatio)));
    this.el.append(this.banner, this.canvas, this.goal);
    root.prepend(this.el);
  }

  update(dt: number, visible: boolean, f: UnitFrame, gps: Gps): void {
    this.el.hidden = !visible;
    this.wait -= dt;
    if (!visible || this.wait > 0) return;
    this.wait = 1 / 15;
    // 開得越快看得越遠
    const v = Math.abs(f.sim.speed);
    drawMap(this.canvas.getContext('2d')!, W * 2, H * 2, f, gps, NIGHT, (f.streets ? 1.5 : 0.7) / (1 + v / 22));
    const g = f.guide;
    this.banner.hidden = this.goal.hidden = !g;
    if (!g) return;
    const text = [g.kind, metres(g.distance), g.text, `${metres(g.remain)}　${g.minutes} 分鐘　${g.goal}`];
    const key = text.join('|');
    if (key === this.shown) return;
    this.shown = key;
    this.banner.querySelector('path')!.setAttribute('d', TURN_ICON[g.kind]);
    this.banner.querySelector('strong')!.textContent = text[1];
    this.banner.querySelector('span')!.textContent = text[2];
    this.goal.textContent = text[3];
    this.banner.classList.toggle('soon', g.kind !== 'straight' && g.distance < 120);
  }
}
