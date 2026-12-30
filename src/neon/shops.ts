import { Kit, NEON } from './kit';
import { at, hex, shift, type Frame, type Layer, type Mesh, type V3 } from './mesh';
import { lanterns } from './modules';
import type { Trade } from './signs';

/** 一間店面：在騎樓後面，牆面在 d = 0，往屋內是負的。回傳門口灑出來的光 */
export interface Shop {
  trades: Trade[];
  build: (k: Kit, f: Frame, w: number, h: number) => { hue: number; power: number };
}
type P = [number, number];
/** 店裡的深度 */
const DEEP = 3.3;
const TAU = Math.PI * 2;
const DARK = 0x14181e;

/** 一圈點：f 面向街道、h 平放 */
export const ring = (f: Frame, a: number, y: number, d: number, r: number, plane: 'f' | 'h' = 'f', n = 24, from = 0, to = TAU): V3[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const g = from + ((to - from) * i) / n;
    return plane === 'f' ? at(f, a + Math.cos(g) * r, y + Math.sin(g) * r, d) : at(f, a + Math.cos(g) * r, y, d + Math.sin(g) * r);
  });

// ── 門口的形狀：凸多邊形，逆時針 ─────────────────────────

const LOW = 0.06;
const SHAPES = {
  /** 切角 */
  cut: (w: number, h: number): P[] => [[0.55, LOW], [w - 0.55, LOW], [w - 0.22, 0.5], [w - 0.22, h - 0.75], [w - 0.75, h - 0.25], [0.75, h - 0.25], [0.22, h - 0.75], [0.22, 0.5]],
  /** 六角 */
  hex: (w: number, h: number): P[] => [[0.85, LOW], [w - 0.85, LOW], [w - 0.18, h * 0.48], [w - 0.85, h - 0.22], [0.85, h - 0.22], [0.18, h * 0.48]],
  /** 上寬下窄 */
  wedge: (w: number, h: number): P[] => [[0.8, LOW], [w - 0.8, LOW], [w - 0.2, h - 0.25], [0.2, h - 0.25]],
  /** 斜的 */
  slant: (w: number, h: number): P[] => [[0.25, LOW], [w - 1.0, LOW], [w - 0.25, h - 0.9], [w - 0.25, h - 0.25], [1.0, h - 0.25], [0.25, 1.0]],
  /** 半圓拱 */
  arch: (w: number, h: number): P[] => {
    const r = Math.min(w / 2 - 0.25, h - 1.0);
    const y = h - 0.22 - r;
    const [l, q] = [w / 2 - r, w / 2 + r];
    return [[l, LOW], [q, LOW], ...Array.from({ length: 17 }, (_, i): P => [w / 2 + Math.cos((i / 16) * Math.PI) * r, y + Math.sin((i / 16) * Math.PI) * r])];
  },
  /** 圓洞，底部切平 */
  moon: (w: number, h: number): P[] => {
    const r = Math.min(w / 2 - 0.2, h / 2 + 0.05);
    const y = h - 0.18 - r;
    const g = Math.asin(Math.max(-1, Math.min(1, (LOW - y) / r)));
    return Array.from({ length: 29 }, (_, i): P => {
      const q = g + ((Math.PI - 2 * g) * i) / 28;
      return [w / 2 + Math.cos(q) * r, y + Math.sin(q) * r];
    });
  },
} satisfies Record<string, (w: number, h: number) => P[]>;

/** 門面：整片牆挖出一個多邊形的洞，洞口有厚度，沿著邊緣一圈光 */
export function portal(k: Kit, f: Frame, w: number, h: number, shape: keyof typeof SHAPES, color: number, layer: Layer, hue: number, o: { deep?: number; gain?: number; twin?: number; thick?: number } = {}): P[] {
  const { deep = 0.32, gain = 2.2, twin, thick = 0.026 } = o;
  const pts = SHAPES[shape](w, h);
  const c: P = [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  const angle = (p: P) => (Math.atan2(p[1] - c[1], p[0] - c[0]) + TAU) % TAU;
  const all = [...pts, [0, 0] as P, [w, 0] as P, [w, h] as P, [0, h] as P].map(angle).sort((a, b) => a - b).filter((g, i, l) => !i || g - l[i - 1] > 1e-4);
  const inner = (g: number): P => {
    const [x, y] = [Math.cos(g), Math.sin(g)];
    let best = 1e9;
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length];
      const [ex, ey] = [q[0] - p[0], q[1] - p[1]];
      const den = x * ey - y * ex;
      if (Math.abs(den) < 1e-9) return;
      const t = ((p[0] - c[0]) * ey - (p[1] - c[1]) * ex) / den;
      const u = ((p[0] - c[0]) * y - (p[1] - c[1]) * x) / den;
      if (t > 0 && u > -1e-6 && u < 1 + 1e-6) best = Math.min(best, t);
    });
    return [c[0] + x * best, c[1] + y * best];
  };
  const outer = (g: number): P => {
    const [x, y] = [Math.cos(g), Math.sin(g)];
    const t = Math.min(x > 1e-9 ? (w - c[0]) / x : x < -1e-9 ? -c[0] / x : 1e9, y > 1e-9 ? (h - c[1]) / y : y < -1e-9 ? -c[1] / y : 1e9);
    return [c[0] + x * t, c[1] + y * t];
  };
  const m = k.wall.paint(hex(color), layer);
  const n: V3 = [f.wx, 0, f.wz];
  const put = (p: P) => m.vertex(at(f, p[0], p[1], 0), n, p[0], p[1] + f.y);
  all.forEach((g, i) => {
    const q = all[(i + 1) % all.length];
    const v = [outer(g), outer(q), inner(q), inner(g)].map(put);
    m.tri(v[0], v[1], v[2]);
    m.tri(v[0], v[2], v[3]);
  });
  m.paint(hex(color, 0.8), 'smooth');
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    m.quad([at(f, p[0], p[1], -deep), at(f, p[0], p[1], 0), at(f, q[0], q[1], 0), at(f, q[0], q[1], -deep)]);
  });
  const loop = (s: number, d: number): V3[] => [...pts, pts[0]].map((p) => at(f, c[0] + (p[0] - c[0]) * s, c[1] + (p[1] - c[1]) * s, d));
  k.neon(loop(1.012, 0.025), hue, gain, thick);
  if (twin !== undefined) k.neon(loop(0.985, -deep + 0.03), twin, gain * 0.7, thick * 0.77);
  return pts;
}

/** 店裡的空間：背牆、兩側、天花板與地板。floor 是地板的顏色 */
export function shell(k: Kit, f: Frame, w: number, h: number, color: number, layer: Layer = 'panel', deep = DEEP, floor = 0x101318): void {
  const m = k.wall.paint(hex(color), layer);
  m.wall(f, 0.04, w - 0.04, 0, h, -deep);
  m.quad([at(f, 0.04, 0, -0.02), at(f, 0.04, 0, -deep), at(f, 0.04, h, -deep), at(f, 0.04, h, -0.02)]);
  m.quad([at(f, w - 0.04, 0, -deep), at(f, w - 0.04, 0, -0.02), at(f, w - 0.04, h, -0.02), at(f, w - 0.04, h, -deep)]);
  m.paint(hex(DARK), 'smooth');
  m.quad([at(f, 0, h - 0.02, -deep), at(f, w, h - 0.02, -deep), at(f, w, h - 0.02, -0.02), at(f, 0, h - 0.02, -0.02)]);
  m.paint(hex(floor), 'smooth');
  m.box(f, 0, w, 0, 0.05, -deep, 0, 'tf');
}
/** 室內的光 */
const inside = (k: Kit, f: Frame, w: number, y: number, hue: number, power: number, d = -1.6): void => k.lamp(at(f, w * 0.25, y, d), at(f, w * 0.75, y, d), [0, 0, 0], hue, power, 7);

// ── 零件 ─────────────────────────────────────

/** 立體的全息投影：線條與菲涅耳的光，繞著 (a, d) 的直軸慢慢轉 */
function ghost(k: Kit, f: Frame, a: number, y: number, d: number, hue: number, gain: number, draw: (m: Mesh, g: Frame) => void): void {
  if (!k.holo) return;
  const m = k.holo.paint(hex(hue, gain));
  m.extra = [k.r() * 20 + 1, 0, 12, 0];
  const from = m.vertices;
  const g = shift(f, a, y, d);
  draw(m, g);
  m.spin(from, g.x, g.z);
}
/** 投影的底座：一圈光與往上的光束 */
function emitter(k: Kit, f: Frame, a: number, y: number, d: number, hue: number, r = 0.28): void {
  k.fine.paint(hex(0x20262e), 'smooth');
  k.fine.lathe(shift(f, 0, y, 0), a, d, [[r * 1.25, 0], [r * 1.25, 0.05], [r * 0.9, 0.09]], 16);
  k.neon(ring(f, a, y + 0.095, d, r * 0.95, 'h', 16), hue, 2.4, 0.014);
}
/** 平面的全息介面 */
export function hud(k: Kit, f: Frame, a0: number, a1: number, y0: number, y1: number, d: number, hue: number, gain = 0.9): void {
  if (!k.holo) return;
  k.holo.paint(hex(hue, gain));
  k.holo.extra = [k.r() * 90 + 1, 0, 13, (a1 - a0) / (y1 - y0)];
  k.holo.quad([at(f, a0, y0, d), at(f, a1, y0, d), at(f, a1, y1, d), at(f, a0, y1, d)], [0, 0, 1, 1]);
}
/** 人形：試衣間的假人、義體、投影裡的人都用它 */
function figure(m: Mesh, f: Frame, a: number, d: number, s = 1, seg = 10): void {
  const l = (p: [number, number][], x: number, n = seg) => m.lathe(f, a + x * s, d, p.map(([r, y]) => [r * s, y * s]), n);
  for (const x of [-0.1, 0.1]) l([[0.05, 0], [0.055, 0.1], [0.07, 0.38], [0.055, 0.48], [0.09, 0.8], [0.08, 0.9]], x);
  l([[0.13, 0.84], [0.15, 0.95], [0.11, 1.12], [0.16, 1.38], [0.15, 1.46], [0.05, 1.5], [0.05, 1.56], [0.09, 1.62], [0.1, 1.72], [0.07, 1.8], [0.01, 1.83]], 0, seg + 2);
  for (const x of [-1, 1]) m.tube([at(f, a + x * 0.17 * s, 1.42 * s, d), at(f, a + x * 0.25 * s, 1.12 * s, d), at(f, a + x * 0.23 * s, 0.82 * s, d + 0.06 * s)], 0.042 * s, 6, true);
}
/** 機械手臂：底座、三節、夾爪。to 是手腕的位置 */
function arm(k: Kit, f: Frame, a: number, y: number, d: number, to: V3, hue: number, color = 0xc4ccd2): void {
  const [x, z, q] = to;
  const elbow: V3 = [(a + x) / 2 + (a - x) * 0.18, Math.max(y, z) + 0.5, (d + q) / 2];
  k.wall.paint(hex(color, 0.6), 'smooth');
  k.wall.lathe(shift(f, 0, y, 0), a, d, [[0.2, 0], [0.2, 0.08], [0.12, 0.14], [0.11, 0.3]], 14);
  const j: V3[] = [[a, y + 0.3, d], elbow, to];
  for (let i = 0; i < 2; i++) k.wall.tube([at(f, ...j[i]), at(f, ...j[i + 1])], i ? 0.05 : 0.07, 8, true);
  k.fine.paint(hex(0x181c22), 'smooth');
  for (const [i, p] of j.entries()) k.fine.lathe(shift(f, 0, p[1] - 0.1, 0), p[0], p[2], [[0.02, 0], [0.09 - i * 0.012, 0.04], [0.1 - i * 0.012, 0.1], [0.09 - i * 0.012, 0.16], [0.02, 0.2]], 10);
  if (k.detail) {
    k.neon([at(f, a, y + 0.32, d + 0.075), at(f, elbow[0], elbow[1], elbow[2] + 0.075)], hue, 1.8, 0.01);
    k.fine.paint(hex(color, 0.4), 'smooth');
    for (const e of [-0.06, 0.06]) k.fine.tube([at(f, x, z, q), at(f, x + e, z - 0.1, q), at(f, x + e * 0.5, z - 0.2, q)], 0.014, 5, true);
  }
}
/** 裝著發光液體的玻璃槽：氣泡往上冒 */
function tank(k: Kit, f: Frame, a: number, d: number, r: number, y0: number, y1: number, hue: number, gain = 0.9): void {
  const g = k.glass;
  g.color = hex(hue, gain);
  g.shade = 1;
  g.extra = [Math.floor(k.r() * 997), 7, 1, y1 - y0];
  g.lathe(shift(f, 0, y0, 0), a, d, [[r, 0], [r, y1 - y0]], k.detail ? 18 : 10, false);
  k.wall.paint(hex(0x2a3038), 'smooth');
  k.wall.lathe(shift(f, 0, y0 - 0.12, 0), a, d, [[r * 1.18, 0], [r * 1.18, 0.09], [r * 1.02, 0.14]], 16);
  k.wall.lathe(shift(f, 0, y1 - 0.02, 0), a, d, [[r * 1.02, 0], [r * 1.18, 0.05], [r * 1.18, 0.14]], 16);
  if (k.detail) for (const y of [y0 + 0.04, y1 - 0.04]) k.neon(ring(f, a, y, d, r * 1.06, 'h', 16), hue, 2.2, 0.012);
}
/** 會動的面板：5 伺服器、6 蜂巢格、8 資料流 */
const panel = (k: Kit, f: Frame, a0: number, a1: number, y0: number, y1: number, d: number, kind: 5 | 6 | 8, hue: number, gain = 1): void => k.pane(f, a0, a1, y0, y1, d, kind, hex(hue, gain));

/** 無人機：機身、四個涵道 */
function drone(k: Kit, f: Frame, a: number, y: number, d: number, s: number, hue: number): void {
  const m = k.fine.paint(hex(0x39424c), 'smooth');
  m.slab(f, a - 0.16 * s, a + 0.16 * s, y - 0.05 * s, y + 0.06 * s, d - 0.2 * s, d + 0.2 * s, 0.03 * s);
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    const [p, q] = [a + x * 0.27 * s, d + z * 0.25 * s];
    k.fine.paint(hex(0x20262c), 'smooth');
    k.fine.tube(ring(f, p, y + 0.02 * s, q, 0.14 * s, 'h', 12), 0.022 * s, 5);
    k.fine.tube([at(f, a, y, d), at(f, p, y + 0.01 * s, q)], 0.02 * s, 4);
  }
  k.strip(f, a - 0.1 * s, a + 0.1 * s, y - 0.015 * s, y + 0.02 * s, d + 0.2 * s, d + 0.215 * s, hue, 3);
}
/** 磁浮機車：流線的車身、前後兩個發光的浮力環 */
function hoverbike(k: Kit, f: Frame, a: number, y: number, d: number, color: number, hue: number): void {
  const L = 1.05;
  k.wall.paint(hex(color, 0.55), 'smooth');
  const body = (lift: number, wide: number, tall: number) => k.wall.surface((u, v) => {
    const x = -L + v * L * 2;
    const t = Math.sin(Math.PI * Math.min(1, Math.max(0, v))) ** 0.55;
    const g = u * TAU;
    return at(f, a + x, y + lift + 0.12 * Math.sin(v * 5.2 + 0.4) + Math.sin(g) * tall * (t + 0.03), d - Math.cos(g) * wide * (t + 0.03));
  }, 14, k.detail ? 18 : 8, [1, 2]);
  body(0.42, 0.17, 0.16);
  k.wall.paint(hex(0x0c0e12), 'smooth');
  k.wall.surface((u, v) => {
    const g = u * TAU;
    const t = Math.sin(Math.PI * v) ** 0.6 + 0.03;
    return at(f, a - 0.75 + v * 0.95, y + 0.6 - v * 0.07 + Math.sin(g) * 0.06 * t, d - Math.cos(g) * 0.13 * t);
  }, 10, 8);
  for (const x of [-0.82, 0.82]) {
    k.fine.paint(hex(0x262c34), 'smooth');
    k.fine.tube(ring(f, a + x, y + 0.26, d, 0.27, 'f', 20), 0.05, 7);
    k.neon(ring(f, a + x, y + 0.26, d + 0.045, 0.21, 'f', 20), hue, 2.6, 0.014);
    k.neon(ring(f, a + x, y + 0.26, d - 0.045, 0.21, 'f', 20), hue, 2.6, 0.014);
  }
  k.fine.paint(hex(0x9aa2aa), 'smooth');
  k.fine.tube([at(f, a + 0.55, y + 0.62, d - 0.32), at(f, a + 0.42, y + 0.82, d - 0.12), at(f, a + 0.42, y + 0.82, d + 0.12), at(f, a + 0.55, y + 0.62, d + 0.32)], 0.018, 5);
  k.strip(f, a + 0.98, a + 1.04, y + 0.32, y + 0.36, d - 0.1, d + 0.1, 0xffffff, 4);
}
/** 底座：圓形展示台 */
function plinth(k: Kit, f: Frame, a: number, d: number, r: number, y: number, hue: number): void {
  k.wall.paint(hex(0x20252c), 'smooth');
  k.wall.lathe(f, a, d, [[r, 0], [r, y - 0.05], [r * 0.94, y]], 24);
  k.neon(ring(f, a, y + 0.005, d, r * 0.9, 'h', 28), hue, 2.4, 0.016);
}
/** 吧台：檯面底下有光 */
function counter(k: Kit, f: Frame, a0: number, a1: number, d: number, hue: number, color = 0x232932, y = 1.0): void {
  k.wall.paint(hex(color), 'smooth');
  k.wall.slab(f, a0, a1, 0.05, y - 0.12, d - 0.5, d, 0.05);
  k.wall.paint(hex(0x3a424c), 'smooth');
  k.wall.slab(f, a0 - 0.06, a1 + 0.06, y - 0.06, y, d - 0.56, d + 0.12, 0.02);
  k.strip(f, a0, a1, y - 0.1, y - 0.07, d - 0.02, d + 0.02, hue, 2.4);
  k.strip(f, a0 + 0.05, a1 - 0.05, 0.06, 0.09, d - 0.01, d + 0.02, hue, 1.4);
}
/** 一盞懸空的圓環吊燈 */
export const halo = (k: Kit, f: Frame, a: number, y: number, d: number, r: number, hue: number, gain = 2.2): void => k.neon(ring(f, a, y, d, r, 'h', 28), hue, gain, 0.022);

// ── 店面 ─────────────────────────────────────

export const SHOPFRONT: Record<string, Shop> = {
  /** 打烊：能量閘門。一定要放第一個 */
  能量閘門: { trades: ['life', 'moto', 'store'], build: (k, f, w, h) => {
    const hue = k.pick([NEON.red, NEON.amber, NEON.violet]);
    portal(k, f, w, h, 'cut', 0x2a2f36, 'panel', hue, { gain: 0.9 });
    k.wall.paint(hex(0x1c2026), 'smooth');
    // 一片片交錯的裝甲板
    const n = 7;
    for (let i = 0; i < n; i++) k.wall.slab(f, 0.15, w - 0.15, (h * i) / n + 0.02, (h * (i + 1)) / n - 0.03, -0.5, i % 2 ? -0.22 : -0.28, 0.05);
    k.strip(f, 0.3, w - 0.3, h * 0.5 - 0.015, h * 0.5 + 0.015, -0.24, -0.2, hue, 1.6);
    if (k.holo) {
      k.holo.paint(hex(hue, 0.3));
      k.holo.extra = [2, 0, 11, (w - 0.9) / 0.5];
      k.holo.quad([at(f, 0.45, 1.25, -0.12), at(f, w - 0.45, 1.25, -0.12), at(f, w - 0.45, 1.65, -0.12), at(f, 0.45, 1.65, -0.12)], [0, 0, 1, 1]);
    }
    return { hue, power: 3 };
  } },
  義體改裝艙: { trades: ['med'], build: (k, f, w, h) => {
    portal(k, f, w, h, 'hex', 0x1b2428, 'panel', NEON.green, { twin: NEON.cyan });
    shell(k, f, w, h, 0x26343a);
    panel(k, f, 0.2, w - 0.2, 0.3, h - 0.5, -DEEP + 0.03, 8, 0x18c0b0, 0.5);
    // 養護槽裡站著一具具義體
    const n = w > 5.4 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const a = w * ((i + 0.75) / (n + 0.5));
      k.wall.paint(hex(0xd8e0e4, 0.8), 'smooth');
      figure(k.wall, shift(f, 0, 0.42, 0), a, -2.35, 1, k.detail ? 10 : 6);
      k.neon([at(f, a, 1.2, -2.2), at(f, a, 1.85, -2.18)], NEON.green, 3, 0.012);
      // 槽是透明的：用投影的材質畫，看得到裡面
      ghost(k, f, a, 0.3, -2.35, 0x20ffc0, 0.8, (m, g) => m.lathe(g, 0, 0, [[0.46, 0], [0.46, 2.35]], 22, false));
      k.wall.paint(hex(0x2a3038), 'smooth');
      for (const y of [0.05, 2.6]) k.wall.lathe(shift(f, 0, y, 0), a, -2.35, [[0.54, 0], [0.54, 0.2], [0.46, 0.27]], 20);
      for (const y of [0.33, 2.58]) k.neon(ring(f, a, y, -2.35, 0.5, 'h', 20), NEON.green, 2.4, 0.016);
    }
    arm(k, f, w * 0.5 + 0.7, 0.05, -1.1, [w * 0.5, 1.35, -1.4], NEON.green);
    k.wall.paint(hex(0x30383e), 'smooth');
    k.wall.slab(f, w * 0.5 - 1.15, w * 0.5 + 0.35, 0.45, 0.62, -1.5, -0.8, 0.05);
    k.strip(f, w * 0.5 - 1.1, w * 0.5 + 0.3, 0.4, 0.44, -0.84, -0.8, NEON.green, 2);
    hud(k, f, w * 0.5 - 1.1, w * 0.5 - 0.1, 1.5, 2.2, -0.7, NEON.cyan, 0.8);
    inside(k, f, w, 2.8, 0x40ffd0, 16);
    return { hue: 0x50ffd0, power: 20 };
  } },
  晶片水冷機房: { trades: ['tech'], build: (k, f, w, h) => {
    portal(k, f, w, h, 'cut', 0x161b24, 'panel', NEON.cyan, { twin: 0x4a78ff });
    shell(k, f, w, h, 0x1c2430);
    // 兩排機櫃往裡面排，中間一條走道
    for (const s of [0, 1]) for (let i = 0; i < 3; i++) {
      const d = -0.75 - i * 0.9;
      const [a0, a1] = s ? [w - 0.35 - w * 0.27 + i * 0.12, w - 0.1] : [0.1, 0.35 + w * 0.27 - i * 0.12];
      k.wall.paint(hex(0x1a2028), 'smooth');
      k.wall.box(f, a0, a1, 0.05, 2.75, d - 0.6, d, 'flrt');
      panel(k, f, a0 + 0.06, a1 - 0.06, 0.15, 2.65, d + 0.012, 5, i % 2 ? 0x30a0ff : 0x30ffe0, 1);
      const e = s ? a0 : a1;
      k.strip(f, e - 0.012, e + 0.012, 0.1, 2.72, d - 0.02, d + 0.015, NEON.cyan, 2);
    }
    // 冷卻液管
    for (const [i, c] of [NEON.cyan, 0x3868ff, NEON.cyan].entries()) k.neon([at(f, 0.2, 2.95 + i * 0.15, -0.6), at(f, w * 0.4, 2.95 + i * 0.15, -0.6), at(f, w * 0.5, 3.1 + i * 0.12, -1.2), at(f, w * 0.6, 2.95 + i * 0.15, -0.6), at(f, w - 0.2, 2.95 + i * 0.15, -0.6)], c, 1.6, 0.032);
    // 中間投影出一顆晶片
    plinth(k, f, w / 2, -1.7, 0.45, 0.7, NEON.cyan);
    ghost(k, f, w / 2, 1.45, -1.7, NEON.cyan, 1, (m, g) => {
      for (const y of [-0.08, 0.08]) m.tube([[-0.38, -0.38], [0.38, -0.38], [0.38, 0.38], [-0.38, 0.38], [-0.38, -0.38]].map(([a, d]) => at(g, a, y, d)), 0.016, 4);
      m.box(g, -0.22, 0.22, -0.05, 0.05, -0.22, 0.22, 'flrbtu');
      for (let i = -3; i <= 3; i++) for (const s of [-1, 1]) {
        m.tube([at(g, i * 0.1, 0, s * 0.38), at(g, i * 0.1, -0.12, s * 0.52)], 0.01, 3);
        m.tube([at(g, s * 0.38, 0, i * 0.1), at(g, s * 0.52, -0.12, i * 0.1)], 0.01, 3);
      }
    });
    inside(k, f, w, 2.6, 0x40b8ff, 12);
    return { hue: 0x50c8ff, power: 18 };
  } },
  無人機巢: { trades: ['drone', 'tech'], build: (k, f, w, h) => {
    const hue = NEON.violet;
    portal(k, f, w, h, 'slant', 0x1d1a28, 'panel', hue, { twin: NEON.amber });
    shell(k, f, w, h, 0x201c2c);
    // 六角形的停機格，一格一台
    const s = 0.62;
    let i = 0;
    for (let y = 0.75, row = 0; y < h - 0.6; y += s * 1.5, row++)
      for (let a = 0.75 + (row % 2) * s * 0.88; a < w - 0.6; a += s * 1.76, i++) {
        const c = i % 4 === 1 ? NEON.amber : hue;
        const six = (r: number, d: number) => ring(f, a, y, d, r, 'f', 6, Math.PI / 6, Math.PI / 6 + TAU);
        k.wall.paint(hex(0x3a3648), 'smooth');
        k.wall.tube(six(s * 0.95, -1.9), 0.07, 5);
        k.neon(six(s * 0.82, -1.86), c, 1.7, 0.014);
        panel(k, f, a - s * 0.6, a + s * 0.6, y - s * 0.62, y + s * 0.62, -2.5, 6, c, 0.35);
        if (i % 3 !== 2) drone(k, f, a, y - 0.05, -1.95, 0.95, c);
      }
    // 一台正飛出來
    drone(k, f, w * 0.55, 2.3, -0.5, 1.5, NEON.amber);
    k.lamp(at(f, w * 0.55, 2.1, -0.4), at(f, w * 0.55, 2.1, -0.4), [0, 0, 0], NEON.amber, 4, 4);
    inside(k, f, w, 3.1, 0x9a70ff, 13, -1.0);
    return { hue: 0xa070ff, power: 18 };
  } },
  量子手搖: { trades: ['drink'], build: (k, f, w, h) => {
    portal(k, f, w, h, 'arch', 0x221a2a, 'smooth', NEON.magenta, { twin: NEON.cyan });
    shell(k, f, w, h, 0x2a2034, 'smooth');
    // 一整排發光的茶湯
    const tea = [0xff8a30, 0x30ffb0, 0xff4aa0, 0x40c8ff, 0xffd040, 0xa060ff];
    const n = Math.max(4, Math.floor((w - 0.9) / 0.62));
    for (let i = 0; i < n; i++) tank(k, f, 0.6 + ((w - 1.2) * i) / (n - 1), -2.75, 0.2, 1.25, 2.95, tea[i % 6], 0.85);
    k.wall.paint(hex(0x15121c), 'smooth');
    k.wall.box(f, 0.1, w - 0.1, 0.05, 1.12, -3.2, -2.4, 'ft');
    counter(k, f, 0.7, w - 0.7, -0.75, NEON.magenta, 0x2a2034);
    arm(k, f, w * 0.3, 1.0, -1.05, [w * 0.44, 1.55, -0.9], NEON.cyan, 0xe4e8f0);
    // 做好的飲料
    for (let i = 0; i < 4; i++) {
      const a = w * 0.6 + i * 0.24;
      if (a > w - 0.85) break;
      k.glow.paint(hex(tea[(i * 2 + 1) % 6], 1.1));
      k.glow.lathe(shift(f, 0, 1.0, 0), a, -0.85, [[0.045, 0], [0.065, 0.2]], 10);
    }
    halo(k, f, w / 2, h - 0.6, -1.5, Math.min(1.1, w * 0.24), NEON.magenta);
    ghost(k, f, w * 0.72, 1.95, -0.6, NEON.cyan, 0.9, (m, g) => {
      m.lathe(shift(g, 0, -0.35, 0), 0, 0, [[0.17, 0], [0.25, 0.6], [0.27, 0.62], [0.2, 0.72]], 14, false);
      m.tube([at(g, 0.02, 0.1, 0), at(g, 0.12, 0.72, 0)], 0.022, 5);
      for (let i = 0; i < 7; i++) m.lathe(shift(g, 0, -0.3 + (i % 3) * 0.08, 0), Math.cos(i * 2.4) * 0.1, Math.sin(i * 2.4) * 0.1, [[0.01, 0], [0.035, 0.035], [0.01, 0.07]], 6);
    });
    inside(k, f, w, 2.9, 0xff70c0, 14, -1.2);
    return { hue: 0xff80c8, power: 20 };
  } },
  合成食堂: { trades: ['food'], build: (k, f, w, h) => {
    portal(k, f, w, h, 'wedge', 0x2a1c18, 'panel', NEON.amber, { twin: NEON.red });
    shell(k, f, w, h, 0x33241e);
    // 培養槽
    const n = w > 5.4 ? 4 : 3;
    for (let i = 0; i < n; i++) tank(k, f, w * ((i + 0.7) / (n + 0.4)), -2.7, 0.34, 1.2, 2.9, i % 2 ? 0xff7a30 : 0xffb040, 0.8);
    k.wall.paint(hex(0x1c1614), 'smooth');
    k.wall.box(f, 0.1, w - 0.1, 0.05, 1.08, -3.2, -2.2, 'ft');
    counter(k, f, 0.75, w - 0.75, -0.7, NEON.amber, 0x34221c);
    arm(k, f, w * 0.72, 1.0, -1.05, [w * 0.6, 1.4, -0.9], NEON.amber, 0xe0c8a0);
    for (let a = 1.1; a < w - 1; a += 0.85) {
      k.fine.paint(hex(0x30343a), 'smooth');
      k.fine.lathe(shift(f, 0, 1.0, 0), a, -0.75, [[0.09, 0], [0.17, 0.1], [0.18, 0.12]], 12, false);
      k.steam.push(at(f, a, 1.2, -0.75));
      // 懸浮的椅子
      k.fine.paint(hex(0x3c2a22), 'smooth');
      k.fine.lathe(shift(f, 0, 0.5, 0), a, -0.1, [[0.12, 0], [0.19, 0.05], [0.19, 0.11]], 12);
      k.neon(ring(f, a, 0.49, -0.1, 0.12, 'h', 12), NEON.amber, 2.6, 0.014);
    }
    // 投影出來的一碗麵
    ghost(k, f, w * 0.35, 2.05, -0.65, 0xffa040, 1, (m, g) => {
      m.lathe(shift(g, 0, -0.3, 0), 0, 0, [[0.14, 0], [0.16, 0.05], [0.4, 0.3], [0.42, 0.34]], 18, false);
      for (let i = 0; i < 4; i++) m.tube(Array.from({ length: 9 }, (_, j) => at(g, Math.sin(j * 1.3 + i) * 0.26, 0.04 + Math.sin(j * 2.1 + i * 2) * 0.04, Math.cos(j * 1.7 + i) * 0.26)), 0.018, 4);
      for (const x of [0.06, 0.13]) m.tube([at(g, x, 0.02, 0.05), at(g, x + 0.3, 0.6, -0.1)], 0.012, 4);
    });
    inside(k, f, w, 2.9, 0xffa050, 14, -1.3);
    return { hue: 0xffa850, power: 22 };
  } },
  記憶當舖: { trades: ['mind'], build: (k, f, w, h) => {
    portal(k, f, w, h, 'moon', 0x1c1424, 'smooth', NEON.magenta, { twin: NEON.violet, deep: 0.45 });
    shell(k, f, w, h, 0x1c1628, 'smooth');
    // 整牆的記憶膠囊
    panel(k, f, 0.1, w - 0.1, 0.1, h - 0.1, -DEEP + 0.04, 6, 0xd040ff, 0.75);
    const n = w > 5 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const [a, d] = [w * ((i + 0.8) / (n + 0.6)), i % 2 ? -1.7 : -1.1];
      const c = i % 2 ? NEON.magenta : 0xa070ff;
      k.wall.paint(hex(0x241c30), 'smooth');
      k.wall.lathe(f, a, d, [[0.3, 0.05], [0.16, 0.2], [0.14, 0.85], [0.3, 1.0]], 16);
      emitter(k, f, a, 1.0, d, c, 0.24);
      // 頭像
      ghost(k, f, a, 1.3, d, c, 1.1, (m, g) => {
        m.lathe(g, 0, 0, [[0.2, -0.12], [0.09, 0.02], [0.08, 0.14], [0.15, 0.24], [0.19, 0.42], [0.18, 0.58], [0.1, 0.68], [0.01, 0.71]], 14, false);
        m.box(g, -0.025, 0.025, 0.3, 0.42, 0.15, 0.23, 'flrtu');
        for (const y of [0.3, 0.5]) m.tube(ring(g, 0, y, 0, 0.3, 'h', 20), 0.008, 3);
      });
    }
    inside(k, f, w, 2.7, 0xd060ff, 13);
    return { hue: 0xe060ff, power: 18 };
  } },
  虛擬沉浸艙: { trades: ['vr', 'game'], build: (k, f, w, h) => {
    portal(k, f, w, h, 'cut', 0x101a26, 'panel', 0x3a8cff, { twin: NEON.magenta });
    shell(k, f, w, h, 0x14202e);
    panel(k, f, 0.15, w - 0.15, 0.2, h - 0.3, -DEEP + 0.03, 8, 0x3a70ff, 0.55);
    // 蛋形的艙，正面打開，裡面坐著人
    const n = Math.max(2, Math.floor((w - 0.5) / 1.5));
    for (let i = 0; i < n; i++) {
      const a = 0.25 + ((w - 0.5) * (i + 0.5)) / n;
      const c = i % 2 ? NEON.magenta : NEON.cyan;
      const gap = 1.05;
      const egg: [number, number][] = [[0.3, 0.12], [0.52, 0.35], [0.64, 0.8], [0.66, 1.2], [0.6, 1.7], [0.44, 2.1], [0.2, 2.34], [0.02, 2.4]];
      k.wall.paint(hex(0xd4dce4, 0.6), 'smooth');
      k.wall.lathe(f, a, -1.7, egg, k.detail ? 22 : 12, false, Math.PI / 2 + gap, TAU - gap * 2);
      k.wall.paint(hex(0x1c222c), 'smooth');
      k.wall.lathe(f, a, -1.7, [[0.46, 0], [0.46, 0.1], [0.3, 0.14]], 18);
      for (const s of [1, -1]) k.neon(egg.map(([r, y]) => at(f, a + Math.cos(Math.PI / 2 + gap * s) * r, y, -1.7 + Math.sin(Math.PI / 2 + gap * s) * r)), c, 2.4, 0.018);
      // 內側的光：背面用一片弧形
      const m = k.glass;
      m.color = hex(c, 0.35);
      m.extra = [i * 31 + 5, 8, 1, 2];
      m.surface((u, v) => {
        const g = Math.PI / 2 + (gap + 0.1) + u * (TAU - (gap + 0.1) * 2);
        const r = 0.6 * Math.sin(Math.PI * (0.13 + v * 0.8)) ** 0.7;
        return at(f, a + Math.cos(g) * r, 0.3 + v * 1.9, -1.7 + Math.sin(g) * r);
      }, 12, 8, [2, 2], true);
      if (i % 3 !== 1) {
        k.wall.paint(hex(0x20242c), 'smooth');
        k.wall.tube([at(f, a, 0.55, -1.3), at(f, a, 0.75, -1.75), at(f, a, 1.35, -1.9)], 0.15, 8, true);
        k.wall.lathe(shift(f, 0, 1.42, 0), a, -1.86, [[0.04, 0], [0.12, 0.08], [0.13, 0.2], [0.02, 0.3]], 10);
        k.strip(f, a - 0.11, a + 0.11, 1.55, 1.62, -1.76, -1.73, c, 3);
      }
    }
    inside(k, f, w, 3.0, 0x4a90ff, 14, -0.9);
    return { hue: 0x5a9cff, power: 18 };
  } },
  全息服飾: { trades: ['wear'], build: (k, f, w, h) => {
    portal(k, f, w, h, 'wedge', 0xb8bec8, 'smooth', 0xffffff, { gain: 1.4, twin: NEON.magenta });
    shell(k, f, w, h, 0x3a3e48, 'smooth', DEEP, 0x242830);
    const n = w > 5.2 ? 4 : 3;
    for (let i = 0; i < n; i++) {
      const [a, d] = [w * ((i + 0.7) / (n + 0.4)), i % 2 ? -1.75 : -1.05];
      const c = [NEON.magenta, NEON.cyan, NEON.amber, NEON.violet][(i + Math.floor(k.r() * 4)) % 4];
      plinth(k, f, a, d, 0.36, 0.22, c);
      k.wall.paint(hex(i % 2 ? 0x15171c : 0xe6e9ee, 0.8), 'smooth');
      figure(k.wall, shift(f, 0, 0.22, 0), a, d, 1, k.detail ? 10 : 6);
      // 發光的大衣：下襬散開，光紋一圈圈
      ghost(k, f, a, 0.22, d, c, 1, (m, g) => m.lathe(g, 0, 0, [[0.42, 0.55], [0.28, 0.9], [0.17, 1.12], [0.23, 1.36], [0.19, 1.48]], 16, false));
      if (k.detail) for (const y of [0.8, 1.02, 1.36]) k.neon(ring(shift(f, 0, 0.22, 0), a, y, d, y > 1.3 ? 0.225 : y > 1 ? 0.235 : 0.325, 'h', 18), c, 1.8, 0.01);
    }
    for (let i = 0; i < 3; i++) k.strip(f, 0.4, w - 0.4, h - 0.1, h - 0.05, -0.8 - i * 0.9, -0.74 - i * 0.9, 0xeaf0ff, 1.8);
    k.screen(f, w * 0.2, w * 0.8, 0.5, h - 0.4, -DEEP + 0.03, Math.floor(k.r() * 8), 0.5);
    inside(k, f, w, 3.1, 0xe8e4ff, 15);
    return { hue: 0xf0d8ff, power: 22 };
  } },
  磁浮車庫: { trades: ['moto'], build: (k, f, w, h) => {
    portal(k, f, w, h, 'slant', 0x241a14, 'panel', NEON.amber, { twin: NEON.red });
    shell(k, f, w, h, 0x2a2624);
    const [a, d] = [w / 2, -1.45];
    plinth(k, f, a, d, Math.min(1.35, w * 0.32), 0.14, NEON.amber);
    hoverbike(k, f, a, 0.5, d, k.pick([0xd82818, 0xe8eaee, 0xf0a010, 0x1a60d8]), NEON.amber);
    ghost(k, f, a, 0.18, d, NEON.amber, 0.5, (m, g) => m.lathe(g, 0, 0, [[1.0, 0], [0.7, 0.3]], 24, false));
    // 後面牆上掛著浮力環
    for (let x = 0.7, i = 0; x < w - 0.4; x += 0.95, i++) {
      k.fine.paint(hex(0x40464e), 'smooth');
      k.fine.tube(ring(f, x, 2.6, -DEEP + 0.14, 0.33, 'f', 18), 0.07, 6);
      k.neon(ring(f, x, 2.6, -DEEP + 0.21, 0.25, 'f', 18), i % 2 ? NEON.cyan : NEON.amber, i % 3 ? 1.6 : 0.3, 0.014);
    }
    arm(k, f, w - 0.85, 0.05, -2.3, [w * 0.68, 1.65, -1.7], NEON.amber, 0xf0a020);
    hud(k, f, 0.45, 1.5, 1.3, 2.05, -0.75, NEON.amber, 0.9);
    for (const x of [0.32, 0.68]) k.strip(f, w * x - 0.04, w * x + 0.04, h - 0.1, h - 0.05, -2.9, -0.5, 0xfff0d8, 2);
    inside(k, f, w, 3.1, 0xffc890, 16);
    return { hue: 0xffb070, power: 20 };
  } },
  無人光廊: { trades: ['store'], build: (k, f, w, h) => {
    portal(k, f, w, h, 'cut', 0x202a30, 'smooth', NEON.cyan);
    shell(k, f, w, h, 0x18262c, 'smooth', DEEP, 0x0c1216);
    // 一圈一圈往內縮的光框：看起來沒有盡頭
    const n = k.detail ? 9 : 5;
    for (let i = 1; i <= n; i++) {
      const t = 1 - 0.78 * (1 - 0.74 ** i);
      const [cx, cy, x, y] = [w / 2, h * 0.47, (w / 2 - 0.35) * t, (h * 0.47 - 0.12) * t];
      const e = 0.3 * t;
      const p: P[] = [[-x + e, -y], [x - e, -y], [x, -y + e], [x, y - e], [x - e, y], [-x + e, y], [-x, y - e], [-x, -y + e], [-x + e, -y]];
      k.neon(p.map(([a, b]) => at(f, cx + a, cy + b, -0.35 - i * (2.8 / n))), i % 3 === 0 ? NEON.magenta : 0x50e8ff, 2.1 * 0.93 ** i, 0.024 * (0.5 + 0.5 * t));
    }
    // 兩側懸浮的商品格
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const [a, y, d] = [w / 2 + s * (w / 2 - 0.62 - i * w * 0.045), 0.7 + j * 0.72, -0.8 - i * 0.75];
      const c = [NEON.cyan, 0xffffff, NEON.magenta, NEON.amber][(i * 5 + j * 3 + (s > 0 ? 1 : 0)) % 4];
      k.glow.paint(hex(c, 0.8));
      if ((i + j) % 2) k.glow.lathe(shift(f, 0, y, 0), a, d, [[0.06, 0], [0.09, 0.04], [0.09, 0.2], [0.04, 0.27]], 10);
      else k.glow.box(f, a - 0.09, a + 0.09, y, y + 0.2, d - 0.06, d + 0.06, 'flrtu');
      k.fine.paint(hex(0x39464e), 'smooth');
      k.fine.slab(f, a - 0.2, a + 0.2, y - 0.07, y - 0.03, d - 0.16, d + 0.16, 0.01);
    }
    hud(k, f, w / 2 - 0.75, w / 2 + 0.75, 1.45, 2.3, -0.7, NEON.cyan, 0.8);
    inside(k, f, w, 2.6, 0x90f0ff, 15);
    return { hue: 0x90f0ff, power: 24 };
  } },
  數位廟: { trades: ['temple'], build: (k, f, w, h) => {
    portal(k, f, w, h, 'moon', 0x6a1810, 'smooth', 0xffa030, { twin: NEON.red, deep: 0.45 });
    shell(k, f, w, h, 0x3a100c, 'smooth', DEEP, 0x1c0806);
    panel(k, f, 0.2, w - 0.2, 0.2, h - 0.2, -DEEP + 0.03, 6, 0xff5a20, 0.4);
    // 供桌與懸浮的火焰
    k.wall.paint(hex(0x7a3a14), 'smooth');
    k.wall.slab(f, w * 0.27, w * 0.73, 0.05, 0.9, -2.6, -1.9, 0.06);
    k.strip(f, w * 0.27, w * 0.73, 0.78, 0.82, -1.9, -1.88, 0xffa030, 2.4);
    emitter(k, f, w / 2, 0.9, -2.25, 0xffa030, 0.34);
    for (const [s, c] of [[1, 0xff5a18], [0.62, 0xffc040]] as const) ghost(k, f, w / 2, 1.05, -2.25, c, 1.5, (m, g) => {
      for (let i = 0; i < 3; i++) m.surface((u, v) => at(g, Math.cos(u * 3.1416 + (i * TAU) / 3 + v * 2.2) * Math.sin(v * 3.05 + 0.05) * 0.3 * s, v * 0.95 * s, Math.sin(u * 3.1416 + (i * TAU) / 3 + v * 2.2) * Math.sin(v * 3.05 + 0.05) * 0.3 * s), 8, 10);
    });
    // 背後的八卦光環
    const c: V3 = [w / 2, 2.0, -2.9];
    const R = Math.min(1.3, w * 0.27);
    for (const [r, g] of [[R, 2.4], [R * 0.86, 1.2]] as const) k.neon(ring(f, ...c, r, 'f', 40), 0xffa030, g, 0.02);
    for (let i = 0; i < 8; i++) for (let j = 0; j < 3; j++) {
      const g = (i / 8) * TAU;
      const r = R * (0.62 + j * 0.075);
      const e = R * 0.16;
      const p = (q: number) => at(f, c[0] + Math.cos(g) * r - Math.sin(g) * q, c[1] + Math.sin(g) * r + Math.cos(g) * q, c[2]);
      if ((i >> j) & 1) k.neon([p(-e), p(e)], 0xffc060, 2, 0.016);
      else for (const s of [-1, 1]) k.neon([p(s * e * 0.25), p(s * e)], 0xffc060, 2, 0.016);
    }
    // 光做的香
    for (const x of [0.33, 0.39, 0.61, 0.67]) k.neon([at(f, w * x, 0.95, -2.1), at(f, w * x, 1.45, -2.1)], NEON.red, 2.6, 0.012);
    k.steam.push(at(f, w * 0.5, 1.9, -2.0));
    lanterns(k, shift(f, 0, h - 0.15, 0.3), w, 1.1);
    inside(k, f, w, 2.4, 0xff8030, 15);
    return { hue: 0xff7a30, power: 20 };
  } },
  膠囊旅店: { trades: ['stay'], build: (k, f, w, h) => {
    k.wall.paint(hex(0xaab2ba, 0.55), 'smooth');
    k.wall.wall(f, 0, w, 0, h, -1.2);
    k.wall.box(f, 0, w, h - 0.2, h, -1.2, 0.02, 'fu');
    k.wall.box(f, 0, w, 0, 0.05, -1.2, 0, 'tf');
    for (const a of [0, w - 0.1]) k.wall.box(f, a, a + 0.1, 0, h, -1.2, 0.02, 'flr');
    // 兩層六角形的床位，有人住的亮著
    const r = 0.88;
    const n = Math.max(1, Math.floor((w - 0.3) / 1.62));
    for (let j = 0; j < 2; j++) for (let i = 0; i < n; i++) {
      const a = 0.15 + ((w - 0.3) * (i + 0.5)) / n;
      const y = 1.0 + j * 1.78;
      const c = k.pick([NEON.cyan, NEON.magenta, NEON.amber, NEON.violet]);
      const six = (q: number, d: number) => ring(f, a, y, d, q, 'f', 6);
      const on = k.r() < 0.72;
      const [p, b] = [six(r * 0.84, -0.12), six(r * 0.84, -1.15)];
      k.wall.paint(hex(0x20262e), 'smooth');
      k.wall.tube(six(r * 0.92, -0.16), 0.09, 6);
      k.wall.paint(hex(on ? c : 0x30363e, on ? 0.5 : 0.6), 'smooth');
      for (let e = 0; e < 6; e++) k.wall.quad([b[e], p[e], p[e + 1], b[e + 1]]);
      k.neon(six(r * 0.86, -0.08), c, on ? 2.4 : 0.35, 0.02);
      if (on) {
        // 床、枕頭、床尾的螢幕
        panel(k, f, a - r * 0.42, a + r * 0.42, y - 0.2, y + 0.55, -1.12, 8, c, 0.7);
        k.wall.paint(hex(0xd8dce4, 0.6), 'smooth');
        k.wall.slab(f, a - 0.45, a + 0.45, y - 0.72, y - 0.5, -1.15, -0.25, 0.05);
        k.lamp(at(f, a, y + 0.3, -0.6), at(f, a, y + 0.3, -0.6), [0, 0, 0], c, 2.6, 3.5);
      } else {
        k.wall.paint(hex(0x4a525c), 'smooth');
        const m = k.wall;
        const q = six(r * 0.8, -0.2);
        const mid = m.vertex(at(f, a, y, -0.17), [f.wx, 0, f.wz], 0, 0);
        const v = q.map((s) => m.vertex(s, [f.wx, 0, f.wz], 0, 0));
        for (let e = 0; e < 6; e++) m.tri(mid, v[e], v[e + 1]);
        k.strip(f, a - 0.18, a + 0.18, y - 0.02, y + 0.02, -0.17, -0.15, NEON.red, 1.8);
      }
    }
    return { hue: 0x90c8ff, power: 15 };
  } },
  機械夾取場: { trades: ['game', 'vr'], build: (k, f, w, h) => {
    portal(k, f, w, h, 'cut', 0x24102a, 'panel', NEON.magenta, { twin: NEON.cyan });
    shell(k, f, w, h, 0x2a1430);
    // 滿滿發光的球，上面一隻大爪子
    k.wall.paint(hex(0x30183a), 'smooth');
    k.wall.slab(f, 0.4, w - 0.4, 0.05, 0.75, -2.9, -0.55, 0.05);
    k.strip(f, 0.4, w - 0.4, 0.68, 0.73, -0.55, -0.52, NEON.magenta, 2.6);
    const orb = (a: number, y: number, d: number, r: number, c: number, g: number) => {
      k.glow.paint(hex(c, g));
      k.glow.lathe(shift(f, 0, y, 0), a, d, [[0.01, -r], [r * 0.7, -r * 0.7], [r, 0], [r * 0.7, r * 0.7], [0.01, r]], k.detail ? 10 : 6);
    };
    const hues = [NEON.magenta, NEON.cyan, NEON.amber, NEON.violet, NEON.green];
    for (let a = 0.65, i = 0; a < w - 0.55; a += 0.33) for (let d = -0.8; d > -2.7; d -= 0.36, i++) orb(a + k.r() * 0.1, 0.82 + k.r() * 0.18, d, 0.15, k.pick(hues), 0.5 + k.r() * 0.5);
    const [x, d] = [w * 0.55, -1.4];
    k.wall.paint(hex(0xb8c0c8, 0.6), 'smooth');
    k.wall.box(f, 0.2, w - 0.2, h - 0.35, h - 0.2, d - 0.1, d + 0.1, 'fub');
    k.wall.tube([at(f, x, h - 0.3, d), at(f, x, 2.35, d)], 0.06, 8);
    k.wall.lathe(shift(f, 0, 2.05, 0), x, d, [[0.1, 0], [0.26, 0.08], [0.28, 0.22], [0.12, 0.32]], 16);
    k.neon(ring(f, x, 2.2, d, 0.285, 'h', 20), NEON.cyan, 3, 0.016);
    for (let i = 0; i < 3; i++) {
      const g = (i / 3) * TAU + 0.5;
      const p = (r: number, y: number) => at(f, x + Math.cos(g) * r, y, d + Math.sin(g) * r);
      k.wall.paint(hex(0xd0d6dc, 0.6), 'smooth');
      k.wall.tube([p(0.2, 2.1), p(0.42, 1.85), p(0.36, 1.55), p(0.14, 1.36)], 0.035, 6, true);
    }
    orb(x, 1.6, d, 0.2, NEON.amber, 1.1);
    k.lamp(at(f, x, 1.6, d), at(f, x, 1.6, d), [0, 0, 0], NEON.amber, 5, 4);
    hud(k, f, w * 0.12, w * 0.12 + 1, 1.5, 2.3, -0.65, NEON.magenta, 0.9);
    inside(k, f, w, 1.4, 0xff60d0, 14);
    return { hue: 0xff70d8, power: 22 };
  } },
  霓虹檳榔艙: { trades: ['betel'], build: (k, f, w, h) => {
    portal(k, f, w, h, 'cut', 0x10201a, 'panel', NEON.green, { twin: NEON.magenta });
    shell(k, f, w, h, 0x142420);
    panel(k, f, 0.2, w - 0.2, 0.2, h - 0.2, -DEEP + 0.03, 6, 0x30ff80, 0.45);
    // 圓形的玻璃艙，店員在裡面
    const [a, d] = [w / 2, -1.55];
    k.wall.paint(hex(0x24302c), 'smooth');
    k.wall.lathe(f, a, d, [[1.0, 0.05], [1.05, 0.2], [1.05, 0.95], [0.98, 1.0]], 28);
    for (const y of [0.24, 0.92]) k.neon(ring(f, a, y, d, 1.06, 'h', 30), y > 0.5 ? NEON.green : NEON.magenta, 2.6, 0.018);
    k.wall.paint(hex(0xd8c8d0, 0.7), 'smooth');
    figure(k.wall, shift(f, 0, 0.3, 0), a, d, 1.0, k.detail ? 10 : 6);
    k.wall.paint(hex(0x2a3834), 'smooth');
    k.wall.lathe(shift(f, 0, 2.7, 0), a, d, [[1.1, 0], [1.12, 0.12], [0.8, 0.3]], 28);
    k.neon(ring(f, a, 2.69, d, 1.05, 'h', 30), NEON.magenta, 2.6, 0.022);
    // 一顆顆發光的檳榔排在檯面上
    for (let i = 0; i < 12; i++) {
      const g = Math.PI * (0.08 + (0.84 * i) / 11);
      k.glow.paint(hex(i % 3 ? NEON.green : NEON.amber, 0.9));
      k.glow.lathe(shift(f, 0, 1.0, 0), a + Math.cos(g) * 0.86, d + Math.sin(g) * 0.86, [[0.02, 0], [0.05, 0.05], [0.045, 0.1], [0.01, 0.14]], 8);
    }
    for (const s of [-1, 1]) hud(k, f, a + s * 1.0 - 0.4, a + s * 1.0 + 0.4, 1.5, 2.3, -0.5, s > 0 ? NEON.magenta : NEON.green, 0.8);
    inside(k, f, w, 2.5, 0x70ffb0, 14);
    return { hue: 0x90ffb8, power: 22 };
  } },
  全像販賣機: { trades: ['store', 'drink', 'tech'], build: (k, f, w, h) => {
    k.wall.paint(hex(0x181c24), 'panel');
    k.wall.wall(f, 0, w, 0, h, -0.4);
    k.wall.box(f, 0, w, h - 0.25, h, -0.4, 0.05, 'fu');
    for (const a of [0, w - 0.08]) k.wall.box(f, a, a + 0.08, 0, h, -0.4, 0, 'flr');
    // 一座座發光的方尖碑，商品浮在前面
    const n = Math.max(2, Math.floor((w - 0.3) / 1.25));
    for (let i = 0; i < n; i++) {
      const a = 0.15 + ((w - 0.3) * (i + 0.5)) / n;
      const c = k.pick([NEON.cyan, NEON.magenta, NEON.amber, NEON.green, NEON.violet]);
      k.wall.paint(hex(0x262c36), 'smooth');
      k.wall.slab(f, a - 0.48, a + 0.48, 0, 2.7, -0.4, 0.3, 0.08);
      panel(k, f, a - 0.38, a + 0.38, 0.95, 2.5, 0.306, i % 2 ? 8 : 6, c, 0.7);
      for (const s of [-1, 1]) k.strip(f, a + s * 0.43 - 0.014, a + s * 0.43 + 0.014, 0.2, 2.6, 0.295, 0.31, c, 2.2);
      k.strip(f, a - 0.25, a + 0.25, 0.42, 0.62, 0.3, 0.308, c, 0.7);
      ghost(k, f, a, 1.55, 0.62, c, 1.1, (m, g) => {
        if (i % 2) m.lathe(g, 0, 0, [[0.1, 0], [0.13, 0.04], [0.13, 0.32], [0.05, 0.42], [0.05, 0.5]], 14);
        else {
          m.box(g, -0.14, 0.14, 0.05, 0.33, -0.14, 0.14, 'flrbtu');
          m.tube(ring(g, 0, 0.19, 0, 0.3, 'h', 20), 0.012, 4);
        }
      });
    }
    return { hue: 0xb0d8ff, power: 17 };
  } },
};

/** 招牌上方的投影：依店種浮著一個慢慢轉的標誌 */
export function emblem(k: Kit, f: Frame, a: number, y: number, d: number, trade: Trade, hue: number): void {
  k.use('全息標誌');
  k.fine.paint(hex(0x20262e), 'smooth');
  k.fine.slab(f, a - 0.22, a + 0.22, y - 0.12, y, 0, d + 0.2, 0.03);
  k.neon(ring(f, a, y + 0.01, d, 0.15, 'h', 14), hue, 3, 0.014);
  const S = 1.5;
  ghost(k, f, a, y + 0.75, d, hue, 1.25, (m, g) => {
    const tube = (p: P[], r = 0.03) => m.tube(p.map(([x, z]) => at(g, x * S, z * S, 0)), r, 5);
    const lathe = (p: [number, number][], n = 16) => m.lathe(g, 0, 0, p.map(([r, q]) => [r * S, q * S]), n, false);
    if (trade === 'drink') {
      lathe([[0.13, -0.3], [0.2, 0.18], [0.22, 0.2], [0.14, 0.28]]);
      tube([[0.02, 0], [0.1, 0.5]]);
    } else if (trade === 'food') {
      lathe([[0.12, -0.25], [0.32, 0.05], [0.34, 0.08]]);
      for (const x of [0, 0.08]) tube([[x, 0], [x + 0.24, 0.45]], 0.02);
    } else if (trade === 'med') {
      for (const s of [0, 1]) m.tube(Array.from({ length: 25 }, (_, i) => at(g, Math.cos(i * 0.5 + s * Math.PI) * 0.17 * S, (i / 24 - 0.5) * 0.9 * S, Math.sin(i * 0.5 + s * Math.PI) * 0.17 * S)), 0.028, 5);
      for (let i = 1; i < 24; i += 2) m.tube([0, Math.PI].map((q) => at(g, Math.cos(i * 0.5 + q) * 0.17 * S, (i / 24 - 0.5) * 0.9 * S, Math.sin(i * 0.5 + q) * 0.17 * S)), 0.012, 3);
    } else if (trade === 'temple') {
      for (let i = 0; i < 3; i++) m.surface((u, v) => at(g, Math.cos(u * 3.14 + i * 2.09 + v * 2) * Math.sin(v * 3 + 0.07) * 0.25 * S, (v - 0.4) * 0.8 * S, Math.sin(u * 3.14 + i * 2.09 + v * 2) * Math.sin(v * 3 + 0.07) * 0.25 * S), 6, 8);
    } else if (trade === 'mind') {
      lathe([[0.16, -0.32], [0.07, -0.2], [0.07, -0.1], [0.14, 0], [0.17, 0.15], [0.15, 0.3], [0.07, 0.38], [0.01, 0.4]]);
    } else if (trade === 'moto') {
      for (const r of [0.34, 0.24]) m.tube(ring(g, 0, 0, 0, r * S, 'f', 28), 0.035, 5);
      for (let i = 0; i < 5; i++) tube([[0, 0], [Math.cos(i * 1.2566) * 0.24, Math.sin(i * 1.2566) * 0.24]], 0.025);
    } else if (trade === 'tech' || trade === 'drone') {
      m.box(g, -0.17 * S, 0.17 * S, -0.17 * S, 0.17 * S, -0.03, 0.03, 'flrbtu');
      tube([[-0.27, -0.27], [0.27, -0.27], [0.27, 0.27], [-0.27, 0.27], [-0.27, -0.27]]);
      for (let i = -1; i <= 1; i++) for (const s of [-1, 1]) {
        tube([[i * 0.15, s * 0.27], [i * 0.15, s * 0.4]], 0.02);
        tube([[s * 0.27, i * 0.15], [s * 0.4, i * 0.15]], 0.02);
      }
    } else if (trade === 'stay') {
      tube(Array.from({ length: 7 }, (_, i): P => [Math.cos((i / 6) * TAU) * 0.36, Math.sin((i / 6) * TAU) * 0.36]));
      m.tube(ring(g, 0, 0, 0, 0.2 * S, 'f', 20, 0.9, 5.4), 0.035, 5);
    } else {
      // 其他：雙層的多面體
      for (const r of [0.34, 0.18]) m.lathe(g, 0, 0, [[0.01, -r * S], [r * 0.8 * S, 0], [0.01, r * S]], 6, false);
      m.tube(ring(g, 0, 0, 0, 0.42 * S, 'h', 28), 0.016, 4);
    }
  });
  k.lamp(at(f, a, y + 0.7, d), at(f, a, y + 0.7, d), [0, 0, 0], hue, 5, 6);
}

/** 騎樓柱邊的雜物：貨艙、送貨機器人、充電樁 */
export function clutter(k: Kit, f: Frame, w: number, d: number): void {
  k.use('騎樓雜物');
  const a = k.range(0.75, Math.max(0.8, w - 1.4));
  const hue = k.pick([NEON.cyan, NEON.amber, NEON.magenta]);
  const q = k.r();
  if (q < 0.4) {
    for (let i = 0; i < 3; i++) {
      const [x, y] = [a + (i % 2) * 0.06 + (i === 1 ? 0.62 : 0), i === 2 ? 0.44 : 0];
      k.fine.paint(hex(k.pick([0x39424c, 0x5a3a20, 0x2a3a4a]), 0.8), 'smooth');
      k.fine.slab(f, x, x + 0.56, y, y + 0.42, d, d + 0.45, 0.06);
      k.strip(f, x + 0.1, x + 0.46, y + 0.2, y + 0.225, d + 0.45, d + 0.456, hue, 1.8);
    }
  } else if (q < 0.75) {
    // 送貨機器人
    k.fine.paint(hex(0xd4dadf, 0.7), 'smooth');
    k.fine.slab(f, a, a + 0.6, 0.18, 0.72, d, d + 0.5, 0.1);
    k.fine.paint(hex(0x101318), 'smooth');
    k.fine.slab(f, a + 0.06, a + 0.54, 0.42, 0.62, d + 0.5, d + 0.515, 0.01);
    for (const x of [0.17, 0.37]) k.strip(f, a + x, a + x + 0.07, 0.48, 0.55, d + 0.515, d + 0.52, hue, 3);
    for (const x of [0.03, 0.45]) k.fine.tube([at(f, a + x, 0.12, d + 0.25), at(f, a + x + 0.12, 0.12, d + 0.25)], 0.12, 10, true);
    k.neon([at(f, a + 0.5, 0.72, d + 0.1), at(f, a + 0.5, 1.05, d + 0.1)], hue, 1.6, 0.008);
  } else {
    k.fine.paint(hex(0x2a3038), 'smooth');
    k.fine.lathe(f, a, d + 0.25, [[0.2, 0], [0.14, 0.12], [0.12, 1.1], [0.17, 1.2], [0.15, 1.3]], 12);
    k.neon(ring(f, a, 1.16, d + 0.25, 0.165, 'h', 14), hue, 2.8, 0.014);
    k.fine.tube([at(f, a + 0.1, 0.95, d + 0.3), at(f, a + 0.35, 0.3, d + 0.35), at(f, a + 0.15, 0.1, d + 0.45)], 0.018, 5);
  }
}
