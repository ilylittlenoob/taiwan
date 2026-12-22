import type { City } from './CityData';

const CELL = 500;

/** 導航地圖用的街道：依 500 m 區塊與大小路分好，畫的時候只取附近的區塊 */
export class StreetPaths {
  private readonly cells = new Map<string, { major: Path2D; minor: Path2D }>();

  constructor(city: City) {
    for (const e of city.edges) {
      const p = e.p;
      const key = `${Math.floor(p[0] / CELL)}_${Math.floor(p[1] / CELL)}`;
      let c = this.cells.get(key);
      if (!c) this.cells.set(key, (c = { major: new Path2D(), minor: new Path2D() }));
      const path = e.cls <= 3 ? c.major : c.minor;
      path.moveTo(p[0], p[1]);
      for (let k = 3; k < p.length; k += 3) path.lineTo(p[k], p[k + 1]);
    }
  }

  draw(g: CanvasRenderingContext2D, x: number, z: number, reach: number, width: number, panel: string, road: string): void {
    const near: { major: Path2D; minor: Path2D }[] = [];
    // 路段可能比區塊長，多取一圈
    const n = Math.ceil(reach / CELL) + 1;
    const [ci, cj] = [Math.floor(x / CELL), Math.floor(z / CELL)];
    for (let j = cj - n; j <= cj + n; j++) for (let i = ci - n; i <= ci + n; i++) {
      const c = this.cells.get(`${i}_${j}`);
      if (c) near.push(c);
    }
    for (const [k, w, color] of [['minor', 0.45, road], ['major', 1.05, panel], ['major', 0.75, road]] as const) {
      g.lineWidth = width * w;
      g.strokeStyle = color;
      if (k === 'minor') g.globalAlpha = 0.55;
      for (const c of near) g.stroke(c[k]);
      g.globalAlpha = 1;
    }
  }
}
