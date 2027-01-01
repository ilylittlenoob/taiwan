import { clamp, lerp } from '../../core/math';
import { ss, type Mannequin } from './mannequin';
import { count, cut, flip, grid, type Bind, type Field, type Paint, type Sheet } from './sheet';
import { ball, tube } from './trimmings';

/** 腳的外形：由皮膚量出來，每公分一個切面（左腳） */
export interface Foot {
  /** 鞋底的高度 */
  y: number;
  z0: number;
  z1: number;
  /** 各切面的中心、半寬、腳背高度 */
  rows: { c: number; w: number; h: number }[];
  bind: Bind;
}
const TAU = Math.PI * 2;
const ROW = 0.01;

export function footOf(m: Mannequin, floor: number): Foot {
  const s = m.skin;
  const top = m.ankle - 0.012;
  const ids: number[] = [];
  let [z0, z1] = [9, -9];
  for (let i = 0; i < count(s); i++)
    if (s.p[i * 3] > 0 && s.p[i * 3 + 1] < top + 0.02) { ids.push(i); if (s.p[i * 3 + 1] < top) { z0 = Math.min(z0, s.p[i * 3 + 2]); z1 = Math.max(z1, s.p[i * 3 + 2]); } }
  const n = Math.ceil((z1 - z0) / ROW) + 1;
  const box = Array.from({ length: n }, () => [9, -9, -9]);
  for (const i of ids) {
    const [x, y, z] = [s.p[i * 3], s.p[i * 3 + 1], s.p[i * 3 + 2]];
    if (y > top) continue;
    for (const k of [Math.floor((z - z0) / ROW), Math.ceil((z - z0) / ROW)]) { const b = box[clamp(k, 0, n - 1)]; b[0] = Math.min(b[0], x); b[1] = Math.max(b[1], x); b[2] = Math.max(b[2], y); }
  }
  for (let k = 1; k < n; k++) if (box[k][0] > 8) box[k] = box[k - 1];
  const rows = box.map((b) => ({ c: (b[0] + b[1]) / 2, w: (b[1] - b[0]) / 2, h: b[2] - floor }));
  for (let r = 0; r < 2; r++) for (let k = 1; k < n - 1; k++) for (const f of ['c', 'w', 'h'] as const) rows[k][f] = (rows[k - 1][f] + rows[k][f] * 2 + rows[k + 1][f]) / 4;
  // 權重跟著最近的皮膚，走路時腳趾才會一起彎
  const bind: Bind = (x, y, z) => {
    const a = Math.abs(x);
    let [best, d] = [ids[0], 9];
    for (const i of ids) { const q = (s.p[i * 3] - a) ** 2 + (s.p[i * 3 + 1] - y) ** 2 + (s.p[i * 3 + 2] - z) ** 2; if (q < d) [best, d] = [i, q]; }
    return [0, 1, 2, 3].map((k): [number, number] => [s.j[best * 4 + k], s.w[best * 4 + k]]).filter((w) => w[1] > 0);
  };
  return { y: floor, z0, z1, rows, bind };
}

interface Last { gap: number; /** 鞋口：後跟的高度、往前開到哪裡（0 腳跟、1 腳尖） */ rim: number; mouth: number; sole: number; out: number; toe: number }

/** 鞋面蓋住的腳尖從哪裡開始（z）；涼鞋露出來，回傳很大的數字 */
export const coveredFrom = (kind: string, foot: Foot): number => (kind === 'sandal' || kind === 'zori' ? 9 : lerp(foot.z0, foot.z1, ({ sneaker: 0.5, loafer: 0.56, mary: 0.66, pump: 0.7, cloth: 0.56 } as Record<string, number>)[kind] ?? 0.3) + 0.022);

export function shoes(m: Mannequin, foot: Foot, kind: string, paint: Paint): { sheet: Sheet; paint: Paint }[] {
  const out: { sheet: Sheet; paint: Paint }[] = [];
  const R = foot.bind;
  // 右腳的骨頭名稱：L → R
  const mirror = (s: Sheet): Sheet => {
    const p = s.p.slice();
    const q = s.q.slice();
    const n = s.n.slice();
    for (let i = 0; i < p.length; i += 3) { p[i] *= -1; q[i] *= -1; n[i] *= -1; }
    const f = flip({ ...s, p, q, n: n.map((v) => -v) });
    return { ...f, j: s.j.map((j) => m.twin(j)) };
  };
  const add = (s: Sheet, c: Paint) => { if (s.t.length) out.push({ sheet: s, paint: c }, { sheet: mirror(s), paint: c }); };
  const len = foot.z1 - foot.z0;
  const row = (z: number) => { const k = clamp((z - foot.z0) / ROW, 0, foot.rows.length - 1.001); const i = Math.floor(k); const [a, b, t] = [foot.rows[i], foot.rows[i + 1], k - i]; return { c: lerp(a.c, b.c, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) }; };
  const boot = ['ankle', 'boots', 'over', 'plate', 'hightop'].includes(kind);
  const L: Last = ({
    sneaker: { gap: 0.007, rim: 0.075, mouth: 0.5, sole: 0.024, out: 0.004, toe: 0.01 }, hightop: { gap: 0.007, rim: 9, mouth: 0, sole: 0.024, out: 0.004, toe: 0.01 }, loafer: { gap: 0.005, rim: 0.058, mouth: 0.56, sole: 0.014, out: 0.003, toe: 0.012 },
    mary: { gap: 0.005, rim: 0.05, mouth: 0.66, sole: 0.016, out: 0.003, toe: 0.01 }, pump: { gap: 0.006, rim: 0.048, mouth: 0.7, sole: 0.008, out: 0.001, toe: 0.016 }, cloth: { gap: 0.004, rim: 0.045, mouth: 0.56, sole: 0.01, out: 0.003, toe: 0.008 },
  } as Record<string, Last>)[kind] ?? { gap: 0.008, rim: 9, mouth: 0, sole: 0.022, out: 0.005, toe: 0.012 };
  const [a, b] = [foot.z0 - L.gap, foot.z1 + L.toe];
  const q = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;
  /** 俯視的輪廓：腳跟與腳尖收圓 */
  const wide = (t: number) => { const r = row(lerp(foot.z0, foot.z1, clamp((t * (b - a) + a - foot.z0) / len, 0.06, 0.94))); const k = t < 0.16 ? Math.sqrt(Math.max(0, 1 - (1 - t / 0.16) ** 2)) : t > 0.74 ? Math.sqrt(Math.max(0, 1 - ((t - 0.74) / 0.26) ** (kind === 'pump' ? 1.9 : 2.5))) : 1; return { c: r.c, w: (r.w + L.gap) * k, h: r.h }; };
  const soled = kind === 'sandal' || kind === 'zori';
  const outline = (u: number, grow: number): [number, number] => {
    // 沿著輪廓走一圈：前半圈外側、後半圈內側
    const t = (1 - Math.cos(u * TAU)) / 2;
    const { c, w } = wide(t);
    return [c + Math.sign(Math.sin(u * TAU)) * (w + grow * Math.min(1, w / 0.01)), lerp(a, b, t) + grow * -Math.cos(u * TAU)];
  };
  const soleTop = foot.y + (soled ? 0.012 : L.sole);
  const soleSheet = (top: number, grow: number) => grid({ nu: 40, nv: 5, round: true, bind: R, flip: true, at: (u, v) => { const k = v < 0.25 ? 0 : 1; const [x, z] = outline(u, grow); const mid = [row((a + b) / 2).c, (a + b) / 2]; if (v < 0.15) return [mid[0], foot.y, mid[1]]; if (v > 0.95) return [lerp(x, mid[0], 0.12), top - 0.001, lerp(z, mid[1], 0.12)]; return [x, k ? lerp(foot.y + 0.001, top, (v - 0.2) / 0.6) : foot.y, z]; } });
  const pale: Paint = { a: 0xf1efe9, b: 0xf1efe9, pat: 'plain' };
  const black: Paint = { a: 0x26262b, b: 0x26262b, pat: 'plain' };
  add(soleSheet(soleTop, L.out), kind === 'sneaker' || kind === 'hightop' || kind === 'cloth' ? pale : kind === 'zori' ? { ...paint, pat: 'tweed', a: 0xd9c4a0, b: 0x8a6a42 } : kind === 'pump' ? paint : black);
  /** 鞋面上的一點：th 由內側底部繞過腳背到外側底部 */
  const upper = (t: number, th: number, lift = 0): [number, number, number] => {
    const { c, w, h } = wide(t);
    const low = soleTop - 0.006;
    const box = t > 0.7 ? lerp(1, kind === 'pump' ? 0.66 : 0.76, ss(0.7, 1, t)) : 1;
    const round = Math.min(1, w / 0.02);
    const high = Math.max(0.012, (foot.y + Math.max(0.03, h) * box + L.gap - low) * lerp(0.55, 1, round));
    return [c + q(-Math.cos(th), 0.8) * (w + lift), low + q(Math.sin(th), 0.72) * (high + lift), lerp(a, b, t)];
  };
  if (!soled) {
    const body = grid({ nu: 20, nv: 34, bind: R, at: (u, v) => upper((1 - Math.cos(v * Math.PI)) / 2, u * Math.PI), flip: true, uv: (u, v) => [u * 0.12, v * 0.2] });
    const top = foot.y + L.rim;
    const mouth = lerp(a, b, L.mouth);
    // 鞋口：後面齊平，往前在腳背上收成圓弧
    const rim: Field = (x, y, z) => { if (L.rim > 8) return 9; const c = row(clamp(z, foot.z0, foot.z1)).c; const k = Math.max(0, 1 - Math.abs(x - c) / 0.034); return Math.max(z - mouth + 0.05 * (1 - k ** 0.6), top + 0.008 * ss(foot.z0 + 0.05, foot.z0, z) - y); };
    const main = cut(body, rim);
    const piped = cut(main, (...k) => 0.003 - rim(...k));
    add(cut(main, (...k) => rim(...k) - 0.003), paint);
    add(piped, { ...paint, dark: 0.7 });
    const lace = (t: number, r: number, p: Paint, from = 0.28, to = 0.72, lift = 0.0015) => add(tube((v) => upper(t, lerp(from, to, v) * Math.PI, lift), () => r, R, 10, 6), p);
    if (kind === 'sneaker' || kind === 'hightop') {
      for (let i = 0; i < 4; i++) lace(L.mouth * 0 + 0.54 + i * 0.05, 0.0026, pale, 0.34, 0.66);
      add(cut(grid({ nu: 20, nv: 10, bind: R, flip: true, at: (u, v) => upper(lerp(0.84, 1, v), u * Math.PI, 0.0015) }), () => 1), { ...pale, dark: 0.96 });
    }
    if (kind === 'mary') { lace(0.43, 0.0045, { ...paint, dark: 0.9 }, 0.06, 0.94, 0.002); add(ball(upper(0.43, 0.12 * Math.PI, 0.004), 0.004, R, 8), { a: 0xd8c48a, b: 0xffffff, pat: 'metal' }); }
    if (kind === 'loafer') add(grid({ nu: 12, nv: 3, bind: R, flip: true, at: (u, v) => upper(lerp(0.58, 0.64, v), lerp(0.12, 0.88, u) * Math.PI, 0.002) }), { ...paint, dark: 0.8 });
    if (kind === 'plate') for (let i = 0; i < 4; i++) add(grid({ nu: 14, nv: 2, bind: R, flip: true, at: (u, v) => upper(0.55 + i * 0.1 + v * 0.08, lerp(0.1, 0.9, u) * Math.PI, 0.004 - v * 0.003) }), { ...paint, dark: 0.9 });
    if (!boot && kind !== 'sneaker' && kind !== 'cloth') add(grid({ nu: 12, nv: 2, bind: R, round: true, flip: false, at: (u, v) => { const { c, w } = wide(0.13); const an = u * TAU; return [c + Math.cos(an) * w * 0.8, lerp(soleTop, foot.y, v), lerp(a, b, 0.13) + Math.sin(an) * 0.022]; } }), black);
    return out;
  }
  // 涼鞋、草履：看得到腳
  const skinTop = (t: number, th: number): [number, number, number] => { const z = lerp(a, b, t); const r = row(clamp(z, foot.z0, foot.z1)); return [r.c + q(-Math.cos(th), 0.8) * (r.w + 0.003), foot.y + 0.008 + q(Math.sin(th), 0.7) * (r.h - 0.003), z]; };
  const strap = (t0: number, t1: number, w: number, from = 0, to = 1) => add(grid({ nu: 16, nv: 3, bind: R, flip: true, at: (u, v) => skinTop(lerp(t0, t1, v) + 0 * w, lerp(from, to, u) * Math.PI) }), paint);
  if (kind === 'sandal') { strap(0.66, 0.78, 0.02); strap(0.42, 0.48, 0.01); }
  else for (const s of [0, 1]) add(tube((v) => skinTop(lerp(0.8, 0.5, v), lerp(0.5, s ? 0.96 : 0.04, v ** 0.8) * Math.PI), () => 0.0045, R, 12, 7), paint);
  return out;
}
