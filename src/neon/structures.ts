import { Kit, NEON } from './kit';
import { at, hex, Mesh, shift, turn, type Frame, type V3 } from './mesh';
import { lanterns } from './modules';

/** 全息投影的矩形：mode 0 是網格與掃描線，1～8 是廣告圖，9 是文字跑馬 */
export function hologram(m: Mesh, p: [V3, V3, V3, V3], hue: number, gain: number, mode: number, aspect = 1): void {
  m.paint(hex(hue, gain));
  m.extra = [mode * 3.7 + 1, 0, mode, aspect];
  m.quad(p, [0, 0, 1, 1]);
}

const arc = (from: number, to: number, n: number): number[] => Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);

/** 東門城（竹塹城迎曦門）：石造城座、拱門、重簷歇山的城樓。正面朝東。原點在平面中心 */
export function gate(k: Kit, holo: Mesh, f: Frame): void {
  k.use('迎曦門');
  const [A, D, H] = [6.15, 4.7, 5.0];
  const [R, Y] = [1.75, 2.3];
  const top = Y + R;
  for (const g of [shift(f, 0, 0, D), { ...shift(f, 0, 0, -D), wx: -f.wx, wz: -f.wz }]) {
    k.wall.paint(hex(0x9c927e, 0.62), 'granite');
    k.wall.wall(g, -A, -R, 0, H);
    k.wall.wall(g, R, A, 0, H);
    k.wall.wall(g, -R, R, top, H);
    // 拱與直線之間的石塊
    const s = arc(Math.PI, 0, 18);
    for (let i = 0; i < 18; i++) {
      const [a0, a1] = [Math.cos(s[i]) * R, Math.cos(s[i + 1]) * R];
      const [y0, y1] = [Y + Math.sin(s[i]) * R, Y + Math.sin(s[i + 1]) * R];
      k.wall.quad([at(g, a0, y0, 0), at(g, a1, y1, 0), at(g, a1, top, 0), at(g, a0, top, 0)], [a0, y0, a1, top]);
    }
    k.wall.paint(hex(0xb8ab90, 0.7), 'smooth');
    k.wall.tube([at(g, -R, 0, 0), at(g, -R, Y, 0), ...s.map((q) => at(g, Math.cos(q) * R, Y + Math.sin(q) * R, 0)), at(g, R, Y, 0), at(g, R, 0, 0)], 0.16, 6);
    // 門額
    k.wall.paint(hex(0x5a5448), 'granite');
    k.wall.slab(g, -1.15, 1.15, 4.18, 4.82, 0, 0.12, 0.03);
    const s2 = 1.05;
    hologram(k.sign, [at(g, -s2, 4.24, 0.13), at(g, s2, 4.24, 0.13), at(g, s2, 4.76, 0.13), at(g, -s2, 4.76, 0.13)], 0xffffff, 0.8, 9);
    lanterns(k, shift(g, -A + 0.4, H - 0.3, 0.35), A * 2 - 0.8, 1.05);
  }
  // 拱道內壁
  k.wall.paint(hex(0x8a806c, 0.5), 'granite');
  for (const s of [1, -1]) {
    const q = turn(shift(f, -R * s, 0, 0), s as 1 | -1);
    k.wall.wall(q, -D, D, 0, Y);
  }
  const s = arc(0, Math.PI, 14);
  for (let i = 0; i < 14; i++) {
    const p = (q: number, d: number): V3 => at(f, Math.cos(q) * R, Y + Math.sin(q) * R, d);
    k.wall.quad([p(s[i], D), p(s[i], -D), p(s[i + 1], -D), p(s[i + 1], D)].reverse() as [V3, V3, V3, V3]);
  }
  k.neon(arc(0, Math.PI, 16).map((q) => at(f, Math.cos(q) * (R - 0.05), Y + Math.sin(q) * (R - 0.05), 0)), NEON.amber, 2.6, 0.03);
  k.lamp(at(f, 0, 3.5, -2.5), at(f, 0, 3.5, 2.5), [0, 0, 0], NEON.amber, 26, 12);
  // 城座兩側與女兒牆
  k.wall.paint(hex(0x9c927e, 0.55), 'granite');
  k.wall.box(f, -A, A, 0, H, -D, D, 'lrt');
  k.wall.paint(hex(0x8a7c68, 0.7), 'brick');
  for (const d of [-D, D - 0.35]) for (let a = -A; a < A - 0.5; a += 1.12) k.wall.box(f, a, a + 0.7, H, H + 0.95, d, d + 0.35, 'flrtb');
  for (const a of [-A, A - 0.35]) for (let d = -D + 0.6; d < D - 0.9; d += 1.12) k.wall.box(f, a, a + 0.35, H, H + 0.95, d, d + 0.7, 'flrtb');
  k.wall.box(f, -A - 0.08, A + 0.08, H - 0.02, H + 0.35, D - 0.06, D + 0.06, 'flrtu');
  k.wall.box(f, -A - 0.08, A + 0.08, H - 0.02, H + 0.35, -D - 0.06, -D + 0.06, 'blrtu');

  // 城樓：紅柱、格扇、兩層屋頂
  const g = shift(f, 0, H, 0);
  const [pa, pd] = [4.6, 3.1];
  k.wall.paint(hex(0x8c2418, 0.75), 'wood');
  k.wall.box(g, -pa + 0.8, pa - 0.8, 0, 2.9, -pd + 0.8, pd - 0.8, 'flrb');
  k.wall.paint(hex(0xa82c1c, 0.8), 'smooth');
  for (let i = 0; i <= 4; i++) for (const d of [-pd, pd]) k.wall.lathe(g, -pa + (pa * 2 * i) / 4, d, [[0.24, 0], [0.24, 0.12], [0.17, 0.2], [0.17, 3.0]], 12, false);
  for (const a of [-pa, pa]) k.wall.lathe(g, a, 0, [[0.24, 0], [0.24, 0.12], [0.17, 0.2], [0.17, 3.0]], 12, false);
  for (let i = 0; i < 4; i++) {
    const a = -pa + 0.95 + (i * (pa * 2 - 1.9)) / 4;
    for (const [q, z] of [[g, pd - 0.78], [{ ...g, wx: -g.wx, wz: -g.wz }, pd - 0.78]] as const) k.pane(q, a, a + 1.55, 0.5, 2.5, z, 3, hex(0xffa040, 0.75));
  }
  for (const d of [-pd - 0.1, pd]) {
    k.wall.paint(hex(0x1f5f5a, 0.8), 'smooth');
    k.wall.box(g, -pa - 0.2, pa + 0.2, 2.75, 3.05, d, d + 0.1, 'fbtulr');
  }
  roof(k, shift(g, 0, 3.0, 0), 6.7, 5.2, 3.9, 2.4, 1.15);
  k.wall.paint(hex(0x8c2418, 0.8), 'wood');
  k.wall.box(g, -3.7, 3.7, 3.7, 5.3, -2.2, 2.2, 'flrb');
  for (const q of [g, { ...g, wx: -g.wx, wz: -g.wz }]) for (let i = 0; i < 4; i++) k.pane(q, -3.4 + i * 1.75, -1.9 + i * 1.75, 4.35, 5.1, 2.21, 3, hex(0xffb050, 0.8));
  roof(k, shift(g, 0, 5.3, 0), 5.5, 4.0, 3.2, 2.5, 1.3);
  k.lamp(at(g, -3, 2.4, pd + 0.6), at(g, 3, 2.4, pd + 0.6), [0, 0, 0], NEON.amber, 30, 13);
  k.lamp(at(g, -3, 2.4, -pd - 0.6), at(g, 3, 2.4, -pd - 0.6), [0, 0, 0], NEON.amber, 24, 13);
  // 地面往上打的燈
  for (const a of [-5, 5]) {
    const p = at(f, a, 0.25, D + 1.4);
    k.lamp(p, p, [0, 1, 0], NEON.cyan, 26, 13);
    k.strip(f, a - 0.4, a + 0.4, 0.02, 0.1, D + 1.3, D + 1.5, NEON.cyan, 3);
  }
  // 環繞城樓的全息光環：刻度與字
  for (const [r, y, hue, gain] of [[9.2, 13.2, NEON.cyan, 0.55], [7.6, 14.6, NEON.magenta, 0.45]] as const) {
    const n = 48;
    for (let i = 0; i < n; i++) {
      const [p, q] = [(i / n) * 6.28318, ((i + 1) / n) * 6.28318];
      const c = (t: number, h: number): V3 => at(f, Math.cos(t) * r, y + h, Math.sin(t) * r);
      holo.paint(hex(hue, gain));
      holo.extra = [r, 0, 10, 1];
      holo.quad([c(p, 0), c(q, 0), c(q, 0.95), c(p, 0.95)], [i / n, 0, (i + 1) / n, 1]);
    }
  }
  k.solid(f, -A, -R, 0, H + 1, -D, D);
  k.solid(f, R, A, 0, H + 1, -D, D);
  k.solid(f, -R, R, top, H + 1, -D, D);
  k.hull.box(f, -A + 0.2, -R - 0.2, 0, H, -D + 0.2, D - 0.2, 'flrtb');
  k.hull.box(f, R + 0.2, A - 0.2, 0, H, -D + 0.2, D - 0.2, 'flrtb');
  k.hull.box(f, -5, 5, H + 3.4, H + 6, -3.4, 3.4, 'flrtbu');
}

/** 中式曲線屋頂：A、D 是屋簷半寬半深，R 是屋脊半長。簷角上翹 */
function roof(k: Kit, f: Frame, A: number, D: number, R: number, h: number, lift: number): void {
  const height = (v: number, u: number) => h * v ** 1.45 + lift * Math.abs(u) ** 7 * (1 - v) ** 3;
  const front = (s: number) => (u: number, v: number): V3 => {
    const q = (u * 2 - 1) * s;
    return at(f, q * (A + (R - A) * v), height(v, q), s * D * (1 - v));
  };
  const side = (s: number) => (u: number, v: number): V3 => {
    const q = (1 - u * 2) * s;
    return at(f, s * (A + (R - A) * v), height(v, q), q * D * (1 - v));
  };
  const n = k.detail ? 26 : 12;
  for (const [y, flip, c] of [[0, false, 0x2e6a60], [-0.12, true, 0x5a2a1c]] as const) {
    const drop = (fn: (u: number, v: number) => V3) => (u: number, v: number): V3 => {
      const p = fn(u, v);
      return [p[0], p[1] + y, p[2]];
    };
    k.wall.paint(hex(c, 0.62), flip ? 'wood' : 'roof');
    for (const s of [1, -1]) {
      k.wall.surface(drop(front(s)), n, 12, [A * 2, D * 1.2], flip);
      k.wall.surface(drop(side(s)), n >> 1, 12, [D * 2, D * 1.2], flip);
    }
  }
  // 屋簷的收邊與燈條、屋脊、垂脊
  const eave = [front(1), side(1), front(-1), side(-1)].flatMap((fn) => Array.from({ length: 24 }, (_, i) => fn(i / 24, 0)));
  k.wall.paint(hex(0x7a4a28, 0.8), 'smooth');
  k.wall.tube([...eave, eave[0]], 0.1, 6);
  k.neon([...eave, eave[0]].map(([x, y, z]) => [x, y - 0.15, z]), NEON.cyan, 2.2, 0.03);
  k.wall.paint(hex(0x9a3c24, 0.8), 'smooth');
  const ridge = Array.from({ length: 21 }, (_, i): V3 => {
    const u = i / 10 - 1;
    return at(f, u * (R + 0.5), h + 0.12 + 0.55 * Math.abs(u) ** 4, 0);
  });
  k.wall.tube(ridge, 0.17, 8, true);
  for (const s of [1, -1]) for (const u of [0, 1]) k.wall.tube(Array.from({ length: 13 }, (_, i) => front(s)(u, i / 12)), 0.1, 6, true);
  const [p, q] = [ridge[0], ridge[20]];
  for (const e of [p, q]) {
    k.glow.paint(hex(NEON.amber, 3));
    k.glow.lathe({ ...f, x: e[0], y: e[1] + 0.12, z: e[2] }, 0, 0, [[0.01, 0], [0.12, 0.12], [0.01, 0.34]], 8);
  }
}

/** 跨街的空橋：玻璃管、底部燈帶。原點在街道中央，沿 d 方向跨過去 */
export function skybridge(k: Kit, f: Frame, span: number, hue: number): void {
  k.use('空橋');
  const [w, y0, y1, L] = [3.2, 8.7, 11.6, span / 2 + 0.3];
  k.wall.paint(hex(0x30363e, 0.9), 'panel');
  k.wall.box(f, -w / 2, w / 2, y0 - 0.35, y0, -L, L, 'lrtu');
  k.wall.box(f, -w / 2, w / 2, y1, y1 + 0.3, -L, L, 'lrtu');
  for (const s of [1, -1] as const) {
    const g = turn(shift(f, (w / 2) * s, 0, 0), s);
    const n = Math.round(L);
    // 整條是同一個走廊，往裡看才連得起來
    k.pane(g, -L, L, y0, y1, 0, 0, hex(0xa8d4ff, 0.3));
    k.fine.paint(hex(0x50585f), 'smooth');
    for (let i = 0; i <= n; i++) k.fine.box(g, -L + (2 * L * i) / n - 0.03, -L + (2 * L * i) / n + 0.03, y0, y1, 0, 0.07, 'flr');
    // 外側桁架的斜撐
    for (let i = 0; i < n; i += 2) k.fine.tube([at(g, -L + (2 * L * i) / n, y0, 0.09), at(g, -L + (2 * L * Math.min(n, i + 2)) / n, y1, 0.09)], 0.035, 5);
    k.strip(g, -L, L, y0 - 0.34, y0 - 0.28, 0, 0.05, hue, 2.4);
    k.strip(g, -L, L, y1 + 0.22, y1 + 0.28, 0, 0.05, hue, 1.6);
  }
  for (let d = -L + 2; d < L - 1; d += 4) k.strip(f, -0.5, 0.5, y0 - 0.4, y0 - 0.35, d - 0.08, d + 0.08, 0xffffff, 2.6);
  k.lamp(at(f, 0, y0 - 0.6, -L + 2), at(f, 0, y0 - 0.6, L - 2), [0, -1, 0], hue, 70, 18);
  k.hull.box(f, -w / 2, w / 2, y0, y1, -L, L, 'flrtbu');
}

/** 高架道路：箱梁、護欄、門架式橋墩（柱子站在路緣外） */
export function viaduct(kitAt: (x: number, z: number) => Kit, path: V3[], hub: { x: number; z: number }, holo: Mesh): void {
  const W = 4.3;
  let run = 0;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (l < 0.1) continue;
    const k = kitAt(a[0], a[2]);
    k.use('高架道路');
    const f: Frame = { x: (a[0] + b[0]) / 2, y: 0, z: (a[2] + b[2]) / 2, wx: (b[0] - a[0]) / l, wz: (b[2] - a[2]) / l };
    const y = a[1];
    const h = l / 2 + 0.12;
    k.wall.paint(hex(0x747a7c, 0.75), 'concrete');
    k.wall.box(f, -W, W, y - 0.3, y, -h, h, 'lrtu');
    k.wall.box(f, -W * 0.5, W * 0.5, y - 1.7, y - 0.3, -h, h, 'lru');
    for (const s of [-W, W - 0.25]) k.wall.box(f, s, s + 0.25, y, y + 0.95, -h, h, 'lrt');
    k.strip(f, -W - 0.05, -W, y - 0.16, y - 0.08, -h, h, NEON.amber, 1.8);
    k.strip(f, W, W + 0.05, y - 0.16, y - 0.08, -h, h, NEON.amber, 1.8);
    k.hull.box(f, -W, W, y - 1.6, y + 0.9, -h, h, 'lrtu');
    run += l;
    const far = Math.hypot(f.x - hub.x, f.z - hub.z);
    if (run < 26 || far < 15) continue;
    run = 0;
    k.wall.paint(hex(0x82888a, 0.7), 'concrete');
    for (const s of [-1, 1]) {
      const c = s * 6.6;
      k.wall.box(f, c - 0.5, c + 0.5, 0, y - 1.7, -0.6, 0.6, 'flrb');
      k.solid(f, c - 0.5, c + 0.5, 0, y - 1.7, -0.6, 0.6);
      k.strip(f, c - 0.03, c + 0.03, 1, y - 2, 0.6, 0.63, NEON.cyan, 1.4);
    }
    k.wall.box(f, -7.2, 7.2, y - 2.7, y - 1.7, -0.75, 0.75, 'flrbtu');
    k.lamp(at(f, -3, y - 2.9, 0), at(f, 3, y - 2.9, 0), [0, -1, 0], 0xffd0a0, 60, 15);
    k.strip(f, -3, 3, y - 2.78, y - 2.7, -0.1, 0.1, 0xffd0a0, 3);
  }
  // 跨過主街的那一段：掛一面全息里程牌
  const f: Frame = { x: hub.x, y: 0, z: hub.z, wx: 1, wz: 0 };
  for (const s of [1, -1]) {
    const g: Frame = s > 0 ? shift(f, 0, 0, 4.9) : { ...shift(f, 0, 0, -4.9), wx: -1, wz: 0 };
    hologram(holo, [at(g, -4.4, 9.6, 0), at(g, 4.4, 9.6, 0), at(g, 4.4, 11.6, 0), at(g, -4.4, 11.6, 0)], NEON.cyan, 0.55, 9, 4.4);
  }
}

/** 管制點：兩側的水泥墩、感應柱、橫跨路面的全息柵欄 */
export function holoFrame(k: Kit, holo: Mesh, f: Frame, half: number): void {
  k.use('管制點');
  for (const s of [-1, 1]) {
    const c = s * (half + 0.55);
    k.wall.paint(hex(0x363c44, 0.9), 'panel');
    k.wall.box(f, c - 0.3, c + 0.3, 0, 4.3, -0.3, 0.3, 'flrtb');
    k.strip(f, c - 0.05, c + 0.05, 0.4, 4.0, 0.3, 0.33, NEON.red, 2.4);
    k.strip(f, c - 0.05, c + 0.05, 0.4, 4.0, -0.33, -0.3, NEON.red, 2.4);
    k.lamp(at(f, c - s * 0.5, 1, 0), at(f, c - s * 0.5, 3.6, 0), [0, 0, 0], NEON.red, 11, 9);
  }
  k.wall.paint(hex(0x363c44, 0.9), 'panel');
  k.wall.box(f, -half - 0.85, half + 0.85, 4.3, 4.9, -0.35, 0.35, 'flrtbu');
  for (const g of [f, { ...f, wx: -f.wx, wz: -f.wz }]) {
    hologram(k.sign, [at(g, -2.6, 4.34, 0.36), at(g, 2.6, 4.34, 0.36), at(g, 2.6, 4.86, 0.36), at(g, -2.6, 4.86, 0.36)], 0xffffff, 1, 10, 10);
    // 柵欄本身：兩面各一片，後面那一面剔除
    hologram(holo, [at(g, -half, 0.25, 0.02), at(g, half, 0.25, 0.02), at(g, half, 2.6, 0.02), at(g, -half, 2.6, 0.02)], NEON.red, 0.5, 11, half);
  }
}

/** 巨型高樓：退縮的量體、整面窗格、邊緣光條、頂端的天線與大螢幕 */
export function tower(k: Kit, f: Frame, w: number, depth: number, h: number, holo: Mesh, front = false): void {
  const accent = k.pick([NEON.cyan, NEON.magenta, NEON.amber, NEON.violet, NEON.cyan]);
  const steps = 1 + Math.floor(k.r() * 3);
  let [hw, hd, y] = [w / 2, depth / 2, 0];
  const glass = k.room(0).map((c) => Math.min(0.9, c * 1.5)) as [number, number, number];
  for (let i = 0; i < steps; i++) {
    const y1 = i === steps - 1 ? h : y + (h - y) * k.range(0.45, 0.7);
    const faces: [Frame, number][] = [
      [shift(f, 0, 0, hd), hw], [{ ...shift(f, 0, 0, -hd), wx: -f.wx, wz: -f.wz }, hw],
      [turn(shift(f, hw, 0, 0), 1), hd], [turn(shift(f, -hw, 0, 0), -1), hd],
    ];
    for (const [g, s] of faces) k.pane(g, -s, s, y, y1, 0, 4, glass);
    k.wall.paint(hex(0x22262c), 'panel');
    k.wall.box(f, -hw, hw, y1 - 0.05, y1, -hd, hd, 't');
    k.wall.box(f, -hw - 0.15, hw + 0.15, y1 - 1.6, y1, -hd - 0.15, hd + 0.15, 'flrb');
    if (k.r() < 0.55) for (const a of [-hw, hw]) k.strip(f, a - 0.12, a + 0.12, y + 2, y1, hd, hd + 0.12, accent, 1.5);
    if (k.r() < 0.4) for (let q = y + 14; q < y1; q += 22) k.strip(f, -hw - 0.1, hw + 0.1, q, q + 0.35, hd, hd + 0.14, accent, 1.3);
    // 朝街的大螢幕與直式光字
    if (i === 0 && k.r() < (front ? 0.95 : 0.6)) {
      const sh = Math.min(front ? 34 : 26, (y1 - y) * 0.55);
      const sw = Math.min(hw * 1.7, sh * 0.62);
      const c = Math.max(16, y1 - sh - 4);
      k.wall.paint(hex(0x0c0e12), 'panel');
      k.wall.box(f, -sw / 2 - 0.4, sw / 2 + 0.4, c - 0.4, c + sh + 0.4, hd, hd + 0.4, 'flrtu');
      k.screen(shift(f, 0, 0, hd), -sw / 2, sw / 2, c, c + sh, 0.42, Math.floor(k.r() * 8), 0.75);
    }
    y = y1;
    hw *= k.range(0.62, 0.85);
    hd *= k.range(0.62, 0.85);
  }
  k.wall.paint(hex(0x30343a), 'smooth');
  k.wall.lathe(shift(f, 0, h, 0), 0, 0, [[0.6, 0], [0.4, 5], [0.12, 5.2], [0.08, 14]], 6);
  k.glow.paint(hex(NEON.red, 5));
  k.glow.lathe(shift(f, 0, h + 14, 0), 0, 0, [[0.05, 0], [0.35, 0.3], [0.05, 0.6]], 6);
  // 少數高樓外面浮著全息廣告
  if (k.r() < (front ? 0.55 : 0.16) && h > (front ? 45 : 70)) {
    const g = shift(f, 0, h * 0.42, depth / 2 + 3);
    const s = Math.min(front ? 26 : 18, w * 1.1);
    hologram(holo, [at(g, -s * 0.33, 0, 0), at(g, s * 0.33, 0, 0), at(g, s * 0.33, s, 0), at(g, -s * 0.33, s, 0)], accent, front ? 0.55 : 0.4, 1 + Math.floor(k.r() * 8), 0.66);
  }
}
