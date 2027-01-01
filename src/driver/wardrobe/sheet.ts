import { clamp } from '../../core/math';

/**
 * 布片：衣服的網格（純計算）。座標是建模姿勢（T 字、x 往左、y 往上、z 往前，公尺）。
 * 每個點同時記著「原本在皮膚上的哪裡」（q）與「撐開後在哪裡」（p）：
 * 剪裁一律用 q 算，所以疊在上面的領片、口袋和底下的布料永遠貼合。
 */
export interface Sheet {
  p: number[];
  n: number[];
  q: number[];
  uv: number[];
  /** 明暗（褶子畫深一點） */
  shade: number[];
  j: number[];
  w: number[];
  t: number[];
}
export const empty = (): Sheet => ({ p: [], n: [], q: [], uv: [], shade: [], j: [], w: [], t: [] });
export const count = (s: Sheet): number => s.shade.length;

/** 花樣的代號；數字是 shader 裡的編號，不可改順序 */
export const PATTERN = { plain: 0, stripe: 1, pin: 2, plaid: 3, check: 4, dots: 5, floral: 6, knit: 7, denim: 8, leather: 9, brocade: 10, lace: 11, camo: 12, leopard: 13, quilt: 14, fur: 15, geo: 16, sequin: 17, glow: 18, ombre: 19, hearts: 20, tweed: 21, satin: 22, metal: 23, net: 24 } as const;
export type Pattern = keyof typeof PATTERN;

export interface Paint {
  /** 底色與花樣的顏色（sRGB） */
  a: number;
  b: number;
  pat: Pattern;
  /** 亮度的倍率：縫線、反摺 */
  dark?: number;
}

/** 兩點之間的權重：合併後留最大的四根骨頭 */
function blendWeights(s: Sheet, a: number, b: number, t: number, out: Sheet): void {
  const ids: number[] = [];
  const ws: number[] = [];
  for (const [i, k] of [[a, 1 - t], [b, t]] as const)
    for (let c = 0; c < 4; c++) {
      const w = s.w[i * 4 + c] * k;
      if (w <= 0) continue;
      const at = ids.indexOf(s.j[i * 4 + c]);
      if (at < 0) { ids.push(s.j[i * 4 + c]); ws.push(w); } else ws[at] += w;
    }
  while (ids.length > 4) {
    const k = ws.indexOf(Math.min(...ws));
    ids.splice(k, 1);
    ws.splice(k, 1);
  }
  const sum = ws.reduce((x, y) => x + y, 0) || 1;
  for (let c = 0; c < 4; c++) { out.j.push(ids[c] ?? 0); out.w.push((ws[c] ?? 0) / sum); }
}

export function addBetween(s: Sheet, a: number, b: number, t: number, out: Sheet): number {
  for (const k of ['p', 'n', 'q'] as const) for (let c = 0; c < 3; c++) out[k].push(s[k][a * 3 + c] * (1 - t) + s[k][b * 3 + c] * t);
  for (let c = 0; c < 2; c++) out.uv.push(s.uv[a * 2 + c] * (1 - t) + s.uv[b * 2 + c] * t);
  out.shade.push(s.shade[a] * (1 - t) + s.shade[b] * t);
  blendWeights(s, a, b, t, out);
  return count(out) - 1;
}

const copyPoint = (s: Sheet, i: number, out: Sheet): number => {
  for (const k of ['p', 'n', 'q'] as const) out[k].push(s[k][i * 3], s[k][i * 3 + 1], s[k][i * 3 + 2]);
  out.uv.push(s.uv[i * 2], s.uv[i * 2 + 1]);
  out.shade.push(s.shade[i]);
  for (let c = 0; c < 4; c++) { out.j.push(s.j[i * 4 + c]); out.w.push(s.w[i * 4 + c]); }
  return count(out) - 1;
};

export type Field = (x: number, y: number, z: number, i: number, s: Sheet) => number;

/** 剪下 f > 0 的部分；邊緣剛好落在 f = 0，所以剪裁線是平順的 */
export function cut(s: Sheet, f: Field): Sheet {
  const n = count(s);
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const d = f(s.q[i * 3], s.q[i * 3 + 1], s.q[i * 3 + 2], i, s);
    v[i] = Math.abs(d) < 1e-5 ? 1e-5 : d; // 剛好落在線上會切出沒有面積的三角形
  }
  const out = empty();
  const kept = new Map<number, number>();
  const split = new Map<number, number>();
  const keep = (i: number) => {
    let k = kept.get(i);
    if (k === undefined) kept.set(i, (k = copyPoint(s, i, out)));
    return k;
  };
  const edge = (a: number, b: number) => {
    const key = a < b ? a * n + b : b * n + a;
    let k = split.get(key);
    if (k === undefined) split.set(key, (k = a < b ? addBetween(s, a, b, v[a] / (v[a] - v[b]), out) : addBetween(s, b, a, v[b] / (v[b] - v[a]), out)));
    return k;
  };
  for (let i = 0; i < s.t.length; i += 3) {
    const tri = [s.t[i], s.t[i + 1], s.t[i + 2]];
    const inside = tri.filter((k) => v[k] > 0).length;
    if (inside === 3) out.t.push(keep(tri[0]), keep(tri[1]), keep(tri[2]));
    else if (inside) {
      const ring: number[] = [];
      for (let k = 0; k < 3; k++) {
        const [a, b] = [tri[k], tri[(k + 1) % 3]];
        if (v[a] > 0) ring.push(keep(a));
        if (v[a] > 0 !== v[b] > 0) ring.push(edge(a, b));
      }
      for (let k = 2; k < ring.length; k++) out.t.push(ring[0], ring[k - 1], ring[k]);
    }
  }
  return out;
}

/** 每個三角形切成四個；點往原本的曲面靠，輪廓才圓 */
export function refine(s: Sheet): Sheet {
  const out = empty();
  const n = count(s);
  for (let i = 0; i < n; i++) copyPoint(s, i, out);
  const mids = new Map<number, number>();
  const mid = (a: number, b: number) => {
    const key = a < b ? a * n + b : b * n + a;
    let k = mids.get(key);
    if (k === undefined) {
      k = addBetween(s, a, b, 0.5, out);
      mids.set(key, k);
      const off = (i: number) => (s.p[i * 3] - out.p[k! * 3]) * s.n[i * 3] + (s.p[i * 3 + 1] - out.p[k! * 3 + 1]) * s.n[i * 3 + 1] + (s.p[i * 3 + 2] - out.p[k! * 3 + 2]) * s.n[i * 3 + 2];
      const [da, db] = [off(a), off(b)];
      for (let c = 0; c < 3; c++) out.p[k * 3 + c] += 0.375 * (da * s.n[a * 3 + c] + db * s.n[b * 3 + c]);
      for (let c = 0; c < 3; c++) out.q[k * 3 + c] = out.p[k * 3 + c];
    }
    return k;
  };
  for (let i = 0; i < s.t.length; i += 3) {
    const [a, b, c] = [s.t[i], s.t[i + 1], s.t[i + 2]];
    const [x, y, z] = [mid(a, b), mid(b, c), mid(c, a)];
    out.t.push(a, x, z, x, b, y, z, y, c, x, y, z);
  }
  normals(out);
  return out;
}

/** 依三角形面積重新算法線；算不出來的朝外 */
export function normals(s: Sheet): void {
  const { p, t } = s;
  const n = new Array<number>(p.length).fill(0);
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3];
    const [ux, uy, uz, vx, vy, vz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2], p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const k of [a, b, c]) { n[k] += x; n[k + 1] += y; n[k + 2] += z; }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]);
    if (l > 1e-12) { n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; } else n[i + 1] = 1;
  }
  s.n = n;
}

/** 沿法線往外推 */
export function lift(s: Sheet, d: number | ((i: number) => number)): Sheet {
  const p = s.p.slice();
  for (let i = 0; i < count(s); i++) for (let c = 0; c < 3; c++) p[i * 3 + c] += s.n[i * 3 + c] * (typeof d === 'number' ? d : d(i));
  return { ...s, p };
}

/** 上下顛倒正反面 */
export const flip = (s: Sheet): Sheet => {
  const t = s.t.slice();
  for (let i = 0; i < t.length; i += 3) [t[i + 1], t[i + 2]] = [t[i + 2], t[i + 1]];
  return { ...s, t, n: s.n.map((v) => -v) };
};

export type Bind = (x: number, y: number, z: number) => [number, number][];

export interface Grid {
  nu: number;
  nv: number;
  /** u 方向頭尾相接 */
  round?: boolean;
  at: (u: number, v: number) => readonly [number, number, number];
  uv?: (u: number, v: number, p: readonly [number, number, number]) => readonly [number, number];
  shade?: (u: number, v: number) => number;
  /** 骨頭的權重（最多四根） */
  bind: Bind;
  /** u、v 都是 0～1 */
  flip?: boolean;
}

/** 由曲面函數長出一片布：裙子、寬袖、領子、帽子、包包 */
export function grid(g: Grid): Sheet {
  const s = empty();
  const cols = g.round ? g.nu : g.nu + 1;
  for (let j = 0; j <= g.nv; j++)
    for (let i = 0; i < cols; i++) {
      const [u, v] = [i / g.nu, j / g.nv];
      const p = g.at(u, v);
      s.p.push(...p);
      s.q.push(...p);
      s.uv.push(...(g.uv?.(u, v, p) ?? [u * 0.3, v * 0.3]));
      s.shade.push(g.shade?.(u, v) ?? 1);
      const b = g.bind(...p);
      const sum = b.reduce((x, y) => x + y[1], 0) || 1;
      for (let c = 0; c < 4; c++) { s.j.push(b[c]?.[0] ?? 0); s.w.push((b[c]?.[1] ?? 0) / sum); }
    }
  for (let j = 0; j < g.nv; j++)
    for (let i = 0; i < g.nu; i++) {
      const [a, b] = [j * cols + i, j * cols + ((i + 1) % cols)];
      const [c, d] = [a + cols, b + cols];
      if (g.flip) s.t.push(a, b, c, b, d, c);
      else s.t.push(a, c, b, b, c, d);
    }
  normals(s);
  return s;
}

/** 從上面或前面看下去的高度圖：領子、領帶、披肩放在衣服表面用 */
export class Relief {
  private readonly h: Float32Array;
  private readonly w: number;
  private readonly d: number;
  /** 平面的兩個軸（a、b）與高度軸（h）：0＝x、1＝y、2＝z */
  constructor(sheets: Sheet[], axes: readonly [number, number, number], private readonly lo: readonly [number, number], hi: readonly [number, number], private readonly step = 0.01) {
    this.w = Math.ceil((hi[0] - lo[0]) / step) + 1;
    this.d = Math.ceil((hi[1] - lo[1]) / step) + 1;
    this.h = new Float32Array(this.w * this.d).fill(-9);
    const [A, B, H] = axes;
    for (const s of sheets)
      for (let i = 0; i < s.t.length; i += 3) {
        const v = [0, 1, 2].map((k) => { const o = s.t[i + k] * 3; return [(s.p[o + A] - lo[0]) / step, (s.p[o + B] - lo[1]) / step, s.p[o + H]]; });
        const den = (v[1][1] - v[2][1]) * (v[0][0] - v[2][0]) + (v[2][0] - v[1][0]) * (v[0][1] - v[2][1]);
        if (Math.abs(den) < 1e-9) continue;
        const [x0, x1] = [Math.max(0, Math.ceil(Math.min(v[0][0], v[1][0], v[2][0]))), Math.min(this.w - 1, Math.max(v[0][0], v[1][0], v[2][0]))];
        const [y0, y1] = [Math.max(0, Math.ceil(Math.min(v[0][1], v[1][1], v[2][1]))), Math.min(this.d - 1, Math.max(v[0][1], v[1][1], v[2][1]))];
        for (let y = y0; y <= y1; y++)
          for (let x = x0; x <= x1; x++) {
            const a = ((v[1][1] - v[2][1]) * (x - v[2][0]) + (v[2][0] - v[1][0]) * (y - v[2][1])) / den;
            const b = ((v[2][1] - v[0][1]) * (x - v[2][0]) + (v[0][0] - v[2][0]) * (y - v[2][1])) / den;
            if (a < -0.01 || b < -0.01 || a + b > 1.01) continue;
            const k = y * this.w + x;
            this.h[k] = Math.max(this.h[k], a * v[0][2] + b * v[1][2] + (1 - a - b) * v[2][2]);
          }
      }
  }

  at(a: number, b: number): number {
    const [x, y] = [clamp((a - this.lo[0]) / this.step, 0, this.w - 1.001), clamp((b - this.lo[1]) / this.step, 0, this.d - 1.001)];
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [s, t] = [x - i, y - j];
    let [sum, k] = [0, 0];
    for (const [o, w] of [[0, (1 - s) * (1 - t)], [1, s * (1 - t)], [this.w, (1 - s) * t], [this.w + 1, s * t]]) {
      const v = this.h[j * this.w + i + o];
      if (v > -5) { sum += v * w; k += w; }
    }
    return k > 0.01 ? sum / k : -9;
  }
}
