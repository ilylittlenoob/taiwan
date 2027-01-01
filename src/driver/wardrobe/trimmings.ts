import { clamp, lerp } from '../../core/math';
import { ss, type Mannequin } from './mannequin';
import { count, flip, grid, type Bind, type Paint, type Pattern, type Sheet } from './sheet';

/** 帽子、髮飾、眼鏡、背後的配件：依頭髮實際的外形量身做，髮型換了帽子也會跟著變大變小 */

type P3 = [number, number, number];
export interface Trim { sheet: Sheet; paint: Paint; group: 'head' | 'stow' }
const TAU = Math.PI * 2;
const SPOKES = 48;
const ROW = 0.01;

/** 頭的外形：每公分高、每 7.5° 一個半徑 */
export class Crown {
  readonly top: number;
  private readonly hairR: Float32Array[] = [];
  private readonly faceR: Float32Array[] = [];
  private readonly y0: number;

  constructor(
    /** 左眼球的位置 */
    readonly eye: P3,
    readonly z: number,
    readonly bone: number,
    skull: readonly { p: ArrayLike<number>; t: ArrayLike<number> }[],
    hair: readonly { p: ArrayLike<number>; t: ArrayLike<number> }[],
  ) {
    this.y0 = eye[1] - 0.16;
    for (let i = 0; i < 46; i++) { this.hairR.push(new Float32Array(SPOKES)); this.faceR.push(new Float32Array(SPOKES)); }
    let top = eye[1];
    const fill = (list: typeof hair, into: Float32Array[], limit: number) => {
      for (const { p, t } of list)
        for (let i = 0; i < t.length; i += 3) {
          const v = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3];
          if (p[v[0] + 1] < this.y0) continue;
          const n = Math.min(8, 1 + Math.ceil(Math.max(Math.hypot(p[v[0]] - p[v[1]], p[v[0] + 1] - p[v[1] + 1], p[v[0] + 2] - p[v[1] + 2]), Math.hypot(p[v[0]] - p[v[2]], p[v[0] + 1] - p[v[2] + 1], p[v[0] + 2] - p[v[2] + 2])) / 0.007));
          for (let a = 0; a <= n; a++)
            for (let b = 0; b <= n - a; b++) {
              const [s, q] = [a / n, b / n];
              const at = (c: number) => p[v[0] + c] * (1 - s - q) + p[v[1] + c] * s + p[v[2] + c] * q;
              const [x, y, z] = [at(0), at(1), at(2) - this.z];
              const r = Math.hypot(x, z);
              const k = Math.round((y - this.y0) / ROW);
              if (k < 0 || k >= into.length || r > limit) continue;
              const j = Math.round((Math.atan2(x, z) / TAU) * SPOKES + SPOKES) % SPOKES;
              into[k][j] = Math.max(into[k][j], r);
              top = Math.max(top, y);
            }
        }
    };
    fill(skull, this.faceR, 0.15);
    fill(hair, this.hairR, 0.15);
    this.top = top;
    for (const rows of [this.faceR, this.hairR])
      for (const row of rows) {
        for (let n = 0; n < 4; n++) { const q = row.slice(); for (let j = 0; j < SPOKES; j++) if (!q[j]) row[j] = Math.max(q[(j + 1) % SPOKES], q[(j + SPOKES - 1) % SPOKES]); }
        for (let n = 0; n < 2; n++) { const q = row.slice(); for (let j = 0; j < SPOKES; j++) row[j] = Math.max(q[j], (q[(j + 1) % SPOKES] + q[(j + SPOKES - 1) % SPOKES] + q[j] * 2) / 4); }
      }
  }
  private read(rows: readonly Float32Array[], y: number, a: number): number {
    const k = clamp((y - this.y0) / ROW, 0, rows.length - 1.001);
    const u = ((((a / TAU) % 1) + 1) % 1) * SPOKES;
    const [i, j, f] = [Math.floor(k), Math.floor(u) % SPOKES, u - Math.floor(u)];
    const row = (r: Float32Array) => lerp(r[j], r[(j + 1) % SPOKES], f);
    return lerp(row(rows[i]), row(rows[i + 1]), k - i);
  }
  face(y: number, a: number): number { return this.read(this.faceR, y, a); }
  /** 頭髮或頭皮最外面 */
  out(y: number, a: number): number { return Math.max(this.read(this.hairR, y, a), this.read(this.faceR, y, a)); }
  point(y: number, a: number, r: number): P3 { return [Math.sin(a) * r, y, this.z + Math.cos(a) * r]; }
  /** 從頭的中心往某個方向，碰到頭髮表面的點 */
  surf(dx: number, dy: number, dz: number, out = 0): P3 {
    const l = Math.hypot(dx, dy, dz);
    const [x, y, z] = [dx / l, dy / l, dz / l];
    const cy = this.eye[1] + 0.02;
    let r = 0.19;
    for (; r > 0.06; r -= 0.002) {
      const h = cy + y * r;
      if (h < this.top && Math.hypot(x, z) * r <= this.out(h, Math.atan2(x, z))) break;
    }
    r += out;
    return [x * r, cy + y * r, this.z + z * r];
  }
}

/** 讓正面朝外 */
function outward(s: Sheet, c: readonly [number, number, number]): Sheet {
  let sum = 0;
  for (let i = 0; i < count(s) * 3; i += 3) sum += s.n[i] * (s.p[i] - c[0]) + s.n[i + 1] * (s.p[i + 1] - c[1]) + s.n[i + 2] * (s.p[i + 2] - c[2]);
  return sum < 0 ? flip(s) : s;
}
const mean = (s: Sheet): P3 => { const c: P3 = [0, 0, 0]; for (let i = 0; i < s.p.length; i++) c[i % 3] += s.p[i] / count(s); return c; };

/** 沿著一條線的管子，粗細可以變 */
export function tube(path: (v: number) => P3, r: (v: number) => number, bind: Bind, nv = 12, nu = 8, flat = 1): Sheet {
  return grid({
    nu, nv, round: true, bind,
    at: (u, v) => {
      const [a, b] = [path(Math.max(0, v - 0.01)), path(Math.min(1, v + 0.01))];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const l = Math.hypot(...d) || 1;
      const [x, y, z] = d.map((q) => q / l);
      // 垂直於前進方向的兩個軸
      const up = Math.abs(y) > 0.9 ? [0, 0, 1] : [0, 1, 0];
      const s = [up[1] * z - up[2] * y, up[2] * x - up[0] * z, up[0] * y - up[1] * x];
      const sl = Math.hypot(...s);
      const [sx, sy, sz] = s.map((q) => q / sl);
      const t = [y * sz - z * sy, z * sx - x * sz, x * sy - y * sx];
      const p = path(v);
      const [c, q] = [Math.cos(u * TAU) * r(v), Math.sin(u * TAU) * r(v) * flat];
      return [p[0] + sx * c + t[0] * q, p[1] + sy * c + t[1] * q, p[2] + sz * c + t[2] * q];
    },
    flip: false,
  });
}
export const ball = (c: readonly [number, number, number], r: number | readonly [number, number, number], bind: Bind, n = 10): Sheet => {
  const [a, b, d] = typeof r === 'number' ? [r, r, r] : r;
  return outward(grid({ nu: n, nv: Math.ceil(n * 0.6), round: true, bind, at: (u, v) => [c[0] + Math.sin(v * Math.PI) * Math.sin(u * TAU) * a, c[1] + Math.cos(v * Math.PI) * b, c[2] + Math.sin(v * Math.PI) * Math.cos(u * TAU) * d] }), c);
};
/** 繞著一點轉 */
function spin(s: Sheet, c: readonly [number, number, number], axis: 0 | 1 | 2, by: number): Sheet {
  const [a, b] = [(axis + 1) % 3, (axis + 2) % 3];
  const [co, si] = [Math.cos(by), Math.sin(by)];
  const turn = (q: number[], o: readonly number[]) => { const r = q.slice(); for (let i = 0; i < q.length; i += 3) { const [x, y] = [q[i + a] - o[a], q[i + b] - o[b]]; r[i + a] = o[a] + x * co - y * si; r[i + b] = o[b] + x * si + y * co; } return r; };
  return { ...s, p: turn(s.p, c), n: turn(s.n, [0, 0, 0]) };
}
const solid = (a: number, pat: Pattern = 'plain', b = a): Paint => ({ a, b, pat });
const GOLD = 0xd8b45a;

export function hats(m: Mannequin, c: Crown, kind: string, tint: number, hood: Paint | null): Trim[] {
  const out: Trim[] = [];
  if (kind === 'none') return out;
  const bind: Bind = () => [[c.bone, 1]];
  const mid: P3 = [0, c.eye[1] + 0.04, c.z];
  const big = ['straw', 'witch', 'top', 'santa', 'chef', 'halo', 'futou', 'bunny', 'veil', 'peaked'].includes(kind);
  let tip: [number, number] = [0, 0];
  const add = (s: Sheet, paint: Paint) => {
    let q = s;
    if (tip[0]) q = spin(q, mid, 0, tip[0]);
    if (tip[1]) q = spin(q, mid, 2, tip[1]);
    out.push({ sheet: q, paint, group: big ? 'stow' : 'head' });
  };
  const cloth = solid(tint);
  const brow = c.eye[1] + 0.052;
  const size = (a: number, y = brow, gap = 0.006) => Math.max(c.out(y, a), c.out(y + 0.015, a), c.out(y + 0.03, a)) + gap;
  const base = Array.from({ length: SPOKES }, (_, i) => size((i / SPOKES) * TAU));
  for (let n = 0; n < 6; n++) { const q = base.slice(); for (let i = 0; i < SPOKES; i++) base[i] = Math.max(q[i], (q[(i + 1) % SPOKES] + q[i] * 2 + q[(i + SPOKES - 1) % SPOKES]) / 4); }
  const rimR = (a: number) => { const u = ((((a / TAU) % 1) + 1) % 1) * SPOKES; const i = Math.floor(u) % SPOKES; return lerp(base[i], base[(i + 1) % SPOKES], u - Math.floor(u)); };

  /** 帽身：prof(t) 是各高度的粗細（t：0 帽緣、1 帽頂） */
  const shell = (top: number, prof: (t: number) => number, paint: Paint, o: { rim?: (a: number) => number; gap?: number; hug?: boolean; nv?: number; shift?: (t: number) => readonly [number, number] } = {}) =>
    add(outward(grid({
      nu: 36, nv: o.nv ?? 14, round: true, bind,
      at: (u, v) => {
        const a = u * TAU;
        const low = o.rim?.(a) ?? brow;
        // 上面密一點，帽頂才圓
        const t = 1 - v ** 1.6;
        const y = lerp(low, top, t);
        let r = (rimR(a) + (o.gap ?? 0)) * prof(t);
        if (o.hug !== false && v > 0.02) r = Math.max(r, c.out(y, a) + 0.004);
        const [sx, sz] = o.shift?.(t) ?? [0, 0];
        const p = c.point(y, a, v === 0 ? 0 : r);
        return [p[0] + sx, p[1], p[2] + sz];
      },
      uv: (u, v) => [u * TAU * 0.1, lerp(top, brow, v)],
    }), mid), paint);
  const dome = (t: number) => Math.sqrt(Math.max(0, 1 - t ** 2.4));
  /** 圈：帽帶、帽簷反摺 */
  const ring = (y0: number, y1: number, gap: number, paint: Paint, lean = 0) => add(outward(grid({ nu: 40, nv: 3, round: true, bind, at: (u, v) => c.point(lerp(y1, y0, v), u * TAU, rimR(u * TAU) + gap * (v === 0 || v === 1 ? 0.55 : 1) + lean * (1 - v)), uv: (u, v) => [u * TAU * 0.1, v * (y1 - y0)] }), mid), paint);
  /** 帽簷：wide 多寬、fall 外緣往下多少 */
  const brim = (wide: (a: number) => number, fall: (a: number) => number, paint: Paint, y = brow) => {
    for (const d of [0, -0.003])
      add(grid({ nu: 48, nv: 5, round: true, bind, flip: d < 0, at: (u, v) => { const a = u * TAU; const p = c.point(y - fall(a) * v ** 1.5 + d, a, rimR(a) - 0.004 + wide(a) * v); return p; }, uv: (u, v) => [u * TAU * 0.12, v * 0.1] }), d ? { ...paint, dark: 0.85 } : paint);
  };
  /** 從左耳上方繞過頭頂到右耳上方 */
  const arch = (v: number, gap = 0.004, lean = 0.15, span = 1.35): P3 => { const a = (v - 0.5) * 2 * span; return c.surf(Math.sin(a), Math.cos(a), lean, gap); };
  const hoop = (gap: number, r: number, paint: Paint, lean = 0.15, span = 1.35, flat = 1) => add(tube((v) => arch(v, gap, lean, span), () => r, bind, 28, 6, flat), paint);
  const petals = (at: P3, r: number, color: number, face: P3) => {
    const l = Math.hypot(...face);
    const f = face.map((q) => q / l);
    const s0 = [f[2], 0, -f[0]];
    const sl = Math.hypot(...s0) || 1;
    const s = s0.map((q) => q / sl);
    const t = [f[1] * s[2] - f[2] * s[1], f[2] * s[0] - f[0] * s[2], f[0] * s[1] - f[1] * s[0]];
    add(grid({ nu: 30, nv: 4, round: true, bind, at: (u, v) => { const a = u * TAU; const q = r * v * (0.72 + 0.28 * Math.abs(Math.cos(a * 2.5))); const h = r * 0.3 * v * v; return [0, 1, 2].map((k) => at[k] + s[k] * Math.cos(a) * q + t[k] * Math.sin(a) * q + f[k] * h) as P3; }, shade: (_, v) => lerp(0.75, 1, v) }), solid(color));
    add(ball([at[0] + f[0] * 0.003, at[1] + f[1] * 0.003, at[2] + f[2] * 0.003], r * 0.2, bind, 8), solid(0xf0c95a));
  };
  const pompom = (at: P3, r: number, color = 0xf3f2ef) => add(ball(at, r, bind, 14), solid(color, 'fur'));

  switch (kind) {
    case 'beret':
      tip = [-0.12, -0.16];
      ring(brow + 0.01, brow + 0.028, 0.002, { ...cloth, dark: 0.85 });
      shell(c.top + 0.016, (t) => (t < 0.35 ? lerp(1, 1.3, ss(0, 0.35, t)) : 1.3 * Math.sqrt(Math.max(0, 1 - ((t - 0.35) / 0.65) ** 2))), cloth, { rim: () => brow + 0.022, shift: (t) => [0.012 * ss(0, 0.5, t), -0.012 * ss(0, 0.5, t)] });
      add(tube((v) => [0.012, c.top + 0.012 + 0.016 * v, c.z - 0.012], () => 0.002, bind, 3, 6), cloth);
      break;
    case 'cap':
      tip = [-0.06, 0];
      shell(c.top + 0.012, dome, cloth);
      for (const d of [0, -0.003]) add(grid({ nu: 24, nv: 6, bind, flip: d < 0, at: (u, v) => { const a = (u - 0.5) * 2; const r = rimR(a) - 0.004; const reach = 0.082 * Math.sqrt(Math.max(0, 1 - a * a)) * v; const p = c.point(brow + 0.004 + d - 0.016 * v * v - 0.012 * a * a, a, r); return [p[0], p[1], p[2] + reach]; } }), d ? { ...cloth, dark: 0.7 } : { ...cloth, dark: 0.92 });
      add(ball([0, c.top + 0.013, c.z], [0.007, 0.004, 0.007], bind, 8), cloth);
      break;
    case 'bucket':
      shell(c.top + 0.014, (t) => (t < 0.72 ? 1 - 0.1 * t : 0.928 * Math.sqrt(Math.max(0, 1 - ((t - 0.72) / 0.28) ** 2))), cloth);
      brim(() => 0.05, () => 0.04, cloth, brow + 0.004);
      break;
    case 'straw':
      shell(c.top + 0.014, (t) => (t < 0.7 ? 1 - 0.08 * t : 0.944 * Math.sqrt(Math.max(0, 1 - ((t - 0.7) / 0.3) ** 2))), { ...cloth, pat: 'tweed', b: 0xffffff });
      ring(brow + 0.004, brow + 0.03, 0.003, solid(0x3a342f));
      brim(() => 0.13, (a) => 0.02 + 0.012 * Math.cos(a * 2), { ...cloth, pat: 'tweed', b: 0xffffff }, brow + 0.004);
      break;
    case 'beanie':
      shell(c.top + 0.03, dome, { ...cloth, pat: 'knit' }, { gap: 0.004 });
      ring(brow - 0.004, brow + 0.036, 0.011, { ...cloth, pat: 'knit', dark: 0.93 });
      pompom([0, c.top + 0.046, c.z], 0.026, tint);
      break;
    case 'fedora':
      shell(c.top + 0.03, (t) => (t < 0.85 ? 1 - 0.14 * t : 0.88 * Math.sqrt(Math.max(0, 1 - ((t - 0.85) / 0.15) ** 2))), cloth, { shift: (t) => [0, 0.01 * t] });
      ring(brow + 0.004, brow + 0.032, 0.003, { ...cloth, dark: 0.45 });
      brim(() => 0.052, (a) => 0.014 * Math.cos(a) - 0.008, cloth, brow + 0.004);
      break;
    case 'witch':
      shell(c.top + 0.25, (t) => lerp(1, 0.16, Math.min(1, t / 0.8)) * (t > 0.8 ? Math.sqrt(Math.max(0, 1 - ((t - 0.8) / 0.2) ** 2)) : 1), cloth, { nv: 20, shift: (t) => [0.02 * Math.sin(t * 7) * ss(0.45, 0.7, t), -0.13 * ss(0.5, 1, t) * t] });
      ring(brow + 0.004, brow + 0.036, 0.004, solid(0x7a559e));
      add(grid({ nu: 4, nv: 2, bind, at: (u, v) => c.point(brow + 0.036 - v * 0.03, (u - 0.5) * 0.3, rimR(0) + 0.011) }), solid(GOLD, 'metal', 0xffffff));
      brim(() => 0.125, (a) => 0.02 + 0.015 * Math.sin(a * 3 + 1), cloth, brow + 0.004);
      break;
    case 'top':
      shell(c.top + 0.12, (t) => (t < 0.97 ? 1 + 0.06 * (2 * t - 1) ** 2 - 0.06 : lerp(1, 0, (t - 0.97) / 0.03)), { ...cloth, pat: 'satin' }, { nv: 18 });
      ring(brow + 0.004, brow + 0.04, 0.003, { ...cloth, dark: 0.5 });
      brim(() => 0.042, (a) => -0.016 * Math.sin(a) ** 2 + 0.006, cloth, brow + 0.004);
      break;
    case 'peaked':
      tip = [-0.1, 0];
      ring(brow, brow + 0.036, 0.004, { ...cloth, dark: 0.7 });
      shell(c.top + 0.03, (t) => (t < 0.5 ? lerp(1.04, 1.3, t / 0.5) : 1.3 * Math.sqrt(Math.max(0, 1 - ((t - 0.5) / 0.5) ** 2))), cloth, { rim: () => brow + 0.032 });
      for (const d of [0, -0.003]) add(grid({ nu: 24, nv: 5, bind, flip: d < 0, at: (u, v) => { const a = (u - 0.5) * 2; const p = c.point(brow + 0.003 + d - 0.03 * v, a, rimR(a)); return [p[0], p[1], p[2] + 0.05 * Math.sqrt(Math.max(0, 1 - a * a)) * v]; } }), solid(0x1d1e23, 'leather'));
      add(ball(c.point(brow + 0.05, 0, rimR(0) * 1.14 + 0.004), [0.014, 0.014, 0.005], bind, 10), solid(GOLD, 'metal', 0xffffff));
      break;
    case 'santa':
      shell(c.top + 0.15, (t) => lerp(1.02, 0.15, ss(0.1, 0.95, t)) * (t > 0.95 ? 0.6 : 1), { ...cloth, pat: 'fur' }, { nv: 18, shift: (t) => [0.13 * ss(0.4, 1, t), -0.03 * t] });
      ring(brow - 0.006, brow + 0.034, 0.016, solid(0xf3f2ef, 'fur'));
      pompom([0.14, c.top + 0.14, c.z - 0.03], 0.026);
      break;
    case 'band': hoop(0.002, 0.006, { ...cloth, pat: 'satin' }, 0.15, 1.35, 1.4); break;
    case 'bow': {
      const at = c.surf(0.62, 1, -0.1, 0.012);
      for (const s of [1, -1]) {
        add(outward(grid({ nu: 12, nv: 7, round: true, bind, at: (u, v) => { const a = u * TAU; const w = 0.03 * Math.sin(Math.min(1, v * 1.05) * Math.PI * 0.62 + 0.14); return [at[0] + s * 0.068 * v, at[1] + 0.012 + Math.cos(a) * w + 0.014 * v, at[2] + Math.sin(a) * 0.014 * Math.sin(v * 2.4 + 0.3)]; }, shade: (_, v) => lerp(0.72, 1, ss(0, 0.5, v)) }), [at[0] + s * 0.03, at[1] + 0.012, at[2]]), { ...cloth, pat: 'satin' });
      }
      add(ball([at[0], at[1] + 0.012, at[2]], [0.011, 0.014, 0.013], bind, 10), { ...cloth, pat: 'satin', dark: 0.85 });
      break;
    }
    case 'maid':
      hoop(0.002, 0.005, solid(0xf6f5f2), 0.35, 1.25);
      add(grid({ nu: 90, nv: 3, bind, at: (u, v) => { const k = Math.sin(u * Math.PI) ** 0.5; const p = arch(u, 0.004, 0.35, 1.25); const q = arch(u, 0.004 + 0.03 * v * k + 0.004 * v * Math.sin(u * 160), 0.35, 1.25); return [q[0], q[1], p[2] + 0.006 * v]; }, shade: (u, v) => 1 - 0.18 * v * (0.5 - 0.5 * Math.sin(u * 160)) }), solid(0xf6f5f2, 'lace', 0xd9dbe2));
      break;
    case 'cat': case 'bunny':
      for (const s of [1, -1]) {
        const root = c.surf(s * (kind === 'cat' ? 0.58 : 0.26), 1, 0.05, -0.01);
        const [h, w] = kind === 'cat' ? [0.075, 0.033] : [0.2, 0.026];
        for (const inner of [false, true])
          add(outward(grid({
            nu: 12, nv: 10, round: true, bind,
            at: (u, v) => {
              const a = u * TAU;
              const prof = (kind === 'cat' ? 1 - v ** 1.25 : Math.sin(Math.PI * (0.22 + 0.78 * v)) ** 0.7) * (inner ? 0.68 : 1) * w;
              const y = h * (inner ? 0.06 + v * 0.82 : v);
              const bend = kind === 'bunny' ? -0.05 * v * v : 0;
              return [root[0] + s * (0.16 * y + 0.0) + Math.cos(a) * prof, root[1] + y, root[2] + bend + Math.sin(a) * prof * 0.38 + (inner ? 0.0075 * (kind === 'cat' ? 1 - v : 1) + 0.002 : 0)];
            },
          }), [root[0] + s * 0.08 * h, root[1] + h * 0.4, root[2]]), inner ? solid(0xf0b9c2) : solid(tint, 'fur'));
      }
      if (kind === 'bunny') hoop(0.001, 0.004, cloth);
      break;
    case 'horns':
      for (const s of [1, -1]) {
        const root = c.surf(s * 0.62, 1, 0.2, -0.012);
        add(tube((v) => [root[0] + s * 0.06 * Math.sin(v * 2.4), root[1] + 0.095 * v, root[2] - 0.03 * Math.sin(v * 3)], (v) => 0.015 * (1 - v) ** 0.8 * (1 + 0.1 * Math.sin(v * 40)) + 0.0006, bind, 24, 9), cloth);
      }
      break;
    case 'crown':
      add(outward(grid({ nu: 60, nv: 4, round: true, bind, at: (u, v) => { const a = u * TAU; const h = 0.03 + 0.032 * Math.abs(((u * 8) % 1) * 2 - 1); const y = c.top - 0.028 + h * (1 - v); return c.point(y, a, 0.074 + 0.012 * (1 - v)); } }), mid), solid(tint, 'metal', 0xffffff));
      for (let i = 0; i < 8; i++) add(ball(c.point(c.top + 0.037, ((i + 0.0) / 8) * TAU, 0.087), 0.005, bind, 6), solid(0xc43238, 'satin'));
      break;
    case 'tiara': {
      const arc = (v: number, up: number): P3 => { const a = (v - 0.5) * 2 * 1.15; const p = c.surf(Math.sin(a), Math.cos(a) * 0.95, 0.75, 0.004 + up); return p; };
      add(tube((v) => arc(v, 0), () => 0.0028, bind, 26, 6), solid(tint, 'metal', 0xffffff));
      add(grid({ nu: 48, nv: 3, bind, at: (u, v) => arc(u, v * 0.03 * Math.sin(u * Math.PI) ** 2 * (0.55 + 0.45 * Math.abs(Math.cos(u * Math.PI * 7)))) }), solid(tint, 'metal', 0xffffff));
      for (const q of [0.3, 0.5, 0.7]) add(ball(arc(q, 0.014), q === 0.5 ? 0.006 : 0.004, bind, 8), solid(0xc43238, 'satin'));
      for (const s of [1, -1]) { const r = c.surf(s, 0.25, 0.15, 0.006); for (let i = 0; i < 5; i++) add(ball([r[0], r[1] - i * 0.013, r[2]], i === 4 ? 0.005 : 0.003, bind, 6), solid(i === 4 ? 0xc43238 : tint, i === 4 ? 'satin' : 'metal', 0xffffff)); }
      break;
    }
    case 'flower':
      for (const [x, y, z, r] of [[0.9, 0.62, 0.35, 0.03], [0.95, 0.25, 0.4, 0.022], [0.7, 0.95, 0.25, 0.02]] as const) petals(c.surf(x, y, z, 0.004), r, tint, [x, y, z]);
      break;
    case 'futou': {
      shell(c.top + 0.018, (t) => (t < 0.8 ? 1 - 0.05 * t : 0.96 * Math.sqrt(Math.max(0, 1 - ((t - 0.8) / 0.2) ** 2))), cloth);
      const y = c.top + 0.016;
      add(outward(grid({ nu: 24, nv: 8, round: true, bind, at: (u, v) => { const a = u * TAU; const k = v === 0 ? 0 : Math.min(1, 0.75 + v * 0.3); const p = c.point(y + 0.045 - 0.085 * Math.max(0, v - 0.12), a, 0.076 * k); return [p[0], p[1], p[2] - 0.034]; } }), [0, y, c.z - 0.034]), cloth);
      ring(brow, brow + 0.016, 0.003, { ...cloth, dark: 0.6 });
      for (const s of [1, -1]) add(grid({ nu: 2, nv: 10, bind, flip: s < 0, at: (u, v) => [s * (0.07 + 0.17 * v), brow + 0.04 + (u - 0.5) * 0.026 * Math.sin(0.5 + v * 2.2) + 0.02 * v, c.z - 0.085 - 0.01 * v] }), cloth);
      break;
    }
    case 'hood': {
      const paint = hood ?? cloth;
      const open = 0.95;
      const low = m.neck + 0.012;
      add(outward(grid({
        nu: 40, nv: 18, bind: (_x, y) => { const t = ss(m.neck - 0.01, m.neck + 0.07, y); return [[m.bone('spine01'), 1 - t], [c.bone, t]]; },
        at: (u, v) => {
          // 臉的開口：額頭在瀏海上方，兩側在臉頰外
          const top = c.top + 0.022;
          const t = 1 - v ** 1.5;
          const side = (u - 0.5) * 2;
          const y = lerp(low, top, t);
          const edge = lerp(open, 0.16, ss(brow + 0.012, top - 0.01, y)) * (1 - 0.3 * ss(c.eye[1] - 0.08, low, y));
          const a = Math.PI + side * (Math.PI - edge);
          const need = Math.min(0.165, c.out(y, a) + 0.016);
          const r = v === 0 ? 0 : Math.max(need, (rimR(a) + 0.014) * dome(Math.max(0, (y - brow) / (top - brow))) * (y > brow ? 1 : lerp(0.82, 1, ss(low, brow, y))));
          return c.point(y, a, r);
        },
        uv: (u, v) => [(u - 0.5) * 0.5, v * 0.3],
      }), mid), paint);
      break;
    }
    case 'chef':
      ring(brow, brow + 0.055, 0.004, solid(0xf6f5f2));
      shell(c.top + 0.095, (t) => (1 + 0.32 * ss(0, 0.45, t)) * Math.sqrt(Math.max(0, 1 - ss(0.45, 1, t) ** 2)), solid(0xf6f5f2), { rim: () => brow + 0.05, nv: 16 });
      break;
    case 'halo': add(tube((v) => [Math.sin(v * TAU) * 0.085, c.top + 0.075 + Math.cos(v * TAU) * 0.012, c.z - 0.01 + Math.cos(v * TAU) * 0.085], () => 0.006, bind, 40, 8), solid(0xffe9a8, 'glow', 0xfff6d8)); break;
    case 'headset':
      hoop(0.006, 0.007, cloth, 0, 1.45, 1.5);
      for (const s of [1, -1]) { const p = c.surf(s, -0.1, 0, 0.012); add(ball(p, [0.016, 0.034, 0.03], bind, 14), cloth); add(ball([p[0] + s * 0.011, p[1], p[2]], [0.008, 0.02, 0.018], bind, 12), solid(0x58d8e6, 'glow')); }
      { const p = c.surf(1, -0.1, 0, 0.014); add(tube((v) => [p[0] - 0.045 * v * v, p[1] - 0.02 - 0.05 * Math.sin(v * 1.6), p[2] + 0.13 * v], (v) => (v > 0.88 ? 0.006 : 0.002), bind, 14, 6), solid(0x2b2b32)); }
      break;
    case 'veil':
      hoop(0.003, 0.004, solid(0xf6f5f2), 0.2, 1.1);
      add(grid({
        nu: 40, nv: 24, bind: (_x, y) => { const t = ss(m.pit, m.neck + 0.05, y); return [[c.bone, t], [m.bone('spine01'), 1 - t]]; },
        at: (u, v) => {
          const a = Math.PI + (u - 0.5) * 2 * 1.75;
          if (v < 0.3) { const t = (v / 0.3) * 1.45; const p = c.surf(Math.sin(a) * Math.sin(t + 0.05), Math.cos(t + 0.05), Math.cos(a) * Math.sin(t + 0.05) + 0.12 * (1 - v / 0.3), 0.014); return p; }
          const t = (v - 0.3) / 0.7;
          const y = lerp(c.eye[1] + 0.03, m.waist - 0.04, t);
          const r = Math.max(y > c.eye[1] - 0.14 ? Math.min(0.17, c.out(y, a) + 0.014) : 0, (y < m.neck ? m.out(Math.min(y, m.pit), a) + 0.03 : 0), lerp(0.125, 0.19, t)) + 0.01 * Math.sin(a * 10) * t;
          return c.point(y, a, r);
        },
        uv: (u, v) => [(u - 0.5) * 0.6, v * 0.6],
      }), solid(0xf6f5f2, 'net'));
      for (const x of [-0.5, 0, 0.5]) petals(c.surf(x, 1, 0.3, 0.008), 0.017, 0xf3e7ea, [x * 0.5, 0.6, 0.8]);
      break;
    case 'sailor':
      tip = [-0.12, 0.05];
      shell(c.top + 0.018, (t) => (t < 0.7 ? 1 : Math.sqrt(Math.max(0, 1 - ((t - 0.7) / 0.3) ** 2))), solid(0xf6f5f2), { rim: () => brow + 0.02 });
      ring(brow + 0.004, brow + 0.046, 0.007, solid(0xf6f5f2), 0.014);
      ring(brow + 0.004, brow + 0.014, 0.012, cloth);
      break;
    case 'helmet':
      shell(c.top + 0.022, dome, solid(tint, 'metal', 0xffffff), { rim: (a) => lerp(brow, c.eye[1] - 0.05, ss(1.0, 1.35, Math.abs(Math.atan2(Math.sin(a), Math.cos(a))))), gap: 0.008 });
      ring(brow, brow + 0.016, 0.013, solid(GOLD, 'metal', 0xffffff));
      add(tube((v) => { const a = lerp(0.9, -1.1, v); return c.surf(0, Math.cos(a), Math.sin(a), 0.026); }, (v) => 0.006 + 0.01 * Math.sin(v * Math.PI), bind, 20, 8), solid(0xa83a34, 'fur'));
      break;
  }
  return out.filter((q) => q.sheet.t.length);
}

/** 眼鏡、護目鏡、口罩 */
export function glasses(_m: Mannequin, c: Crown, kind: string): Trim[] {
  const out: Trim[] = [];
  if (kind === 'none') return out;
  const bind: Bind = () => [[c.bone, 1]];
  const add = (sheet: Sheet, paint: Paint) => out.push({ sheet, paint, group: 'head' });
  const [ey, dark] = [c.eye[1] - 0.008, solid(0x2b2b32)];
  const front = (x: number, y: number) => { let a = 0; for (let i = 0; i < 4; i++) a = Math.asin(clamp(x / Math.max(0.03, c.face(y, a)), -1, 1)); return c.z + Math.cos(a) * c.face(y, a); };
  if (kind === 'mask') {
    add(outward(grid({ nu: 24, nv: 10, bind, at: (u, v) => { const a = (u - 0.5) * 2.3; const y = lerp(ey - 0.02, ey - 0.088, v) + 0.006 * Math.abs(u - 0.5); const r = Math.max(c.face(y, a), c.face(y + 0.008, a), c.face(y - 0.008, a)) + 0.005; return c.point(y, a, r); }, shade: (_, v) => (Math.abs((v * 4) % 1 - 0.5) > 0.42 ? 0.86 : 1) }), [0, ey - 0.05, c.z]), solid(0xf1f4f6));
    for (const s of [1, -1]) for (const y of [ey - 0.03, ey - 0.075]) add(tube((v) => { const a = s * lerp(1.1, 1.75, v); const yy = lerp(y, ey - 0.03, v); return c.point(yy, a, Math.max(c.face(yy, a), 0.06) + 0.004); }, () => 0.0012, bind, 6, 5), solid(0xf1f4f6));
    return out;
  }
  const gx = 0.036;
  const [hw, hh] = { round: [0.026, 0.025], square: [0.029, 0.019], sun: [0.03, 0.023], goggles: [0.034, 0.028] }[kind] ?? [0.026, 0.024];
  const pow = { round: 1, square: 0.45, sun: 0.7, goggles: 0.6 }[kind] ?? 1;
  const z = Math.max(front(0.02, ey), front(0.05, ey), front(0, ey - 0.012)) + 0.01;
  const q = (v: number) => Math.sign(v) * Math.abs(v) ** pow;
  const bend = (x: number) => z - 0.9 * Math.max(0, Math.abs(x) - 0.02) ** 1.5;
  for (const s of [1, -1]) {
    const edge = (v: number, k = 1): P3 => { const x = s * gx + q(Math.cos(v * TAU)) * hw * k; return [x, ey + q(Math.sin(v * TAU)) * hh * k, bend(x)]; };
    add(tube((v) => edge(v), () => (kind === 'goggles' ? 0.005 : 0.0018), bind, 32, 6), dark);
    if (kind === 'sun' || kind === 'goggles') add(grid({ nu: 24, nv: 3, round: true, bind, flip: true, at: (u, v) => edge(u, v) }), kind === 'sun' ? solid(0x1b1c22, 'satin') : solid(0xd98a3a, 'satin', 0xffffff));
    const x = s * (gx + hw);
    add(tube((v) => { const zz = lerp(bend(x), c.z + 0.005, v); const w = Math.max(Math.abs(x), Math.min(0.115, c.face(ey, s * Math.PI / 2) + 0.003)); return [s * lerp(Math.abs(x), w, ss(0, 0.5, v)), ey + 0.004 - 0.012 * ss(0.8, 1, v), zz]; }, () => (kind === 'goggles' ? 0.006 : 0.0016), bind, 10, 6), dark);
  }
  add(tube((v) => [lerp(-(gx - hw), gx - hw, v), ey + 0.005, z + 0.001], () => (kind === 'goggles' ? 0.004 : 0.0016), bind, 4, 6), dark);
  return out;
}

/** 背後的配件；坐進車裡時收起來 */
export function backs(m: Mannequin, kind: string, tint: number): Trim[] {
  const out: Trim[] = [];
  const add = (sheet: Sheet, paint: Paint) => out.push({ sheet, paint, group: 'stow' });
  const back = (y: number) => m.midZ(y) - m.out(y, Math.PI);
  const chest = m.rigid('spine01');
  if (kind === 'wings')
    for (const s of [1, -1])
      for (let row = 0; row < 3; row++) {
        const n = [9, 8, 7][row];
        for (let i = 0; i < n; i++) {
          // 羽毛：沿著翅膀前緣往外排，越外面越長
          const t = (i + 0.5) / n;
          const len = [0.3, 0.19, 0.11][row] * lerp(0.55, 1, Math.sin(t * 2.2));
          const root: P3 = [s * lerp(0.04, 0.34, t), m.pit - 0.02 + 0.2 * Math.sin(t * 2), back(m.pit) - 0.02 - row * 0.005 - 0.06 * t];
          const a = lerp(-0.1, 0.95, t);
          add(grid({ nu: 2, nv: 6, bind: chest, flip: s < 0, at: (u, v) => { const w = 0.026 * Math.sin(Math.PI * (0.12 + 0.86 * v)) ** 0.6; const d = len * v; const side = (u - 0.5) * 2 * w; return [root[0] + s * (Math.sin(a) * d + Math.cos(a) * side), root[1] - Math.cos(a) * d + Math.sin(a) * side, root[2] - 0.02 * v - 0.004 * (1 - Math.abs(u * 2 - 1))]; }, shade: (u, v) => lerp(0.8, 1, v) * (Math.abs(u - 0.5) < 0.1 ? 0.92 : 1) }), solid(tint));
        }
      }
  if (kind === 'tail') {
    const y = m.hip + 0.04;
    const z = back(y);
    add(tube((v) => [0.06 * Math.sin(v * 4), y - 0.3 * Math.sin(v * 2.2) + 0.25 * v * v, z + 0.01 - 0.3 * v], (v) => 0.014 + 0.032 * Math.sin(Math.min(1, v * 1.02) * Math.PI) ** 0.7 * ss(0, 0.5, v), m.rigid('root'), 26, 12), solid(tint, 'fur'));
  }
  if (kind === 'cape')
    add(grid({ nu: 24, nv: 18, bind: (_x, y) => { const t = ss(m.waist, m.pit, y); return [[m.bone('spine01'), t], [m.bone('root'), 1 - t]]; }, flip: true, at: (u, v) => { const k = (u - 0.5) * 2; const y = lerp(m.neck - 0.03, m.hip - 0.1, v); const w = lerp(0.07 * Math.sqrt(m.broad), 0.24, v ** 0.6); return [k * w, y - 0.02 * (1 - k * k) * v, Math.min(back(Math.min(y, m.pit)), back(y)) - 0.016 - 0.07 * v + 0.05 * k * k + 0.01 * Math.sin(k * 9) * v]; }, uv: (u, v) => [(u - 0.5) * 0.4, v * 0.5], shade: (u, v) => 1 - 0.14 * v * ss(0.1, -0.8, Math.sin((u - 0.5) * 18)) }), solid(tint));
  if (kind === 'fin')
    for (const s of [1, -1])
      for (let i = 0; i < 3; i++) {
        const root: P3 = [s * 0.05, m.pit - 0.01 - i * 0.05, back(m.pit) - 0.02];
        const a = 0.75 - i * 0.5;
        const len = 0.34 - i * 0.06;
        for (const edge of [false, true]) add(outward(grid({ nu: 8, nv: 6, round: true, bind: chest, at: (u, v) => { const w = (edge ? 0.005 : 0.022) * (1 - 0.75 * v); const q = u * TAU; const d = len * v; const side = Math.cos(q) * w + (edge ? -0.02 * (1 - 0.75 * v) : 0); return [root[0] + s * (Math.cos(a) * d - Math.sin(a) * side), root[1] + Math.sin(a) * d + Math.cos(a) * side, root[2] - 0.06 * v + Math.sin(q) * (edge ? 0.006 : 0.005)]; } }), mean(grid({ nu: 1, nv: 1, bind: chest, at: () => root }))), edge ? solid(0x58d8e6, 'glow') : solid(tint, 'metal', 0xffffff));
      }
  return out;
}
