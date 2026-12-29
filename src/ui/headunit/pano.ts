import { CanvasTexture, SRGBColorSpace } from 'three';
import { clamp } from '../../core/math';
import { TURN_ICON } from '../nav';
import type { CarScreens } from './carScreens';
import { clock, metres, type Gps, type UnitFrame } from './frame';
import { drawMap, NIGHT } from './screen';

const W = 3072;
const H = 256;
const FONT = "'Noto Sans TC', 'Microsoft JhengHei UI', sans-serif";
const CYAN = '#3fd8ff';
const INK = '#e9f7fb';
const DIM = '#7f9aa6';
const AMBER = '#ffb347';
/** 每秒重畫幾次 */
const RATE = 20;

export const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.flipY = false; // glTF 的 UV 原點在左上角
  t.anisotropy = 8;
  return { g: c.getContext('2d')!, t };
};

/** 弧形全景螢幕與方向盤中央的小螢幕：真實的車速、轉速、動力、導航。 */
export class PanoScreen implements CarScreens {
  readonly kind = 'jet';
  private readonly main = canvas(W, H);
  private readonly yoke = canvas(384, 224);
  private wait = 0;
  /** 平滑後的動力（kW），負值是回充 */
  private kw = 0;
  private readonly trail: number[] = [];

  get texture(): CanvasTexture {
    return this.main.t;
  }
  get second(): CanvasTexture {
    return this.yoke.t;
  }

  update(dt: number, f: UnitFrame, gps: Gps, song: string | null, steer: number): void {
    const { sim } = f;
    const kw = (sim.power.engineNm * sim.rpm) / 9549;
    this.kw += (kw - this.kw) * (1 - Math.exp(-dt * 8));
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = 1 / RATE;
    this.trail.push(this.kw);
    if (this.trail.length > 160) this.trail.shift();
    this.driver(f);
    this.centre(f, song);
    this.side(f, gps);
    this.main.t.needsUpdate = true;
    this.hub(f, steer);
    this.yoke.t.needsUpdate = true;
  }

  private text(s: string, x: number, y: number, size: number, color = INK, align: CanvasTextAlign = 'left', weight = 500): void {
    const g = this.main.g;
    g.font = `${weight} ${size}px ${FONT}`;
    g.textAlign = align;
    g.textBaseline = 'alphabetic';
    g.fillStyle = color;
    g.fillText(s, x, y);
  }

  /** 駕駛正前方：車速、轉速、動力、檔位、電量 */
  private driver(f: UnitFrame): void {
    const g = this.main.g;
    const { sim, status, spec } = f;
    g.fillStyle = '#03070a';
    g.fillRect(0, 0, W, H);
    const cx = 614;
    // 轉速刻度：從中央往兩側展開的斜線
    const rev = clamp(sim.rpm / spec.engine.redline, 0, 1);
    const n = 44;
    for (let i = 0; i < n; i++) {
      const on = i / n < rev;
      const hot = i / n > 0.86;
      for (const s of [-1, 1]) {
        const x = cx + s * (176 + i * 9.2);
        g.strokeStyle = on ? (hot ? '#ff4d4d' : CYAN) : 'rgba(110,150,165,0.22)';
        g.lineWidth = 4;
        g.beginPath();
        g.moveTo(x, 214);
        g.lineTo(x + s * 14, 214 - (22 + i * 1.5));
        g.stroke();
      }
    }
    this.text(String(Math.round(Math.abs(sim.speed) * 3.6)), cx, 158, 168, INK, 'center', 700);
    this.text('km/h', cx, 204, 34, DIM, 'center');
    this.text(`${(sim.rpm / 1000).toFixed(1)}`, cx - 330, 96, 58, INK, 'center', 600);
    this.text('x1000 rpm', cx - 330, 132, 24, DIM, 'center');
    const gear = sim.gear < 0 ? 'R' : sim.gear === 0 ? 'N' : spec.electric ? 'D' : String(sim.gear);
    this.text(gear, cx + 250, 110, 84, CYAN, 'center', 700);
    this.text(`${this.kw >= 0 ? '' : '−'}${Math.abs(Math.round(this.kw))}`, cx + 400, 96, 58, this.kw < -2 ? '#6dffb0' : INK, 'center', 600);
    this.text(this.kw < -2 ? 'kW 回充' : 'kW', cx + 400, 132, 24, DIM, 'center');
    // 電量與續航
    const x = 40;
    this.text(`${Math.round(status.level * 100)}%`, x, 92, 54, INK, 'left', 600);
    this.text(`${Math.round(status.range)} km`, x, 132, 28, DIM);
    g.fillStyle = 'rgba(110,150,165,0.25)';
    g.fillRect(x, 196, 110, 12);
    g.fillStyle = status.level < 0.15 ? AMBER : CYAN;
    g.fillRect(x, 196, 110 * clamp(status.level, 0, 1), 12);
  }

  /** 中央：導航箭頭、時間、播放中的音樂 */
  private centre(f: UnitFrame, song: string | null): void {
    const g = this.main.g;
    const x = 1190;
    const y = f.guide;
    g.fillStyle = 'rgba(63,216,255,0.35)';
    g.fillRect(x - 22, 40, 2, 176);
    if (y) {
      g.save();
      g.translate(x + 6, 52);
      g.scale(5.6, 5.6);
      g.strokeStyle = CYAN;
      g.lineWidth = 2.4;
      g.lineCap = g.lineJoin = 'round';
      g.stroke(new Path2D(TURN_ICON[y.kind]));
      g.restore();
      this.text(metres(y.distance), x + 160, 116, 72, INK, 'left', 700);
      this.text(this.fit(y.text, 440, 32), x + 160, 162, 32, INK);
      this.text(this.fit(`${y.goal}　${metres(y.remain)}　約 ${y.minutes} 分`, 560, 26), x + 160, 204, 26, DIM);
    } else {
      this.text(clock(f.hour), x + 10, 122, 88, INK, 'left', 600);
      this.text(this.fit(f.place || f.level, 560, 32), x + 10, 172, 32, DIM);
    }
    if (song) this.text(this.fit(`♪ ${song}`, 380, 26), x + 640, 172, 26, DIM);
    if (y) this.text(clock(f.hour), x + 640, 116, 54, INK, 'left', 600);
  }

  /** 副駕側：導航地圖與動力曲線 */
  private side(f: UnitFrame, gps: Gps): void {
    const g = this.main.g;
    g.save();
    g.beginPath();
    g.rect(2230, 14, 800, H - 28);
    g.clip();
    g.translate(2230, 14);
    drawMap(g, 800, H - 28, f, gps, { ...NIGHT, bg: '#050c11', panel: '#0c1a22', road: '#3b5e6d', accent: CYAN }, 0.55);
    g.restore();
    g.strokeStyle = 'rgba(63,216,255,0.4)';
    g.lineWidth = 2;
    g.strokeRect(2230, 14, 800, H - 28);
    const [x, y, w, h] = [1900, 168, 290, 110];
    this.text('動力', x, 50, 24, DIM);
    g.beginPath();
    this.trail.forEach((v, i) => {
      const px = x + (i / 160) * w;
      const py = y - clamp(v / 480, -0.35, 1) * h;
      if (i) g.lineTo(px, py);
      else g.moveTo(px, py);
    });
    g.strokeStyle = CYAN;
    g.lineWidth = 4;
    g.stroke();
    g.fillStyle = 'rgba(110,150,165,0.35)';
    g.fillRect(x, y, w, 2);
  }

  /** 方向盤中央：驅動模式、前後輪扭力、轉向角 */
  private hub(f: UnitFrame, steer: number): void {
    const g = this.yoke.g;
    const { sim, spec } = f;
    g.fillStyle = '#03070a';
    g.fillRect(0, 0, 384, 224);
    g.textAlign = 'center';
    g.fillStyle = CYAN;
    g.font = `700 46px ${FONT}`;
    g.fillText(spec.drive.awd?.modes?.[sim.diffMode]?.label ?? sim.diffMode, 192, 66);
    // 每輪的負重：一格一輪
    sim.wheels.forEach((w, i) => {
      const x = i % 2 ? 228 : 116;
      const y = i < 2 ? 92 : 148;
      const k = clamp(w.load / 9000, 0, 1);
      g.fillStyle = 'rgba(110,150,165,0.25)';
      g.fillRect(x, y, 40, 44);
      g.fillStyle = w.slip > 0.5 ? AMBER : CYAN;
      g.fillRect(x, y + 44 * (1 - k), 40, 44 * k);
    });
    g.strokeStyle = 'rgba(110,150,165,0.6)';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(192, 114);
    g.lineTo(192, 172);
    g.stroke();
    g.fillStyle = INK;
    g.fillRect(192 + clamp(steer, -1, 1) * 150 - 5, 204, 10, 14);
    g.fillStyle = 'rgba(110,150,165,0.3)';
    g.fillRect(42, 210, 300, 3);
  }

  private fit(s: string, width: number, size: number): string {
    const g = this.main.g;
    g.font = `500 ${size}px ${FONT}`;
    if (g.measureText(s).width <= width) return s;
    let t = s;
    while (t.length > 1 && g.measureText(`${t}…`).width > width) t = t.slice(0, -1);
    return `${t}…`;
  }

  dispose(): void {
    this.main.t.dispose();
    this.yoke.t.dispose();
  }
}
