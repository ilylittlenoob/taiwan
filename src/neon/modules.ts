import { Kit, NEON } from './kit';
import { at, hex, shift, turn, type Frame, type Layer, type RGB, type V3 } from './mesh';
import type { Trade } from './signs';

/** 一格立面模組：在寬 w、高 h 的範圍內畫出牆與所有零件。牆色已經設定好（k.wall 目前的顏色） */
export type Bay = (k: Kit, f: Frame, w: number, h: number, skin: Skin) => void;
export interface Skin {
  color: RGB;
  layer: Layer;
  accent: number;
}
const paint = (k: Kit, s: Skin, shade = 1) => k.wall.paint(s.color, s.layer, shade);
const IRON = [0x9aa0a2, 0x5a6064, 0x2c3034, 0x6a3c28, 0x2f5a52];

/** 開窗的牆，回傳窗洞 */
function opening(k: Kit, f: Frame, w: number, h: number, s: Skin, a0: number, a1: number, y0: number, y1: number, o: Parameters<Kit['window']>[5] = {}): void {
  paint(k, s);
  k.wall.frame(f, 0, w, 0, h, [a0, a1, y0, y1]);
  k.window(f, a0, a1, y0, y1, o);
}

/** 鐵窗：直條加上花樣 */
function bars(k: Kit, f: Frame, a0: number, a1: number, y0: number, y1: number, d: number, side = false): void {
  if (!k.detail) return;
  const m = k.fine;
  const n = Math.max(2, Math.round((a1 - a0) / 0.13));
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    m.box(f, a - 0.007, a + 0.007, y0, y1, d - 0.014, d, side ? 'lr' : 'flr');
  }
  for (const y of [y0, y0 + (y1 - y0) * 0.36, y1 - 0.02]) m.box(f, a0, a1, y, y + 0.02, d - 0.016, d + 0.003, 'ftu');
}

const grille: Bay = (k, f, w, h, s) => {
  k.use('平面鐵窗');
  const [a0, a1, y0, y1] = [w * 0.14, w * 0.86, 0.85, h - 0.55];
  opening(k, f, w, h, s, a0, a1, y0, y1);
  k.fine.paint(hex(k.pick(IRON), 0.8), 'smooth');
  bars(k, f, a0 - 0.05, a1 + 0.05, y0 - 0.05, y1 + 0.05, 0.07);
  if (k.r() < 0.55) k.aircon(f, w * 0.2, 0.12);
};

/** 凸出來的鐵窗，裡面堆著花盆與雜物 */
const cage: Bay = (k, f, w, h, s) => {
  k.use('凸窗式鐵窗');
  const [a0, a1, y0, y1] = [w * 0.1, w * 0.9, 0.75, h - 0.4];
  opening(k, f, w, h, s, a0 + 0.1, a1 - 0.1, y0 + 0.1, y1 - 0.2, { sill: false });
  if (!k.detail) return;
  const d = 0.62;
  const m = k.fine;
  m.paint(hex(k.pick(IRON), 0.8), 'smooth');
  bars(k, f, a0, a1, y0, y1, d);
  bars(k, turn(shift(f, a1, 0, 0), 1), -d, 0, y0, y1, 0.014, true);
  bars(k, turn(shift(f, a0, 0, 0), -1), 0, d, y0, y1, 0.014, true);
  m.box(f, a0, a1, y0 - 0.03, y0, 0, d, 'ftu');
  m.paint(hex(k.pick([0x3f7f8a, 0x4c8c66, 0x8a8f92, 0x9c5a3a]), 0.6), 'corrugated');
  m.quad([at(f, a0 - 0.06, y1, d + 0.12), at(f, a1 + 0.06, y1, d + 0.12), at(f, a1 + 0.06, y1 + 0.18, 0), at(f, a0 - 0.06, y1 + 0.18, 0)]);
  m.quad([at(f, a0 - 0.06, y1 + 0.17, 0), at(f, a1 + 0.06, y1 + 0.17, 0), at(f, a1 + 0.06, y1 - 0.01, d + 0.12), at(f, a0 - 0.06, y1 - 0.01, d + 0.12)]);
  for (let a = a0 + 0.12; a < a1 - 0.25; a += k.range(0.28, 0.6)) plant(k, f, a, y0, k.range(0.15, 0.42), k.range(0.14, 0.34));
};

function plant(k: Kit, f: Frame, a: number, y: number, d: number, size: number): void {
  if (k.detail < 2) return;
  k.use('盆栽');
  k.fine.paint(hex(k.pick([0x9a4a2c, 0x5a5e62, 0xd8d4c8]), 0.6), 'smooth');
  k.fine.lathe(shift(f, 0, y, 0), a, d, [[size * 0.3, 0], [size * 0.42, size * 0.6]], 7, false);
  k.fine.paint(hex(k.pick([0x2f6a34, 0x3f7a2c, 0x24543a]), 0.75), 'smooth', 1, 0.02);
  for (let i = 0; i < 7; i++) {
    const g = k.r() * 6.28;
    const [c, q, t] = [Math.cos(g) * size, Math.sin(g) * size, size * k.range(1.1, 2)];
    const b = y + size * 0.55;
    const p: V3[] = [at(f, a, b, d), at(f, a + c * 0.7 - q * 0.22, b + t * 0.6, d + q * 0.7 + c * 0.22), at(f, a + c, b + t * 0.8, d + q), at(f, a + c * 0.7 + q * 0.22, b + t * 0.6, d + q * 0.7 - c * 0.22)];
    k.fine.quad(p as [V3, V3, V3, V3]);
    k.fine.quad([p[0], p[3], p[2], p[1]]);
  }
}

/** 陽台與晾著的衣服 */
const balcony: Bay = (k, f, w, h, s) => {
  k.use('陽台曬衣');
  opening(k, f, w, h, s, w * 0.12, w * 0.88, 0.12, h - 0.6, { split: 3, sill: false });
  const d = 0.95;
  paint(k, s, 0.9);
  k.wall.box(f, 0, w, -0.14, 0.02, 0, d, 'flrtu');
  if (s.layer === 'panel' || k.r() < 0.4) {
    k.fine.paint(hex(0x8fb8c4, 0.35), 'smooth');
    k.fine.box(f, 0.03, w - 0.03, 0.08, 0.95, d - 0.04, d - 0.02, 'fb');
    k.strip(f, 0, w, 0.95, 1.0, d - 0.06, d, s.accent, 0.9);
  } else {
    k.wall.box(f, 0, w, 0.02, 0.95, d - 0.1, d, 'flrtb');
    k.wall.box(f, 0, 0.1, 0.02, 0.95, 0, d, 'lrt');
    k.wall.box(f, w - 0.1, w, 0.02, 0.95, 0, d, 'lrt');
  }
  if (!k.detail) return;
  k.fine.paint(hex(0xb0b4b6, 0.6), 'smooth');
  k.fine.tube([at(f, 0.1, h - 0.75, 0.7), at(f, w - 0.1, h - 0.75, 0.7)], 0.014, 4);
  for (let a = 0.25; a < w - 0.4; a += k.range(0.35, 0.7)) {
    const [cw, ch] = [k.range(0.26, 0.42), k.range(0.45, 0.8)];
    k.fine.paint(hex(k.pick([0xd8dce0, 0x2d4a78, 0xa8323c, 0x4c5a50, 0xe0c080, 0x222428]), 0.7), 'cloth', 1, 0.05);
    const [x0, x1, y1] = [a, a + cw, h - 0.78];
    k.fine.quad([at(f, x0, y1 - ch, 0.7), at(f, x1, y1 - ch, 0.7), at(f, x1, y1, 0.7), at(f, x0, y1, 0.7)]);
    k.fine.quad([at(f, x1, y1 - ch, 0.69), at(f, x0, y1 - ch, 0.69), at(f, x0, y1, 0.69), at(f, x1, y1, 0.69)]);
  }
  if (k.r() < 0.6) k.aircon(f, w * 0.55, 0.06, 0.15);
};

const ribbon: Bay = (k, f, w, h, s) => {
  k.use('水平長窗');
  opening(k, f, w, h, s, 0.02, w - 0.02, 1.0, h - 0.75, { kind: 2, split: Math.max(2, Math.round(w / 1.1)), deep: 0.22 });
  if (k.r() < 0.5) k.strip(f, 0, w, h - 0.66, h - 0.6, 0, 0.05, s.accent, 1.2);
};

/** 整面冷氣架 */
const acwall: Bay = (k, f, w, h, s) => {
  k.use('冷氣牆');
  const m = w * 0.42;
  opening(k, f, w, h, s, 0.15, m, 1.0, h - 0.6);
  for (let y = 0.25; y < h - 0.75; y += 0.82) for (let a = m + 0.25; a < w - 0.85; a += 0.98) k.aircon(f, a, y);
  k.pipes(f, w - 0.3, 0, h, 2);
};

const curtain: Bay = (k, f, w, h, s) => {
  k.use('玻璃帷幕');
  const n = Math.max(2, Math.round(w / 1.3));
  k.wall.paint(hex(0x1a1e24), 'smooth');
  k.wall.wall(f, 0, w, 0, 0.5, 0.02);
  for (let i = 0; i < n; i++) k.pane(f, (w * i) / n, (w * (i + 1)) / n, 0.5, h, -0.02, 2, k.room(0.45));
  k.wall.paint(hex(0x30363e), 'smooth');
  for (let i = 0; i <= n; i++) k.wall.box(f, (w * i) / n - 0.03, (w * i) / n + 0.03, 0, h, 0, 0.1, 'flr');
  if (k.r() < 0.3) k.strip(f, 0, w, 0.44, 0.5, 0, 0.12, s.accent, 1.3);
};

const block: Bay = (k, f, w, h, s) => {
  k.use('玻璃磚');
  const [a0, a1] = [w * 0.24, w * 0.76];
  paint(k, s);
  k.wall.frame(f, 0, w, 0, h, [a0, a1, 0.3, h - 0.3]);
  const tint = k.room(0.2).map((c) => c * 0.8) as RGB;
  const g = 0.32;
  const [nx, ny] = [Math.round((a1 - a0) / g), Math.round((h - 0.6) / g)];
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const [x, y] = [a0 + ((a1 - a0) * i) / nx, 0.3 + ((h - 0.6) * j) / ny];
      k.pane(f, x + 0.02, x + (a1 - a0) / nx - 0.02, y + 0.02, y + (h - 0.6) / ny - 0.02, -0.03, 3, tint);
    }
  k.wall.paint(hex(0x8a8d88, 0.6), 'concrete');
  k.wall.wall(f, a0, a1, 0.3, h - 0.3, -0.05);
};

const louvre: Bay = (k, f, w, h, s) => {
  k.use('百葉機房');
  paint(k, s);
  k.wall.frame(f, 0, w, 0, h, [0.2, w - 0.2, 0.35, h - 0.35]);
  k.wall.paint(hex(0x4a5054, 0.8), 'louvre');
  k.wall.wall(f, 0.2, w - 0.2, 0.35, h - 0.35, -0.14);
  k.pipes(f, 0.05, 0, h, 1);
  if (k.r() < 0.35) k.steam.push(at(f, w / 2, h * 0.4, 0.4));
};

/** 垂直霓虹鰭片 */
const fins: Bay = (k, f, w, h, s) => {
  k.use('霓虹鰭片');
  opening(k, f, w, h, s, 0.1, w - 0.1, 0.5, h - 0.4, { kind: 2, split: 2 });
  const n = Math.max(2, Math.round(w / 0.9));
  for (let i = 0; i <= n; i++) {
    const a = 0.05 + ((w - 0.1) * i) / n;
    k.wall.paint(hex(0x22262c), 'smooth');
    k.wall.box(f, a - 0.03, a + 0.03, 0, h, 0, 0.36, 'flr');
    k.strip(f, a - 0.012, a + 0.012, 0, h, 0.36, 0.375, s.accent, 1.5);
  }
  k.lamp(at(f, 0.2, h / 2, 0.4), at(f, w - 0.2, h / 2, 0.4), [f.wx, 0, f.wz], s.accent, w * 2, 9);
};

/** 整格的廣告螢幕 */
const led: Bay = (k, f, w, h, s) => {
  k.use('廣告螢幕');
  k.wall.paint(hex(0x101216), 'panel');
  k.wall.wall(f, 0, w, 0, h);
  k.wall.slab(f, 0.12, w - 0.12, 0.15, h - 0.15, 0, 0.14, 0.03);
  k.screen(f, 0.2, w - 0.2, 0.23, h - 0.23, 0.155, Math.floor(k.r() * 8), 0.8);
  k.lamp(at(f, w * 0.3, h / 2, 0.3), at(f, w * 0.7, h / 2, 0.3), [f.wx, 0, f.wz], s.accent, w * h * 1.4, 10);
};

/** 膠囊旅館的艙門 */
const capsule: Bay = (k, f, w, h, s) => {
  k.use('膠囊艙');
  k.wall.paint(hex(0xaab0b4, 0.45), 'panel');
  k.wall.wall(f, 0, w, 0, h);
  const n = Math.max(1, Math.round(w / 1.5));
  for (let i = 0; i < n; i++)
    for (const y of [0.15, h / 2 + 0.05]) {
      const [a0, a1, y1] = [(w * i) / n + 0.12, (w * (i + 1)) / n - 0.12, y + h / 2 - 0.28];
      k.wall.paint(hex(k.pick([0xc8ccd0, 0xb0b8bc, 0xd8c8b0]), 0.5), 'smooth');
      k.wall.slab(f, a0, a1, y, y1, 0, 0.28, 0.1);
      const lit = k.room(0.35);
      k.pane(f, a0 + 0.2, a1 - 0.2, y + 0.2, y1 - 0.2, 0.285, 0, lit);
      if (k.detail) k.strip(f, a0 + 0.14, a0 + 0.17, y + 0.2, y1 - 0.2, 0.28, 0.295, lit[0] > 0.01 ? s.accent : 0x402020, lit[0] > 0.01 ? 1.4 : 0.4);
    }
};

const piping: Bay = (k, f, w, h, s) => {
  k.use('管線牆');
  opening(k, f, w, h, s, w * 0.55, w * 0.9, 1.1, h - 0.7);
  k.pipes(f, 0.12, 0, h, Math.max(2, Math.floor(w)));
  if (!k.detail) return;
  k.fine.paint(hex(0x4a4f54), 'smooth');
  k.fine.slab(f, w * 0.2, w * 0.2 + 0.45, 0.9, 1.6, 0, 0.2, 0.02);
  k.strip(f, w * 0.2 + 0.08, w * 0.2 + 0.12, 1.45, 1.49, 0.2, 0.21, k.pick([NEON.red, NEON.green]), 2.2);
};

/** 凸窗 */
const bow: Bay = (k, f, w, h, s) => {
  k.use('凸窗');
  const [a0, a1, d] = [w * 0.16, w * 0.84, 0.7];
  paint(k, s);
  k.wall.wall(f, 0, w, 0, h);
  k.wall.box(f, a0, a1, 0.2, 0.9, 0, d, 'flru');
  k.wall.box(f, a0, a1, h - 0.45, h - 0.2, 0, d, 'flrt');
  const lit = k.room();
  k.pane(f, a0, a1, 0.9, h - 0.45, d - 0.05, 0, lit);
  k.pane(turn(shift(f, a1, 0, 0), 1), -d, 0, 0.9, h - 0.45, -0.05, 0, lit);
  k.pane(turn(shift(f, a0, 0, 0), -1), 0, d, 0.9, h - 0.45, -0.05, 0, lit);
  if (!k.detail) return;
  k.fine.paint(hex(0x20242a), 'smooth');
  for (const a of [a0, (a0 + a1) / 2 - 0.03, a1 - 0.06]) k.fine.box(f, a, a + 0.06, 0.9, h - 0.45, d - 0.06, d, 'flr');
};

/** 外走廊：後退的牆、欄杆、一整排門 */
const gallery: Bay = (k, f, w, h, s) => {
  k.use('外走廊');
  const d = -1.3;
  paint(k, s, 0.55);
  k.wall.wall(f, 0, w, 0, h, d);
  k.wall.box(f, 0, w, h - 0.3, h, d, 0, 'fu');
  k.wall.box(f, 0, w, -0.02, 0, d, 0, 't');
  k.wall.quad([at(f, 0, 0, 0), at(f, 0, 0, d), at(f, 0, h, d), at(f, 0, h, 0)]);
  k.wall.quad([at(f, w, 0, d), at(f, w, 0, 0), at(f, w, h, 0), at(f, w, h, d)]);
  for (let a = 0.3; a + 0.9 < w; a += 1.7) {
    k.wall.paint(hex(k.pick([0x5a2a22, 0x24443c, 0x3a4048, 0x6a5a3a]), 0.6), 'smooth');
    k.wall.box(f, a, a + 0.85, 0, 2.05, d, d + 0.04, 'flrt');
    k.pane(f, a + 0.92, Math.min(a + 1.55, w - 0.05), 0.95, 2.0, d + 0.02, 3, k.room(0.4));
  }
  k.strip(f, w * 0.3, w * 0.7, h - 0.36, h - 0.31, -0.8, -0.74, NEON.warm, 1.6);
  k.lamp(at(f, w * 0.3, h - 0.5, -0.7), at(f, w * 0.7, h - 0.5, -0.7), [0, 0, 0], NEON.warm, 4, 6, k.r() < 0.2 ? k.r() * 40 + 1 : 0);
  if (!k.detail) return;
  k.fine.paint(hex(0x54606a, 0.8), 'smooth');
  bars(k, f, 0, w, 0.05, 1.05, 0);
};

/** 鐵皮加蓋、補丁 */
const patchwork: Bay = (k, f, w, h, s) => {
  k.use('鐵皮補丁');
  opening(k, f, w, h, s, w * 0.12, w * 0.5, 0.9, h - 0.6);
  for (let i = 0; i < 3; i++) {
    const [a, y] = [k.range(w * 0.45, w * 0.75), k.range(0, h * 0.6)];
    k.wall.paint(hex(k.pick([0x5a8a94, 0x8a4a34, 0x6f7678, 0x9a8a5c]), 0.55), 'corrugated');
    k.wall.box(f, a, Math.min(w - 0.03, a + k.range(0.6, 1.4)), y, Math.min(h, y + k.range(0.6, 1.3)), 0, 0.03 + i * 0.022, 'flrtu');
  }
  if (k.r() < 0.6) k.aircon(f, 0.2, 0.1);
};

/** 日治時期留下的拱窗 */
const arch: Bay = (k, f, w, h, s) => {
  k.use('老街拱窗');
  const [a0, a1, y0, y1] = [w * 0.26, w * 0.74, 0.8, h - 0.9];
  opening(k, f, w, h, s, a0, a1, y0, y1, { split: 2, deep: 0.26 });
  const c = (a0 + a1) / 2;
  const r = (a1 - a0) / 2;
  k.wall.paint(hex(0xc8bfa8, 0.6), 'granite');
  const pts: V3[] = Array.from({ length: 13 }, (_, i) => at(f, c - Math.cos((i / 12) * Math.PI) * (r + 0.12), y1 + Math.sin((i / 12) * Math.PI) * 0.42, 0.04));
  k.wall.tube([at(f, c - r - 0.12, y0, 0.04), ...pts, at(f, c + r + 0.12, y0, 0.04)], 0.09, 6);
  k.wall.box(f, 0, w, h - 0.2, h, 0, 0.14, 'fu');
};

/** 圓窗與環形燈 */
const porthole: Bay = (k, f, w, h, s) => {
  k.use('圓窗');
  paint(k, s);
  k.wall.wall(f, 0, w, 0, h);
  const [c, y, r] = [w / 2, h / 2, Math.min(w, h) * 0.32];
  const ring = (q: number, d: number, n = 24): V3[] => Array.from({ length: n + 1 }, (_, i) => at(f, c + Math.cos((i / n) * 6.2832) * q, y + Math.sin((i / n) * 6.2832) * q, d));
  k.wall.paint(hex(0x2a2e34), 'smooth');
  k.wall.tube(ring(r, 0.06), 0.09, 6);
  k.neon(ring(r + 0.14, 0.06), s.accent, 1.8, 0.02);
  // 圓形的玻璃用八邊形的窗格拼出來
  const g = k.glass;
  g.color = k.room(0.2);
  g.extra = [Math.floor(k.r() * 997), 0, r * 2, r * 2];
  const n: V3 = [f.wx, 0, f.wz];
  const mid = g.vertex(at(f, c, y, 0.03), n, r, r);
  const first = g.vertices;
  for (let i = 0; i <= 24; i++) g.vertex(at(f, c + Math.cos((i / 24) * 6.2832) * r, y + Math.sin((i / 24) * 6.2832) * r, 0.03), n, r + Math.cos((i / 24) * 6.2832) * r, r + Math.sin((i / 24) * 6.2832) * r);
  for (let i = 0; i < 24; i++) g.tri(mid, first + i, first + i + 1);
  k.lamp(at(f, c, y, 0.3), at(f, c, y, 0.3), n, s.accent, 5, 7);
};

export const BAYS = { grille, cage, balcony, ribbon, acwall, curtain, block, louvre, fins, led, capsule, piping, bow, gallery, patchwork, arch, porthole } satisfies Record<string, Bay>;

// ── 一樓店面：在騎樓後面，牆面在 d，寬 w、高 h ───────────────────

type Shop = { trades: Trade[]; build: (k: Kit, f: Frame, w: number, h: number) => { hue: number; power: number } };
const stool = (k: Kit, f: Frame, a: number, d: number): void => {
  if (!k.detail) return;
  k.fine.paint(hex(k.pick([0xc83028, 0x2860b0]), 0.7), 'smooth');
  k.fine.lathe(f, a, d, [[0.17, 0], [0.13, 0.42], [0.17, 0.44], [0.17, 0.47]], 8);
};

export const SHOPFRONT: Record<string, Shop> = {
  鐵捲門: { trades: ['life', 'moto', 'store'], build: (k, f, w, h) => {
    k.wall.paint(hex(k.pick([0x7c8488, 0x5c6a72, 0x8a8066, 0x46525a]), 0.7), 'shutter');
    k.wall.wall(f, 0.12, w - 0.12, 0, h - 0.5, -0.05);
    k.wall.paint(hex(0x35393d), 'smooth');
    k.wall.box(f, 0, 0.12, 0, h, -0.1, 0.05, 'flr');
    k.wall.box(f, w - 0.12, w, 0, h, -0.1, 0.05, 'flr');
    k.wall.box(f, 0, w, h - 0.5, h, -0.1, 0.14, 'fu');
    return { hue: NEON.warm, power: 1.5 };
  } },
  便利商店: { trades: ['store'], build: (k, f, w, h) => {
    const n = Math.max(2, Math.round(w / 1.6));
    for (let i = 0; i < n; i++) k.pane(f, (w * i) / n, (w * (i + 1)) / n, 0.12, h - 0.7, 0, 1, hex(0xe4f4ff, 1.15));
    k.wall.paint(hex(0xd0d4d6, 0.5), 'smooth');
    k.wall.box(f, 0, w, 0, 0.12, -0.1, 0.06, 'ft');
    for (let i = 0; i <= n; i++) k.wall.box(f, Math.min(w - 0.05, (w * i) / n), Math.min(w, (w * i) / n + 0.05), 0, h - 0.7, -0.03, 0.05, 'flr');
    k.wall.box(f, 0, w, h - 0.7, h, -0.1, 0.08, 'fu');
    for (const [i, c] of [0x0fd0b8, 0xffffff, 0xff8a28].entries()) k.strip(f, 0, w, h - 0.6 + i * 0.16, h - 0.47 + i * 0.16, 0.08, 0.1, c, 0.9);
    return { hue: 0xd8f0ff, power: 26 };
  } },
  麵攤: { trades: ['food'], build: (k, f, w, h) => {
    k.pane(f, 0, w, 0.9, h - 0.4, -1.1, 1, hex(0xffb868, 0.95));
    k.wall.paint(hex(0x8a2c1c, 0.6), 'wood');
    k.wall.wall(f, 0, w, 0, 0.9, -1.1);
    k.wall.wall(f, 0, w, h - 0.4, h);
    // 不鏽鋼料理台與大鍋
    k.wall.paint(hex(0xb8bcc0, 0.6), 'smooth');
    k.wall.slab(f, 0.3, w - 1.2, 0, 0.88, -0.6, 0.15, 0.02);
    for (let a = 0.8; a < w - 1.6; a += 0.95) {
      k.fine.paint(hex(0x9aa0a4, 0.7), 'smooth');
      k.fine.lathe(shift(f, 0, 0.88, 0), a, -0.2, [[0.27, 0], [0.29, 0.34], [0.3, 0.36]], 12, false);
      k.steam.push(at(f, a, 1.3, -0.2));
    }
    // 門口的布簾
    k.wall.paint(hex(k.pick([0xa82a20, 0x1f3a6a]), 0.8), 'cloth', 1, 0.05);
    for (let a = 0.1; a < w - 0.8; a += 0.72) k.wall.box(f, a, a + 0.66, h - 1.05, h - 0.4, 0.02, 0.03, 'fb');
    for (let a = 0.5; a < w - 0.4; a += 0.8) stool(k, f, a, k.range(0.6, 0.9));
    return { hue: 0xffa850, power: 22 };
  } },
  夾娃娃機店: { trades: ['game'], build: (k, f, w, h) => {
    k.wall.paint(hex(0x20102a), 'tile');
    k.wall.wall(f, 0, w, 0, h, -2.6);
    k.wall.wall(f, 0, w, h - 0.35, h);
    k.wall.box(f, 0, w, 0, 0.02, -2.6, 0, 't');
    for (let a = 0.15; a + 0.85 < w; a += 0.98) {
      const c = k.pick([NEON.magenta, NEON.cyan, NEON.amber, NEON.violet]);
      k.wall.paint(hex(c, 0.25), 'smooth');
      k.wall.slab(f, a, a + 0.85, 0, 0.8, -1.1, -0.25, 0.03);
      k.wall.box(f, a, a + 0.85, 1.75, 2.05, -1.1, -0.2, 'flrt');
      k.pane(f, a + 0.05, a + 0.8, 0.8, 1.75, -0.28, 1, hex(0xfff0ff, 0.9));
      k.strip(f, a, a + 0.03, 0.8, 1.75, -0.27, -0.24, c, 2);
      k.strip(f, a + 0.82, a + 0.85, 0.8, 1.75, -0.27, -0.24, c, 2);
    }
    k.strip(f, 0.2, w - 0.2, h - 0.42, h - 0.36, -1.4, -1.3, NEON.magenta, 2);
    return { hue: 0xff70d8, power: 24 };
  } },
  藥局: { trades: ['med'], build: (k, f, w, h) => {
    k.wall.paint(hex(0xdfe8e4, 0.55), 'tile');
    k.wall.frame(f, 0, w, 0, h, [0.4, w - 0.4, 0.05, h - 0.75]);
    k.pane(f, 0.4, w * 0.5, 0.05, h - 0.75, -0.08, 1, hex(0xeafff4, 1.05));
    k.pane(f, w * 0.5, w - 0.4, 0.05, h - 0.75, -0.08, 1, hex(0xeafff4, 1.05));
    const [x, y] = [w - 0.75, h - 0.36];
    for (const [q, t] of [[0.24, 0.08], [0.08, 0.24]]) k.strip(f, x - q, x + q, y - t, y + t, 0.02, 0.07, NEON.green, 1.8);
    return { hue: 0xc8ffe4, power: 20 };
  } },
  茶飲吧台: { trades: ['drink'], build: (k, f, w, h) => {
    k.wall.paint(hex(0x3a2a20), 'wood');
    k.wall.frame(f, 0, w, 0, h, [0.25, w - 1.3, 1.0, h - 0.7]);
    k.pane(f, 0.25, w - 1.3, 1.0, h - 0.7, -0.5, 1, hex(0xffd8a0, 1));
    k.wall.wall(f, w - 1.2, w - 0.3, 0, 2.1, 0.02);
    k.wall.paint(hex(0x8a6a48, 0.8), 'wood');
    k.wall.slab(f, 0.15, w - 1.2, 0.95, 1.05, -0.4, 0.4, 0.02);
    k.neon([at(f, 0.3, h - 0.62, 0.06), at(f, w - 1.3, h - 0.62, 0.06)], NEON.cyan, 2);
    for (let a = 0.7; a < w - 1.5; a += 0.9) {
      stool(k, f, a, 0.75);
      k.strip(f, a - 0.05, a + 0.05, h - 1.05, h - 0.95, 0.05, 0.15, NEON.warm, 2.4);
    }
    return { hue: 0xffc888, power: 17 };
  } },
  機車行: { trades: ['moto'], build: (k, f, w, h) => {
    k.wall.paint(hex(0x5a5e60, 0.5), 'concrete');
    k.wall.wall(f, 0, w, 0, h, -3.2);
    k.wall.wall(f, 0, w, h - 0.5, h);
    k.wall.paint(hex(0x2c3034), 'concrete');
    k.wall.box(f, 0, w, 0, 0.02, -3.2, 0, 't');
    // 牆上的輪胎
    for (let a = 0.6; a < w - 0.4; a += 0.72)
      for (const y of [1.3, 2.1]) {
        k.fine.paint(hex(0x101112), 'smooth');
        k.fine.tube(Array.from({ length: 13 }, (_, i) => at(f, a + Math.cos((i / 12) * 6.283) * 0.26, y + Math.sin((i / 12) * 6.283) * 0.26, -3.05)), 0.07, 6);
      }
    k.wall.paint(hex(0xb03020, 0.6), 'smooth');
    k.wall.slab(f, 0.3, 1.2, 0, 1.0, -3.1, -2.6, 0.02);
    for (let a = 1; a < w; a += 1.8) k.strip(f, a - 0.6, a + 0.4, h - 0.62, h - 0.56, -1.7, -1.62, 0xe8f2ff, 2.6);
    return { hue: 0xe0ecff, power: 20 };
  } },
  檳榔攤: { trades: ['betel'], build: (k, f, w, h) => {
    k.wall.paint(hex(0x30343a), 'panel');
    k.wall.frame(f, 0, w, 0, h, [0.4, w - 0.4, 0.75, h - 0.6]);
    k.pane(f, 0.4, w - 0.4, 0.75, h - 0.6, 0, 1, hex(0xd8fff0, 1.1));
    const p = (a: number, y: number) => at(f, a, y, 0.05);
    for (const [i, c] of [NEON.green, NEON.magenta, NEON.cyan].entries()) {
      const e = 0.28 - i * 0.07;
      k.neon([p(e, 0.65 - i * 0.07), p(w - e, 0.65 - i * 0.07), p(w - e, h - 0.5 + i * 0.07), p(e, h - 0.5 + i * 0.07), p(e, 0.65 - i * 0.07)], c, 2.6);
    }
    return { hue: 0x90ffb8, power: 24 };
  } },
  小廟: { trades: ['temple'], build: (k, f, w, h) => {
    k.wall.paint(hex(0x8a1c14, 0.7), 'plaster');
    k.wall.frame(f, 0, w, 0, h, [w * 0.2, w * 0.8, 0.05, h - 0.8]);
    k.wall.paint(hex(0x5a0c08), 'wood');
    k.wall.wall(f, w * 0.2, w * 0.8, 0, h - 0.8, -1.8);
    k.wall.paint(hex(0xd8a030, 0.8), 'wood');
    k.wall.slab(f, w * 0.3, w * 0.7, 0, 1.0, -1.7, -1.1, 0.03);
    k.strip(f, w * 0.44, w * 0.56, 1.2, 1.7, -1.7, -1.5, 0xff9a30, 1.6);
    lanterns(k, shift(f, 0, h - 0.2, 0.3), w, 0.9);
    k.fine.paint(hex(0x9a7a3a, 0.8), 'smooth');
    k.fine.lathe(f, w * 0.5, 0.4, [[0.12, 0], [0.16, 0.5], [0.34, 0.62], [0.36, 0.9]], 12, false);
    k.steam.push(at(f, w * 0.5, 0.95, 0.4));
    return { hue: 0xff7a30, power: 20 };
  } },
  電子零件行: { trades: ['tech'], build: (k, f, w, h) => {
    k.wall.paint(hex(0x1c2430), 'panel');
    k.wall.frame(f, 0, w, 0, h, [0.2, w - 0.2, 0.5, h - 0.8]);
    k.pane(f, 0.2, w * 0.62, 0.5, h - 0.8, -0.2, 1, hex(0x90e8ff, 0.8));
    k.wall.wall(f, w * 0.62, w - 0.2, 0.5, h - 0.8, -0.2);
    // 櫥窗裡的小螢幕
    for (let i = 0; i < 6; i++) {
      const [a, y] = [w * 0.65 + (i % 2) * ((w * 0.33 - 0.2) / 2), 0.62 + Math.floor(i / 2) * 0.62];
      k.screen(f, a, a + (w * 0.33 - 0.35) / 2, y, y + 0.5, -0.18, Math.floor(k.r() * 8), 0.8);
    }
    k.strip(f, 0, w, 0.4, 0.45, 0, 0.05, NEON.cyan, 1.8);
    return { hue: 0x70dcff, power: 16 };
  } },
  旅社門廳: { trades: ['stay', 'life'], build: (k, f, w, h) => {
    k.wall.paint(hex(0x5a4a40, 0.7), 'granite');
    k.wall.frame(f, 0, w, 0, h, [w * 0.22, w * 0.78, 0.03, h - 0.9]);
    k.pane(f, w * 0.22, w * 0.78, 0.03, h - 0.9, -0.5, 1, hex(0xff9a78, 0.85));
    for (const e of [0, 0.12, 0.24]) k.neon([at(f, w * 0.22 - e, 0.05, 0.05), at(f, w * 0.22 - e, h - 0.9 + e, 0.05), at(f, w * 0.78 + e, h - 0.9 + e, 0.05), at(f, w * 0.78 + e, 0.05, 0.05)], e === 0.12 ? NEON.violet : NEON.magenta, 1.9);
    return { hue: 0xff5aa0, power: 18 };
  } },
  冷飲販賣機: { trades: ['store', 'drink', 'tech'], build: (k, f, w, h) => {
    k.wall.paint(hex(0x6a6e6c, 0.5), 'mosaic');
    k.wall.wall(f, 0, w, 0, h);
    for (let a = 0.2; a + 1 < w; a += 1.12) {
      const c = k.pick([0xc02828, 0x2458b0, 0xd8dce0, 0x188a7a]);
      k.wall.paint(hex(c, 0.6), 'smooth');
      k.wall.slab(f, a, a + 1, 0, 1.95, 0, 0.75, 0.03);
      k.pane(f, a + 0.08, a + 0.92, 0.85, 1.8, 0.756, 1, hex(0xf0f8ff, 1.2));
      k.strip(f, a + 0.1, a + 0.9, 0.55, 0.6, 0.75, 0.765, c, 1.6);
    }
    return { hue: 0xe0f0ff, power: 18 };
  } },
};

/** 一排紅燈籠 */
export function lanterns(k: Kit, f: Frame, w: number, step = 0.8): void {
  k.use('紅燈籠');
  for (let a = 0.4; a < w - 0.2; a += step) {
    k.glow.paint(hex(0xff2a14, 1.5), 'smooth', 1, 0.05);
    k.glow.lathe(shift(f, 0, -0.62, 0), a, 0, [[0.07, 0], [0.19, 0.1], [0.22, 0.2], [0.19, 0.3], [0.07, 0.4]], 10);
    k.fine.paint(hex(0xd8a030, 0.7), 'smooth', 1, 0.05);
    k.fine.lathe(shift(f, 0, -0.68, 0), a, 0, [[0.02, -0.18], [0.07, 0], [0.07, 0.07]], 6);
    k.fine.lathe(shift(f, 0, -0.22, 0), a, 0, [[0.07, 0], [0.07, 0.05], [0.005, 0.06], [0.005, 0.22]], 6);
  }
  k.lamp(at(f, 0.3, -0.45, 0), at(f, w - 0.3, -0.45, 0), [0, 0, 0], NEON.red, w * 1.6, 8);
}

// ── 屋頂 ─────────────────────────────────────

export type Roof = (k: Kit, f: Frame, w: number, depth: number, accent: number) => void;
const legs = (k: Kit, f: Frame, a0: number, a1: number, d0: number, d1: number, h: number): void => {
  k.wall.paint(hex(0x5a5e60, 0.7), 'smooth');
  for (const a of [a0, a1 - 0.08]) for (const d of [d0, d1 - 0.08]) k.wall.box(f, a, a + 0.08, 0, h, d, d + 0.08, 'flrb');
};
export const ROOFS: Record<string, Roof> = {
  不鏽鋼水塔: (k, f, w, depth) => {
    const [a, d] = [k.range(0.9, w - 0.9), -k.range(1.4, Math.max(1.5, depth - 1.5))];
    legs(k, f, a - 0.6, a + 0.6, d - 0.6, d + 0.6, 1.1);
    k.wall.paint(hex(0xc4c8ca, 0.8), 'smooth');
    k.wall.lathe(shift(f, 0, 1.1, 0), a, d, [[0.7, 0], [0.72, 0.1], [0.7, 0.5], [0.73, 0.55], [0.7, 0.6], [0.7, 1.1], [0.73, 1.15], [0.7, 1.2], [0.7, 1.6], [0.3, 1.9], [0.2, 2.0]], 16);
  },
  天線塔: (k, f, w, _depth, accent) => {
    const a = k.range(0.8, w - 0.8);
    const h = k.range(5, 11);
    k.fine.paint(hex(0xa8acb0, 0.7), 'smooth');
    k.fine.tube([at(f, a, 0, -2), at(f, a, h, -2)], 0.05, 6);
    for (let y = 1.5; y < h; y += 1.4) k.fine.tube([at(f, a - (h - y) * 0.12 - 0.15, y, -2), at(f, a + (h - y) * 0.12 + 0.15, y, -2)], 0.02, 4);
    k.glow.paint(hex(NEON.red, 4));
    k.glow.lathe(shift(f, 0, h, 0), a, -2, [[0.01, 0], [0.09, 0.08], [0.01, 0.17]], 8);
    if (k.r() < 0.5) k.strip(f, a - 0.02, a + 0.02, h * 0.3, h * 0.9, -1.94, -1.92, accent, 2);
  },
  鐵皮加蓋: (k, f, w, depth) => {
    const [h, d] = [2.6, -Math.min(depth - 0.4, 6)];
    k.wall.paint(hex(k.pick([0x4c8a94, 0x8a4c34, 0x5f7a5a, 0x7c8286]), 0.5), 'corrugated');
    k.wall.frame(f, 0.3, w - 0.3, 0, h, [w * 0.3, w * 0.7, 0.9, 2.0], -0.6);
    k.pane(f, w * 0.3, w * 0.7, 0.9, 2.0, -0.62, 0, k.room(0.3));
    k.wall.box(f, 0.3, w - 0.3, 0, h, d, -0.6, 'lrb');
    k.wall.quad([at(f, 0.1, h - 0.15, -0.3), at(f, w - 0.1, h - 0.15, -0.3), at(f, w - 0.1, h + 0.55, d), at(f, 0.1, h + 0.55, d)]);
    k.wall.quad([at(f, 0.1, h + 0.5, d), at(f, w - 0.1, h + 0.5, d), at(f, w - 0.1, h - 0.2, -0.3), at(f, 0.1, h - 0.2, -0.3)]);
  },
  屋頂看板: (k, f, w, _d, accent) => {
    const h = Math.min(5.5, w * 0.62);
    legs(k, f, 0.5, w - 0.5, -1.6, -0.5, 1.4);
    k.wall.paint(hex(0x14161a), 'panel');
    k.wall.box(f, 0.3, w - 0.3, 1.2, 1.4 + h, -0.75, -0.5, 'flrtbu');
    k.screen(f, 0.45, w - 0.45, 1.35, 1.25 + h, -0.485, Math.floor(k.r() * 8), 1);
    k.lamp(at(f, w * 0.25, 1.4 + h / 2, -0.3), at(f, w * 0.75, 1.4 + h / 2, -0.3), [f.wx, -0.4, f.wz], accent, w * h * 1.6, 20);
  },
  冷卻機組: (k, f, w, depth) => {
    for (let a = 0.5; a + 1.6 < w; a += 2.1) {
      k.wall.paint(hex(0x9aa09c, 0.6), 'louvre');
      k.wall.box(f, a, a + 1.6, 0, 1.5, -Math.min(depth - 0.3, 3.2), -1.4, 'flrtb');
      k.wall.paint(hex(0x24282a), 'smooth');
      k.wall.lathe(shift(f, 0, 1.5, 0), a + 0.8, -2.2, [[0.6, 0], [0.62, 0.3], [0.5, 0.3], [0.5, 0.05]], 14, false);
      k.steam.push(at(f, a + 0.8, 1.7, -2.2));
    }
  },
  碟形天線: (k, f, w) => {
    for (let i = 0; i < 3; i++) {
      const [a, d, r] = [k.range(0.6, w - 0.6), -k.range(0.8, 3), k.range(0.35, 0.9)];
      k.fine.paint(hex(0xc8ccce, 0.6), 'smooth');
      k.fine.tube([at(f, a, 0, d), at(f, a, 1.1, d)], 0.04, 5);
      const c = at(f, a, 1.2, d);
      const dish = (s: number) => (u: number, v: number): V3 => {
        const [g, q] = [u * 6.2832, v * r];
        return [c[0] + Math.cos(g) * q * 0.75 + f.wx * s, c[1] + Math.sin(g) * q + q * q * 0.35, c[2] + Math.cos(g) * q * 0.66 * f.wx + q * q * 0.4 * f.wz + f.wz * s];
      };
      k.fine.surface(dish(0), 14, 3);
      k.fine.surface(dish(-0.01), 14, 3, [1, 1], true);
    }
  },
  空中菜園: (k, f, w) => {
    k.wall.paint(hex(0x5a4030, 0.7), 'wood');
    for (let a = 0.3; a + 1.2 < w; a += 1.5) {
      k.wall.box(f, a, a + 1.2, 0, 0.4, -1.7, -0.9, 'flrtb');
      for (let i = 0; i < 4; i++) plant(k, f, a + 0.2 + i * 0.28, 0.2, -1.3 + k.range(-0.2, 0.2), k.range(0.3, 0.6));
    }
    k.strip(f, 0.2, w - 0.2, 2.2, 2.26, -1.35, -1.25, 0xc060ff, 2);
    legs(k, f, 0.2, w - 0.2, -1.7, -0.9, 2.25);
    k.lamp(at(f, 0.5, 2.1, -1.3), at(f, w - 0.5, 2.1, -1.3), [0, 0, 0], NEON.violet, 7, 9);
  },
  無人機平台: (k, f, w, _d, accent) => {
    const c = w / 2;
    legs(k, f, c - 0.9, c + 0.9, -3, -1.2, 0.8);
    k.wall.paint(hex(0x282c32), 'panel');
    k.wall.lathe(shift(f, 0, 0.8, 0), c, -2.1, [[1.6, 0], [1.7, 0.1], [1.7, 0.22]], 20);
    k.neon(Array.from({ length: 25 }, (_, i) => at(f, c + Math.cos((i / 24) * 6.283) * 1.72, 0.94, -2.1 + Math.sin((i / 24) * 6.283) * 1.72)), accent, 2.6, 0.03);
  },
  冷光線條: (k, f, w, _d, accent) => {
    k.neon([at(f, 0, 0.9, 0.02), at(f, w, 0.9, 0.02)], accent, 2.4, 0.035);
    k.lamp(at(f, 0.3, 0.9, 0.2), at(f, w - 0.3, 0.9, 0.2), [f.wx, 0, f.wz], accent, w * 1.5, 12);
  },
};
