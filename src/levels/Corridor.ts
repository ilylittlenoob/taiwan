import { clamp, lerp, smoothstep } from '../core/math';
import { type RoadPath } from './RoadPath';
import type { EdgePlan, Side } from './roadside';
import type { TerrainField } from './TerrainField';
import { roofTop, TUNNEL } from './tunnelShape';
import type { LevelFixes } from './types';

/** 路緣坡面最遠到離中心線幾公尺 */
export const VERGE_MAX = 26;
/** 路面底下的地形比路面低多少（切削深度） */
export const CUT_BELOW = 0.3;
/** 挖方邊坡 1:1（45 度），填方邊坡 1:1.5 */
const CUT_SLOPE = 1;
const FILL_SLOPE = 1 / 1.5;
/** 邊坡最多做到離路肩幾公尺，之後漸漸回到原本地形 */
const SLOPE_FADE: [number, number] = [16, 30];
const SEARCH = 46;
const BIN = 16;

/** 路緣坡面斷面的相對位置（0 為路面外緣，1 為坡面最外側） */
const COLUMNS = [0, 0.024, 0.06, 0.11, 0.18, 0.27, 0.37, 0.48, 0.6, 0.73, 0.86, 1];

/**
 * 道路廊帶的整地（cut & fill）：路面下方切到路面 −0.3 m，路肩外山側做 45 度挖方邊坡、
 * 谷側做填方邊坡，再平順接回原本地形。路緣坡面、地形網格、路邊設施、鏡頭碰撞都讀這裡的高度，
 * 畫面與物理才會一致。純計算，可在 Node 執行。
 */
export class Corridor {
  /** 每個取樣點兩側坡面的寬度（離中心線）；open 為 false 代表被隔壁路段或彎心擋住 */
  readonly reach: Record<Side, Float32Array>;
  readonly open: Record<Side, Uint8Array>;
  private readonly bins = new Map<number, number[]>();
  private readonly ds: number;
  /** 掃描修正：加深切削的里程範圍 */
  private readonly cuts: [number, number][];
  private readonly above: number;

  constructor(
    readonly road: RoadPath,
    readonly field: TerrainField,
    readonly edges: Record<Side, EdgePlan>,
    fixes?: LevelFixes,
  ) {
    this.above = roofTop(road.w) + TUNNEL.cover;
    this.cuts = (fixes?.cuts ?? []).map((c) => [c.s - c.length / 2 - 10, c.s + c.length / 2 + 10]);
    this.ds = road.length / road.segments;
    road.samples.forEach((p, i) => {
      const key = binKey(Math.floor(p.x / BIN), Math.floor(p.z / BIN));
      const list = this.bins.get(key);
      if (list) list.push(i);
      else this.bins.set(key, [i]);
    });
    const n = road.samples.length;
    this.reach = { [-1]: new Float32Array(n), 1: new Float32Array(n) } as Record<Side, Float32Array>;
    this.open = { [-1]: new Uint8Array(n), 1: new Uint8Array(n) } as Record<Side, Uint8Array>;
    for (const side of [-1, 1] as Side[]) for (let i = 0; i < n; i++) this.plan(side, i);
    field.sites?.settle((x, z) => this.height(x, z));
  }

  private cut(s: number): boolean {
    return this.cuts.some(([a, b]) => s >= a && s <= b);
  }

  /** 坡面寬度：不超過彎心、不跨到隔壁路段（取兩段路中間） */
  private plan(side: Side, i: number): void {
    const p = this.road.at(i);
    let reach = VERGE_MAX;
    // 彎道內側：斷面線會在彎心交會，坡面不能超過彎心
    let k = 0;
    for (let j = -3; j <= 3; j++) k = Math.max(k, this.road.at(i + j).k * side);
    if (k > 0) reach = Math.min(reach, 0.92 / k);
    // 沿法線方向找隔壁路段（髮夾彎的另一段）
    const nx = p.rx * side;
    const nz = p.rz * side;
    for (const j of this.around(p.x + nx * 20, p.z + nz * 20, 40)) {
      if (this.sameLeg(i, j)) continue;
      const q = this.road.samples[j];
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const out = dx * nx + dz * nz;
      const along = Math.abs(dx * p.fx + dz * p.fz);
      if (out <= 0 || along > out * 0.7 + this.road.w.edge) continue;
      reach = Math.min(reach, out / 2);
    }
    reach = Math.max(this.road.w.edge + 0.6, reach);
    this.reach[side][i] = reach;
    this.open[side][i] = reach >= VERGE_MAX - 0.01 ? 1 : 0;
  }

  /** 同一段路：沿路距離比直線距離長不到哪去 */
  private sameLeg(i: number, j: number): boolean {
    const di = Math.abs(i - j) * this.ds;
    if (di < 30) return true;
    const a = this.road.samples[i];
    const b = this.road.samples[j];
    return Math.hypot(a.x - b.x, a.z - b.z) > di * 0.85;
  }

  private around(x: number, z: number, r: number): number[] {
    const out: number[] = [];
    const k = Math.ceil(r / BIN);
    const [ci, cj] = [Math.floor(x / BIN), Math.floor(z / BIN)];
    for (let dj = -k; dj <= k; dj++) for (let di = -k; di <= k; di++) for (const i of this.bins.get(binKey(ci + di, cj + dj)) ?? []) out.push(i);
    return out;
  }

  /** 路緣頂端（駁坎頂或路肩）的高度 */
  edgeTop(side: Side, i: number): number {
    if (this.field.tunnel[i]) return this.cover(i);
    const wall = this.edges[side].kinds[i] === 'wall' ? this.edges[side].wall[i] : 0;
    return this.road.point(i, side * this.road.w.edge)[1] + wall - 0.03;
  }

  /** 隧道上方覆土頂面的高度（拱頂加覆土） */
  cover(i: number): number {
    const p = this.road.at(i);
    // 山比較高時跟著山，至少蓋過拱頂
    return Math.max(p.y + this.above, this.field.sample(p.x, p.z).height);
  }

  /** 離中心線 off（帶正負號）處，只考慮這一段路時的整地高度 */
  private legHeight(i: number, t: number, off: number, natural: number): number {
    const a = this.road.at(i);
    const b = this.road.at(i + 1);
    const side: Side = off > 0 ? 1 : -1;
    const dist = Math.abs(off);
    // 高架橋：底下是原本的地形，只有比橋面高的地方才切掉
    if (this.field.deck[i] || this.field.deck[Math.min(i + 1, this.field.deck.length - 1)]) {
      const surface = lerp(a.y, b.y, t) + lerp(a.bank, b.bank, t) * clamp(off, -this.road.w.edge, this.road.w.edge) - CUT_BELOW;
      if (natural < surface) return natural;
    }
    // 隧道：上方與兩側是蓋住隧道的山，離開洞身後以 1:1 降回原地形
    if (this.field.tunnel[i]) return Math.max(natural, lerp(a.y, b.y, t) + this.above - Math.max(0, dist - this.road.w.edge - 2));
    if (dist <= this.road.w.edge) return lerp(a.y, b.y, t) + lerp(a.bank, b.bank, t) * off - CUT_BELOW;
    const top = lerp(this.edgeTop(side, i), this.edgeTop(side, Math.min(i + 1, this.road.samples.length - 1)), t);
    const wall = this.edges[side].kinds[i] === 'wall';
    const shoulder = wall ? this.road.w.rail + 0.6 : this.road.w.edge + 0.9;
    const d = Math.max(0, dist - shoulder);
    let target = natural >= top ? smin(natural, top + d * CUT_SLOPE, 1.2) : smax(natural, top - d * FILL_SLOPE, 1.2);
    // 掃描修正的路段：路肩外 4 m 內不高過路緣
    if (this.cut(a.s) && d < 4) target = Math.min(target, top);
    // 邊坡做到一定距離後回到原本地形
    const k = smoothstep(SLOPE_FADE[0], SLOPE_FADE[1], d);
    return lerp(dist < shoulder ? top : target, natural, k);
  }

  /**
   * 整地後的地表高度。路面範圍內是路面 −0.3 m；靠近幾段路時依距離加權，
   * 髮夾彎兩段路之間才會連續。
   */
  height(x: number, z: number): number {
    const natural = this.field.sample(x, z).height;
    let sum = 0;
    let weight = 0;
    for (const leg of this.legs(x, z)) {
      // 道路盡頭以外：用到端點的直線距離，坡面繞過端點
      const off = Math.sign(leg.off || 1) * leg.dist;
      if (leg.dist <= this.road.w.edge + 0.3) return this.legHeight(leg.i, leg.t, off, natural);
      const w = 1 / (leg.dist - this.road.w.edge) ** 3;
      sum += w * this.legHeight(leg.i, leg.t, off, natural);
      weight += w;
    }
    const h = weight ? sum / weight : natural;
    return this.field.sites ? this.field.sites.level(x, z, h) : h;
  }

  /** 附近每一段路上最近的位置 */
  legs(x: number, z: number): Leg[] {
    const found = this.around(x, z, SEARCH).sort((a, b) => a - b);
    const out: Leg[] = [];
    let best: { i: number; d2: number } | null = null;
    const flush = () => {
      if (!best) return;
      const r = this.project(best.i, x, z);
      if (Math.abs(r.off) < SEARCH) out.push(r);
      best = null;
    };
    let last = -99;
    for (const j of found) {
      if (j - last > 4) flush();
      last = j;
      const p = this.road.samples[j];
      const d2 = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (!best || d2 < best.d2) best = { i: j, d2 };
    }
    flush();
    return out;
  }

  /** 投影到取樣點 i 前後的線段上 */
  private project(i: number, x: number, z: number): Leg {
    const n = this.road.samples.length;
    const p = this.road.samples[i];
    let along = (x - p.x) * p.fx + (z - p.z) * p.fz;
    let k = i;
    if (along < 0 && (i > 0 || this.road.closed)) {
      k = this.road.wrap(i - 1);
      along += this.ds;
    }
    if (!this.road.closed && k >= n - 1) k = n - 2;
    const a = this.road.samples[k];
    const b = this.road.at(k + 1);
    const t = clamp(along / this.ds, 0, 1);
    const cx = lerp(a.x, b.x, t);
    const cz = lerp(a.z, b.z, t);
    const rx = lerp(a.rx, b.rx, t);
    const rz = lerp(a.rz, b.rz, t);
    const off = ((x - cx) * rx + (z - cz) * rz) / Math.hypot(rx, rz);
    // 有端點的路：超出起點或終點的距離
    const beyond = this.road.closed ? 0 : k === 0 && along < 0 ? -along : k === n - 2 && along > this.ds ? along - this.ds : 0;
    return { i: k, t, off, dist: Math.hypot(off, beyond), beyond };
  }

  /** 路緣坡面的斷面（由內而外），頂點高度就是 height()。最外側離中心線 reach 公尺。 */
  section(side: Side, i: number): [number, number, number][] {
    const reach = this.reach[side][i];
    const first = this.road.point(i, side * (this.road.w.edge - 0.02));
    first[1] = this.edgeTop(side, i);
    // 高架橋：沒有路緣坡面，整條斷面收在橋邊
    if (this.field.deck[i]) return COLUMNS.map(() => [...first] as [number, number, number]);
    const inner = this.inner(i);
    if (inner < this.road.w.edge) {
      // 隧道中段：坡面從中心線開始，兩側在拱頂上方接起來
      const p = this.road.point(i, 0);
      first[0] = p[0];
      first[2] = p[2];
    }
    return COLUMNS.map((c, k) => {
      if (k === 0) return first;
      const off = inner + (reach - inner) * c;
      const [x, , z] = this.road.point(i, side * off);
      return [x, this.height(x, z), z];
    });
  }

  /** 畫面上路緣坡面在取樣點 i、離中心線 off 公尺處的高度（斷面頂點之間線性內插，和網格一致） */
  vergeHeight(side: Side, i: number, off: number): number {
    const pts = this.section(side, i);
    const reach = this.reach[side][i];
    const e = this.inner(i);
    const at = (k: number) => (k === 0 ? e - 0.02 : e + (reach - e) * COLUMNS[k]);
    if (off <= at(0)) return pts[0][1];
    for (let k = 1; k < pts.length; k++)
      if (off <= at(k)) return lerp(pts[k - 1][1], pts[k][1], (off - at(k - 1)) / (at(k) - at(k - 1)));
    return pts[pts.length - 1][1];
  }

  /** 斷面從哪裡開始：一般是路面外緣；隧道中段（洞口那一排以外）從中心線開始 */
  private inner(i: number): number {
    const t = this.field.tunnel;
    return t[i] && t[i - 1] && t[i + 1] ? 0 : this.road.w.edge;
  }

  /** 斷面上離中心線 off 公尺的位置（GrassBlades 用） */
  at(side: Side, i: number, off: number): [number, number, number] {
    const o = Math.min(off, this.reach[side][i]);
    const [x, , z] = this.road.point(i, side * o);
    return [x, this.height(x, z), z];
  }

  /**
   * 地形網格的高度：坡面底下壓低，不會從坡面或路面穿出；
   * 坡面外緣（沒被隔壁路段擋住的地方）漸漸升回整地高度，和坡面接上。
   */
  meshHeight(x: number, z: number): number {
    const final = this.height(x, z);
    let lowered = Infinity;
    let blend = 1;
    for (const leg of this.legs(x, z)) {
      // 道路盡頭以外沒有坡面蓋著，不壓低
      if (leg.beyond > 0.5) continue;
      const side: Side = leg.off > 0 ? 1 : -1;
      const reach = this.reach[side][leg.i];
      // 高架橋底下的地形不壓低
      if (this.field.deck[leg.i] && final < Math.min(this.road.at(leg.i).y, this.road.at(leg.i + 1).y) - 2) continue;
      const hard = this.cut(this.road.at(leg.i).s) ? this.road.w.edge + 11 : this.road.w.edge + 5;
      if (leg.dist >= Math.max(reach, hard)) continue;
      const road = Math.min(this.road.at(leg.i).y, this.road.at(leg.i + 1).y);
      lowered = Math.min(lowered, Math.min(final, road, this.edgeTop(side, leg.i)) - 1.6);
      // 一格網格寬度內一定壓低：碰到路面的三角形，三個頂點都在路面底下
      blend = Math.min(blend, leg.dist < hard ? 0 : this.open[side][leg.i] ? smoothstep(reach - 5, reach, leg.dist) : 0);
    }
    return lowered === Infinity ? final : lerp(lowered, final, blend);
  }
}

const binKey = (i: number, j: number) => (i + 32768) * 65536 + (j + 32768);

/** 離中心線這個距離內的地形網格頂點一律壓到路面底下（路寬 + 一格網格的對角線） */


interface Leg {
  i: number;
  t: number;
  off: number;
  dist: number;
  beyond: number;
}

/** 平滑的最小值與最大值，邊坡腳和原地形之間不會有折角 */
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
}
function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}
