import type { RoadPath } from '../levels/RoadPath';

const SIZE = 190;
const PAD = 14;

/** 除錯用小地圖：整條路、車子位置、海拔與里程。北方朝上。 */
export class MiniMap {
  private readonly el = document.createElement('figure');
  private readonly canvas = document.createElement('canvas');
  private readonly caption = document.createElement('figcaption');
  private readonly base = document.createElement('canvas');
  private map = { x: 0, z: 0, k: 1 };

  constructor(root: HTMLElement) {
    this.el.className = 'minimap';
    this.el.hidden = true;
    for (const c of [this.canvas, this.base]) c.width = c.height = SIZE * 2;
    this.el.append(this.canvas, this.caption);
    root.append(this.el);
  }

  set visible(v: boolean) {
    this.el.hidden = !v;
  }

  setRoad(road: RoadPath): void {
    let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of road.samples) {
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.z);
      z1 = Math.max(z1, p.z);
    }
    const k = (SIZE - PAD * 2) / Math.max(x1 - x0, z1 - z0);
    this.map = { k, x: SIZE / 2 - ((x0 + x1) / 2) * k, z: SIZE / 2 - ((z0 + z1) / 2) * k };
    const g = this.base.getContext('2d')!;
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.clearRect(0, 0, SIZE, SIZE);
    g.lineJoin = 'round';
    for (const [w, c] of [[5, '#0b1113'], [2.4, '#e9ece7']] as const) {
      g.beginPath();
      road.samples.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, ...this.at(p.x, p.z)));
      if (road.closed) g.closePath();
      g.lineWidth = w;
      g.strokeStyle = c;
      g.stroke();
    }
  }

  update(x: number, z: number, yaw: number, text: string): void {
    if (this.el.hidden) return;
    const g = this.canvas.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, SIZE * 2, SIZE * 2);
    g.drawImage(this.base, 0, 0);
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.translate(...this.at(x, z));
    g.rotate(Math.PI - yaw); // 圖上 z 向下，車頭朝 +Z 時指向下方
    g.beginPath();
    g.moveTo(0, -8);
    g.lineTo(5.5, 6);
    g.lineTo(0, 3);
    g.lineTo(-5.5, 6);
    g.closePath();
    g.fillStyle = '#ffb52e';
    g.strokeStyle = '#0b1113';
    g.stroke();
    g.fill();
    this.caption.textContent = text;
  }

  private at(x: number, z: number): [number, number] {
    return [x * this.map.k + this.map.x, z * this.map.k + this.map.z];
  }
}
