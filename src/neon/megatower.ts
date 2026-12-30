import { ARCADE, district } from './buildings';
import { Kit, NEON } from './kit';
import type { Lot } from './layout';
import { at, hex, shift, type Frame, type RGB, type V3 } from './mesh';
import { halo, hud, portal, ring, shell } from './shops';
import { hologram } from './structures';

/** 大馬路旁的超高大樓：基地寬、直接從人行道拔起，高 190～420 公尺 */
const LOBBY = 10;
const BASE = 17;
/** 四周的老房子最高大約到這裡，再往上才扭轉、收分 */
const CLEAR = 46;
const TAU = Math.PI * 2;
/** 平面：基地座標 [a, d] 的凸多邊形，由上往下看順時針或逆時針都可以 */
type Plan = [number, number][];

const cutBox = (a0: number, a1: number, d0: number, d1: number, c: number): Plan => [[a0 + c, d1], [a1 - c, d1], [a1, d1 - c], [a1, d0 + c], [a1 - c, d0], [a0 + c, d0], [a0, d0 + c], [a0, d1 - c]];
/** 繞著中心轉與縮放 */
const spun = (p: Plan, c: [number, number], g: number, s: number): Plan => p.map(([a, d]) => {
  const [x, y] = [(a - c[0]) * s, (d - c[1]) * s];
  return [c[0] + x * Math.cos(g) - y * Math.sin(g), c[1] + x * Math.sin(g) + y * Math.cos(g)];
});

/** 柱體的一段：每一面都是整片窗格，上緣是樓板。edge 是轉角燈條的顏色（0 不要） */
function prism(k: Kit, f: Frame, plan: Plan, y0: number, y1: number, glass: RGB, o: { edge?: number; gain?: number; band?: number; steel?: number } = {}): void {
  const { edge = 0, gain = 1.6, band = 1.1, steel = 0x20252c } = o;
  const mid: [number, number] = [0, 1].map((i) => plan.reduce((s, p) => s + p[i], 0) / plan.length) as [number, number];
  plan.forEach((p, i) => {
    let q = plan[(i + 1) % plan.length];
    let [u, v] = [q[0] - p[0], q[1] - p[1]];
    let from = p;
    // 面要朝外：基地座標裡 a 往右、d 往前，從外面看必須由左到右
    if (u * ((p[1] + q[1]) / 2 - mid[1]) - v * ((p[0] + q[0]) / 2 - mid[0]) < 0) [from, q, u, v] = [q, p, -u, -v];
    const l = Math.hypot(u, v);
    if (l < 0.05) return;
    const [A, B] = [at(f, from[0], 0, from[1]), at(f, q[0], 0, q[1])];
    const [x, z] = [(B[0] - A[0]) / l, (B[2] - A[2]) / l];
    const g: Frame = { x: A[0], y: f.y, z: A[2], wx: -z, wz: x };
    k.pane(g, 0, l, y0, y1, 0, 4, glass);
    k.wall.paint(hex(steel), 'panel');
    k.wall.box(g, -0.05, l + 0.05, y1 - band, y1, -0.2, 0.18, 'fu');
    if (edge && l > 2) k.neon([at(g, 0, y0, 0.12), at(g, 0, y1, 0.12)], edge, gain, 0.12);
  });
  // 屋頂：由中心往外的三角形，朝上
  const m = k.wall.paint(hex(0x15181d), 'smooth');
  const c = m.vertex(at(f, mid[0], y1, mid[1]), [0, 1, 0], 0, 0);
  const rim = plan.map(([a, d]) => m.vertex(at(f, a, y1, d), [0, 1, 0], a, d));
  const area = plan.reduce((s, p, i) => s + p[0] * plan[(i + 1) % plan.length][1] - p[1] * plan[(i + 1) % plan.length][0], 0);
  rim.forEach((v, i) => (area > 0 ? m.tri(c, rim[(i + 1) % rim.length], v) : m.tri(c, v, rim[(i + 1) % rim.length])));
}
const loop = (f: Frame, plan: Plan, y: number, out = 0.2): V3[] => {
  const c = [0, 1].map((i) => plan.reduce((s, p) => s + p[i], 0) / plan.length);
  return [...plan, plan[0]].map(([a, d]) => {
    const l = Math.hypot(a - c[0], d - c[1]) || 1;
    return at(f, a + ((a - c[0]) / l) * out, y, d + ((d - c[1]) / l) * out);
  });
};
/** 塔尖：天線與航空警示燈 */
function spire(k: Kit, f: Frame, a: number, d: number, y: number, h: number, hue: number): void {
  k.wall.paint(hex(0x30363e), 'smooth');
  k.wall.lathe(shift(f, 0, y, 0), a, d, [[1.6, 0], [1.1, h * 0.25], [0.5, h * 0.3], [0.15, h]], 8);
  k.neon([at(f, a, y + h * 0.3, d + 0.52), at(f, a, y + h * 0.92, d + 0.25)], hue, 3, 0.1);
  k.glow.paint(hex(NEON.red, 6));
  k.glow.lathe(shift(f, 0, y + h, 0), a, d, [[0.05, 0], [0.6, 0.6], [0.05, 1.2]], 8);
}
/** 環繞塔身的全息光環 */
function orbit(k: Kit, f: Frame, a: number, d: number, y: number, r: number, h: number, hue: number, gain = 0.7): void {
  if (!k.holo) return;
  k.holo.paint(hex(hue, gain));
  k.holo.extra = [4 + k.r() * 9, 0, 10, 1];
  k.holo.surface((u, v) => at(f, a + Math.cos(u * TAU) * r, y + v * h, d + Math.sin(u * TAU) * r), 48, 1);
}
/** 嵌在塔身上的直立巨幕 */
function wide(k: Kit, f: Frame, a: number, w: number, y: number, h: number, d: number): void {
  k.wall.paint(hex(0x0a0c10), 'panel');
  k.wall.box(f, a - w / 2 - 0.5, a + w / 2 + 0.5, y - 0.5, y + h + 0.5, d - 0.6, d + 0.4, 'flrtu');
  k.screen(f, a - w / 2, a + w / 2, y, y + h, d + 0.42, Math.floor(k.r() * 8), 0.8);
}

type Shaft = (k: Kit, f: Frame, w: number, D: number, h: number, hue: number, glass: RGB) => void;
const SHAFTS: Record<string, Shaft> = {
  /** 越往上越轉、越細 */
  螺旋塔: (k, f, w, D, h, hue, glass) => {
    const s = Math.min(w, D) - 1.5;
    const c: [number, number] = [w / 2, -D / 2];
    const box = cutBox(c[0] - s / 2, c[0] + s / 2, c[1] - s / 2, c[1] + s / 2, s * 0.17);
    prism(k, f, cutBox(0.5, w - 0.5, -D + 0.5, -0.5, 2.4), BASE, CLEAR, glass, { edge: hue });
    const n = Math.round((h - CLEAR) / 7);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const p = spun(box, c, t * 2.3, 1 - 0.42 * t * t);
      const [y0, y1] = [CLEAR + ((h - CLEAR) * i) / n, CLEAR + ((h - CLEAR) * (i + 1)) / n];
      prism(k, f, p, y0, y1, glass, { edge: 0, band: 0.7 });
      // 只有兩個對角有光，連起來是螺旋
      const q = spun(box, c, (t + 1 / n) * 2.3, 1 - 0.42 * (t + 1 / n) ** 2);
      for (const e of [0, 4]) k.neon([at(f, ...lift(p[e], y0)), at(f, ...lift(q[e], y1))], e ? NEON.cyan : hue, 2.4, 0.16);
    }
    orbit(k, f, c[0], c[1], h * 0.72, s * 0.72, 4, hue);
    spire(k, f, c[0], c[1], h, h * 0.13, hue);
  },
  /** 兩座塔，中間用空橋連起來 */
  雙子塔: (k, f, w, D, h, hue, glass) => {
    prism(k, f, cutBox(0.5, w - 0.5, -D + 0.5, -0.5, 1.6), BASE, CLEAR * 0.72, glass, { edge: hue });
    const y = CLEAR * 0.72;
    const t = w * 0.37;
    for (const [i, a0] of [0.5, w - 0.5 - t].entries()) {
      const top = h * (i ? 1 : 0.9);
      const steps = 3;
      for (let j = 0; j < steps; j++) {
        const e = j * 1.1;
        prism(k, f, cutBox(a0 + e * 0.6, a0 + t - e * 0.6, -D + 1 + e * 1.4, -1 - e * 1.4, 1.5), y + ((top - y) * (j ? [0, 0.6, 0.85][j] : 0)), y + (top - y) * [0.6, 0.85, 1][j], glass, { edge: hue, gain: 1.9 });
      }
      spire(k, f, a0 + t / 2, -D / 2, top, h * 0.09, hue);
    }
    // 空橋與底下的光、兩塔之間的直幕
    const [b0, b1] = [0.5 + t - 0.6, w - 0.5 - t + 0.6];
    for (let q = y + 32; q < h * 0.82; q += 46) {
      k.wall.paint(hex(0x272d35), 'panel');
      k.wall.box(f, b0, b1, q, q + 5, -D * 0.66, -D * 0.34, 'fbtu');
      k.pane(shift(f, 0, 0, 0), b0, b1, q + 0.9, q + 4.2, -D * 0.34 + 0.03, 2, hex(hue, 0.7));
      for (const e of [0.34, 0.66]) k.neon([at(f, b0, q, -D * e), at(f, b1, q, -D * e)], hue, 2.6, 0.14);
    }
    if (k.holo) for (const q of [y + 40, y + 86]) hologram(k.holo, [at(f, b0 + 0.8, q, -D / 2), at(f, b1 - 0.8, q, -D / 2), at(f, b1 - 0.8, q + 32, -D / 2), at(f, b0 + 0.8, q + 32, -D / 2)], hue, 0.9, 10, 1);
  },
  /** 外露的斜撐骨架，每隔一段挖空成空中花園 */
  骨架塔: (k, f, w, D, h, hue, glass) => {
    const n = Math.max(4, Math.round((h - BASE) / 44));
    const H = (h - BASE) / n;
    for (let i = 0; i < n; i++) {
      const e = 0.6 + Math.max(0, i - 1) * 0.75;
      const y = BASE + i * H;
      const p = cutBox(e, w - e, -D + e, -e, 1.2);
      prism(k, f, p, y + (i ? 5 : 0), y + H, glass, { edge: 0, band: 1.6 });
      if (i) {
        // 挖空的樓層：中間只剩核心筒，四角是柱子，裡面亮著
        prism(k, f, cutBox(w * 0.32, w * 0.68, -D * 0.68, -D * 0.32, 0.6), y, y + 5, hex(hue, 0.5));
        k.neon(loop(f, p, y + 0.15), hue, 2.6, 0.16);
        k.neon(loop(f, p, y + 5), NEON.amber, 1.4, 0.09);
        k.wall.paint(hex(0x39414a), 'smooth');
        for (const [a, d] of [[e + 1, -e - 1], [w - e - 1, -e - 1], [e + 1, -D + e + 1], [w - e - 1, -D + e + 1]]) k.wall.tube([at(f, a, y, d), at(f, a, y + 5, d)], 0.4, 8);
      }
      // 斜撐：正面、背面與兩側
      const y0 = y + (i ? 5 : 0);
      const x = (a0: number, d0: number, a1: number, d1: number) => {
        k.wall.paint(hex(0x4a535d), 'smooth');
        for (const [s, t] of [[y0, y + H], [y + H, y0]]) k.wall.tube([at(f, a0, s, d0), at(f, a1, t, d1)], 0.34, 6);
        const m = (y0 + y + H) / 2;
        k.neon([at(f, a0, y0, d0), at(f, (a0 + a1) / 2, m, (d0 + d1) / 2), at(f, a1, y0, d1)], hue, 1.8, 0.1);
      };
      x(e, -e + 0.35, w - e, -e + 0.35);
      x(e, -D + e - 0.35, w - e, -D + e - 0.35);
      x(e - 0.35, -e, e - 0.35, -D + e);
      x(w - e + 0.35, -e, w - e + 0.35, -D + e);
    }
    spire(k, f, w / 2, -D / 2, h, h * 0.16, hue);
  },
  /** 四片高低不同的水晶，中間一道光 */
  水晶塔: (k, f, w, D, h, hue, glass) => {
    prism(k, f, cutBox(0.5, w - 0.5, -D + 0.5, -0.5, 3), BASE, CLEAR * 0.7, glass, { edge: hue });
    const y = CLEAR * 0.7;
    const g = 0.7;
    for (const [i, [a0, a1, d0, d1]] of [[0.8, w / 2 - g, -D / 2 + g, -0.8], [w / 2 + g, w - 0.8, -D / 2 + g, -0.8], [w / 2 + g, w - 0.8, -D + 0.8, -D / 2 - g], [0.8, w / 2 - g, -D + 0.8, -D / 2 - g]].entries()) {
      const top = h * [0.72, 1, 0.84, 0.58][i];
      const c: [number, number] = [w / 2, -D / 2];
      const n = 5;
      for (let j = 0; j < n; j++) {
        const p = cutBox(a0, a1, d0, d1, 1.6);
        // 往中間收
        const s = 1 - 0.34 * (j / n) ** 1.6 * (h / 400);
        prism(k, f, p.map(([a, d]) => [c[0] + (a - c[0]) * s, c[1] + (d - c[1]) * s]), y + ((top - y) * j) / n, y + ((top - y) * (j + 1)) / n, glass, { edge: i === 1 ? NEON.cyan : hue, gain: 1.2 });
      }
    }
    for (const [a, d] of [[w / 2, -0.9], [0.9, -D / 2], [w - 0.9, -D / 2], [w / 2, -D + 0.9]]) {
      const s = 0.8;
      k.neon([at(f, a, y, d), at(f, w / 2 + (a - w / 2) * s, h * 0.7, -D / 2 + (d + D / 2) * s)], 0xffffff, 1.6, 0.18);
    }
    orbit(k, f, w / 2, -D / 2, h * 0.5, Math.max(w, D) * 0.7, 5, NEON.cyan);
    spire(k, f, w * 0.68, -D * 0.32, h, h * 0.1, hue);
  },
  /** 頂上開一個大圓洞的板塔 */
  月門塔: (k, f, w, D, h, hue, glass) => {
    const T = Math.min(38, w * 1.35);
    const [d0, d1] = [-D * 0.78, -D * 0.2];
    prism(k, f, cutBox(0.5, w - 0.5, -D + 0.5, -0.5, 1.4), BASE, CLEAR * 0.8, glass, { edge: hue });
    const n = 4;
    for (let i = 0; i < n; i++) {
      const [y0, y1] = [i, i + 1].map((j) => CLEAR * 0.8 + ((h - T - CLEAR * 0.8) * j) / n);
      prism(k, f, cutBox(1, w - 1, d0 - (n - 1 - i) * 0.7, d1 + (n - 1 - i) * 0.7, 1.2), y0, y1, glass, { edge: hue, gain: 1.9 });
    }
    const g = shift(f, 1, h - T, d1);
    const back: Frame = { ...shift(f, w - 1, h - T, d0), wx: -f.wx, wz: -f.wz };
    for (const q of [g, back]) portal(k, q, w - 2, T, 'moon', 0x262c34, 'panel', hue, { deep: (d1 - d0) / 2, gain: 2.6, thick: 0.28 });
    k.wall.paint(hex(0x20262e), 'panel');
    k.wall.box(g, 0, w - 2, 0, T, d0 - d1, 0, 'lrtu');
    // 洞裡浮著一圈光
    k.neon(ring(shift(f, 0, h - T / 2, 0), w / 2, 0, (d0 + d1) / 2, w * 0.26, 'f', 40), 0xffffff, 2.4, 0.2);
    k.neon(ring(shift(f, 0, h - T / 2, 0), w / 2, 0, (d0 + d1) / 2, w * 0.2, 'f', 40), NEON.cyan, 2, 0.12);
    spire(k, f, w * 0.15, -D / 2, h, h * 0.07, hue);
    spire(k, f, w * 0.85, -D / 2, h, h * 0.07, hue);
  },
};
const lift = (p: [number, number], y: number): [number, number, number] => [p[0], y, p[1]];

export const MEGA = Object.keys(SHAFTS);

/** 蓋一座超高大樓。基地的騎樓線和其他房子一樣，行人照樣走得過去 */
export function megatower(k: Kit, lot: Lot): void {
  const { w, depth: D, seed } = lot;
  const { height: h, kind } = lot.mega!;
  const f: Frame = lot;
  k.use(kind);
  k.use('超高大樓');
  const hue = NEON[district(lot.x)[seed % 4]];
  // 挑高的大廳
  const g = shift(f, 0, 0, -ARCADE);
  portal(k, g, w, LOBBY, 'cut', 0x232931, 'panel', hue, { deep: 0.6, twin: NEON.cyan, thick: 0.05 });
  shell(k, g, w, LOBBY, 0x2a323c, 'panel', 9, 0x1a2028);
  k.pane(g, 1, w - 1, 0.6, LOBBY - 0.8, -8.96, 6, hex(hue, 0.15));
  for (let i = 0; i < 4; i++) halo(k, g, w / 2, LOBBY - 1.4 - i * 0.9, -4.5, w * (0.3 - i * 0.055), i % 2 ? NEON.cyan : hue, 2.2);
  k.wall.paint(hex(0x14181e), 'smooth');
  k.wall.slab(g, w / 2 - 3, w / 2 + 3, 0.05, 1.1, -5.4, -4.4, 0.1);
  k.strip(g, w / 2 - 3, w / 2 + 3, 0.98, 1.04, -4.4, -4.36, hue, 2.4);
  for (const s of [-1, 1]) hud(k, g, w / 2 + s * w * 0.3 - 1.6, w / 2 + s * w * 0.3 + 1.6, 1.8, 4.2, -3, s > 0 ? NEON.cyan : hue, 0.8);
  k.lamp(at(g, w * 0.2, 6, -3), at(g, w * 0.8, 6, -3), [0, 0, 0], hue, 60, 14);
  k.lamp(at(g, w * 0.15, 4.5, 0.6), at(g, w * 0.85, 4.5, 0.6), [f.wx, -0.35, f.wz], 0xcfe6ff, 40, 14);
  // 柱子與挑空的天花板
  k.wall.paint(hex(0x181c22), 'smooth');
  k.wall.box(f, 0, w, LOBBY - 0.02, LOBBY, -ARCADE, 0, 'u');
  const n = Math.max(3, Math.round(w / 6.5));
  for (let i = 0; i <= n; i++) {
    const a = 0.02 + ((w - 0.94) * i) / n;
    k.wall.paint(hex(0x39424c), 'panel');
    k.wall.box(f, a, a + 0.9, 0, LOBBY, -0.9, 0, 'flrb');
    k.strip(f, a + 0.4, a + 0.5, 0.5, LOBBY - 0.4, 0, 0.02, hue, 1.8);
    k.solid(f, a, a + 0.9, 0, LOBBY, -0.9, 0);
  }
  for (const e of [0.3, 0.7]) k.strip(f, 0.5, w - 0.5, LOBBY - 0.06, LOBBY - 0.03, -ARCADE * e - 0.06, -ARCADE * e, 0xdfeaff, 1.6);
  // 裙樓：環繞的跑馬螢幕與公司名
  k.wall.paint(hex(0x1c2129), 'panel');
  k.wall.box(f, 0, w, LOBBY, BASE, -D, 0, 'flrbt');
  k.wall.box(f, 0, w, 0, LOBBY, -D, -ARCADE, 'lrb');
  k.wall.paint(hex(0x0c0f14), 'smooth');
  const sign = k.sign4('corp');
  k.fascia(f, w / 2 - 6.6, w / 2 + 6.6, LOBBY + 0.7, LOBBY + 3.8, sign, 0.5);
  for (const y of [LOBBY + 0.1, BASE - 0.3]) for (const s of [0, 1, 2]) k.strip(f, 0, w, y + s * 0.16, y + s * 0.16 + 0.05, 0, 0.08, hue, 1.9 - s * 0.5);
  k.pane(f, 0.8, w - 0.8, LOBBY + 4.3, BASE - 0.6, 0.03, 8, hex(hue, 0.5));
  // 塔身
  const glass = k.pick([[0.5, 0.78, 0.9], [0.85, 0.7, 0.52], [0.62, 0.62, 0.95]] as RGB[]);
  SHAFTS[kind](k, f, w, D, h, hue, glass);
  // 直式的公司名掛在街角，朝街的巨幕
  k.blade(f, w - 1.2, BASE + 3, 22, 5.5, sign, 0.4);
  if (kind !== '骨架塔') wide(k, f, w * 0.4, Math.min(11, w * 0.45), BASE + 2, Math.min(16, CLEAR * 0.7 - BASE - 3), 0.1);
  // 碰撞體與影子
  k.solid(f, 0, w, -0.2, h, -D, -ARCADE);
  k.solid(f, 0, w, LOBBY, h, -ARCADE, 0);
  k.hull.box(f, 0.4, w - 0.4, LOBBY + 0.2, CLEAR, -D + 0.4, -0.4, 'flrtb');
  k.hull.box(f, w * 0.18, w * 0.82, CLEAR, h, -D * 0.82, -D * 0.18, 'flrtb');
}
