import { Vector3, type CanvasTexture } from 'three';
import { clamp } from '../../core/math';
import { TURN_ICON } from '../nav';
import { diffLabel, type GlbCabin } from '../../vehicle/cars';
import { clock, metres, type Gps, type UnitFrame } from './frame';
import { canvas, PanoScreen } from './pano';
import { drawMap, NIGHT } from './screen';

/** Blender 車款的儀表螢幕：texture 貼在 pano_screen，second 貼在方向盤中央或全息投影 */
export interface CarScreens {
  readonly kind: GlbCabin['screen'];
  readonly texture: CanvasTexture;
  readonly second: CanvasTexture;
  update(dt: number, f: UnitFrame, gps: Gps, song: string | null, steer: number): void;
  dispose(): void;
}

export const carScreens = (kind: GlbCabin['screen']): CarScreens => (kind === 'jet' ? new PanoScreen() : kind === 'street' || kind === 'analog' ? new StreetScreen(kind) : kind === 'crt' ? new CrtScreen() : kind === 'formula' ? new FormulaScreen() : kind === 'volt' ? new VoltScreen() : kind === 'race' ? new RaceScreen() : new MilScreen());

const FONT = "'Noto Sans TC', 'Microsoft JhengHei UI', sans-serif";
const RATE = 20;

abstract class Panel implements CarScreens {
  abstract readonly kind: GlbCabin['screen'];
  protected readonly main;
  protected readonly extra;
  private wait = 0;
  protected kw = 0;

  constructor(protected readonly w: number, protected readonly h: number, second: [number, number] = [4, 4]) {
    this.main = canvas(w, h);
    this.extra = canvas(...second);
  }

  get texture(): CanvasTexture {
    return this.main.t;
  }
  get second(): CanvasTexture {
    return this.extra.t;
  }

  update(dt: number, f: UnitFrame, gps: Gps, song: string | null): void {
    this.kw += ((f.sim.power.engineNm * f.sim.rpm) / 9549 - this.kw) * (1 - Math.exp(-dt * 8));
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = 1 / RATE;
    this.draw(f, gps, song);
    this.main.t.needsUpdate = true;
  }

  protected abstract draw(f: UnitFrame, gps: Gps, song: string | null): void;

  protected text(s: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left', weight = 600, max = Infinity): void {
    const g = this.main.g;
    g.font = `${weight} ${size}px ${FONT}`;
    g.textAlign = align;
    g.textBaseline = 'alphabetic';
    g.fillStyle = color;
    let t = s;
    while (t.length > 1 && g.measureText(t).width > max) t = `${t.replace(/…$/, '').slice(0, -1)}…`;
    g.fillText(t, x, y);
  }

  protected turn(f: UnitFrame, x: number, y: number, k: number, color: string): void {
    if (!f.guide) return;
    const g = this.main.g;
    g.save();
    g.translate(x, y);
    g.scale(k, k);
    g.strokeStyle = color;
    g.lineWidth = 2.6;
    g.lineCap = g.lineJoin = 'round';
    g.stroke(new Path2D(TURN_ICON[f.guide.kind]));
    g.restore();
  }

  protected clear(color: string): void {
    this.main.g.fillStyle = color;
    this.main.g.fillRect(0, 0, this.w, this.h);
  }

  dispose(): void {
    this.main.t.dispose();
    this.extra.t.dispose();
  }
}

const speedOf = (f: UnitFrame) => String(Math.round(Math.abs(f.sim.speed) * 3.6));
const gearOf = (f: UnitFrame) => (f.sim.gear < 0 ? 'R' : f.sim.gear === 0 ? 'N' : f.spec.electric ? 'D' : String(f.sim.gear));

/** 赤雷：兩個類比儀表中間的小方塊。檔位、車速、導航、換檔提示 */
class StreetScreen extends Panel {
  constructor(readonly kind: 'street' | 'analog' = 'street') {
    super(384, 384);
  }

  protected draw(f: UnitFrame, _gps: Gps, song: string | null): void {
    const g = this.main.g;
    const [RED, INK, DIM] = ['#ff3b45', '#fff1ee', '#a58a88'];
    this.clear('#090304');
    // 換檔燈：接近紅線由外往內亮，最後整排閃
    const k = clamp((f.sim.rpm / f.spec.engine.redline - 0.7) / 0.28, 0, 1);
    const flash = k >= 1 && Math.floor(performance.now() / 60) % 2 === 0;
    for (let i = 0; i < 10; i++) {
      const order = Math.min(i, 9 - i);
      g.fillStyle = !flash && k * 5 > order ? (order < 2 ? '#38e08a' : order < 4 ? '#ffc23d' : RED) : 'rgba(255,120,120,0.16)';
      g.fillRect(16 + i * 35.6, 14, 31, 16);
    }
    this.text(gearOf(f), 104, 196, 168, RED, 'center', 800);
    this.text(speedOf(f), 366, 152, 104, INK, 'right', 700);
    this.text('km/h', 366, 190, 28, DIM, 'right');
    g.fillStyle = 'rgba(255,59,69,0.5)';
    g.fillRect(16, 220, 352, 3);
    if (f.guide) {
      this.turn(f, 18, 238, 3.6, RED);
      this.text(metres(f.guide.distance), 122, 286, 50, INK, 'left', 700);
      this.text(f.guide.text, 122, 322, 25, INK, 'left', 500, 250);
    } else {
      this.text(clock(f.hour), 18, 290, 58, INK, 'left', 700);
      this.text(`${Math.round(f.status.level * 100)}%`, 366, 290, 44, f.status.level < 0.15 ? RED : INK, 'right');
      this.text('油量', 366, 322, 24, DIM, 'right');
      this.text(f.place || f.level, 18, 322, 24, DIM, 'left', 500, 250);
    }
    this.text(song ? `♪ ${song}` : `水 ${Math.round(f.status.coolant)}°　油 ${Math.round(f.status.oil)}°`, 18, 364, 26, DIM, 'left', 500, 348);
  }
}

/** Apex F：方向盤上的螢幕。最上面是換檔燈，中央檔位，兩側車速、胎溫、煞車溫度、電池 */
class FormulaScreen extends Panel {
  readonly kind = 'formula';
  constructor() {
    super(640, 386);
  }

  /** 只有方向盤上這一塊 */
  get second(): CanvasTexture {
    return this.main.t;
  }

  protected draw(f: UnitFrame): void {
    const g = this.main.g;
    const { sim, spec } = f;
    const [INK, DIM, LINE] = ['#f4f7fa', '#8795a3', '#26303a'];
    this.clear('#05070a');
    // 換檔燈：綠、紅、藍各五顆，由左往右亮，該換檔時整排閃
    const k = clamp((sim.rpm / spec.engine.redline - 0.72) / 0.26, 0, 1);
    const flash = k >= 1 && Math.floor(performance.now() / 55) % 2 === 0;
    for (let i = 0; i < 15; i++) {
      g.fillStyle = !flash && k * 15 > i ? (i < 5 ? '#2fe06c' : i < 10 ? '#ff3140' : '#3d8bff') : '#171d24';
      g.beginPath();
      g.arc(34 + i * 40.8, 26, 14, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = LINE;
    g.lineWidth = 3;
    g.strokeRect(222, 58, 196, 222);
    this.text(gearOf(f), 320, 246, 218, k >= 1 ? '#3d8bff' : INK, 'center', 800);
    this.text(speedOf(f), 204, 138, 92, INK, 'right', 700);
    this.text('km/h', 204, 168, 26, DIM, 'right');
    this.text(String(Math.round(sim.rpm / 10) * 10), 204, 236, 50, INK, 'right');
    this.text('rpm', 204, 264, 26, DIM, 'right');
    // 胎溫：四格照車子的位置排，顏色是溫度
    const w = spec.warmup;
    const tint = (t: number, [lo, hi]: [number, number]) => (t < lo * 0.85 ? '#3d8bff' : t > hi ? '#ff3140' : '#2fe06c');
    for (let i = 0; i < 4; i++) {
      const [x, y] = [440 + (i % 2) * 96, 62 + (i >> 1) * 66];
      const t = f.status.tyres[i];
      g.fillStyle = w ? tint(t, w.tyre) : DIM;
      g.fillRect(x, y, 88, 58);
      this.text(String(Math.round(t)), x + 44, y + 44, 42, '#05070a', 'center', 800);
    }
    if (w) {
      this.text('煞車', 440, 226, 26, DIM);
      this.text(`前 ${Math.round(sim.brakeHeat[0])}°`, 624, 226, 30, tint(sim.brakeHeat[0], w.brake), 'right');
      this.text(`後 ${Math.round(sim.brakeHeat[1])}°`, 624, 264, 30, tint(sim.brakeHeat[1], w.brake), 'right');
    }
    // 下排：導航優先，沒有導航時顯示輸出與剩餘油量
    g.fillStyle = LINE;
    g.fillRect(16, 296, 608, 3);
    if (f.guide) {
      this.turn(f, 22, 308, 2.8, '#ffb02e');
      this.text(metres(f.guide.distance), 108, 358, 50, INK, 'left', 700);
      this.text(f.guide.text, 300, 354, 32, INK, 'left', 500, 320);
    } else {
      this.text('輸出', 20, 352, 26, DIM);
      this.text(`${Math.round(this.kw)} kW`, 220, 356, 44, INK, 'right', 700);
      this.text('油量', 340, 352, 26, DIM);
      this.text(`${Math.round(f.status.level * 100)}%`, 500, 356, 44, f.status.level < 0.15 ? '#ff3140' : INK, 'right', 700);
      this.text(clock(f.hour), 624, 354, 32, DIM, 'right');
    }
  }
}

/** Volt X：整塊數位儀表。中間車速，左邊輸出與電量，右邊是四個輪子各自的扭力 */
class VoltScreen extends Panel {
  readonly kind = 'volt';
  constructor() {
    super(1152, 384);
  }

  protected draw(f: UnitFrame, _gps: Gps, song: string | null): void {
    const g = this.main.g;
    const { sim, spec } = f;
    const [INK, DIM, LINE, BLUE, GREEN] = ['#f3f7fc', '#7f8da0', '#1e2733', '#3d86ff', '#35e0a0'];
    this.clear('#04060a');
    // 車速與輸出弧
    const top = (spec.engine.curve[2][1] * spec.engine.curve[2][0]) / 9549;
    const arc = (a: number, b: number, color: string) => {
      g.strokeStyle = color;
      g.lineWidth = 16;
      g.beginPath();
      g.arc(576, 226, 178, a, b);
      g.stroke();
    };
    const [A, Z] = [Math.PI * 0.84, Math.PI * 2.16];
    const zero = A + (Z - A) * 0.18;
    arc(A, Z, LINE);
    const p = clamp(this.kw / top, -0.25, 1);
    if (p >= 0) arc(zero, zero + (Z - zero) * p, BLUE);
    else arc(zero + (zero - A) * (p / 0.25), zero, GREEN);
    this.text(speedOf(f), 576, 262, 150, INK, 'center', 700);
    this.text('km/h', 576, 306, 30, DIM, 'center');
    this.text(gearOf(f), 576, 116, 44, DIM, 'center', 700);
    // 左：輸出、電量
    this.text('輸出', 40, 70, 28, DIM);
    this.text(`${Math.round(this.kw)} kW`, 340, 72, 46, this.kw < 0 ? GREEN : INK, 'right', 700);
    this.text('電量', 40, 140, 28, DIM);
    this.text(`${Math.round(f.status.level * 100)}%`, 340, 142, 46, f.status.level < 0.15 ? '#ff4040' : INK, 'right', 700);
    g.fillStyle = LINE;
    g.fillRect(40, 166, 300, 14);
    g.fillStyle = f.status.level < 0.15 ? '#ff4040' : GREEN;
    g.fillRect(40, 166, 300 * clamp(f.status.level, 0, 1), 14);
    if (f.guide) {
      this.turn(f, 40, 220, 3, BLUE);
      this.text(metres(f.guide.distance), 130, 262, 46, INK, 'left', 700);
      this.text(f.guide.text, 40, 336, 28, DIM, 'left', 500, 320);
    } else {
      this.text(diffLabel(spec, sim.diffMode), 40, 256, 40, INK, 'left', 700);
      this.text(song ?? clock(f.hour), 40, 320, 28, DIM, 'left', 500, 320);
    }
    // 右：四輪扭力。往上是驅動，往下是回充
    this.text('四輪扭力', 1112, 70, 28, DIM, 'right');
    const most = (spec.engine.curve[0][1] * spec.finalDrive) / 4 * 1.5;
    for (let i = 0; i < 4; i++) {
      const [x, y] = [840 + (i % 2) * 190, 96 + (i >> 1) * 138];
      const k = clamp(sim.wheels[i].torque / most, -0.3, 1);
      g.fillStyle = LINE;
      g.fillRect(x, y, 26, 110);
      g.fillStyle = k >= 0 ? BLUE : GREEN;
      const zeroY = y + 84;
      g.fillRect(x, k >= 0 ? zeroY - 84 * k : zeroY, 26, k >= 0 ? 84 * k : 26 * (-k / 0.3));
      this.text(String(Math.round(sim.wheels[i].torque / 10) * 10), x + 40, y + 62, 34, INK, 'left', 700);
      this.text('Nm', x + 40, y + 94, 24, DIM);
    }
  }
}

/** 改裝車的數位儀表：上緣一排轉速條，中間檔位與車速，兩側增壓、溫度與導航 */
class RaceScreen extends Panel {
  readonly kind = 'race';
  constructor() {
    super(1152, 384);
  }

  protected draw(f: UnitFrame, _gps: Gps, song: string | null): void {
    const g = this.main.g;
    const { sim, spec } = f;
    const [INK, DIM, LINE] = ['#f4f6f8', '#8591a0', '#1d232b'];
    this.clear('#05070a');
    // 轉速條：綠 → 黃 → 紅，快到紅線時整排閃
    const { redline } = spec.engine;
    const k = clamp(sim.rpm / redline, 0, 1);
    const n = 24;
    for (let i = 0; i < n; i++) {
      const on = i / n < k;
      g.fillStyle = !on ? LINE : k > 0.97 ? '#5aa2ff' : i < n * 0.6 ? '#35d07a' : i < n * 0.84 ? '#ffc53a' : '#ff3b30';
      g.fillRect(40 + i * 45, 28, 36, 46);
    }
    this.text(gearOf(f), 576, 292, 220, k > 0.95 ? '#ffc53a' : INK, 'center', 800);
    this.text(speedOf(f), 400, 250, 130, INK, 'right', 700);
    this.text('km/h', 400, 300, 30, DIM, 'right');
    this.text(String(Math.round(sim.rpm / 50) * 50), 752, 180, 70, INK, 'left', 700);
    this.text('rpm', 960, 180, 28, DIM);
    const hot = sim.power.hot;
    const rows: [string, string, string][] = [['增壓', spec.engine.turbos ? `${Math.round(sim.boost * 100)}%` : '—', INK], ['引擎溫度', `${Math.round(82 + 42 * Math.max(0, hot - 0.45))}°`, hot > 1 ? '#ff4b3e' : INK]];
    rows.forEach(([label, value, color], i) => {
      this.text(label, 752, 236 + i * 56, 28, DIM);
      this.text(value, 1112, 238 + i * 56, 44, color, 'right', 700);
    });
    if (f.guide) {
      this.turn(f, 40, 312, 2, '#5aa2ff');
      this.text(`${metres(f.guide.distance)}　${f.guide.text}`, 104, 348, 30, INK, 'left', 600, 380);
    } else this.text(song ?? clock(f.hour), 40, 348, 30, DIM, 'left', 500, 440);
  }
}

/** 風城：映像管。琥珀色的方塊字與掃描線 */
class CrtScreen extends Panel {
  readonly kind = 'crt';
  constructor() {
    super(640, 412);
  }

  protected draw(f: UnitFrame, _gps: Gps, song: string | null): void {
    const g = this.main.g;
    const [AMBER, DIM, GREEN] = ['#ffb04a', '#a8662a', '#8dff9a'];
    this.clear('#120a03');
    g.shadowColor = '#ff8a1e';
    g.shadowBlur = 10;
    this.digits(speedOf(f).padStart(3, ' '), 40, 46, 11.5, AMBER);
    this.text('km/h', 300, 178, 30, DIM);
    this.text(gearOf(f), 340, 130, 92, AMBER, 'center', 800);
    // 動力：一格一格的方塊，左邊是回充
    const cells = 20;
    const k = this.kw / 150;
    for (let i = 0; i < cells; i++) {
      const at = (i - 5) / (cells - 5);
      const on = i < 5 ? k < -(5 - i - 0.5) / 5 * 0.25 : k > at;
      g.fillStyle = on ? (i < 5 ? GREEN : AMBER) : 'rgba(255,150,60,0.14)';
      g.fillRect(40 + i * 28, 214, 22, 26);
    }
    this.text('回充', 40, 268, 24, DIM);
    this.text(`${Math.round(this.kw)} kW`, 596, 268, 28, AMBER, 'right');
    // 電池
    g.strokeStyle = AMBER;
    g.lineWidth = 4;
    g.strokeRect(420, 52, 160, 58);
    g.fillStyle = AMBER;
    g.fillRect(582, 68, 10, 26);
    const n = Math.ceil(clamp(f.status.level, 0, 1) * 8);
    for (let i = 0; i < n; i++) g.fillRect(428 + i * 18.5, 60, 14, 42);
    this.text(`${Math.round(f.status.level * 100)}%`, 420, 150, 34, AMBER);
    this.text(`${Math.round(f.status.range)} km`, 592, 150, 26, DIM, 'right');
    this.text(`${(f.sim.rpm / 1000).toFixed(1)} x1000 rpm`, 592, 186, 22, DIM, 'right');
    g.fillStyle = DIM;
    g.fillRect(40, 288, 556, 3);
    if (f.guide) {
      this.turn(f, 44, 304, 3.4, AMBER);
      this.text(metres(f.guide.distance), 140, 344, 46, AMBER, 'left', 700);
      this.text(f.guide.text, 140, 382, 27, AMBER, 'left', 500, 456);
      this.text(clock(f.hour), 596, 340, 34, DIM, 'right');
    } else {
      this.text(clock(f.hour), 44, 356, 60, AMBER, 'left', 700);
      this.text(song ? `♪ ${song}` : f.place || f.level, 596, 348, 27, DIM, 'right', 500, 340);
    }
    g.shadowBlur = 0;
    // 掃描線與四角變暗
    g.fillStyle = 'rgba(0,0,0,0.30)';
    for (let y = 0; y < this.h; y += 4) g.fillRect(0, y, this.w, 1.6);
    const v = g.createRadialGradient(320, 206, 180, 320, 206, 400);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.75)');
    g.fillStyle = v;
    g.fillRect(0, 0, this.w, this.h);
  }

  /** 5×7 點陣數字 */
  private digits(s: string, x: number, y: number, p: number, color: string): void {
    const g = this.main.g;
    [...s].forEach((ch, n) => {
      const rows = DOTS[ch];
      if (!rows) return;
      rows.forEach((bits, j) => {
        for (let i = 0; i < 5; i++) {
          g.fillStyle = bits & (16 >> i) ? color : 'rgba(255,150,60,0.05)';
          g.fillRect(x + n * p * 6.4 + i * p, y + j * p * 1.55, p * 0.84, p * 1.36);
        }
      });
    });
  }
}

const DOTS: Record<string, number[]> = {
  0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31], 3: [31, 2, 4, 2, 1, 17, 14], 4: [2, 6, 10, 18, 31, 2, 2],
  5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8], 8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12],
};

const up = new Vector3();
const ahead = new Vector3();
const right = new Vector3();

/** 玄武：軍規多螢幕（姿態、行車、地圖三塊共用一張）與全息地圖 */
class MilScreen extends Panel {
  readonly kind = 'mil';
  constructor() {
    super(1600, 448, [672, 480]);
  }

  protected draw(f: UnitFrame, gps: Gps, song: string | null): void {
    const g = this.main.g;
    const [INK, DIM, AMBER, GRID] = ['#c8ffd9', '#6d9c7e', '#ffb347', 'rgba(110,200,140,0.22)'];
    const { sim, status, spec } = f;
    this.clear('#040906');
    // ── 左：車身姿態與四輪 ──
    ahead.set(0, 0, 1).applyQuaternion(sim.rotation);
    right.set(-1, 0, 0).applyQuaternion(sim.rotation);
    up.set(0, 1, 0).applyQuaternion(sim.rotation);
    const pitch = (Math.asin(clamp(ahead.y, -1, 1)) * 180) / Math.PI;
    const roll = (-Math.asin(clamp(right.y, -1, 1)) * 180) / Math.PI;
    this.text('姿態', 24, 44, 28, DIM);
    g.save();
    g.beginPath();
    g.arc(200, 158, 104, 0, Math.PI * 2);
    g.clip();
    g.translate(200, 158);
    g.rotate((-roll * Math.PI) / 180);
    g.fillStyle = 'rgba(110,200,140,0.20)';
    g.fillRect(-160, pitch * 4, 320, 260);
    g.strokeStyle = INK;
    g.lineWidth = 3;
    for (let a = -30; a <= 30; a += 10) {
      g.beginPath();
      g.moveTo(a ? -34 : -110, (pitch - a) * 4);
      g.lineTo(a ? 34 : 110, (pitch - a) * 4);
      g.stroke();
    }
    g.restore();
    g.strokeStyle = DIM;
    g.lineWidth = 4;
    g.beginPath();
    g.arc(200, 158, 104, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = AMBER;
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(140, 158);
    g.lineTo(178, 158);
    g.moveTo(222, 158);
    g.lineTo(260, 158);
    g.stroke();
    this.text(`俯仰 ${pitch.toFixed(0)}°`, 24, 306, 30, INK);
    this.text(`側傾 ${Math.abs(roll).toFixed(0)}°`, 376, 306, 30, INK, 'right');
    sim.wheels.forEach((w, i) => {
      const x = [40, 130, 220, 310][i];
      const k = clamp(w.compression / 0.2, 0, 1);
      g.fillStyle = GRID;
      g.fillRect(x, 330, 50, 80);
      g.fillStyle = w.slip > 0.5 ? AMBER : INK;
      g.fillRect(x, 330 + 80 * (1 - k), 50, 80 * k);
      this.text(['左前', '右前', '左後', '右後'][i], x + 25, 438, 22, DIM, 'center');
    });
    // ── 中：行車 ──
    const cx = 800;
    g.fillStyle = GRID;
    g.fillRect(404, 20, 3, 408);
    g.fillRect(1194, 20, 3, 408);
    this.text(speedOf(f), cx, 206, 190, INK, 'center', 800);
    this.text('km/h', cx, 248, 34, DIM, 'center');
    this.text(gearOf(f), 1090, 150, 116, AMBER, 'center', 800);
    this.text(diffLabel(spec, sim.diffMode), 1090, 206, 40, INK, 'center');
    const h = Math.round(sim.lift * 100);
    this.text(`車高 ${h > 0 ? '+' : ''}${h} cm`, 1090, 248, 30, DIM, 'center');
    this.text(`${(sim.rpm / 1000).toFixed(1)}`, 510, 120, 74, INK, 'center');
    this.text('x1000 rpm', 510, 156, 26, DIM, 'center');
    this.text(`${Math.round(this.kw)} kW`, 510, 212, 44, this.kw < -4 ? '#8dff9a' : INK, 'center');
    this.text(this.kw < -4 ? '馬達回充' : '總輸出', 510, 248, 26, DIM, 'center');
    const rev = clamp(sim.rpm / spec.engine.redline, 0, 1);
    for (let i = 0; i < 48; i++) {
      g.fillStyle = i / 48 < rev ? (i > 41 ? '#ff5a4a' : INK) : GRID;
      g.fillRect(430 + i * 15.6, 270, 11, 26);
    }
    if (f.guide) {
      this.turn(f, 436, 316, 4, AMBER);
      this.text(metres(f.guide.distance), 556, 372, 58, INK, 'left', 700);
      this.text(f.guide.text, 556, 416, 32, INK, 'left', 500, 600);
    } else {
      this.text(clock(f.hour), 436, 392, 76, INK, 'left', 700);
      this.text(song ? `♪ ${song}` : f.place || f.level, 1166, 366, 32, DIM, 'right', 500, 480);
      this.text(`燃油 ${Math.round(status.level * 100)}%　約 ${Math.round(status.range)} km`, 1166, 412, 30, status.level < 0.15 ? AMBER : DIM, 'right', 500);
    }
    // ── 右：地圖 ──
    const theme = { ...NIGHT, bg: '#040b07', panel: '#0d2216', road: '#4f9a6c', accent: AMBER };
    g.save();
    g.beginPath();
    g.rect(1212, 16, 372, 416);
    g.clip();
    g.translate(1212, 16);
    drawMap(g, 372, 416, f, gps, theme, 0.7);
    g.restore();
    // ── 全息投影：黑色就是透明 ──
    const q = this.extra.g;
    drawMap(q, 672, 480, f, gps, { ...theme, bg: '#000', panel: '#04240f', road: '#39d07a' }, 0.9);
    q.strokeStyle = 'rgba(70,255,150,0.16)';
    q.lineWidth = 2;
    for (let i = 0; i <= 14; i++) q.strokeRect(i * 48, -4, 0.1, 488);
    for (let i = 0; i <= 10; i++) q.strokeRect(-4, i * 48, 680, 0.1);
    q.strokeStyle = 'rgba(90,255,165,0.8)';
    q.lineWidth = 5;
    for (const [x, y, a, b] of [[10, 10, 1, 1], [662, 10, -1, 1], [10, 470, 1, -1], [662, 470, -1, -1]]) {
      q.beginPath();
      q.moveTo(x + a * 46, y);
      q.lineTo(x, y);
      q.lineTo(x, y + b * 46);
      q.stroke();
    }
    // 邊緣淡出，像投影的光
    const fade = q.createRadialGradient(336, 240, 150, 336, 240, 400);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, 'rgba(0,0,0,0.85)');
    q.fillStyle = fade;
    q.fillRect(0, 0, 672, 480);
    this.extra.t.needsUpdate = true;
  }
}
