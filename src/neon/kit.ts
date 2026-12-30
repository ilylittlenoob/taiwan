import { Mesh, at, hex, sag, shift, turn, type Frame, type RGB, type V3 } from './mesh';
import { SIGNS, signsOf, type Sign, type Trade } from './signs';

/** 霓虹的主色：青、洋紅、琥珀，其他是點綴 */
export const NEON = { cyan: 0x18e0ff, magenta: 0xff2a9d, amber: 0xffa030, violet: 0x8a4dff, red: 0xff3524, green: 0x35ff9a, white: 0xdfeaff, warm: 0xffd2a0 } as const;
export type Hue = keyof typeof NEON;

/** 一盞燈：線段形的光源（招牌、燈管），n 是發光的方向，零向量是四面都亮 */
export interface Lamp {
  a: V3;
  b: V3;
  n: V3;
  color: RGB;
  range: number;
  /** 0 穩定；大於 0 是閃爍的相位 */
  flicker: number;
  /** 路燈：可以換成有陰影的聚光燈 */
  post?: boolean;
}
export interface Box {
  x: number;
  y: number;
  z: number;
  /** 半寬 */
  hx: number;
  hy: number;
  hz: number;
  yaw: number;
}

/**
 * 一段街的全部零件。wall 是主要的牆面，fine 是細小的零件（低畫質不畫、倒影裡省略），
 * glass 是窗戶（室內用 shader 算），glow 是燈管，sign 是招牌與螢幕，hull 只用來投影。
 */
export class Kit {
  wall = new Mesh();
  fine = new Mesh();
  glass = new Mesh();
  glow = new Mesh();
  sign = new Mesh();
  hull = new Mesh();
  /** 全關共用：光源、碰撞體、蒸氣口、用過的模組 */
  constructor(
    readonly lamps: Lamp[],
    readonly solids: Box[],
    readonly steam: V3[],
    readonly used: Map<string, number>,
    /** 0 只有大形，1 一般，2 全部 */
    readonly detail: number,
    /** 最近掛出去的招牌（全區共用一份） */
    private readonly recent: number[] = [],
    /** 全息投影（全區共用一份網格） */
    readonly holo: Mesh | null = null,
    /** 最近開的店：同一種不會連著出現 */
    readonly shops: string[] = [],
  ) {}
  r: () => number = Math.random;

  use(name: string): void {
    this.used.set(name, (this.used.get(name) ?? 0) + 1);
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.r() * list.length)];
  }
  range(a: number, b: number): number {
    return a + this.r() * (b - a);
  }

  lamp(a: V3, b: V3, n: V3, hue: number, power: number, range = 11, flicker = 0, post = false): void {
    this.lamps.push({ a, b, n, color: hex(hue, power), range, flicker, post });
  }

  /** 燈管：color 是發光強度（1 左右不會糊、3 以上有光暈） */
  neon(points: V3[], hue: number, gain = 2.4, r = 0.022): void {
    this.glow.paint(hex(hue, gain));
    this.glow.tube(points, r, this.detail > 1 ? 5 : 3);
  }
  strip(f: Frame, a0: number, a1: number, y0: number, y1: number, d0: number, d1: number, hue: number, gain = 2.2): void {
    this.glow.paint(hex(hue, gain));
    this.glow.box(f, a0, a1, y0, y1, d0, d1, 'flrtu');
  }

  /** 窗戶或店面的玻璃：後面的房間由 shader 算。kind：0 住家、1 商店、2 辦公室、3 拉上窗簾、4 高樓整面窗格、5 伺服器、6 蜂巢格、7 液體槽、8 資料流 */
  pane(f: Frame, a0: number, a1: number, y0: number, y1: number, d: number, kind: number, tint: RGB): void {
    const g = this.glass;
    const [w, h] = [a1 - a0, y1 - y0];
    g.color = tint;
    g.shade = 1;
    g.extra = [Math.floor(this.r() * 997), kind, w, h];
    g.quad([at(f, a0, y0, d), at(f, a1, y0, d), at(f, a1, y1, d), at(f, a0, y1, d)], [0, 0, w, h]);
  }

  /** 室內燈光的顏色；約三成五的窗戶是暗的 */
  room(dark = 0.42): RGB {
    if (this.r() < dark) return [0.004, 0.006, 0.01];
    const [h, k] = this.pick([[0xffc27a, 0.55], [0xffd9a8, 0.6], [0xffb060, 0.4], [0xbfe0ff, 0.45], [0x9ad0ff, 0.35], [0xff7ac0, 0.35], [0x5ad8ff, 0.32]] as [number, number][]);
    return hex(h, k * this.range(0.5, 1.1));
  }

  /** 有深度的窗洞：窗框、窗台、玻璃 */
  window(f: Frame, a0: number, a1: number, y0: number, y1: number, o: { deep?: number; kind?: number; tint?: RGB; frame?: RGB; split?: number; sill?: boolean } = {}): void {
    const { deep = 0.16, kind = 0, tint = this.room(), frame = [0.12, 0.13, 0.14], split = 2, sill = true } = o;
    const wall = this.wall;
    const [color, extra] = [wall.color, wall.extra];
    // 窗洞四側
    wall.quad([at(f, a0, y0, 0), at(f, a0, y0, -deep), at(f, a0, y1, -deep), at(f, a0, y1, 0)]);
    wall.quad([at(f, a1, y0, -deep), at(f, a1, y0, 0), at(f, a1, y1, 0), at(f, a1, y1, -deep)]);
    wall.quad([at(f, a0, y1, -deep), at(f, a1, y1, -deep), at(f, a1, y1, 0), at(f, a0, y1, 0)]);
    wall.quad([at(f, a0, y0, 0), at(f, a1, y0, 0), at(f, a1, y0, -deep), at(f, a0, y0, -deep)]);
    this.pane(f, a0, a1, y0, y1, -deep, kind, tint);
    if (!this.detail) return;
    const m = this.fine.paint(frame, 'smooth');
    const t = 0.045;
    m.box(f, a0, a1, y0, y0 + t, -deep, -deep + 0.05, 'ft');
    m.box(f, a0, a1, y1 - t, y1, -deep, -deep + 0.05, 'fu');
    for (let i = 0; i <= split; i++) {
      const a = a0 + ((a1 - a0 - t) * i) / split;
      m.box(f, a, a + t, y0, y1, -deep, -deep + 0.05, 'flr');
    }
    if (sill) {
      m.paint(color.map((c) => c * 0.8) as RGB, 'concrete');
      m.box(f, a0 - 0.08, a1 + 0.08, y0 - 0.08, y0, -0.02, 0.09, 'flrtu');
    }
    [wall.color, wall.extra] = [color, extra];
  }

  /** 招牌面：矩形貼上圖集的一格 */
  face(p: [V3, V3, V3, V3], s: Sign, vertical: boolean, gain = 1, sway = 0, phase = 0): void {
    const g = this.sign;
    g.color = [gain, gain, gain];
    g.shade = 1;
    g.extra = [phase, sway, 0, 0];
    const { cols, rows } = vertical ? SIGNS.v : SIGNS.h;
    const [i, j] = [s.id % cols, Math.floor(s.id / cols)];
    const e = 0.003;
    // 圖集上半是橫招、下半是直招；canvas 由上往下，貼圖由下往上
    const v0 = vertical ? 0.5 : 1;
    const y1 = v0 - (j / rows) * 0.5;
    const y0 = y1 - 0.5 / rows;
    g.quad(p, [i / cols + e / cols, y0 + e / rows, (i + 1) / cols - e / cols, y1 - e / rows]);
  }

  /** 會動的廣告螢幕：k 是第幾張廣告 */
  screen(f: Frame, a0: number, a1: number, y0: number, y1: number, d: number, k: number, gain = 0.9): void {
    const g = this.sign;
    g.color = [gain, gain, gain];
    g.shade = 1;
    g.extra = [Math.floor(this.r() * 97) + 1, 0, 1 + k, (a1 - a0) / (y1 - y0)];
    g.quad([at(f, a0, y0, d), at(f, a1, y0, d), at(f, a1, y1, d), at(f, a0, y1, d)], [0, 0, 1, 1]);
  }

  /** 掛在牆上的橫招（燈箱）與它的光 */
  fascia(f: Frame, a0: number, a1: number, y0: number, y1: number, s: Sign, d = 0.2): void {
    this.use('橫式招牌');
    // 圖集的一格是 4:1；太寬就置中，兩側留燈箱底色
    const [w, h] = [a1 - a0, y1 - y0];
    const sw = Math.min(w - 0.1, h * 4.4);
    const m = (a0 + a1) / 2;
    this.wall.paint(hex(0x15171b), 'smooth');
    this.wall.slab(f, a0, a1, y0, y1, 0, d, 0.03);
    this.face([at(f, m - sw / 2, y0 + 0.06, d + 0.012), at(f, m + sw / 2, y0 + 0.06, d + 0.012), at(f, m + sw / 2, y1 - 0.06, d + 0.012), at(f, m - sw / 2, y1 - 0.06, d + 0.012)], s, false, 1, 0, this.r() < 0.06 ? this.r() * 50 + 1 : 0);
    if (this.detail) {
      this.strip(f, a0, a1, y0 - 0.03, y0, d - 0.05, d, s.glow, 1.6);
      // 兩側的燈條與斜出去的角：招牌像裝甲板
      for (const [e, o] of [[a0, -1], [a1, 1]] as const) {
        this.neon([at(f, e - o * 0.35, y1 + 0.07, d), at(f, e, y1 + 0.07, d), at(f, e, y0 + (y1 - y0) * 0.45, d + 0.02)], s.glow, 2.2, 0.018);
        if (w - sw > 0.7) for (let i = 0; i < 3; i++) this.strip(f, e - o * (0.12 + i * 0.1) - 0.02, e - o * (0.12 + i * 0.1) + 0.02, y0 + 0.2, y1 - 0.2 - i * 0.12, d, d + 0.012, s.glow, 1.3 - i * 0.3);
      }
    }
    this.lamp(at(f, a0 + 0.3, (y0 + y1) / 2, d + 0.1), at(f, a1 - 0.3, (y0 + y1) / 2, d + 0.1), [f.wx, -0.25, f.wz], s.glow, w * h * 3.2, 11);
  }

  /** 伸出牆外的直式招牌：兩面都有字，用鐵架固定，微微隨風晃 */
  blade(f: Frame, a: number, y0: number, h: number, w: number, s: Sign, gap = 0.35): void {
    this.use('直式招牌');
    const t = 0.13;
    const [d0, d1] = [gap, gap + w];
    const sway = 0.006 * h;
    this.wall.paint(hex(0x111318), 'smooth', 1, sway);
    this.wall.box(f, a - t, a + t, y0, y0 + h, d0, d1, 'flrtub');
    const e = t + 0.012;
    const phase = this.r() < 0.1 ? this.r() * 50 + 1 : 0;
    // 從兩側看字都是正的
    this.face([at(f, a + e, y0 + 0.05, d1 - 0.04), at(f, a + e, y0 + 0.05, d0 + 0.04), at(f, a + e, y0 + h - 0.05, d0 + 0.04), at(f, a + e, y0 + h - 0.05, d1 - 0.04)], s, true, 1, sway, phase);
    this.face([at(f, a - e, y0 + 0.05, d0 + 0.04), at(f, a - e, y0 + 0.05, d1 - 0.04), at(f, a - e, y0 + h - 0.05, d1 - 0.04), at(f, a - e, y0 + h - 0.05, d0 + 0.04)], s, true, 1, sway, phase);
    if (this.detail) {
      this.glow.extra = [0, 0, 0, 0];
      this.strip(f, a - t, a + t, y0, y0 + h, d1, d1 + 0.03, s.glow, 1.8);
      this.fine.paint(hex(0x24272c), 'smooth');
      for (const y of [y0 + h * 0.15, y0 + h * 0.85]) this.fine.box(f, a - 0.03, a + 0.03, y, y + 0.06, 0, d0, 'lrtu');
    }
    this.lamp(at(f, a, y0 + 0.2, d1 + 0.05), at(f, a, y0 + h - 0.2, d1 + 0.05), [0, 0, 0], s.glow, w * h * 2.2, 11, phase);
  }

  /** 冷氣室外機 */
  aircon(f: Frame, a: number, y: number, d = 0): void {
    if (!this.detail) return;
    this.use('冷氣室外機');
    const m = this.fine.paint(hex(this.pick([0xb9bbb6, 0xa7a9a2, 0xc6c2b4, 0x8f9391]), this.range(0.5, 0.9)), 'smooth');
    m.slab(f, a, a + 0.82, y, y + 0.56, d + 0.12, d + 0.44, 0.02);
    m.paint(hex(0x16181a), 'louvre');
    m.lathe({ ...shift(f, a + 0.3, y + 0.28, d + 0.445), wx: f.wx, wz: f.wz }, 0, 0, [[0.001, 0]], 3, false);
    const c = shift(f, a + 0.3, y + 0.28, d + 0.446);
    const ring: V3[] = Array.from({ length: 13 }, (_, i) => at(c, Math.cos((i / 12) * 6.283) * 0.22, Math.sin((i / 12) * 6.283) * 0.22, 0));
    const n: V3 = [f.wx, 0, f.wz];
    const mid = m.vertex(at(c, 0, 0, 0), n, 0, 0);
    const first = m.vertices;
    for (const p of ring) m.vertex(p, n, p[1], p[0]);
    for (let i = 0; i < 12; i++) m.tri(mid, first + i, first + i + 1);
    m.paint(hex(0x3a3d40), 'smooth');
    for (const x of [0.1, 0.66]) m.box(f, a + x, a + x + 0.05, y - 0.05, y, d, d + 0.44, 'flrtu');
    // 排水管沿牆往下
    if (this.r() < 0.6) {
      m.paint(hex(0xc9c6b8, 0.5));
      m.tube([at(f, a + 0.75, y + 0.1, d + 0.12), at(f, a + 0.95, y - 0.2, d + 0.05), at(f, a + 0.95, y - this.range(0.8, 2.4), d + 0.05)], 0.016, 4);
    }
  }

  /** 牆上的管線束 */
  pipes(f: Frame, a: number, y0: number, y1: number, n = 3): void {
    if (!this.detail) return;
    this.use('外露管線');
    for (let i = 0; i < n; i++) {
      const r = this.range(0.025, 0.07);
      this.fine.paint(hex(this.pick([0x6f7478, 0x8a5a3a, 0x3c4a52, 0xa39d8a]), 0.7), 'smooth');
      const x = a + i * 0.17;
      const bend = this.range(y0 + 0.5, y1 - 0.5);
      this.fine.tube([at(f, x, y0, 0.07), at(f, x, bend, 0.07), at(f, x + 0.12, bend + 0.15, 0.09), at(f, x + 0.12, y1, 0.09)], r, 6);
    }
  }

  /** 牆與牆、桿與桿之間的電線 */
  cable(a: V3, b: V3, drop: number, n = 1, r = 0.012): void {
    if (!this.detail) return;
    this.use('電線');
    for (let i = 0; i < n; i++) {
      const o = i * 0.09;
      this.fine.paint(hex(0x08090a), 'smooth', 1, drop * 0.16);
      this.fine.tube(sag([a[0], a[1] - o, a[2]], [b[0], b[1] - o * 1.3, b[2]], drop * (1 + i * 0.17), 9), r, 3);
    }
  }

  solid(f: Frame, a0: number, a1: number, y0: number, y1: number, d0: number, d1: number): void {
    const [x, y, z] = at(f, (a0 + a1) / 2, (y0 + y1) / 2, (d0 + d1) / 2);
    this.solids.push({ x, y, z, hx: (a1 - a0) / 2, hy: (y1 - y0) / 2, hz: (d1 - d0) / 2, yaw: Math.atan2(f.wx, f.wz) });
  }
  sign4(trade: Trade | null): Sign {
    // 最近用過的先跳過：同一家店不會在視線裡重複出現
    const list = signsOf(trade);
    const age = (s: Sign) => this.recent.lastIndexOf(s.id);
    const fresh = list.filter((s) => age(s) < 0);
    const s = this.pick(fresh.length ? fresh : list.filter((a) => list.every((b) => age(a) <= age(b))));
    this.recent.push(s.id);
    if (this.recent.length > 34) this.recent.shift();
    return s;
  }
}
export { turn };
