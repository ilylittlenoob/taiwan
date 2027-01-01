import type { BufferGeometry } from 'three';
import { clamp, lerp } from '../../core/math';
import { count, cut, empty, normals, refine, type Bind, type Field, type Sheet } from './sheet';

/** 一根骨頭在建模姿勢的位置 */
export interface Bone { name: string; at: readonly [number, number, number] }

export const ss = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const STEP = 0.015;
const RAYS = 64;
const TAU = Math.PI * 2;
type P3 = [number, number, number];

/** 一層衣服撐開的方式 */
export interface Fit {
  /** 離皮膚（或底下那層）多遠 */
  gap: number;
  /** 由上往下每公尺可以收窄（負）或放寬（正）多少；越接近 0 越像直直垂下來 */
  slope: (y: number) => number;
  /** 0 貼著身體的凹處，1 完全撐平 */
  hull: number;
  /** 袖子的半徑（公尺）；s：肩膀 0、手肘 1、手腕 2 */
  sleeve?: (s: number) => number;
  /** 褲管的半徑 */
  leg?: (y: number) => number;
  /** 褲管直直垂下來，不跟著小腿往後彎 */
  plumb?: boolean;
  /** 抹平幾次 */
  soft: number;
  /** 收進腰裡：這個高度以下貼著身體 */
  pinch?: number;
  /** 各處額外的厚度 */
  puff?: (x: number, y: number, z: number) => number;
}

/**
 * 量身用的人台：由皮膚網格量出軀幹每個高度、每個方向的半徑，手臂與腿的中心線與粗細，
 * 再依「層」往外加。後穿的一定在先穿的外面。
 */
export class Mannequin {
  /** 皮膚（不含頭與手掌） */
  readonly skin: Sheet;
  readonly neck: number;
  readonly neckZ: number;
  readonly pit: number;
  readonly waist: number;
  readonly hip: number;
  readonly crotch: number;
  readonly knee: number;
  readonly ankle: number;
  readonly floor: number;
  readonly shoulder: number;
  readonly elbow: number;
  readonly wrist: number;
  readonly head: P3;
  /** 和 166 cm 女性的肩寬比 */
  readonly broad: number;
  readonly bone: (name: string) => number;
  /** 另一邊的同一根骨頭 */
  readonly twin: (i: number) => number;
  private readonly arms: Set<number>;
  private readonly rows: number;
  private readonly y0: number;
  /** 皮膚在各高度、各方向的半徑 */
  private readonly r: Float32Array[] = [];
  private readonly flat: Float32Array[] = [];
  private readonly zc: number[] = [];
  private readonly binds: [number, number][][][] = [];
  /** 目前最外層 */
  private outer: Float32Array[];
  private readonly armC: [number, number][] = [];
  private armE: number[] = [];
  private readonly legC: [number, number][] = [];
  private legE: number[] = [];

  constructor(geometry: BufferGeometry, bones: readonly Bone[], detail: boolean) {
    const names = new Map(bones.map((b, i) => [b.name, i]));
    this.bone = (n) => names.get(n) ?? 0;
    const other = bones.map((b, i) => names.get(b.name.replace(/[LR]$/, (c) => (c === 'L' ? 'R' : 'L'))) ?? i);
    this.twin = (i) => other[i];
    const at = (n: string) => bones[this.bone(n)].at;
    this.arms = new Set(bones.flatMap((b, i) => (/^(upperarm|lowerarm|wrist|finger|metacarpal)/.test(b.name) ? [i] : [])));
    this.neck = at('neck01')[1];
    this.neckZ = at('neck01')[2];
    this.head = [...at('head')];
    this.shoulder = at('upperarm01L')[0];
    this.elbow = at('lowerarm01L')[0];
    this.wrist = at('wristL')[0];
    this.hip = at('upperleg01L')[1];
    this.knee = at('lowerleg01L')[1];
    this.ankle = at('footL')[1];
    this.pit = at('upperarm01L')[1] - 0.07;
    this.broad = this.shoulder / 0.085;
    // 焊起貼圖接縫
    const { position, normal, skinIndex, skinWeight } = geometry.attributes;
    const s = empty();
    const ids = new Map<string, number>();
    const to: number[] = [];
    for (let i = 0; i < position.count; i++) {
      const p = [position.getX(i), position.getY(i), position.getZ(i)];
      const key = p.map((v) => Math.round(v * 4000)).join();
      let k = ids.get(key);
      if (k === undefined) {
        ids.set(key, (k = count(s)));
        s.p.push(...p); s.q.push(...p);
        s.n.push(normal.getX(i), normal.getY(i), normal.getZ(i));
        s.uv.push(0, 0); s.shade.push(1);
        for (let c = 0; c < 4; c++) { s.j.push(skinIndex.getComponent(i, c)); s.w.push(skinWeight.getComponent(i, c)); }
      }
      to.push(k);
    }
    const index = geometry.index!;
    const top = this.neck + 0.045;
    for (let i = 0; i < index.count; i += 3) {
      const t = [0, 1, 2].map((k) => to[index.getX(i + k)]);
      if (new Set(t).size < 3) continue;
      if (t.every((k) => s.p[k * 3 + 1] > top || Math.abs(s.p[k * 3]) > this.wrist + 0.03)) continue;
      s.t.push(...t);
    }
    const body = cut(s, () => 1); // 丟掉用不到的點
    normals(body);
    this.skin = detail ? refine(body) : body;
    let low = 9;
    for (let i = 1; i < body.p.length; i += 3) low = Math.min(low, body.p[i]);
    this.floor = low;
    this.y0 = this.ankle - 0.03;
    this.rows = Math.ceil((top - this.y0) / STEP);
    this.slice();
    let [c, w, wy] = [this.hip - 0.075, 9, this.hip + 0.19];
    for (let y = this.hip + 0.1; y < this.pit - 0.08; y += 0.01) {
      const v = this.skinR(y, Math.PI / 2);
      if (v < w) [w, wy] = [v, y];
    }
    this.crotch = c;
    this.waist = wy;
    this.outer = this.r.map((a) => a.slice());
    this.limbs();
  }

  /** 脫掉全部衣服，重新開始 */
  reset(): void {
    this.outer = this.r.map((a) => a.slice());
    this.armE.fill(0);
    this.legE.fill(0);
    this.layer = null;
  }

  armOf(i: number, s: Pick<Sheet, 'j' | 'w'>): number {
    let v = 0;
    for (let c = 0; c < 4; c++) if (this.arms.has(s.j[i * 4 + c])) v += s.w[i * 4 + c];
    return v;
  }

  /** 手臂上的位置：肩膀 0、手肘 1、手腕 2 */
  along(x: number): number {
    const a = Math.abs(x);
    return a < this.elbow ? (a - this.shoulder) / (this.elbow - this.shoulder) : 1 + (a - this.elbow) / (this.wrist - this.elbow);
  }
  armX(s: number): number {
    return s < 1 ? lerp(this.shoulder, this.elbow, s) : lerp(this.elbow, this.wrist, s - 1);
  }

  /** 每 1.5 cm 一個水平切面，量各方向最外面的半徑 */
  private slice(): void {
    const s = this.skin;
    const n = count(s);
    const arm = Array.from({ length: n }, (_, i) => this.armOf(i, s));
    const segs: [number, number, number, number, number, number, number, number][][] = Array.from({ length: this.rows + 1 }, () => []);
    for (let i = 0; i < s.t.length; i += 3) {
      const t = [s.t[i], s.t[i + 1], s.t[i + 2]];
      if (t.every((k) => arm[k] > 0.55)) continue;
      const ys = t.map((k) => s.p[k * 3 + 1]);
      const [lo, hi] = [Math.ceil((Math.min(...ys) - this.y0) / STEP), Math.floor((Math.max(...ys) - this.y0) / STEP)];
      for (let r = Math.max(0, lo); r <= Math.min(this.rows, hi); r++) {
        const y = this.y0 + r * STEP;
        const hit: [number, number, number, number][] = [];
        for (let k = 0; k < 3; k++) {
          const [a, b] = [t[k], t[(k + 1) % 3]];
          const [ya, yb] = [s.p[a * 3 + 1], s.p[b * 3 + 1]];
          if (ya > y === yb > y) continue;
          const f = (y - ya) / (yb - ya);
          hit.push([lerp(s.p[a * 3], s.p[b * 3], f), lerp(s.p[a * 3 + 2], s.p[b * 3 + 2], f), a, b]);
        }
        if (hit.length === 2) segs[r].push([hit[0][0], hit[0][1], hit[1][0], hit[1][1], hit[0][2], hit[0][3], hit[1][2], hit[1][3]]);
      }
    }
    for (const seg of segs) {
      let [a, b] = [9, -9];
      for (const q of seg) if (Math.abs(q[0]) < 0.13) { a = Math.min(a, q[1], q[3]); b = Math.max(b, q[1], q[3]); }
      this.zc.push(a < 9 ? (a + b) / 2 : this.zc[this.zc.length - 1] ?? 0);
    }
    for (let k = 0; k < 6; k++) for (let i = 1; i < this.zc.length - 1; i++) this.zc[i] = (this.zc[i - 1] + this.zc[i] * 2 + this.zc[i + 1]) / 4;
    for (const [r, seg] of segs.entries()) {
      const rad = new Float32Array(RAYS);
      const bind: [number, number][][] = [];
      for (let j = 0; j < RAYS; j++) {
        const a = (j / RAYS) * TAU;
        const [dx, dz] = [Math.sin(a), Math.cos(a)];
        let best: readonly number[] | null = null;
        for (const q of seg) {
          const [x1, z1, x2, z2] = [q[0], q[1] - this.zc[r], q[2], q[3] - this.zc[r]];
          const [c1, c2] = [x1 * dz - z1 * dx, x2 * dz - z2 * dx];
          if (c1 > 0 === c2 > 0) continue;
          const f = c1 / (c1 - c2);
          const d = lerp(x1, x2, f) * dx + lerp(z1, z2, f) * dz;
          if (d > rad[j]) { rad[j] = d; best = f < 0.5 ? [q[4], q[5]] : [q[6], q[7]]; }
        }
        const acc = new Map<number, number>();
        for (const v of best ?? []) for (let c = 0; c < 4; c++) if (s.w[v * 4 + c] > 0) acc.set(s.j[v * 4 + c], (acc.get(s.j[v * 4 + c]) ?? 0) + s.w[v * 4 + c] / 2);
        bind.push([...acc].sort((x, y) => y[1] - x[1]).slice(0, 4));
      }
      for (let j = 0; j < RAYS; j++) if (!bind[j].length) bind[j] = bind.find((b) => b.length) ?? [[this.bone('spine01'), 1]];
      this.r.push(rad);
      this.binds.push(bind);
      this.flat.push(hullOf(rad));
    }
  }

  /** 手臂與腿的中心線、粗細 */
  private limbs(): void {
    const s = this.skin;
    const span = (n: number) => Array.from({ length: n }, () => [9, -9, 9, -9]);
    const [A, L] = [span(44), span(this.rows + 1)];
    const add = (b: number[], u: number, v: number) => { b[0] = Math.min(b[0], u); b[1] = Math.max(b[1], u); b[2] = Math.min(b[2], v); b[3] = Math.max(b[3], v); };
    for (let i = 0; i < count(s); i++) {
      const [x, y, z] = [s.p[i * 3], s.p[i * 3 + 1], s.p[i * 3 + 2]];
      if (x > this.shoulder + 0.05 && this.armOf(i, s) > 0.9) add(A[clamp(Math.round(this.along(x) * 20), 0, 43)], y, z);
      if (x > 0 && y < this.crotch) { const k = Math.round((y - this.y0) / STEP); if (k >= 0) add(L[k], x, z); }
    }
    const line = (B: number[][], min: number): [number, number][] => {
      const c = B.map((b): [number, number] | null => (b[1] - b[0] > min && b[3] - b[2] > min ? [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2] : null));
      const ok = c.flatMap((v, i) => (v ? [i] : []));
      const out = c.map((v, i): [number, number] => {
        if (v) return v;
        const a = ok.filter((k) => k < i).pop();
        const b = ok.find((k) => k > i);
        if (a === undefined || b === undefined) return c[a ?? b ?? 0] ?? [0, 0];
        const t = (i - a) / (b - a);
        return [lerp(c[a]![0], c[b]![0], t), lerp(c[a]![1], c[b]![1], t)];
      });
      for (let k = 0; k < 4; k++) for (let i = 1; i < out.length - 1; i++) out[i] = [0, 1].map((d) => (out[i - 1][d] + out[i][d] * 2 + out[i + 1][d]) / 4) as [number, number];
      return out;
    };
    this.armC.push(...line(A, 0.02));
    this.legC.push(...line(L, 0.04));
    this.armE = new Array(44).fill(0);
    this.legE = new Array(this.rows + 1).fill(0);
  }

  private sample<T>(list: readonly T[], k: number, mix: (a: T, b: T, t: number) => number): number {
    const v = clamp(k, 0, list.length - 1.0001);
    const i = Math.floor(v);
    return mix(list[i], list[i + 1], v - i);
  }
  private polar(list: readonly Float32Array[], y: number, a: number): number {
    const u = (((a / TAU) % 1) + 1) % 1 * RAYS;
    const i = Math.floor(u) % RAYS;
    const f = u - Math.floor(u);
    const row = (r: Float32Array) => lerp(r[i], r[(i + 1) % RAYS], f);
    return this.sample(list, (y - this.y0) / STEP, (p, q, t) => lerp(row(p), row(q), t));
  }
  /** 這個高度軀幹的中心 */
  midZ(y: number): number { return this.sample(this.zc, (y - this.y0) / STEP, lerp); }
  skinR(y: number, a: number): number { return this.polar(this.r, y, a); }
  /** 目前穿的最外層 */
  out(y: number, a: number): number { return this.polar(this.outer, y, a); }
  armAt(s: number): [number, number] { return [0, 1].map((d) => this.sample(this.armC, s * 20, (a, b, t) => lerp(a[d], b[d], t))) as [number, number]; }
  legAt(y: number): [number, number] { return [0, 1].map((d) => this.sample(this.legC, (y - this.y0) / STEP, (a, b, t) => lerp(a[d], b[d], t))) as [number, number]; }
  armOut(s: number): number { return this.sample(this.armE, s * 20, lerp); }
  legOut(y: number): number { return this.sample(this.legE, (y - this.y0) / STEP, lerp); }

  angle(x: number, y: number, z: number): number { return Math.atan2(x, z - this.midZ(y)); }
  point(y: number, a: number, r: number): P3 { return [Math.sin(a) * r, y, this.midZ(y) + Math.cos(a) * r]; }

  /** 軀幹上的權重；胯下以下是裙子：左右兩腿之間平順地分 */
  readonly bind: Bind = (x, y, z) => {
    const acc = new Map<number, number>();
    const add = (b: string | number, w: number) => { const k = typeof b === 'string' ? this.bone(b) : b; if (w > 0) acc.set(k, (acc.get(k) ?? 0) + w); };
    const low = ss(this.hip + 0.03, this.crotch - 0.03, y);
    if (low < 1) {
      const row = clamp(Math.round((y - this.y0) / STEP), 0, this.rows);
      const j = Math.round((((this.angle(x, y, z) / TAU) % 1) + 1) % 1 * RAYS) % RAYS;
      for (const [b, w] of this.binds[row][j]) add(b, w * (1 - low));
    }
    if (low > 0) {
      const l = ss(-0.085, 0.085, x);
      const mid = (this.hip + this.knee) / 2;
      const t2 = ss(mid + 0.06, mid - 0.06, y);
      const calf = ss(this.knee + 0.03, this.knee - 0.05, y);
      const c2 = ss((this.knee + this.ankle) / 2 + 0.06, (this.knee + this.ankle) / 2 - 0.06, y);
      for (const [s, w] of [['L', l], ['R', 1 - l]] as const) {
        add('upperleg01' + s, low * w * (1 - t2) * (1 - calf));
        add('upperleg02' + s, low * w * t2 * (1 - calf));
        add('lowerleg01' + s, low * w * calf * (1 - c2));
        add('lowerleg02' + s, low * w * calf * c2);
      }
    }
    return [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4);
  };
  /** 跟著某一根骨頭 */
  rigid(name: string): Bind { const k = this.bone(name); return () => [[k, 1]]; }

  /** 算一層：由上往下決定軀幹半徑，再把皮膚網格推到那裡。之後的布片都從回傳的這張剪 */
  shell(fit: Fit, where: Field): Sheet {
    const R = this.r.map(() => new Float32Array(RAYS));
    const start = Math.min(this.rows, Math.round((this.pit + 0.045 - this.y0) / STEP));
    for (let k = this.rows; k >= 0; k--) {
      const y = this.y0 + k * STEP;
      const pinch = fit.pinch === undefined ? 0 : ss(fit.pinch + 0.05, fit.pinch, y);
      for (let j = 0; j < RAYS; j++) {
        const near = lerp(this.r[k][j], this.flat[k][j], fit.hull);
        const under = this.outer[k][j] > this.r[k][j] + 1e-4 ? Math.max(this.r[k][j] + fit.gap, this.outer[k][j] + Math.min(0.006, fit.gap)) : near + fit.gap;
        let v = Math.max(under, near + fit.gap * 0.7);
        if (k < start) v = Math.max(v, R[k + 1][j] + fit.slope(y) * STEP);
        R[k][j] = pinch ? lerp(v, Math.max(this.r[k][j] + 0.0045, this.outer[k][j] > this.r[k][j] + 1e-4 ? this.outer[k][j] + 0.003 : 0), pinch) : v;
      }
      for (let c = 0; c < 2; c++) {
        const a = R[k].slice();
        for (let j = 0; j < RAYS; j++) R[k][j] = Math.max(a[j], (a[(j + RAYS - 1) % RAYS] + a[j] * 2 + a[(j + 1) % RAYS]) / 4);
      }
    }
    const from = cut(this.skin, where); // 先剪掉範圍外的點，才不會白算
    const p = new Array<number>(from.p.length);
    const armMax = new Array(44).fill(0);
    const legMax = new Array(this.rows + 1).fill(0);
    for (let i = 0; i < count(from); i++) {
      const [x, y, z] = [from.q[i * 3], from.q[i * 3 + 1], from.q[i * 3 + 2]];
      const g = fit.gap + (fit.puff?.(x, y, z) ?? 0);
      const arm = this.armOf(i, from);
      const s = this.along(x);
      const out: P3 = [x + from.n[i * 3] * g, y + from.n[i * 3 + 1] * g, z + from.n[i * 3 + 2] * g];
      // 胯下以下是兩條腿，不能再用軀幹的半徑
      const below = ss(this.hip + 0.02, this.crotch - 0.07, y);
      const wl = fit.leg || this.legOut(y) ? below : 0;
      const wr = ss(this.pit + 0.055, this.pit - 0.03, y) * (1 - ss(0.25, 0.7, arm)) * (1 - below);
      if (wr > 0) {
        const a = this.angle(x, y, z);
        const t = this.point(y, a, this.polar(R, y, a));
        for (let c = 0; c < 3; c++) out[c] = lerp(out[c], t[c], wr);
      }
      if (arm > 0.5 && s > 0.05) {
        const wa = ss(0.08, 0.34, s);
        const [cy, cz] = this.armAt(s);
        const r = Math.max(1e-4, Math.hypot(y - cy, z - cz));
        const want = Math.max(r + g, fit.sleeve?.(s) ?? 0, this.armOut(s) ? this.armOut(s) + 0.005 : 0);
        out[1] = lerp(out[1], cy + ((y - cy) / r) * want, wa);
        out[2] = lerp(out[2], cz + ((z - cz) / r) * want, wa);
        const k = clamp(Math.round(s * 20), 0, 43);
        armMax[k] = Math.max(armMax[k], want);
      }
      if (wl > 0) {
        const side = x < 0 ? -1 : 1;
        const [rx, real] = this.legAt(y);
        const [low, high] = [this.legAt(this.ankle), this.legAt(this.crotch - 0.08)];
        const down = clamp((y - this.ankle) / (this.crotch - 0.08 - this.ankle), 0, 1);
        const hang = fit.plumb ? 0.9 * ss(this.crotch - 0.04, this.crotch - 0.2, y) : 0;
        const cx = lerp(rx, lerp(low[0], high[0], down), hang);
        const cz = lerp(real, lerp(low[1], high[1], down) + 0.004, hang);
        const r = Math.max(1e-4, Math.hypot(x * side - cx, z - cz));
        const want = Math.max(r + g, fit.leg?.(y) ?? 0, this.legOut(y) ? this.legOut(y) + 0.007 + Math.hypot(cz - real, cx - rx) : 0);
        const lx = Math.max(0.003, cx + ((x * side - cx) / r) * want);
        out[0] = lerp(out[0], lx * side, wl);
        out[2] = lerp(out[2], cz + ((z - cz) / r) * want, wl);
        const k = Math.round((y - this.y0) / STEP);
        if (k >= 0 && k < legMax.length) legMax[k] = Math.max(legMax[k], want);
      }
      p[i * 3] = out[0]; p[i * 3 + 1] = out[1]; p[i * 3 + 2] = out[2];
    }
    const sheet: Sheet = { ...from, p };
    if (fit.leg) {
      // 褲管離腿遠，膝蓋上下的權重要漸變得慢一點，不然走路、站著時會折出一道坎
      sheet.j = from.j.slice();
      sheet.w = from.w.slice();
      const mid = (this.hip + this.knee) / 2;
      const low = (this.knee + this.ankle) / 2;
      for (let i = 0; i < count(from); i++) {
        const y = from.q[i * 3 + 1];
        if (y > this.crotch - 0.05 || y < this.ankle - 0.02) continue;
        const s = from.q[i * 3] > 0 ? 'L' : 'R';
        const calf = ss(this.knee + 0.1, this.knee - 0.12, y);
        const [t2, c2] = [ss(mid + 0.08, mid - 0.08, y), ss(low + 0.08, low - 0.08, y)];
        const w = [(1 - calf) * (1 - t2), (1 - calf) * t2, calf * (1 - c2), calf * c2];
        ['upperleg01', 'upperleg02', 'lowerleg01', 'lowerleg02'].forEach((n, c) => { sheet.j[i * 4 + c] = this.bone(n + s); sheet.w[i * 4 + c] = w[c]; });
      }
    }
    if (fit.soft) smooth(sheet, fit.soft, fit.gap, fit.leg ? this.crotch - 0.05 : -9);
    normals(sheet);
    sheet.uv = Array.from({ length: count(sheet) }, (_, i) => this.uvOf(sheet, i)).flat();
    // 記成最外層
    for (let k = 1; k < 43; k++) if (!armMax[k]) armMax[k] = Math.max(armMax[k - 1] && armMax[k + 1] ? (armMax[k - 1] + armMax[k + 1]) / 2 : 0, 0);
    for (let k = 1; k < legMax.length - 1; k++) if (!legMax[k]) legMax[k] = legMax[k - 1] && legMax[k + 1] ? (legMax[k - 1] + legMax[k + 1]) / 2 : 0;
    this.layer = { R, armMax, legMax };
    return sheet;
  }
  private layer: { R: Float32Array[]; armMax: number[]; legMax: number[] } | null = null;
  /** 剛算好的那一層的半徑 */
  fresh(y: number, a: number): number { return this.polar(this.layer!.R, y, a); }

  /** 這一層從哪裡到哪裡真的穿上了；之後的衣服會在它外面 */
  wear(from: number, to: number, sleeve = 0, leg = 9): void {
    const { R, armMax, legMax } = this.layer!;
    for (let k = 0; k <= this.rows; k++) {
      const y = this.y0 + k * STEP;
      if (y > from - 0.02 && y < to + 0.02) for (let j = 0; j < RAYS; j++) this.outer[k][j] = Math.max(this.outer[k][j], R[k][j]);
      if (y > leg) this.legE[k] = Math.max(this.legE[k], legMax[k]);
    }
    for (let k = 0; k < 44; k++) if (k / 20 < sleeve) this.armE[k] = Math.max(this.armE[k], armMax[k]);
  }
  /** 裙子等布片的半徑記成最外層 */
  cover(from: number, to: number, r: (y: number, a: number) => number): void {
    for (let k = 0; k <= this.rows; k++) {
      const y = this.y0 + k * STEP;
      if (y > from && y < to) for (let j = 0; j < RAYS; j++) this.outer[k][j] = Math.max(this.outer[k][j], r(y, (j / RAYS) * TAU));
    }
  }

  /** 花樣的座標（公尺）：左右在側縫對稱，接起來沒有斷口 */
  private uvOf(s: Sheet, i: number): [number, number] {
    const [x, y, z] = [s.q[i * 3], s.q[i * 3 + 1], s.q[i * 3 + 2]];
    if (this.armOf(i, s) > 0.5 && Math.abs(x) > this.shoulder + 0.02) {
      const [cy, cz] = this.armAt(this.along(x));
      return [fold(Math.atan2(z - cz, y - cy)) * 0.05, this.neck - 0.06 - (Math.abs(x) - this.shoulder)];
    }
    if (y < this.crotch) {
      const [cx, cz] = this.legAt(y);
      return [fold(Math.atan2(Math.abs(x) - cx, z - cz)) * 0.075, y];
    }
    return [fold(this.angle(x, y, z)) * 0.14, y];
  }
}

/** 角度 → 前後各自展開、在側面折返的位置 */
export const fold = (a: number): number => {
  const v = Math.atan2(Math.sin(a), Math.cos(a));
  return Math.abs(v) <= Math.PI / 2 ? v : Math.sign(v) * Math.PI - v;
};

/** 抹平，但不會被拉進身體裡。褲管（above 以下）已經是圓的，抹平只會在網格稀疏的地方縮小 */
function smooth(s: Sheet, rounds: number, gap: number, above: number): void {
  const n = count(s);
  const sum = new Float64Array(n * 3);
  const k = new Uint16Array(n);
  const rim = new Set<number>();
  const seen = new Map<number, number>();
  for (let i = 0; i < s.t.length; i += 3)
    for (let c = 0; c < 3; c++) {
      const [a, b] = [s.t[i + c], s.t[i + ((c + 1) % 3)]];
      const key = a < b ? a * n + b : b * n + a;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  for (const [key, v] of seen) if (v === 1) { rim.add(Math.floor(key / n)); rim.add(key % n); }
  for (let r = 0; r < rounds; r++) {
    sum.fill(0);
    k.fill(0);
    for (const key of seen.keys()) {
      const [a, b] = [Math.floor(key / n), key % n];
      for (let c = 0; c < 3; c++) { sum[a * 3 + c] += s.p[b * 3 + c]; sum[b * 3 + c] += s.p[a * 3 + c]; }
      k[a]++; k[b]++;
    }
    for (let i = 0; i < n; i++) {
      if (!k[i] || rim.has(i) || s.q[i * 3 + 1] < above) continue;
      for (let c = 0; c < 3; c++) s.p[i * 3 + c] += (sum[i * 3 + c] / k[i] - s.p[i * 3 + c]) * 0.5;
      let d = 0;
      for (let c = 0; c < 3; c++) d += (s.p[i * 3 + c] - s.q[i * 3 + c]) * s.n[i * 3 + c];
      if (d < gap * 0.75) for (let c = 0; c < 3; c++) s.p[i * 3 + c] += s.n[i * 3 + c] * (gap * 0.75 - d);
    }
  }
}

/** 一圈半徑的外凸包 */
function hullOf(r: Float32Array): Float32Array {
  const pts = Array.from(r, (v, i): [number, number] => [Math.sin((i / RAYS) * TAU) * v, Math.cos((i / RAYS) * TAU) * v]);
  const out = r.slice();
  for (let j = 0; j < RAYS; j++) {
    const a = (j / RAYS) * TAU;
    const [dx, dz] = [Math.sin(a), Math.cos(a)];
    for (let b = 1; b < RAYS / 2; b++)
      for (let c = 1; c < RAYS / 2 && b + c < RAYS / 2; c += 2) {
        const [p, q] = [pts[(j + b) % RAYS], pts[(j + RAYS - c) % RAYS]];
        const [u, v] = [p[0] * dz - p[1] * dx, q[0] * dz - q[1] * dx];
        if (Math.abs(u - v) < 1e-9) continue;
        const t = u / (u - v);
        out[j] = Math.max(out[j], lerp(p[0], q[0], t) * dx + lerp(p[1], q[1], t) * dz);
      }
  }
  return out;
}
