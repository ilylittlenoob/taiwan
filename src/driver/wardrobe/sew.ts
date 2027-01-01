import { clamp, lerp } from '../../core/math';
import type { Look } from '../look';
import { fold, ss, type Mannequin } from './mannequin';
import { worn } from './options';
import { count, cut, flip, grid, lift, Relief, type Bind, type Field, type Paint, type Pattern, type Sheet } from './sheet';
import { backs, glasses, hats, type Crown } from './trimmings';
import { coveredFrom, shoes, type Foot } from './shoes';

/** 做好的布片；stow：坐進車裡時收起來（包包、披風、寬帽簷），head：車內視角不畫 */
export interface Piece { sheet: Sheet; paint: Paint; group: 'cloth' | 'head' | 'stow'; /** 襯衫領翻在外套上面，不會被剪掉 */ keep?: boolean }
export interface Sewn {
  pieces: Piece[];
  /** 這些範圍的皮膚被遮住了，不用畫 */
  hides: Field[];
  /** 頸後往外撐多少，長髮要讓開 */
  collar: number;
}

const TAU = Math.PI * 2;
const INF = 9;
const LINE = 0.0022;
type Id = (key: string) => string;

/** 各種下身的樣子：長度（離地的比例）、往外張的程度、褶子 */
interface SkirtCut { hem: number; slope: number; gather?: number; folds?: number; pleats?: number; amp?: number; tiers?: number; slit?: number; wrap?: boolean; panel?: boolean; high?: boolean; flareFrom?: number; fitted?: boolean }

export class Tailor {
  readonly pieces: Piece[] = [];
  readonly hides: Field[] = [];
  collar = 0;
  private readonly id: Id;
  private readonly tint: (key: string) => number;
  /** 脖子的半寬 */
  private readonly nw: number;
  private readonly k: number;
  /** 裙子的下緣；圍裙不比裙子長 */
  private skirtHem = -1;
  private relief: { front: Relief; top: Relief } | null = null;

  constructor(private readonly m: Mannequin, look: Look, private readonly foot: Foot, private readonly crown: Crown, private readonly fine: number) {
    const w = worn(look);
    this.id = w.id;
    this.tint = w.tint;
    this.nw = m.skinR(m.neck + 0.03, Math.PI / 2);
    this.k = Math.sqrt(m.broad);
  }

  private add(sheet: Sheet, paint: Paint, group: Piece['group'] = 'cloth'): void {
    if (sheet.t.length) { this.pieces.push({ sheet, paint, group }); this.relief = null; }
  }
  private paint(c: string, p: string, x: string): Paint { return { a: this.tint(c), b: this.tint(x), pat: this.id(p) as Pattern }; }

  /** 剪裁、滾邊、邊線一次做完 */
  private finish(s: Sheet, f: Field, paint: Paint, o: { trim?: number; trimPaint?: Paint; line?: boolean; group?: Piece['group'] } = {}): void {
    let body = cut(s, f);
    let from = 0;
    if (o.line) {
      this.add(cut(body, (...a) => LINE - f(...a)), { ...paint, dark: 0.5 }, o.group);
      from = LINE;
      body = cut(body, (...a) => f(...a) - LINE);
    }
    if (o.trim && o.trimPaint) {
      const w = from + o.trim;
      this.add(cut(body, (...a) => w - f(...a)), o.trimPaint, o.group);
      body = cut(body, (...a) => f(...a) - w);
      this.add(cut(body, (...a) => w + LINE - f(...a)), { ...paint, dark: 0.55 }, o.group);
      body = cut(body, (...a) => f(...a) - w - LINE);
    }
    this.add(body, paint, o.group);
  }

  /** 外面那層蓋住的裡層剪掉：不管怎麼搭都不會從外套裡穿出來 */
  private trimUnder(count0: number, covered: Field, margin = 0.012): void {
    for (let k = 0; k < count0; k++) {
      const p = this.pieces[k];
      if (p.group === 'cloth' && !p.keep) p.sheet = cut(p.sheet, (...a) => margin - covered(...a));
    }
    this.pieces.splice(0, count0, ...this.pieces.slice(0, count0).filter((p) => p.sheet.t.length));
  }

  /** 目前穿好的表面：前面的 z、上面的 y */
  private surface(): { front: Relief; top: Relief } {
    if (!this.relief) {
      const s = this.pieces.filter((p) => p.group === 'cloth').map((p) => p.sheet);
      const [n, sh] = [this.m.neck, this.m.shoulder];
      this.relief = { front: new Relief([...s, this.m.skin], [0, 1, 2], [-sh - 0.12, this.m.knee - 0.1], [sh + 0.12, n + 0.06]), top: new Relief([...s, this.m.skin], [0, 2, 1], [-sh - 0.1, -0.2], [sh + 0.1, 0.25]) };
    }
    return this.relief;
  }
  private front(x: number, y: number): number {
    const f = this.surface().front;
    let z = f.at(x, y);
    // 超出腰的兩側就往中間找，不然東西會飛到身體後面
    for (let i = 1; z < -1 && i < 20; i++) z = f.at(x * (1 - i * 0.05), y);
    return z;
  }

  /** 胸前的一條布：沿著衣服表面，中心線 path、半寬 half */
  private strip(path: (v: number) => readonly [number, number], half: (v: number) => number, nv: number, paint: Paint, off = 0.006, bulge = 0.003, bind: Bind = this.m.bind, group: Piece['group'] = 'cloth'): void {
    const sheet = grid({
      nu: 4, nv, bind,
      at: (u, v) => {
        const [x, y] = path(v);
        const px = x + (u - 0.5) * 2 * half(v);
        return [px, y, Math.max(this.front(px, y), this.front(x, y) - 0.01) + off + bulge * (1 - (u * 2 - 1) ** 2)];
      },
      uv: (u, v) => [(u - 0.5) * half(v) * 2, path(v)[1]],
    });
    this.add(sheet, paint, group);
  }

  /** 貼在衣服表面的一小塊布：口袋蓋 */
  private patch(x: number, y: number, w: number, h: number, paint: Paint, off: number): void {
    this.add(grid({ nu: 10, nv: Math.max(3, Math.round(h / 0.01)), bind: this.m.bind, uv: (u, v) => [(u * 2 - 1) * w, (1 - v * 2) * h], at: (u, v) => { const [px, py] = [x + (u * 2 - 1) * w, y + (1 - v * 2) * h]; return [px, py, this.front(px, py) + off]; } }), paint);
  }

  /** 小圓扣 */
  private button(x: number, y: number, r: number, color: number, pat: Pattern = 'plain', off = 0.002): void {
    const z = this.front(x, y) + off;
    this.add(grid({ nu: 8, nv: 2, round: true, bind: this.m.bind, at: (u, v) => [x + Math.cos(u * TAU) * r * v, y + Math.sin(u * TAU) * r * v, z + r * 0.5 * (1 - v * v)] }), { a: color, b: color, pat });
  }

  /** 蝴蝶結：兩個圈、兩條尾巴、中間的結 */
  bow(at: readonly [number, number, number], size: number, paint: Paint, bind: Bind, turn = 1, tails = 1.1, group: Piece['group'] = 'cloth'): void {
    for (const s of [1, -1]) {
      this.add(grid({
        nu: 12, nv: 6, round: true, bind, flip: s < 0,
        at: (u, v) => {
          const a = u * TAU;
          const w = Math.sin(Math.min(1, v * 1.08) * Math.PI * 0.62 + 0.16) * (v > 0.97 ? 0.9 : 1);
          return [at[0] + s * size * v, at[1] + Math.cos(a) * size * 0.44 * w + size * 0.1 * v, at[2] + turn * (size * 0.12 + Math.sin(a) * size * 0.16 * Math.sin(v * Math.PI * 0.8 + 0.2))];
        },
        shade: (_, v) => lerp(0.72, 1, ss(0, 0.5, v)),
      }), paint, group);
      if (tails > 0)
        this.add(grid({
          nu: 3, nv: 5, bind, flip: turn < 0,
          at: (u, v) => [at[0] + s * size * (0.12 + 0.42 * v) + (u - 0.5) * size * lerp(0.16, 0.36, v), at[1] - size * tails * v * (1 - 0.1 * Math.abs(u - 0.5)), at[2] + turn * size * (0.05 + 0.05 * Math.sin(v * 3))],
        }), { ...paint, dark: 0.9 }, group);
    }
    this.add(grid({ nu: 8, nv: 4, round: true, bind, at: (u, v) => [at[0] + Math.cos(u * TAU) * size * 0.15 * Math.sin(v * Math.PI), at[1] + Math.cos(v * Math.PI) * size * 0.17, at[2] + turn * (size * 0.12 + Math.sin(u * TAU) * size * 0.14 * Math.sin(v * Math.PI))], flip: true }), { ...paint, dark: 0.85 }, group);
  }

  // ── 剪裁線 ──
  /** 領口：大於 0 的地方是布 */
  private neckline(kind: string, grow = 0): Field {
    const { m, nw } = this;
    const yT = m.neck + 0.012;
    const k = this.k;
    const [w, d, back] = ({
      round: [0.026, 0.05, 0.014], v: [0.022, 0.125, 0.014], square: [0.034, 0.075, 0.03], wide: [0.05, 0.065, 0.035], turtle: [0.006, 0.012, 0.004], shirt: [0.014, 0.036, 0.006],
      peter: [0.016, 0.034, 0.008], sailor: [0.02, 0.15, 0.01], cross: [0.016, 0.13, 0.006], mandarin: [0.008, 0.02, 0.004], coat: [0.012, 0.03, 0.006], bib: [0.04, 0.088, 0.03], inner: [0.006, 0.08, 0.002],
    } as Record<string, number[]>)[kind] ?? [0.026, 0.05, 0.014];
    const half = nw + w + grow;
    const line = (x: number, y: number, depth: number, v: boolean) => {
      const [a, b] = [Math.abs(x) / half, Math.max(0, yT - y) / (depth * k + grow)];
      const e = kind === 'square' && depth > 0.05 ? Math.max(a, b) : v ? a + b : Math.hypot(a, b);
      const slope = v ? Math.hypot(1 / half, 1 / (depth * k)) : 1 / Math.min(half, Math.max(depth * k, 0.02));
      return (e - 1) / slope;
    };
    const vee = kind === 'v' || kind === 'sailor' || kind === 'cross' || kind === 'inner';
    return (x, y, z) => lerp(line(x, y, back, false), line(x, y, d, vee), ss(-0.014, 0.014, z - m.neckZ));
  }
  /** 細肩帶、掛脖：胸前一條平線，加上肩帶 */
  private camisole(halter: boolean): Field {
    const { m, k } = this;
    const sx = halter ? 0.045 : 0.062 * k;
    return (x, y, z, i, s) => {
      const a = Math.abs(x);
      const f = ss(-0.02, 0.02, z - m.neckZ);
      const edge = lerp(m.pit + 0.02, m.pit + 0.052 + 0.16 * Math.max(0, a - 0.02) * ss(0.075, 0.03, a) - 0.06 * ss(0.05, 0.1, a), f);
      const strap = 0.0075 - Math.abs(a - sx + (halter ? (y - m.pit) * 0.2 * f : 0));
      return Math.min(Math.max(edge - y, Math.min(strap, halter && f < 0.5 ? edge - y : INF)), (0.45 - m.armOf(i, s)) * 0.1);
    };
  }
  private sleeveEnd(end: number): Field {
    const { m } = this;
    return (x, y, _z, i, s) => {
      const arm = m.armOf(i, s);
      if (end <= 0) return Math.min((0.5 - arm) * 0.12, y > m.pit - 0.05 ? m.shoulder + 0.018 - Math.abs(x) : INF);
      return arm < 0.3 && Math.abs(x) < m.shoulder + 0.03 ? INF : (end - m.along(x)) * (m.elbow - m.shoulder);
    };
  }

  /** 袖子的半徑 */
  private sleeve(kind: string, loose: number): { end: number; r?: (s: number) => number } {
    const k = this.k;
    const wide = 0.008 + loose * 0.016;
    switch (kind) {
      case 'none': return { end: 0 };
      case 'cap': return { end: 0.16 };
      case 'short': return { end: 0.52, r: (s) => (0.05 + wide + 0.008 * s) * k };
      case 'elbow': return { end: 1.02, r: (s) => (0.05 + wide * 1.2 + 0.004 * s) * k };
      case 'puff': return { end: 0.5, r: (s) => (0.05 + 0.034 * Math.sin(clamp(s / 0.5, 0, 1) * Math.PI) ** 0.8) * k };
      case 'balloon': return { end: 1.93, r: (s) => (s < 1.82 ? 0.05 + 0.03 * ss(0.6, 1.5, s) * ss(1.86, 1.68, s) : 0.03) * k };
      case 'bell': return { end: 1.55, r: (s) => (0.044 + 0.05 * ss(0.7, 1.55, s)) * k };
      case 'wide': case 'kimono': return { end: 0.4, r: (s) => (0.05 + 0.012 * s) * k };
      default: return { end: 1.95, r: (s) => (lerp(0.046, 0.032, clamp(s / 1.9, 0, 1)) + wide * ss(1.98, 1.7, s)) * k };
    }
  }

  /** 大袖、振袖：手臂下面垂著的一片，重量由 drape 骨頭承擔 */
  private bigSleeve(from: number, to: number, drop: (t: number) => number, paint: Paint, trim: Paint | null, r0: number): void {
    const { m, k } = this;
    for (const side of [1, -1]) {
      const S = side > 0 ? 'L' : 'R';
      const at = (u: number, v: number): [number, number, number] => {
        const s = lerp(from, to, v);
        const [cy, cz] = m.armAt(s);
        const a = u * TAU;
        // 開頭縮進上衣的袖子裡，接縫才看不到
        const base = Math.max(r0, m.armOut(s) + 0.006, 0.04 * k) * lerp(0.72, 1, ss(0, 0.14, v));
        const d = drop(v);
        const low = Math.max(0, -Math.cos(a));
        return [side * m.armX(s), cy + Math.cos(a) * base - d * low ** 0.8, cz + Math.sin(a) * base * (1 - 0.35 * low)];
      };
      const bind: Bind = (x, y) => {
        const s = m.along(x);
        const [cy] = m.armAt(s);
        const deep = ss(0.01, 0.05, cy - y - r0) * ss(0.8, 0.9, s);
        const e = ss(0.9, 1.1, s);
        const u2 = ss(0.35, 0.65, s);
        const l2 = ss(1.35, 1.65, s);
        return [[m.bone('upperarm01' + S), (1 - e) * (1 - u2)], [m.bone('upperarm02' + S), (1 - e) * u2], [m.bone('lowerarm01' + S), e * (1 - l2) * (1 - deep)], [m.bone('lowerarm02' + S), e * l2 * (1 - deep)], [m.bone('drape' + S), e * deep]].filter((w) => (w[1] as number) > 0.001) as [number, number][];
      };
      const nv = Math.round(12 * this.fine);
      const sheet = grid({ nu: 20, nv, round: true, at, bind: (x, y, z) => bind(x, y, z).sort((a, b) => b[1] - a[1]).slice(0, 4), flip: side > 0, uv: (u, v) => [fold(u * TAU) * 0.1, m.neck - 0.06 - lerp(from, to, v) * 0.25], shade: (u, v) => 1 - 0.12 * Math.max(0, -Math.cos(u * TAU)) * (1 - v) });
      const len = (to - from) * 0.25;
      const edge: Field = (x) => (to - m.along(x)) * 0.25 + 0.0001;
      this.finish(sheet, edge, paint, trim ? { trim: Math.min(0.045, len / 3), trimPaint: trim } : {});
    }
  }

  // ── 領子 ──
  /** 脖子周圍的一點：a 是角度（0 在前面）、up 往上、out 往外 */
  private collarPoint(a: number, up: number, out: number): [number, number, number] {
    const { m } = this;
    const r = m.skinR(m.neck + 0.03, a) + out;
    return [Math.sin(a) * r, m.neck + 0.008 - 0.02 * Math.cos(a) * this.k + up, m.midZ(m.neck + 0.03) + Math.cos(a) * r + 0.004];
  }
  private neckBind: Bind = (_x, y) => { const m = this.m; const t = ss(m.neck - 0.02, m.neck + 0.04, y); return [[m.bone('spine01'), 1 - t], [m.bone('neck01'), t]]; };
  private standCollar(h: number, paint: Paint, gap: number, out = 0.006): void {
    this.add(grid({ nu: 28, nv: 4, bind: this.neckBind, at: (u, v) => this.collarPoint(gap + u * (TAU - gap * 2), -0.014 + (h + 0.014) * v, out + 0.003 * (1 - v)), flip: true }), paint);
  }
  private foldCollar(paint: Paint, fall: number, tip: number, gap = 0.1, out = 0.008, stand = 0.03, above = 0.005): void {
    const { m } = this;
    const { top, front } = this.surface();
    this.add(grid({
      nu: 32, nv: 7, bind: this.neckBind, flip: true,
      at: (u, v) => {
        const a = gap + u * (TAU - gap * 2);
        const ahead = ss(0.1, 1, Math.cos(a));
        if (v < 0.36) return this.collarPoint(a, -0.006 + (stand + 0.006) * (v / 0.36), out);
        const t = (v - 0.36) / 0.64;
        const L = lerp(fall, fall + tip, ahead);
        const p = this.collarPoint(a + Math.sign(Math.PI - a) * ahead * 0.25 * t, stand + 0.002 - L * t, out + 0.004 + 0.036 * t);
        // 後面與兩側躺在肩膀上，前面的領尖貼著胸口
        const y = Math.min(m.neck + 0.002, top.at(p[0], p[2])) + above;
        if (y > m.neck - 0.12) p[1] = lerp(p[1], y > p[1] ? y : lerp(p[1], y, ss(0.1, 0.9, t)), 1 - ahead * 0.85);
        const z = front.at(p[0], p[1]) + above + 0.001;
        if (z > -1) p[2] = lerp(p[2], z > p[2] ? z : lerp(p[2], z, ss(0.15, 0.7, t)), ahead);
        return p;
      },
      shade: (_, v) => (v < 0.36 ? 0.7 : 1),
    }), paint);
  }
  /** 圍巾、兜帽、毛領：脖子周圍的一圈 */
  private roll(radius: (a: number) => number, up: number, out: number, paint: Paint, squash = 1): void {
    const { top } = this.surface();
    this.add(grid({
      nu: 30, nv: 10, round: true, bind: (x, y, z) => { const t = ss(this.m.neck, this.m.neck + 0.06, y); return z > 9 ? [] : [[this.m.bone('spine01'), 1 - t], [this.m.bone('neck02'), t], [0, x * 0]]; },
      at: (u, v) => {
        const a = u * TAU;
        const r = radius(a);
        const c = this.collarPoint(a, up, out + r);
        const b = v * TAU;
        const [dx, dz] = [Math.sin(a), Math.cos(a)];
        const base = Math.max(c[1], top.at(c[0], c[2]) + r * squash * 0.55);
        return [c[0] + dx * Math.cos(b) * r, base + Math.sin(b) * r * squash, c[2] + dz * Math.cos(b) * r];
      },
      shade: (u, v) => 0.9 + 0.1 * Math.sin(v * TAU + Math.sin(u * TAU * 3) * 1.5),
    }), paint);
  }

  // ── 各層 ──
  private legwear(): void {
    const { m } = this;
    const kind = this.id('lk');
    const shin = m.knee - m.ankle;
    const top = { none: 0, ankle: m.ankle + 0.03, crew: m.ankle + shin * 0.36, knee: m.knee - 0.045, over: m.knee + 0.15, tights: m.hip + 0.06, loose: m.ankle + shin * 0.5, warm: m.knee - 0.07 }[kind] ?? 0;
    if (!top) return;
    const loose = kind === 'loose' || kind === 'warm';
    const ring = (y: number) => 0.05 * this.k + 0.016 * ss(top, m.ankle + 0.05, y) + 0.004 * Math.sin(y * 190);
    const s = m.shell({ gap: kind === 'tights' ? 0.0012 : 0.0022, slope: () => -3, hull: 0, soft: 0, leg: loose ? ring : undefined }, (_, y) => top + 0.03 - y);
    const c = this.tint('lc');
    const toe = coveredFrom(this.id('fk'), this.foot);
    const f: Field = (_, y, z) => Math.min(top - y, Math.max(y - m.ankle + 0.02, toe - z));
    this.finish(s, f, { a: c, b: c, pat: loose ? 'knit' : 'plain' }, kind === 'tights' ? {} : { trim: 0.016, trimPaint: { a: c, b: c, pat: 'knit', dark: 0.9 } });
    m.wear(9, 9, 0, 0);
    this.hides.push((_, y) => top - y);
  }

  /** 裙子底下一定有安全褲 */
  private underShorts(hem: number): void {
    const { m } = this;
    const low = Math.max(hem + 0.05, m.crotch - 0.09);
    const s = m.shell({ gap: 0.003, slope: () => -3, hull: 0, soft: 0 }, (x, y, _z, i, t) => Math.min(m.waist - y, y - low + 0.03, Math.abs(x) < 9 && m.armOf(i, t) > 0.3 ? -1 : 1));
    const f: Field = (_, y) => Math.min(m.waist - 0.01 - y, y - low);
    this.add(cut(s, f), { a: 0x26272c, b: 0x26272c, pat: 'plain' });
    this.hides.push(f);
  }

  private top(): void {
    const { m } = this;
    const [neck, sleeve, len, detail] = ['tn', 'ts', 'tl', 'td'].map(this.id);
    const loose = { slim: 0, regular: 1, loose: 2 }[this.id('tf')] ?? 1;
    const paint = this.paint('tc', 'tp', 'tx');
    const trim: Paint = { a: this.tint('tx'), b: this.tint('tx'), pat: 'plain' };
    const sl = this.sleeve(sleeve, loose);
    const tucked = len === 'tuck' || len === 'whole';
    const under = this.id('bk');
    const high = under === 'highskirt' ? m.pit - 0.02 : m.waist;
    const hem = { tuck: high - 0.01, whole: high - 0.012, crop: m.waist + 0.012, hip: m.crotch + 0.045, tunic: m.crotch - 0.08 }[len] ?? m.waist;
    const join = Math.max(hem, m.crotch + 0.035);
    const fitted = this.id('tf') === 'slim';
    const shell = m.shell({
      gap: [0.005, 0.009, 0.015][loose], hull: [0.55, 0.85, 1][loose], soft: [2, 4, 7][loose], sleeve: sl.r,
      slope: (y) => (y > m.waist ? [-1.1, -0.42, -0.1][loose] : [0.1, 0.05, 0.02][loose]),
      pinch: tucked ? m.waist + (loose === 2 ? 0 : 0.01) : undefined,
    }, (x, y, _z, i, s) => Math.min(y - join + 0.04, m.armOf(i, s) > 0.5 || Math.abs(x) > m.shoulder ? (sl.end + 0.12 - m.along(x)) * 0.25 : INF));
    const strappy = neck === 'straps' || neck === 'halter';
    const line = strappy ? this.camisole(neck === 'halter') : this.neckline(neck);
    const arm = this.sleeveEnd(strappy ? 0 : sl.end);
    const big = sleeve === 'wide' || sleeve === 'kimono';
    const end: Field = strappy ? () => INF : arm;
    const bottom: Field = (x, _y, _z, i, s) => (m.armOf(i, s) > 0.5 && Math.abs(x) > m.shoulder ? INF : s.p[i * 3 + 1] - hem);
    const before = this.pieces.length;
    const all: Field = (...a) => Math.min(line(...a), big ? INF : end(...a), hem < join - 0.001 ? INF : bottom(...a));
    const whole = all;
    const edged = detail === 'trim' || neck === 'sailor';
    if (neck === 'v' || neck === 'sailor' || neck === 'cross') {
      // 深的領口裡面一定有一層打底
      const inner = m.shell({ gap: 0.0025, hull: 0.5, slope: () => -1, soft: 0 }, (x, y, _z, i, s) => Math.min(y - m.pit + 0.1, 0.5 - m.armOf(i, s), m.shoulder + 0.02 - Math.abs(x)));
      const f = this.neckline(neck === 'cross' ? 'inner' : 'bib');
      const light: Paint = neck === 'v' ? { ...paint, pat: 'plain', dark: 0.9 } : { a: 0xf6f4ee, b: 0xf6f4ee, pat: 'plain' };
      this.finish(inner, (...a) => Math.min(f(...a), a[1] - m.pit + 0.09), light, { line: true });
    }
    const robe = neck === 'cross' || (neck === 'mandarin' && detail === 'trim');
    // 大袖子接在袖子裡面，接口不滾邊
    const armed = big ? cut(shell, (...a) => arm(...a) + 0.004) : shell;
    const open: Sheet = hem < join - 0.001 ? cut(armed, (x, y, _z, i, s) => (m.armOf(i, s) > 0.5 && Math.abs(x) > m.shoulder ? INF : y - join + 0.02)) : armed;
    if (neck === 'cross') {
      // 交領：領緣是一條寬邊，再從交點往右腋下斜過去
      this.finish(open, whole, paint, { trim: 0.022 * this.k, trimPaint: detail === 'trim' ? trim : { a: this.tint('tx'), b: this.tint('tx'), pat: 'plain' } });
      const [ay, by] = [m.neck + 0.012 - 0.13 * this.k, m.waist - 0.01];
      m.wear(hem, m.neck);
      this.strip((v) => [lerp(0.012, -0.094 * this.k, v), lerp(ay + 0.016, by, v)], () => 0.0115 * this.k, 20, trim, 0.0035, 0.001);
    } else this.finish(open, whole, paint, edged || robe ? { trim: neck === 'sailor' ? 0.012 : 0.01, trimPaint: trim } : {});
    m.wear(hem, m.neck, sl.end);
    this.hides.push((...a) => Math.min(line(...a), strappy ? INF : arm(...a), bottom(...a)));
    if (big) {
      const d = sleeve === 'kimono' ? 0.3 : 0.24;
      this.bigSleeve(0.2, sleeve === 'kimono' ? 1.86 : 1.96, (v) => d * ss(0.4, 0.78, v), paint, detail === 'trim' ? trim : null, 0.056 * this.k);
    }
    if (!tucked) this.trimUnder(before, (...a) => Math.min(line(...a), strappy ? INF : arm(...a), a[3] < 0 ? 0 : a[4].q[a[3] * 3 + 1] - Math.max(hem, join) + (hem < join - 0.05 ? 0.035 : -0.004)));
    if (hem < join - 0.001) this.skirt({ top: join, hem, start: (a) => m.fresh(join, a), slope: 0.06, paint, folds: loose ? 0.5 : 0.2, band: false });
    // 領子
    const second: Paint = detail === 'trim' || neck === 'sailor' ? trim : { ...paint };
    if (neck === 'turtle') this.standCollar(0.052 * this.k, { ...paint, pat: paint.pat === 'plain' ? 'knit' : paint.pat, b: paint.pat === 'plain' ? paint.a : paint.b }, 0, 0.007);
    if (neck === 'mandarin') this.standCollar(0.034 * this.k, second, 0.16);
    if (neck === 'shirt') {
      const at = this.pieces.length;
      const over = ['vest', 'cardigan', 'bolero', 'bijia', 'plate', 'armor'].includes(this.id('ok'));
      this.foldCollar(second, 0.04, 0.022, 0.1, over ? 0.012 : 0.008, 0.03, over ? 0.016 : 0.005);
      for (const p of this.pieces.slice(at)) { p.keep = over; if (!over && this.id('ok') !== 'none') p.sheet = cut(p.sheet, (_x, _y, z) => z - m.neckZ + 0.01); }
    }
    if (neck === 'peter') {
      const f = this.neckline('peter');
      this.finish(lift(shell, 0.004), (x, y, z, i, s) => Math.min(0.05 - f(x, y, z, i, s), f(x, y, z, i, s) + 0.002, Math.hypot(x, 0.02) - 0.021 - 0.25 * Math.max(0, f(x, y, z, i, s) - 0.02)), trim, { line: true });
    }
    if (neck === 'sailor') {
      const f = this.neckline('sailor');
      const w = 0.118 * this.k;
      const bib: Field = (x, y, z, i, s) => {
        const fore = ss(-0.012, 0.012, z - m.neckZ);
        const a = Math.abs(x);
        return Math.min(lerp(Math.min(w - a, y - m.pit - 0.025), Math.min(w - a, lerp(0.064, 0.02, ss(m.neck - 0.02, m.neck - 0.15, y)) * this.k - f(x, y, z, i, s)), fore), f(x, y, z, i, s) + 0.002, a > m.shoulder + 0.03 && m.armOf(i, s) > 0.9 ? -1 : 1);
      };
      const over = lift(shell, 0.0045);
      const white = paint.a === trim.a ? 0xffffff : paint.a;
      this.finish(over, bib, trim, { line: true });
      this.add(cut(lift(shell, 0.0052), (...a) => 0.0022 - Math.abs(bib(...a) - 0.013)), { a: white, b: white, pat: 'plain' });
    }
    this.topDetail(detail, paint, trim, shell, hem, neck, fitted);
  }

  private topDetail(detail: string, paint: Paint, trim: Paint, shell: Sheet, hem: number, neck: string, fitted: boolean): void {
    const { m } = this;
    const y0 = { v: m.neck - 0.14, sailor: m.neck - 0.16, straps: m.pit + 0.03, round: m.neck - 0.06, square: m.neck - 0.08, wide: m.neck - 0.07 }[neck] ?? m.neck - 0.035;
    const low = Math.max(hem, m.crotch + 0.04) + 0.01;
    if (detail === 'buttons' || (neck === 'shirt' && detail === 'none')) {
      this.add(cut(lift(shell, 0.001), (x, y, z) => (z < m.midZ(y) ? -1 : Math.min(0.0012 - Math.abs(x + 0.012), y0 - y, y - low))), { ...paint, dark: 0.6 });
      for (let y = y0 - 0.02; y > low; y -= 0.062) this.button(0, y, 0.0056, detail === 'buttons' ? trim.a : 0xf4f2ec, detail === 'buttons' && trim.a === 0xcba24d ? 'metal' : 'plain');
    }
    if (detail === 'zip') this.strip((v) => [0, lerp(y0 + 0.02, low, v)], () => 0.0045, 24, { a: 0xaeb2bb, b: 0x80848e, pat: 'metal' }, 0.0015, 0.001);
    if (detail === 'frill') {
      for (const s of [1, -1]) this.frill((v) => [s * lerp(0.035, 0.03, v) * this.k, lerp(m.neck - 0.03, Math.max(low, m.waist + 0.02), v)], s * 0.03, { ...trim, pat: trim.pat });
      if (neck !== 'straps') this.button(0, y0 - 0.02, 0.006, trim.a);
    }
    if (detail === 'frog') {
      // 斜襟：從領口中央往右腋下彎過去，再沿身側往下
      const path = (v: number): [number, number] => [-lerp(0.004, 0.098 * this.k, v ** 0.8), lerp(m.neck - 0.022, m.pit - 0.005, v ** 1.6)];
      this.strip(path, () => 0.0035, 18, trim, 0.002, 0.001);
      for (const t of [0.04, 0.42, 0.95]) { const [x, y] = path(t); this.knot(x, y, trim); }
    }
    if (detail === 'badge') {
      const c = m.pit - 0.045;
      const r = 0.07 * this.k;
      this.patch(0, c, r + 0.007, r + 0.007, { a: 0xcba24d, b: 0xffffff, pat: 'metal' }, 0.003);
      this.patch(0, c, r, r, { a: trim.a, b: trim.a === 0xcba24d ? paint.a : 0xcba24d, pat: 'brocade' }, 0.005);
    }
    if (detail === 'logo') {
      const c = m.pit - 0.03;
      const disc = (r: number, p: Paint, off: number, squash = 1) => this.add(grid({ nu: 28, nv: 3, round: true, bind: m.bind, at: (u, v) => { const [x, y] = [Math.sin(u * TAU) * r * v, c + Math.cos(u * TAU) * r * v * squash]; return [x, y, this.front(x, y) + off]; } }), p);
      disc(0.042, trim, 0.0025);
      disc(0.03, paint, 0.004);
      disc(0.02, trim, 0.0055, 0.55);
    }
    void fitted;
  }
  /** 盤扣 */
  private knot(x: number, y: number, paint: Paint): void {
    const z = this.front(x, y);
    this.add(grid({ nu: 6, nv: 14, round: true, bind: this.m.bind, at: (u, v) => { const a = (v - 0.5) * Math.PI * 2.2; const px = x + Math.sin(a) * 0.016; return [px, y + Math.sin(a * 2) * 0.0045 + Math.cos(u * TAU) * 0.002, Math.max(z, this.front(px, y)) + 0.005 + Math.sin(u * TAU) * 0.002]; } }), paint);
  }
  /** 沿著一條線的荷葉邊 */
  private frill(path: (v: number) => readonly [number, number], out: number, paint: Paint): void {
    this.add(grid({
      nu: 3, nv: 40, bind: this.m.bind, flip: out < 0,
      at: (u, v) => { const [x, y] = path(v); const px = x + out * u; return [px, y, this.front(x + out * u * 0.6, y) + 0.004 + 0.009 * u * (0.6 + 0.6 * Math.sin(v * 70))]; },
      shade: (u, v) => 1 - 0.22 * u * (0.5 - 0.5 * Math.sin(v * 70)),
    }), paint);
  }

  /** 裙子與各種下襬 */
  private skirt(o: { top: number; hem: number; start?: (a: number) => number; slope: number; paint: Paint; folds?: number; pleats?: number; amp?: number; tiers?: number; band?: boolean; trim?: Paint; trimW?: number; slit?: number; gap?: number; open?: (y: number) => number; line?: number; panel?: boolean; flareFrom?: number; fitted?: boolean; group?: Piece['group'] }): (y: number, a: number) => number {
    const { m } = this;
    const step = 0.015;
    const rows = Math.max(2, Math.ceil((o.top - o.hem) / step));
    const gap = o.gap ?? 0.007;
    const nu = Math.round((o.pleats ? Math.max(o.pleats * 4, 64) : 72) * (this.fine < 1 ? 0.6 : 1) / 4) * 4;
    const R: number[][] = [];
    const A = Array.from({ length: 64 }, (_, i) => (i / 64) * TAU);
    for (let k = 0; k <= rows; k++) {
      const y = lerp(o.top, o.hem, k / rows);
      const d = (o.top - o.hem) / rows;
      const s = o.flareFrom !== undefined ? (y < o.flareFrom ? 0.7 : 0) : o.slope;
      const ring = A.map((a, i) => {
        if (k === 0) return o.start?.(a) ?? m.out(y, a) + 0.003;
        const prev = R[k - 1][i];
        // 胯下以下撐平兩腿之間；窄裙可以略微收進去
        return Math.max(prev + s * d, m.out(y, a) + gap * ss(0, 0.05, o.top - y));
      });
      for (let c = 0; c < 2; c++) { const q = ring.slice(); for (let i = 0; i < 64; i++) ring[i] = Math.max(q[i], (q[(i + 63) % 64] + q[i] * 2 + q[(i + 1) % 64]) / 4); }
      if (y < m.crotch + 0.03) { const mean = ring.reduce((x, z) => x + z, 0) / 64; for (let i = 0; i < 64; i++) ring[i] = Math.max(ring[i], lerp(ring[i], mean, 0.06)); }
      R.push(ring);
    }
    const at = (y: number, a: number) => {
      const u = clamp(((o.top - y) / (o.top - o.hem)) * rows, 0, rows - 0.0001);
      const w = ((((a / TAU) % 1) + 1) % 1) * 64;
      const [i, j] = [Math.floor(u), Math.floor(w) % 64];
      const r = (k: number) => lerp(R[k][j], R[k][(j + 1) % 64], w - Math.floor(w));
      return lerp(r(i), r(i + 1), u - i);
    };
    const H = o.top - o.hem;
    const flat = (a: number) => (o.panel ? ss(0.32, 0.5, Math.abs(Math.atan2(Math.sin(a), Math.cos(a)))) * ss(0.32, 0.5, Math.abs(Math.atan2(Math.sin(a + Math.PI), Math.cos(a + Math.PI)))) : 1);
    const wave = (y: number, a: number): [number, number] => {
      const t = (o.top - y) / H;
      const on = ss(0.02, 0.35, (o.top - y) / Math.max(0.12, Math.min(H, 0.4)));
      if (o.pleats) {
        const q = ((((a / TAU) * o.pleats) % 1) + 1) % 1;
        const saw = q < 0.75 ? q / 0.75 : (1 - q) / 0.25;
        const w = (o.amp ?? 0.012) * on * flat(a);
        return [(saw - 0.35) * w, 1 - 0.3 * ss(0.45, 0.02, saw) * ss(0, 0.15, t + 0.05) * flat(a)];
      }
      const f = (o.folds ?? 0) * 0.014 * on * (0.4 + t);
      const q = Math.sin(a * 9 + Math.sin(a * 2) * 1.2) * 0.6 + Math.sin(a * 14 + 1.3) * 0.4;
      return [f * q, 1 - 0.16 * (o.folds ?? 0) * on * ss(0.1, -0.9, q)];
    };
    const tier = (y: number): [number, number] => {
      if (!o.tiers) return [0, 1];
      const q = (((o.top - y) / H) * o.tiers) % 1;
      return [0.016 * q, lerp(0.74, 1, ss(0, 0.3, q))];
    };
    const mean = R[Math.floor(rows / 2)].reduce((a, b) => a + b, 0) / 64;
    const nv = Math.max(3, Math.round((H / 0.03) * (this.fine < 1 ? 0.6 : 1) * (o.tiers ? 1.5 : 1)));
    const point = (y: number, a: number): [number, number, number] => m.point(y, a, at(y, a) + wave(y, a)[0] + tier(y)[0]);
    const s = grid({ nu, nv, round: true, at: (u, v) => point(lerp(o.top, o.hem, v), u * TAU), bind: m.bind, flip: false, uv: (u, v) => [fold(u * TAU) * mean * 0.9, lerp(o.top, o.hem, v)], shade: (u, v) => { const y = lerp(o.top, o.hem, v); return wave(y, u * TAU)[1] * tier(y)[1]; } });
    const f: Field = (x, y, z) => {
      let v = y - o.hem + 0.0001;
      if (o.slit !== undefined && y < o.slit) v = Math.min(v, Math.abs(z - m.midZ(y)) - 0.002 - (o.slit - y) * 0.05);
      if (o.open && z > m.midZ(y)) v = Math.min(v, Math.abs(x) - o.open(y));
      return v;
    };
    this.finish(s, f, o.paint, { ...(o.trim ? { trim: o.trimW ?? 0.03, trimPaint: o.trim } : {}), group: o.group });
    if (o.line !== undefined) this.add(cut(lift(s, 0.0015), (x, y, z) => (z < m.midZ(y) ? -1 : Math.min(0.0012 - Math.abs(x - o.line!), y - o.hem - 0.002))), { ...o.paint, dark: 0.5 }, o.group);
    m.cover(o.hem, o.top, at);
    return at;
  }

  private cutOf(kind: string): SkirtCut | null {
    const t = ({
      mini: { hem: 0.33, slope: 0.3, folds: 0.25 }, aline: { hem: 0.45, slope: 0.34, folds: 0.4 }, pleat: { hem: 0.38, slope: 0.36, pleats: 26, amp: 0.013 }, pencil: { hem: 0.5, slope: -0.04, fitted: true }, circle: { hem: 0.46, slope: 0.62, folds: 1.3 },
      tier: { hem: 0.42, slope: 0.5, folds: 1, tiers: 3 }, ball: { hem: 0.44, slope: 0.95, folds: 1.2 }, maxi: { hem: 0.9, slope: 0.22, folds: 1 }, maxipleat: { hem: 0.9, slope: 0.2, pleats: 32, amp: 0.011 }, mermaid: { hem: 0.94, slope: 0, folds: 0.8, flareFrom: 1 },
      column: { hem: 0.8, slope: 0.01, slit: 0.45, fitted: true }, robe: { hem: 0.91, slope: 0.1, folds: 0.5, wrap: true }, kimono: { hem: 0.93, slope: 0.0, wrap: true }, mamian: { hem: 0.91, slope: 0.24, pleats: 30, amp: 0.012, panel: true },
      hakama: { hem: 0.9, slope: 0.2, pleats: 12, amp: 0.018 }, pinafore: { hem: 0.42, slope: 0.34, folds: 0.5 }, highskirt: { hem: 0.94, slope: 0.17, folds: 1, high: true },
    } as Record<string, SkirtCut>)[kind];
    return t ?? null;
  }

  private bottom(): void {
    const { m } = this;
    const kind = this.id('bk');
    const paint = this.paint('bc', 'bp', 'bx');
    const trim: Paint = { a: this.tint('bx'), b: this.tint('bx'), pat: 'plain' };
    const detail = this.id('bd');
    const whole = this.id('tl') === 'whole';
    const c = this.cutOf(kind);
    const long = m.waist - this.foot.y;
    if (c) {
      const top = c.high ? m.pit + 0.012 : m.waist + 0.012;
      const hem = m.waist - c.hem * long;
      this.underShorts(hem);
      this.skirtHem = hem;
      const at = this.skirt({
        top, hem, paint, slope: c.slope, folds: c.folds, pleats: c.pleats && this.fine < 1 ? Math.round(c.pleats * 0.6) : c.pleats, amp: c.amp, tiers: c.tiers, panel: c.panel, fitted: c.fitted,
        slit: c.slit !== undefined ? m.waist - c.slit * long : undefined, flareFrom: c.flareFrom !== undefined ? m.knee + 0.06 : undefined,
        trim: detail === 'trim' || detail === 'panel' ? trim : undefined, trimW: hem < m.knee ? 0.05 : 0.018, line: c.wrap ? -0.055 : undefined,
      });
      if (c.panel || detail === 'panel') {
        // 馬面：前面一片平的，下緣有織金
        const f = (y: number, a: number) => m.point(y, a, at(y, a) + 0.004);
        for (const [y0, y1] of detail === 'panel' || c.panel ? [[hem + 0.02, hem + 0.13]] : []) this.add(grid({ nu: 10, nv: 4, bind: m.bind, flip: false, at: (u, v) => f(lerp(y1, y0, v), (u - 0.5) * 0.72), uv: (u, v) => [(u - 0.5) * 0.15, v * 0.11] }), { a: paint.a, b: detail === 'none' ? 0xcba24d : trim.a, pat: 'brocade' });
      }
      if (detail === 'frill') {
        this.add(grid({ nu: 120, nv: 3, round: true, bind: m.bind, at: (u, v) => m.point(hem + 0.012 - v * 0.045, u * TAU, at(hem + 0.005, u * TAU) - 0.005 * (1 - v) + v * 0.012 + 0.006 * v * Math.sin(u * TAU * 30)), shade: (u, v) => 1 - 0.25 * v * (0.5 - 0.5 * Math.sin(u * TAU * 30)) }), { ...trim, pat: 'lace', b: trim.a });
      }
      if (detail === 'stripe') this.add(grid({ nu: 72, nv: 2, round: true, bind: m.bind, at: (u, v) => m.point(hem + 0.04 - v * 0.012, u * TAU, at(hem + 0.03, u * TAU) + 0.006) }), trim);
      const under = ['hip', 'tunic'].includes(this.id('tl')); // 上衣蓋住裙頭
      if ((!whole && !under) || c.high) this.band(top, c.high ? 0.035 : 0.028, c.high ? trim : { ...paint, dark: 0.92 }, 0.003);
      if (c.high) this.bow([0, top - 0.02, this.front(0, top - 0.02) + 0.01], 0.04, trim, m.bind, 1, 4);
      if (kind === 'pinafore') this.braces(paint, true);
      const limit = Math.max(hem + 0.12, m.knee + 0.1); // 坐下時裙襬會往上跑，小腿要留著
      this.hides.push((x, y, _z, i, s) => (m.armOf(i, s) > 0.4 && Math.abs(x) > m.shoulder ? -1 : Math.min(y - limit, top - 0.02 - y)));
      return;
    }
    const k = this.k;
    const shin = m.knee - m.ankle;
    const low = m.ankle - 0.025;
    const spec = ({
      shorts: [m.crotch - 0.07, 0.095, 0.1], bermuda: [m.knee + 0.06, 0.088, 0.085], straight: [low, 0.082, 0.066], wide: [low - 0.02, 0.095, 0.1], slim: [low + 0.02, 0, 0], cargo: [low, 0.092, 0.07], jogger: [low + 0.02, 0.09, 0.062], culotte: [m.knee - shin * 0.35, 0.1, 0.13], flare: [low - 0.015, 0.078, 0.095], overall: [low, 0.088, 0.074],
    } as Record<string, number[]>)[kind] ?? [low, 0.082, 0.066];
    const [hem, r1, r2] = spec;
    const top = m.waist + 0.012;
    const radius = r1 ? (y: number) => {
      const t = ss(m.crotch, Math.min(m.knee - 0.05, hem + 0.12), y);
      let r = lerp(r1, r2, t);
      if (kind === 'flare') r = lerp(0.078, 0.066, ss(m.crotch, m.knee, y)) + 0.036 * ss(m.knee, low, y);
      if (kind === 'jogger') r -= 0.02 * ss(hem + 0.06, hem + 0.01, y);
      return r * k ** 0.8 + 0.001 * Math.sin(y * 60 + 1.5 * Math.sin(y * 23));
    } : undefined;
    const shell = m.shell({ gap: r1 ? 0.007 : 0.0035, hull: r1 ? 0.5 : 0.1, slope: (y) => (y > m.hip ? -0.5 : 0), soft: r1 ? 3 : 0, leg: radius, plumb: true }, (x, y, _z, i, s) => (m.armOf(i, s) > 0.3 && Math.abs(x) > 0.1 ? -1 : Math.min(top + 0.03 - y, y - hem + 0.03)));
    // 長褲蓋到鞋面：把最下面拉長
    const f: Field = (_, y) => Math.min(top - y, y - hem);
    this.finish(shell, f, paint, detail === 'trim' ? { trim: 0.02, trimPaint: trim } : kind === 'jogger' ? { trim: 0.03, trimPaint: { ...paint, pat: 'knit', b: paint.a, dark: 0.9 } } : {});
    m.wear(Math.max(hem, m.crotch), top, 0, hem);
    this.hides.push(f);
    if (detail === 'stripe') this.add(cut(lift(shell, 0.0015), (x, y, z) => { const [cx, cz] = m.legAt(y); const a = y < m.crotch ? Math.atan2(z - cz, Math.abs(x) - cx) * 0.08 : z - m.midZ(y); return Math.min(0.009 - Math.abs(a), Math.abs(x) - 0.05, top - y, y - hem); }), trim);
    if (kind !== 'slim') {
      // 中線與口袋
      this.add(cut(lift(shell, 0.001), (x, y) => Math.min(0.0011 - Math.abs(x), y - m.crotch - 0.03, top - y)), { ...paint, dark: 0.6 });
      this.add(cut(lift(shell, 0.001), (x, y, z) => (z < m.midZ(y) ? -1 : Math.min(0.0012 - Math.abs(Math.abs(x) * 0.8 + (y - top) * 0.6 - 0.045 * k), top - 0.03 - y, y - top + 0.11))), { ...paint, dark: 0.6 });
    }
    if (kind === 'cargo') this.add(cut(lift(shell, 0.006), (x, y, z) => { const [, cz] = m.legAt(y); return Math.min(0.045 - Math.abs(z - cz), 0.06 - Math.abs(y - m.knee - 0.13), Math.abs(x) - m.legAt(y)[0] - 0.02); }), { ...paint, dark: 0.9 });
    if (!whole) this.band(top, 0.03, { ...paint, dark: 0.9 }, 0.0025);
    if (kind === 'overall') this.braces(paint, true);
  }

  /** 吊帶，加上胸前的一片 */
  private braces(paint: Paint, bib: boolean): void {
    const { m } = this;
    const sh = m.shell({ gap: 0.005, hull: 1, slope: () => -0.5, soft: 1 }, (x, y, _z, i, s) => Math.min(y - m.waist + 0.02, 0.6 - m.armOf(i, s), m.shoulder + 0.02 - Math.abs(x)));
    const sx = 0.058 * this.k;
    const top = m.pit - 0.01;
    this.finish(sh, (x, y, z) => { const fore = z > m.midZ(y); return Math.min(Math.max(0.011 - Math.abs(Math.abs(x) - sx), bib && fore ? Math.min(0.075 * this.k - Math.abs(x), top - y) : -1), y - m.waist, m.neck + 0.05 - y); }, paint, { line: true });
    if (bib) for (const s of [1, -1]) this.button(s * sx, top - 0.014, 0.007, 0xcba24d, 'metal', 0.004);
    m.wear(m.waist, m.neck);
  }

  /** 腰上的一圈 */
  private band(top: number, h: number, paint: Paint, out: number, group?: Piece['group']): void {
    const { m } = this;
    const nu = this.fine < 1 ? 40 : 64;
    const ring = Array.from({ length: nu }, (_, i) => Math.max(m.out(top - h * 0.2, (i / nu) * TAU), m.out(top - h * 0.9, (i / nu) * TAU)));
    this.add(grid({ nu, nv: 3, round: true, bind: m.bind, flip: false, at: (u, v) => m.point(top - h * v, u * TAU, lerp(m.out(top - h * v, u * TAU), ring[Math.round(u * nu) % nu], 0.6) + out * (v === 0 || v === 1 ? 0.2 : 1)), uv: (u, v) => [fold(u * TAU) * 0.14, top - h * v], shade: (_, v) => (v === 0 || v === 1 ? 0.6 : 1) }), paint, group);
    m.cover(top - h, top, (y, a) => Math.max(m.out(y, a), ring[Math.round((((a / TAU) % 1) + 1) % 1 * nu) % nu] + out));
  }

  private waistwear(): void {
    const { m } = this;
    const kind = this.id('wk');
    if (kind === 'none') return;
    const c = this.tint('wc');
    const paint: Paint = { a: c, b: c, pat: 'plain' };
    const y = m.waist + (this.id('bk') === 'highskirt' && kind !== 'apron' ? 0.1 : 0);
    const z = (yy: number) => m.midZ(yy) + m.out(yy, 0);
    if (kind === 'belt') {
      this.band(y + 0.014, 0.028, { ...paint, pat: 'leather' }, 0.005);
      const [by, bz] = [y, z(y) + 0.003];
      this.add(grid({ nu: 12, nv: 4, round: true, bind: m.bind, at: (u, v) => { const a = u * TAU; const q = (k: number) => Math.sign(k) * Math.abs(k) ** 0.4; return [q(Math.cos(a)) * lerp(0.02, 0.013, v), by + q(Math.sin(a)) * lerp(0.019, 0.012, v), bz + 0.005 * Math.sin(v * Math.PI)]; } }), { a: 0xd8c48a, b: 0xffffff, pat: 'metal' });
    }
    if (kind === 'sash' || kind === 'cord') {
      const h = kind === 'cord' ? 0.01 : 0.045;
      this.band(y + h / 2, h, paint, 0.005);
      for (const s of [1, -1]) this.hang(s * 0.014, y, (s > 0 ? 0.42 : 0.36), kind === 'cord' ? 0.003 : 0.016, paint);
      this.bow([0, y, z(y) + 0.006], kind === 'cord' ? 0.02 : 0.03, paint, m.bind, 1, 0);
    }
    if (kind === 'obi') {
      this.band(y + 0.055, 0.125, { a: c, b: 0xe7d3a0, pat: 'geo' }, 0.008);
      this.band(y - 0.002, 0.012, { a: 0xefe6d3, b: c, pat: 'plain' }, 0.006);
      this.bow([0, y + 0.01, m.midZ(y) - m.out(y, Math.PI) - 0.01], 0.1, { a: c, b: 0xe7d3a0, pat: 'geo' }, m.bind, -1, 1.2, 'stow');
    }
    if (kind === 'jade') {
      this.band(y - 0.012, 0.03, { a: 0x2b2b32, b: 0x2b2b32, pat: 'leather' }, 0.02);
      for (let i = -3; i <= 3; i++) {
        const a = i * 0.33;
        const r = m.out(y - 0.027, a) + 0.004;
        this.add(grid({ nu: 8, nv: 3, round: true, bind: m.bind, at: (u, v) => { const t = u * TAU; const q = (k: number) => Math.sign(k) * Math.abs(k) ** 0.4; const p = m.point(y - 0.027 + q(Math.sin(t)) * 0.011 * (1 - v), a + (q(Math.cos(t)) * 0.013 * (1 - v)) / r, r + 0.003 * v); return p; } }), { a: c, b: 0xffffff, pat: 'satin' });
      }
    }
    if (kind === 'corset') {
      this.band(y + 0.075, 0.13, { ...paint, pat: 'leather' }, 0.007);
      for (let i = 0; i < 6; i++) this.strip((v) => [lerp(-0.02, 0.02, i % 2 ? v : 1 - v), y + 0.06 - i * 0.018 - v * 0.012], () => 0.002, 4, { a: 0xefe6d3, b: 0, pat: 'plain' }, 0.003, 0.001);
    }
    if (kind === 'apron' || kind === 'half') {
      const hem = Math.max(Math.min(m.knee + 0.1, m.hip - 0.2), this.skirtHem + 0.045);
      const at = (yy: number, a: number) => m.point(yy, a, this.fall(yy, a) + 0.014 + 0.002 * Math.sin(a * 16) * ss(y, hem, yy));
      const wide = (v: number) => lerp(0.95, 1.1, v);
      this.add(grid({ nu: 26, nv: 14, bind: m.bind, at: (u, v) => at(lerp(y, hem + 0.05 * Math.abs(u * 2 - 1) ** 4, v), (u - 0.5) * 2 * wide(v)) }), paint);
      const edge = (v: number): [number, number, number] => { const a = (v * 2 - 1); return at(hem + 0.05 * Math.abs(a) ** 4, a * 1.1); };
      this.add(grid({ nu: 70, nv: 2, bind: m.bind, at: (u, v) => { const p = edge(u); return [p[0], p[1] + 0.008 - v * 0.035, p[2] + v * 0.006 * (1 + Math.sin(u * 130))]; }, shade: (u, v) => 1 - 0.2 * v * (0.5 - 0.5 * Math.sin(u * 130)) }), { ...paint, pat: 'lace' });
      this.band(y + 0.016, 0.036, paint, 0.006);
      this.bow([0, y, m.midZ(y) - m.out(y, Math.PI) - 0.012], 0.085, paint, m.bind, -1, 1.8, 'stow');
      if (kind === 'apron') {
        this.braces(paint, true);
        for (const s of [1, -1]) this.frill((v) => [s * 0.07 * this.k, lerp(m.neck - 0.035, m.waist + 0.02, v)], s * 0.032, { ...paint, pat: 'lace' });
      }
    }
    if (kind === 'bixi') {
      this.band(y + 0.02, 0.04, paint, 0.006);
      const hem = m.knee - 0.04;
      this.add(grid({ nu: 8, nv: 18, bind: m.bind, at: (u, v) => { const yy = lerp(y, hem, v); const a = ((u - 0.5) * lerp(0.13, 0.19, v)) / Math.max(0.09, this.fall(yy, 0)); return m.point(yy, a, this.fall(yy, a) + 0.008); }, uv: (u, v) => [(u - 0.5) * 0.16, v * 0.5] }), { a: c, b: 0xcba24d, pat: 'brocade' });
    }
  }
  /** 從腰垂下來的布離身體多遠：胯部以下不陷進兩腿之間 */
  private fall(y: number, a: number): number { const { m } = this; const top = m.crotch + 0.07; return y >= top ? m.out(y, a) : Math.max(m.out(y, a), m.out(top, a) + 0.008 + 0.05 * (top - y)); }
  /** 腰前垂下來的帶子 */
  private hang(x: number, top: number, len: number, half: number, paint: Paint): void {
    const { m } = this;
    this.add(grid({ nu: 2, nv: 14, bind: m.bind, at: (u, v) => { const y = top - len * v; const px = x + (u - 0.5) * 2 * half + Math.sign(x) * 0.03 * v; const a = Math.asin(clamp(px / Math.max(0.02, this.fall(y, 0)), -0.9, 0.9)); return m.point(y, a, this.fall(y, a) + 0.011); } }), paint);
  }

  private outer(): void {
    const { m } = this;
    const kind = this.id('ok');
    if (kind === 'none') return;
    const paint = this.paint('oc', 'op', 'ox');
    const trim: Paint = { a: this.tint('ox'), b: this.tint('ox'), pat: 'plain' };
    const hipY = m.crotch + 0.03;
    const below = (t: number) => lerp(m.crotch, this.foot.y, t);
    interface Coat { hem: number; fit: number; sleeve: string; open: number; collar: string; button?: number; pat?: Pattern; slit?: boolean; rib?: boolean; deep?: number }
    const wide = (hem: number, deep: number): Coat => ({ hem, fit: 1, sleeve: 'wide', open: 0.05, collar: 'band', deep });
    const t = ({
      cardigan: { hem: hipY, fit: 1, sleeve: 'long', open: 0.045, collar: 'v', rib: true, pat: 'knit' }, blazer: { hem: hipY - 0.01, fit: 0, sleeve: 'long', open: 0, collar: 'lapel', button: m.waist + 0.05 }, jacket: { hem: m.waist - 0.045, fit: 1, sleeve: 'long', open: 0.035, collar: 'shirt', rib: false },
      bomber: { hem: m.waist - 0.05, fit: 2, sleeve: 'long', open: 0.03, collar: 'rib', rib: true }, biker: { hem: m.waist - 0.02, fit: 0, sleeve: 'long', open: 0.03, collar: 'lapel', button: m.waist, pat: 'leather' }, hoodie: { hem: hipY, fit: 2, sleeve: 'long', open: 0.028, collar: 'hood', rib: true },
      coat: { hem: below(0.5), fit: 1, sleeve: 'long', open: 0.03, collar: 'lapel', button: m.waist + 0.06 }, trench: { hem: below(0.5), fit: 1, sleeve: 'long', open: 0, collar: 'lapel', button: m.waist + 0.09 }, puffer: { hem: hipY, fit: 2, sleeve: 'long', open: 0.03, collar: 'tall', pat: 'quilt' },
      vest: { hem: m.waist - 0.05, fit: 0, sleeve: 'none', open: 0, collar: 'v', button: m.pit - 0.02 }, robe: { hem: below(0.75), fit: 2, sleeve: 'long', open: 0.05, collar: 'hood' }, haori: wide(below(0.2), 0.2), beizi: { hem: below(0.45), fit: 1, sleeve: 'long', open: 0.04, collar: 'band', slit: true },
      daxiu: wide(below(0.85), 0.34), bijia: { hem: below(0.5), fit: 1, sleeve: 'none', open: 0.03, collar: 'band', slit: true }, magua: { hem: hipY, fit: 1, sleeve: 'elbow', open: 0, collar: 'mandarin' }, tail: { hem: m.waist - 0.01, fit: 0, sleeve: 'long', open: 0.03, collar: 'lapel', button: m.waist + 0.02 },
      bolero: { hem: m.waist + 0.06, fit: 0, sleeve: 'long', open: 0.05, collar: 'v' }, labcoat: { hem: below(0.4), fit: 1, sleeve: 'long', open: 0.04, collar: 'lapel', button: m.waist + 0.05 }, plate: { hem: m.waist - 0.01, fit: 0, sleeve: 'none', open: 0, collar: 'crew' }, armor: { hem: m.waist - 0.02, fit: 0, sleeve: 'none', open: 0, collar: 'crew', pat: 'metal' },
    } as Record<string, Coat>)[kind];
    if (!t) return this.mantle(kind, paint, trim);
    if (t.pat && paint.pat === 'plain') paint.pat = t.pat;
    if ((t.pat === 'knit' || t.pat === 'quilt') && paint.b !== paint.a && this.id('op') === 'plain') paint.b = paint.a;
    const sl = this.sleeve(t.sleeve, t.fit);
    const join = Math.max(t.hem, hipY);
    const long = t.hem < join - 0.001;
    const quilt = kind === 'puffer';
    const shell = m.shell({
      gap: quilt ? 0.02 : [0.008, 0.011, 0.016][t.fit], hull: 1, soft: [3, 5, 7][t.fit], sleeve: sl.r && ((s) => sl.r!(s) + (quilt ? 0.016 : 0.004)),
      slope: (y) => (y > m.waist ? [-0.6, -0.2, -0.05][t.fit] : 0.1), puff: quilt ? (x, y) => 0.007 * Math.abs(Math.sin((Math.abs(x) > m.shoulder + 0.05 ? x : y) * 52)) : undefined,
    }, (x, y, _z, i, s) => Math.min(y - join + 0.04, m.armOf(i, s) > 0.5 || Math.abs(x) > m.shoulder ? (sl.end + 0.12 - m.along(x)) * 0.25 : INF));
    const yb = t.button ?? 0;
    const neckF = this.neckline('coat', 0.004);
    const vTop = m.neck + 0.012;
    const open = (y: number) => {
      if (t.collar === 'lapel') return y > yb ? lerp(t.open, this.nw + 0.012, ss(yb, vTop, y) ** 1.1) : t.open + Math.max(0, yb - y) * (kind === 'biker' || kind === 'tail' ? 0.35 : t.open ? 0.05 : long ? 0.03 : 0);
      if (t.collar === 'v') return y > (yb || m.pit - 0.07) ? lerp(t.open, this.nw + 0.01, ss(yb || m.pit - 0.07, vTop, y)) : t.open;
      if (t.collar === 'band') return lerp(t.open, this.nw + 0.004, ss(m.pit, vTop, y)) + Math.max(0, m.waist - y) * 0.03;
      return t.open + Math.max(0, m.waist - y) * (t.open ? 0.04 : 0);
    };
    // 前襟用撐開後的位置剪，邊緣才是直的
    const gap: Field = (_x, y, z, i, s) => (z < m.neckZ + 0.01 ? INF : Math.abs(s.p[i * 3]) - open(y) + (open(y) < 1e-4 ? 0.001 : 0));
    const before = this.pieces.length;
    const arm = this.sleeveEnd(sl.end);
    const big = t.sleeve === 'wide';
    const bottom: Field = (x, _y, _z, i, s) => (m.armOf(i, s) > 0.5 && Math.abs(x) > m.shoulder ? INF : s.p[i * 3 + 1] - join);
    const edge: Field = (...a) => Math.min(neckF(...a), gap(...a), big ? INF : arm(...a), long ? INF : bottom(...a));
    const armed = big ? cut(shell, (...a) => arm(...a) + 0.004) : shell;
    const base = long ? cut(armed, (...a) => bottom(...a) + 0.03) : armed;
    const rib: Paint = { ...paint, pat: 'knit', b: paint.a, dark: 0.88 };
    const banded = t.collar === 'band';
    this.finish(base, edge, paint, t.rib ? { trim: 0.026, trimPaint: this.id('op') === 'plain' && kind === 'bomber' ? rib : rib } : banded ? { trim: 0.022, trimPaint: trim } : kind === 'bolero' || kind === 'magua' ? { trim: 0.008, trimPaint: trim } : { line: true });
    m.wear(join, m.neck, sl.end);
    if (long) this.skirt({ top: join, hem: t.hem, start: (a) => m.fresh(join, a), slope: t.fit === 2 ? 0.12 : 0.16, paint, folds: 0.4, band: false, open: (y) => Math.max(0.001, open(y)), slit: t.slit ? m.hip - 0.03 : undefined, trim: banded ? trim : undefined, trimW: 0.022 });
    if (big) this.bigSleeve(0.2, 1.94, (v) => t.deep! * ss(0.4, 0.8, v), paint, trim, 0.062 * this.k);
    if (t.collar === 'lapel') {
      const lapel: Field = (_x, y, z, i, s) => {
        const x = s.p[i * 3];
        if (z < m.neckZ + 0.012 || y < yb) return -1;
        const u = (y - yb) / (vTop - yb);
        const w = 0.064 * this.k * ss(0, 0.62, u) * (u > 0.66 ? lerp(1, 0.62, ss(0.66, 0.7, u)) : 1);
        return Math.min(Math.abs(x) - open(y) + 0.001, open(y) + w - Math.abs(x), 0.93 - u);
      };
      const face = kind === 'tail' || kind === 'biker' ? { ...trim, pat: paint.pat === 'leather' ? 'leather' as Pattern : 'satin' as Pattern, a: kind === 'biker' ? paint.a : trim.a } : paint;
      this.finish(lift(shell, 0.005), lapel, face, { line: true });
      this.foldCollar(face, 0.045, 0.02, 0.5, 0.011, 0.014);
    }
    if (t.collar === 'shirt') this.foldCollar(trim.a === paint.a ? paint : kind === 'jacket' && this.id('op') === 'denim' ? paint : paint, 0.045, 0.02, 0.35, 0.011, 0.018);
    if (t.collar === 'rib') this.standCollar(0.03, rib, 0.45, 0.012);
    if (t.collar === 'tall') this.standCollar(0.055, { ...paint, pat: 'quilt' }, 0.4, 0.022);
    if (t.collar === 'mandarin') this.standCollar(0.03, trim, 0.16, 0.01);
    if (t.collar === 'hood' && this.id('hk') !== 'hood') { this.roll((a) => lerp(0.011, 0.034, ss(0.5, -0.9, Math.cos(a))), -0.016, 0.002, { ...paint, dark: 0.96 }, 1.1); this.collar = Math.max(this.collar, 0.05); }
    if (kind === 'hoodie') for (const s of [1, -1]) this.strip((v) => [s * (0.03 + 0.012 * v), lerp(m.neck - 0.03, m.pit - 0.05, v)], () => 0.0028, 12, trim, 0.004, 0.002);
    // 鈕扣、口袋
    const metal = kind === 'biker' || trim.a === 0xcba24d;
    if (t.button && kind !== 'biker' && kind !== 'tail') {
      const double = kind === 'trench';
      for (let y = t.button - 0.012, n = 0; y > Math.max(t.hem, m.crotch) && n < (double ? 4 : kind === 'vest' ? 4 : 2); y -= double ? 0.075 : 0.06, n++) for (const x of double ? [-0.045, 0.045] : [Math.max(0.006, open(y))]) this.button(x, y, 0.0085, trim.a === paint.a ? 0x3a342f : trim.a, metal ? 'metal' : 'plain', 0.003);
    }
    if (kind === 'cardigan') for (let i = 0; i < 4; i++) { const y = m.pit - 0.07 - i * 0.065; if (y > join + 0.02) this.button(open(y) + 0.013, y, 0.0075, trim.a, 'plain', 0.003); }
    if (kind === 'magua') for (let i = 0; i < 5; i++) this.knot(0, m.neck - 0.05 - i * 0.075, trim);
    if (['blazer', 'coat', 'trench', 'jacket', 'labcoat', 'hoodie', 'biker', 'puffer'].includes(kind)) {
      const py = Math.max(join + 0.05, m.waist - 0.075);
      if (py < m.waist + 0.02) for (const s of [1, -1]) { this.patch(s * 0.08 * this.k, py, 0.03 * this.k, 0.012, { ...paint, dark: 0.55 }, 0.0035); this.patch(s * 0.08 * this.k, py - 0.0012, 0.0285 * this.k, 0.0105, { ...paint, dark: 0.94 }, 0.0055); }
    }
    if (kind === 'trench') this.band(m.waist + 0.016, 0.034, { ...paint, dark: 0.92 }, 0.006);
    if (kind === 'tail') this.skirt({ top: m.waist + 0.004, hem: m.knee + 0.02, start: (a) => m.out(m.waist, a) + 0.002, slope: 0.1, paint, folds: 0.2, band: false, open: (y) => 0.02 + (m.waist - y) * 3, group: 'stow' });
    if (kind === 'plate') this.pouches(trim);
    if (kind === 'armor') this.pauldrons(paint, trim);
    this.collar = Math.max(this.collar, quilt ? 0.03 : 0.012);
    const fits: Field = (...a) => Math.min(neckF(...a), open(a[1]) < 0.006 ? INF : gap(...a), arm(...a), bottom(...a)) - 0.004;
    this.covers.push((...a) => fits(...a) - 0.016);
    this.trimUnder(before, fits);
    // 長外套的下襬蓋住裡面的裙子
    if (long) this.trimUnder(before, (x, y, z, i, s) => (m.armOf(i, s) > 0.3 ? -1 : Math.min(join - y + 0.03, y - t.hem - 0.01, t.slit ? Math.abs(z - m.midZ(y)) - 0.05 : INF, z < m.midZ(y) ? INF : Math.abs(x) - open(y) - 0.03)));
  }
  /** 外套蓋住的裡層（上衣）也可以不畫；目前只用來藏皮膚 */
  private readonly covers: Field[] = [];

  private pouches(trim: Paint): void {
    const { m } = this;
    for (const x of [-0.055, 0, 0.055]) {
      const y = m.waist + 0.055;
      const z = this.front(x, y);
      this.add(grid({ nu: 12, nv: 5, round: true, bind: m.bind, at: (u, v) => { const q = (k: number) => Math.sign(k) * Math.abs(k) ** 0.35; const a = u * TAU; const s = v < 0.3 ? 1 : lerp(1, 0.9, (v - 0.3) / 0.7); return v === 1 ? [x, y, z + 0.022] : [x + q(Math.cos(a)) * 0.022 * s, y + q(Math.sin(a)) * 0.034 * s, z + 0.022 * Math.min(1, v * 1.6)]; } }), { ...trim, dark: 0.95 });
    }
  }
  private pauldrons(paint: Paint, trim: Paint): void {
    const { m } = this;
    for (const s of [1, -1])
      for (let i = 0; i < 2; i++) {
        // 兩片疊起來的圓頂：極點朝外上方，邊緣包住肩頭
        const [cy, cz] = m.armAt(0.05);
        const r = (0.078 - i * 0.008) * this.k;
        const lean = 0.5 + i * 0.35;
        const cx = m.shoulder - 0.005 + i * 0.03;
        this.add(grid({
          nu: 20, nv: 7, round: true, flip: s < 0, bind: () => [[m.bone('upperarm01' + (s > 0 ? 'L' : 'R')), 0.3], [m.bone('clavicle' + (s > 0 ? 'L' : 'R')), 0.7]],
          at: (u, v) => {
            const b = (1 - v) * 1.45;
            const [x, y, z] = [Math.sin(b) * Math.cos(u * TAU), Math.cos(b), Math.sin(b) * Math.sin(u * TAU)];
            return [s * (cx + (x * Math.cos(lean) + y * Math.sin(lean)) * r), cy - 0.008 + (y * Math.cos(lean) - x * Math.sin(lean)) * r, cz + z * r * 1.05];
          },
          shade: (_, v) => (v < 0.15 ? 0.7 : 1),
        }), i ? { ...paint, a: trim.a } : paint);
      }
  }
  /** 披風、斗篷：只有前後兩面，不跟著手臂 */
  private mantle(kind: string, paint: Paint, trim: Paint): void {
    const { m } = this;
    const cape = kind === 'cape';
    const hem = cape ? lerp(m.crotch, this.foot.y, 0.7) : m.waist - 0.03;
    const from = cape ? 1.15 : 0;
    const { top } = this.surface();
    const rows = Math.round((cape ? 26 : 14) * Math.max(0.7, this.fine));
    const edge = (a: number) => m.neck - 0.045 - (cape ? 0.045 : 0.085) * Math.sin(a) ** 2;
    const at = (u: number, v: number): [number, number, number] => {
      const a = cape ? from + u * (TAU - 2 * from) : u * TAU;
      const shoulder = 0.16;
      const wide = (m.shoulder + (cape ? 0.05 : 0.11)) ;
      if (v < shoulder) {
        const t = v / shoulder;
        const p = this.collarPoint(a, 0, 0.01 + t * 0.03);
        const e = [Math.sin(a) * wide * (cape ? 0.92 : 1), 0, m.midZ(m.pit) + Math.cos(a) * 0.1 * this.k];
        const [x, z] = [lerp(p[0], e[0], t), lerp(p[2], e[2], t)];
        // 手臂放下來以後肩膀是斜的，所以只有靠近脖子的地方照衣服表面
        const rest = lerp(p[1], edge(a), t ** 1.25);
        return [x, Math.abs(x) < m.shoulder + 0.01 ? Math.max(rest, top.at(x, z) + 0.01 - 0.02 * t) : rest, z];
      }
      const t = (v - shoulder) / (1 - shoulder);
      const y = lerp(edge(a), hem, t);
      const f = 0.012 * Math.sin(a * 9) * t;
      const body = m.out(Math.min(y, m.pit - 0.03), a) + 0.02;
      const x = Math.sin(a) * Math.max(wide * (1 + 0.12 * t) + f, body * Math.abs(Math.sin(a)));
      const z = m.midZ(Math.min(y, m.pit)) + Math.cos(a) * Math.max(0.1 * this.k + (cape ? 0.06 : 0.05) * t + f, body);
      return [x, Math.min(y, v < shoulder + 0.02 ? 9 : y), z];
    };
    const spine: Bind = (_x, y) => { const t = ss(m.waist, m.pit, y); return [[m.bone('spine01'), t], [m.bone('spine04'), (1 - t) * ss(m.crotch, m.waist, y)], [m.bone('root'), (1 - t) * (1 - ss(m.crotch, m.waist, y))]]; };
    const s = grid({ nu: 48, nv: rows, round: !cape, at, bind: spine, flip: true, uv: (u, v) => [fold(u * TAU) * 0.2, lerp(m.neck, hem, v)], shade: (u, v) => 1 - 0.16 * v * ss(0.1, -0.8, Math.sin((cape ? from + u * (TAU - 2 * from) : u * TAU) * 9)) });
    this.add(s, paint, 'stow');
    if (cape) this.add(flip(lift(s, 0.0015)), trim, 'stow'); // 內裡
    this.roll(() => (cape ? 0.01 : 0.017), cape ? -0.008 : 0.004, 0.002, cape ? { ...paint, pat: this.id('op') === 'fur' ? 'fur' : paint.pat } : { ...paint, pat: 'knit', b: paint.a });
    this.button(0, m.neck - 0.03, 0.011, 0xcba24d, 'metal', 0.006);
    this.collar = Math.max(this.collar, 0.02);
  }

  private neckwear(): void {
    const { m, k } = this;
    const kind = this.id('nk');
    if (kind === 'none') return;
    const c = this.tint('nc');
    const paint: Paint = { a: c, b: c, pat: 'plain' };
    const y = m.neck - 0.026 * k;
    if (kind === 'tie') {
      this.strip((v) => [0, lerp(y, m.waist + 0.02, v)], (v) => (v < 0.07 ? lerp(0.013, 0.009, v / 0.07) : v > 0.94 ? lerp(0.026, 0.001, (v - 0.94) / 0.06) : lerp(0.01, 0.026, (v - 0.07) / 0.87)), 24, { ...paint, pat: 'satin' }, 0.008, 0.004);
    }
    if (kind === 'ribbon') this.bow([0, y - 0.008, this.front(0, y - 0.008) + 0.008], 0.05 * k, paint, this.neckBind, 1, 1.4);
    if (kind === 'kerchief') {
      const at = m.neck - 0.13 * k;
      for (const s of [1, -1]) this.strip((v) => [s * lerp(0.05 * k, 0.004, v), lerp(m.neck - 0.02, at, v)], () => 0.008, 12, paint, 0.008, 0.004);
      this.bow([0, at, this.front(0, at) + 0.007], 0.045 * k, paint, m.bind, 1, 2);
    }
    if (kind === 'scarf') {
      this.roll((a) => 0.026 + 0.004 * Math.sin(a * 5), 0.014, 0.008, { ...paint, pat: 'knit' }, 1.25);
      this.strip((v) => [0.045, lerp(m.neck - 0.01, m.waist + 0.03, v)], () => 0.03, 18, { ...paint, pat: 'knit' }, 0.012, 0.006);
      this.collar = Math.max(this.collar, 0.055);
    }
    if (kind === 'choker') this.add(grid({ nu: 28, nv: 2, round: true, flip: true, bind: () => [[m.bone('neck02'), 1]], at: (u, v) => this.collarPoint(u * TAU, 0.03 + v * 0.013, 0.0022) }), paint);
    if (kind === 'chain' || kind === 'pearl') {
      const n = kind === 'pearl' ? 34 : 60;
      const r = kind === 'pearl' ? 0.0042 : 0.0016;
      const [w, d] = [this.nw + 0.014, 0.075 * k];
      const at = (a: number): [number, number, number] => {
        const x = Math.sin(a) * w;
        if (Math.cos(a) > -0.1) { const yy = m.neck + 0.005 - d * Math.max(0, Math.cos(a)) ** 1.2; return [x, yy, Math.max(this.front(x, yy), m.neckZ) + 0.003]; }
        const p = this.collarPoint(a, 0.006, 0.006);
        return p;
      };
      this.add(grid({ nu: 5, nv: n, round: true, bind: this.neckBind, at: (u, v) => { const p = at(v * TAU); const q = r * (kind === 'pearl' ? 0.75 + 0.35 * Math.abs(Math.sin(v * n * Math.PI / 2)) : 1); return [p[0] + Math.cos(u * TAU) * q * 0.7, p[1] + Math.sin(u * TAU) * q, p[2] + Math.cos(u * TAU) * q * 0.7]; } }), { a: kind === 'pearl' ? 0xf5f0ea : c, b: 0xffffff, pat: kind === 'pearl' ? 'satin' : 'metal' });
      if (kind === 'chain') this.button(0, m.neck - d - 0.004, 0.009, c, 'metal', 0.004);
    }
    if (kind === 'stole') for (const s of [1, -1]) {
      this.strip((v) => [s * lerp(0.062, 0.03, ss(0, 0.5, v)) * k, lerp(m.neck - 0.012, m.knee + 0.1, v)], () => 0.022, 34, { a: c, b: 0xcba24d, pat: 'brocade' }, 0.01, 0.002);
    }
    if (kind === 'lanyard') {
      for (const s of [1, -1]) this.strip((v) => [s * lerp(0.05 * k, 0.003, v), lerp(m.neck - 0.015, m.pit - 0.08, v)], () => 0.003, 16, paint, 0.006, 0.001);
      this.strip((v) => [0, lerp(m.pit - 0.08, m.pit - 0.16, v)], () => 0.026, 3, { a: 0xf3f2ef, b: c, pat: 'plain' }, 0.008, 0);
    }
    if (kind === 'shawl') {
      // 披帛：繞過背後、搭在兩邊手肘；大袖子要繞遠一點
      const big = ['wide', 'kimono'].includes(this.id('ts')) || ['daxiu', 'haori'].includes(this.id('ok'));
      for (const s of [1, -1]) {
        const S = s > 0 ? 'L' : 'R';
        this.add(grid({ nu: 4, nv: 20, flip: s < 0, bind: (x) => { const t = Math.abs(x) < m.shoulder ? 0 : m.along(x); const e = ss(0.1, 0.5, t); const l = ss(0.85, 1.15, t); return [[m.bone('spine01'), 1 - e], [m.bone('upperarm02' + S), e * (1 - l)], [m.bone('lowerarm01' + S), e * l]]; }, at: (u, v) => { const t = lerp(-0.5, 1.45, v); const ax = t < 0 ? m.shoulder * (1 + t * 2) : m.armX(t); const [cy, cz] = m.armAt(Math.max(0, t)); const r = Math.max(big ? 0.085 : 0.05, m.armOut(Math.max(0.05, t))) + 0.012; return [s * ax, cy - 0.045 + (0.5 - u) * 0.09 - 0.02 * (1 - v), t < 0.15 ? Math.min(cz - r, m.midZ(m.pit) - m.out(m.pit, Math.PI) - 0.014) : cz - r + 0.015 * Math.abs(u - 0.5)]; } }), { ...paint, pat: 'satin' });
        this.add(grid({ nu: 4, nv: 16, bind: () => [[m.bone('drape' + S), 1]], flip: s < 0, at: (u, v) => { const [cy, cz] = m.armAt(1.45); const r = Math.max(big ? 0.1 : 0.045, m.armOut(1.45)) + 0.012; return [s * (m.armX(1.45) + (u - 0.5) * 0.09), cy + r * 0.6 - v * 0.5, cz - r + Math.sin(v * 6) * 0.01]; } }), { ...paint, pat: 'satin' });
      }
    }
  }

  private bag(): void {
    const { m, k } = this;
    const kind = this.id('gk');
    if (kind === 'none') return;
    const c = this.tint('gc');
    const paint: Paint = { a: c, b: c, pat: 'leather' };
    const box = (at: readonly [number, number, number], w: number, h: number, d: number, bind: Bind, p: Paint, turn = 0) => this.add(grid({
      nu: 24, nv: 10, round: true, bind, flip: true,
      at: (u, v) => {
        const q = (x: number, e = 0.35) => Math.sign(x) * Math.abs(x) ** e;
        const [a, b] = [u * TAU, v * Math.PI];
        const [x, z] = [q(Math.cos(a)) * q(Math.sin(b), 0.3) * w, q(Math.sin(a)) * q(Math.sin(b), 0.3) * d];
        return [at[0] + x * Math.cos(turn) + z * Math.sin(turn), at[1] + q(Math.cos(b), 0.5) * h, at[2] - x * Math.sin(turn) + z * Math.cos(turn)];
      },
    }), p, 'stow');
    const hip = m.bind;
    if (kind === 'side' || kind === 'tote') {
      const y = m.hip - 0.06;
      const x = m.out(m.hip, Math.PI / 2) + 0.045;
      const big = kind === 'tote';
      box([-x, y - (big ? 0.06 : 0), 0.02], big ? 0.13 : 0.085, big ? 0.115 : 0.06, 0.03, this.m.rigid('root'), paint, Math.PI / 2);
      this.add(grid({ nu: 2, nv: 2, bind: this.m.rigid('root'), flip: false, at: (u, v) => [-x - 0.032, y + 0.02 - v * 0.05, 0.02 + (u - 0.5) * 0.1] }), { ...paint, dark: 0.8 }, 'stow');
      const [ax, ay, bx, by] = big ? [-0.075 * k, m.neck, -m.out(m.waist, Math.PI / 2) - 0.01, m.hip + 0.02] : [0.062 * k, m.neck - 0.01, -m.out(m.waist, Math.PI / 2) - 0.005, m.hip + 0.03];
      const strap = { ...paint, dark: 0.85 };
      const line = (v: number) => [lerp(ax, bx, v), lerp(ay, by, v)] as const;
      this.strip(line, () => 0.0065, 30, strap, 0.006, 0.002, m.bind, 'stow');
      // 背後那一段
      const rear = new Relief([...this.pieces.filter((p) => p.group === 'cloth').map((p) => p.sheet), m.skin].map((s) => ({ ...s, p: s.p.map((v, i) => (i % 3 === 2 ? -v : v)) })), [0, 1, 2], [-m.shoulder - 0.12, m.crotch], [m.shoulder + 0.12, m.neck + 0.06]);
      const back = (px: number, y2: number) => { let z = rear.at(px, y2); for (let i = 1; z < -1 && i < 20; i++) z = rear.at(px * (1 - i * 0.05), y2); return z; };
      this.add(grid({ nu: 4, nv: 30, bind: m.bind, flip: true, at: (u, v) => { const [x0, y0] = line(v); const px = x0 + (u - 0.5) * 0.013; return [px, y0, -Math.max(back(px, y0), back(x0, y0) - 0.01) - 0.007]; } }), strap, 'stow');
    }
    if (kind === 'back') {
      const y = m.pit - 0.11;
      const z = m.midZ(y) - m.out(y, Math.PI) - 0.055;
      box([0, y, z], 0.125 * k, 0.17, 0.055, this.m.rigid('spine02'), { ...paint, pat: 'plain' });
      box([0, y - 0.06, z - 0.05], 0.09 * k, 0.07, 0.025, this.m.rigid('spine02'), { ...paint, pat: 'plain', dark: 0.9 });
      for (const s of [1, -1]) this.strip((v) => [s * lerp(0.066, 0.085, v) * k, lerp(m.neck - 0.012, m.pit - 0.15, v)], () => 0.014, 20, { ...paint, pat: 'plain', dark: 0.85 }, 0.006, 0.003, m.bind, 'stow');
    }
    if (kind === 'waist') {
      this.band(m.waist - 0.015, 0.02, { ...paint, pat: 'plain' }, 0.006);
      const y = m.waist - 0.04;
      box([0.03, y, m.midZ(y) + m.out(y, 0.1) + 0.02], 0.075, 0.042, 0.024, hip, { ...paint, pat: 'plain' });
    }
  }

  sew(): Sewn {
    const { m } = this;
    const [len, kind] = [this.id('tl'), this.id('bk')];
    const over = len === 'hip' || len === 'tunic' || len === 'crop';
    this.legwear();
    const boots = ['boots', 'over', 'ankle', 'plate', 'hightop'].includes(this.id('fk'));
    const covered = !this.cutOf(kind) && !['shorts', 'bermuda', 'culotte', 'slim'].includes(kind);
    const footwear = () => {
      const high = boots && !covered;
      const top = { boots: m.knee - 0.05, over: m.knee + 0.12, ankle: m.ankle + 0.075, plate: m.knee - 0.02, hightop: m.ankle + 0.05 }[this.id('fk')] ?? 0;
      const paint: Paint = { a: this.tint('fc'), b: this.tint('fc'), pat: this.id('fk') === 'plate' ? 'metal' : this.id('fk') === 'hightop' ? 'plain' : 'leather' };
      if (boots) {
        const t = high ? top : Math.min(top, m.ankle + 0.06);
        const s = m.shell({ gap: 0.006, hull: 0, slope: () => -3, soft: 0, leg: covered ? undefined : (y) => (0.042 + 0.014 * ss(m.ankle + 0.04, m.knee - 0.12, y)) * this.k ** 0.7 }, (_, y) => Math.min(t + 0.03 - y, y - m.ankle + 0.07));
        const f: Field = (_, y) => Math.min(t - y, y - m.ankle + 0.045);
        this.finish(s, f, paint, { trim: 0.008, trimPaint: { ...paint, dark: 0.75 } });
        m.wear(9, 9, 0, m.ankle - 0.045);
        this.hides.push((_, y) => t - y);
      }
      const toe = coveredFrom(this.id('fk'), this.foot);
      this.hides.push((_, y, z) => Math.min(m.ankle - 0.02 - y, z - toe));
      for (const q of shoes(m, this.foot, this.id('fk'), paint)) this.add(q.sheet, q.paint);
    };
    if (kind !== 'slim') footwear();
    if (!over) this.top();
    this.bottom();
    if (kind === 'slim') footwear();
    if (over) this.top();
    this.waistwear();
    this.neckwearUnder();
    this.outer();
    if (!this.underCoat()) this.neckwear();
    this.bag();
    const c = this.crown;
    for (const q of hats(m, c, this.id('hk'), this.tint('hc'), this.id('hk') === 'hood' ? this.paint('oc', 'op', 'ox') : null)) this.add(q.sheet, q.paint, q.group);
    for (const q of glasses(m, c, this.id('ek'))) this.add(q.sheet, q.paint, 'head');
    if (this.id('xk') === 'bow') this.bow([0, m.waist + 0.02, m.midZ(m.waist) - m.out(m.waist, Math.PI) - 0.014], 0.13, { a: this.tint('xc'), b: this.tint('xc'), pat: 'satin' }, m.bind, -1, 1.5, 'stow');
    else for (const q of backs(m, this.id('xk'), this.tint('xc'))) this.add(q.sheet, q.paint, 'stow');
    return { pieces: this.pieces.filter((p) => count(p.sheet) > 2), hides: [...this.hides, ...this.covers], collar: this.collar };
  }
  /** 領帶、領結在外套裡面：先做 */
  private underCoat(): boolean { return this.id('ok') !== 'none' && ['tie', 'ribbon', 'choker', 'kerchief'].includes(this.id('nk')); }
  private neckwearUnder(): void { if (this.underCoat()) this.neckwear(); }
}
