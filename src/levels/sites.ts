import { ShapeUtils, Vector2 } from 'three';
import { clamp, lerp, rng, smoothstep } from '../core/math';
import type { RoadPath, RoadQuery } from './RoadPath';
import type { Box } from './RoadCollision';
import data from './sites.json';

/**
 * 台14甲沿線景點的平面配置：停車場（可以開進去）、觀景平台、階梯、欄杆、公廁、告示牌。
 * 位置在 sites.json（tools/build-sites.mjs 由 OSM 與 DTM 產生），每個關卡都由同一份資料算，
 * 台14甲全程與下一段重疊的地方才會一樣。純計算：地形、碰撞、畫面（SiteModels.ts）、掃描共用。
 */

type Pt = [number, number];
interface PadData {
  id: string;
  /** parking 停車場、platform 觀景平台、yard 鋪面空地、deck 木棧平台 */
  kind: 'parking' | 'platform' | 'yard' | 'deck';
  from: string;
  poly: Pt[];
  /** 高度：center 與二次曲面係數（海拔） */
  center?: Pt;
  h?: number[];
  /** 跟著路面的高度 */
  along?: boolean;
  /** 跟著另一塊的高度，再加 lift */
  follow?: string;
  lift?: number;
  /** 架高的平台：底下的地形不墊高，四周是擋土牆 */
  raised?: boolean;
  /** 旁邊的坡比鋪面高：和架高的平台一樣先把邊緣挖低，土才不會蓋到鋪面 */
  cut?: boolean;
  /** 鋪面的顏色：brick 紅色壓花、plank 木紋混凝土；沒填照種類 */
  tone?: Tone;
  entries?: { at: Pt; to: Pt; width: number; foot?: boolean }[];
  aisle?: Pt[];
}
/** 鋪面的顏色 */
export type Tone = 'brick' | 'plank';
/** model：只有模型的擺設（Lodges.ts），碰撞另外用 hidden 的方塊 */
export type SpotKind = 'model' |  'mount' | 'camera' | 'board' | 'cabinet' | 'bench' | 'bikes' | 'gate';
interface SiteData {
  id: string;
  name: string;
  at: Pt;
  elevation: number;
  pads: PadData[];
  stairs?: { id: string; line: Pt[]; width: number; pad: string; /** 從另一塊鋪面走上來（沒填就是路邊） */ base?: string; /** 斜坡，不是階梯 */ ramp?: boolean; /** 兩側是石砌矮牆 */ wall?: boolean }[];
  rails?: { id: string; pad: string; line: Pt[]; gap?: { at: Pt; width: number }; wood?: boolean; /** 直立鐵條的欄杆 */ bars?: boolean; /** 只有石砌矮牆，上面沒有鐵管 */ bare?: boolean }[];
  /** origin：民宿模型的原點（輪廓中心不一定是原點） */
  blocks?: { id: string; kind: string; name: string; /** 只有碰撞，不畫 */ hidden?: boolean; poly: Pt[]; pad?: string; height: number; origin?: Pt }[];
  /** 指定位置的停車格（民宿門口）：face 是車頭的方向 */
  bays?: { at: Pt; face: Pt; pad: string; taken: boolean }[];
  /** 草地：不長樹、可以走上去、有羊 */
  meadows?: { id: string; name: string; poly: Pt[]; sheep: number }[];
  paths?: { line: Pt[]; width: number }[];
  signals?: { at: Pt }[];
  spots?: { id: string; kind: string; at: Pt; pad?: string; face: Pt; name: string }[];
}

export type Vec = [number, number, number];
/** 人行或行車的開口：那裡的護欄拿掉 */
interface Entry {
  /** 路緣上的點、往裡面的方向、寬度 */
  x: number;
  z: number;
  dx: number;
  dz: number;
  width: number;
  /** 從路緣到輪廓裡面 3 m */
  reach: number;
  foot: boolean;
  side: 1 | -1;
  index: number;
}
export interface Pad {
  site: string;
  id: string;
  kind: PadData['kind'];
  raised: boolean;
  cut: boolean;
  tone?: Tone;
  /** 區域座標的輪廓（逆時針或順時針都可以） */
  poly: Pt[];
  box: [number, number, number, number];
  entries: Entry[];
  aisle: Pt[];
  y: (x: number, z: number) => number;
}
export interface Stair {
  /** 由下往上的中心線與各點高度 */
  line: Vec[];
  width: number;
  ramp: boolean;
  /** 起點在路邊（護欄要留開口） */
  roadside: boolean;
  /** 每一階：中心、朝上坡的方向、深度、踏面高度 */
  steps: { x: number; z: number; yaw: number; depth: number; y: number }[];
}
/** 一段直的東西：欄杆、矮牆 */
export interface Run {
  a: Vec;
  b: Vec;
}
export interface Bay {
  x: number;
  z: number;
  yaw: number;
  /** 停著別人的車 */
  taken: boolean;
}
export interface Spot {
  id: string;
  kind: SpotKind;
  name: string;
  at: Vec;
  yaw: number;
}
export interface Block {
  id: string;
  name: string;
  at: Vec;
  yaw: number;
  size: Vec;
  /** 地基要往下做多深 */
  foot: number;
  hidden?: boolean;
  /** 民宿：模型的位置（y 是門口的地面），外觀在 Lodges.ts */
  lodge?: Vec;
}
export interface Meadow {
  id: string;
  name: string;
  poly: Pt[];
  box: [number, number, number, number];
  sheep: number;
}
/** 草地上的步道：每公尺一點；陡的一段做成階梯 */
export interface Path {
  line: Vec[];
  width: number;
  /** 從第 i 點到下一點是不是階梯 */
  steep: boolean[];
  /** 橫向傾斜（往 edges 的左側每公尺升高多少）：順著坡面，不會一側懸空 */
  tilt: number[];
}
export interface Site {
  id: string;
  name: string;
  elevation: number;
  /** 最近的道路取樣點 */
  index: number;
  pads: Pad[];
  stairs: Stair[];
  /** stone：亂石矮牆加欄杆（整修後的觀景平台） */
  rails: { runs: Run[]; wood: boolean; stone?: boolean; bare?: boolean; bars?: boolean; /** 牧場的柵欄 */ hedge?: boolean }[];
  blocks: Block[];
  spots: Spot[];
  bays: Bay[];
  meadows: Meadow[];
  paths: Path[];
}

const BAY = { width: 2.5, length: 5 };
/** 鋪面比底下的整地高多少：地形網格是內插的，要留一點餘裕才不會穿出來 */
const ABOVE = 0.3;

export const inside = (poly: Pt[], x: number, z: number): boolean => {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, b] = [poly[i], poly[j]];
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
};
const toSegment = (x: number, z: number, a: Pt, b: Pt): number => {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  return Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z);
};
const rim = (poly: Pt[], x: number, z: number) => poly.reduce((d, p, i) => Math.min(d, toSegment(x, z, p, poly[(i + 1) % poly.length])), Infinity);

/** 哪些景點在這條路旁邊（路的頭尾以外的不算） */
export function sitesOn(road: RoadPath, origin: [number, number]): { id: string; name: string; s: number }[] {
  return (data.sites as unknown as SiteData[]).flatMap((d) => {
    const q = road.nearest(d.at[0] - origin[0], origin[1] - d.at[1]);
    const on = Math.abs(q.offset) < 90 && q.index > 10 && q.index < road.samples.length - 10;
    return on ? [{ id: d.id, name: d.name, s: q.sample.s }] : [];
  });
}

/** 隘口管制紅綠燈停止線的里程，由小到大；路只到武嶺的關卡沒有另一頭，就沒有燈 */
export function gatesOn(road: RoadPath, origin: [number, number]): [number, number] | undefined {
  for (const d of data.sites as unknown as SiteData[]) {
    if (!d.signals) continue;
    const at = d.signals.map((g) => road.nearest(d.at[0] + g.at[0] - origin[0], origin[1] - d.at[1] - g.at[1])).sort((a, b) => a.index - b.index);
    if (at.every((q) => Math.abs(q.offset) < 12 && q.index > 10 && q.index < road.samples.length - 10)) return [at[0].sample.s, at[1].sample.s];
  }
  return undefined;
}

/** 管制點的傘棚：柱子立在馬路正中間，車流要往外讓一點 */
export function islandOn(road: RoadPath, origin: [number, number]): number | undefined {
  for (const d of data.sites as unknown as SiteData[]) {
    const g = d.spots?.find((s) => s.kind === 'gate');
    if (!g) continue;
    const q = road.nearest(d.at[0] + g.at[0] - origin[0], origin[1] - d.at[1] - g.at[1]);
    if (Math.abs(q.offset) < 2 && q.index > 10 && q.index < road.samples.length - 10) return q.sample.s;
  }
  return undefined;
}

export class Sites {
  readonly list: Site[];
  private readonly centers: number[];

  constructor(private readonly road: RoadPath, ids: string[], origin: [number, number], base: number) {
    const all = (data.sites as unknown as SiteData[]).filter((d) => ids.includes(d.id));
    this.centers = all.map((d) => road.nearest(d.at[0] - origin[0], origin[1] - d.at[1]).index);
    this.list = all.map((d) => {
      const local = ([x, y]: Pt): Pt => [d.at[0] + x - origin[0], origin[1] - d.at[1] - y];
      const center = road.nearest(...local([0, 0]));
      const pads: Pad[] = [];
      for (const p of d.pads) {
        const near = p.poly.map((v) => this.find(...local(v)));
        // 路的盡頭以外（上一版的關卡只到武嶺）
        if (near.every((q) => q.index < 3 || q.index > road.samples.length - 4)) continue;
        const c = p.center && local(p.center);
        const other = p.follow ? pads.find((o) => o.id === p.follow) : null;
        const plain = (x: number, z: number): number => {
          if (other) return other.y(x, z) + (p.lift ?? 0);
          if (p.along) return this.beside(x, z);
          const [u, v] = [(x - c![0]) / 10, (c![1] - z) / 10];
          const h = p.h!;
          return h[0] + h[1] * u + h[2] * v + h[3] * u * u + h[4] * u * v + h[5] * v * v - base;
        };
        // 路比鋪面高的地方，要留出邊坡的寬度（出入口那一段是接平的，不用留）
        const gates = (p.entries ?? []).map((e) => local(e.at));
        const poly = this.clear(p.poly.map(local), p.raised ? 0 : 0.2, (x, z) => {
          if (p.raised || p.along || other) return 0;
          const near = Math.min(...gates.map((g) => Math.hypot(g[0] - x, g[1] - z)));
          return clamp((this.beside(x, z) - plain(x, z) - 0.2) * 1.5, 0, 5) * smoothstep(5, 14, near);
        });
        const xs = poly.map((v) => v[0]);
        const zs = poly.map((v) => v[1]);
        const entries = (p.entries ?? []).map((e) => this.entry(local(e.at), local(e.to), e.width, !!e.foot, poly));
        /** 出入口附近接到路面的高度 */
        const y = (x: number, z: number): number => {
          let v = plain(x, z);
          for (const e of entries) {
            const t = (x - e.x) * e.dx + (z - e.z) * e.dz;
            const l = Math.abs(-(x - e.x) * e.dz + (z - e.z) * e.dx);
            const far = Math.hypot(Math.max(0, t - 1), Math.max(0, l - e.width / 2 - 1));
            if (far < 15) v = lerp(this.beside(x, z), v, smoothstep(0, 15, far));
          }
          return v;
        };
        pads.push({ site: d.id, id: p.id, kind: p.kind, raised: !!p.raised, cut: !!(p.cut || p.raised), tone: p.tone, poly, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)], entries, aisle: (p.aisle ?? []).map(local), y });
      }
      const pad = (id?: string) => pads.find((p) => p.id === id);
      const stairs = (d.stairs ?? []).flatMap((s) => (pad(s.pad) ? [this.stair(s.line.map(local), s.width, pad(s.pad)!, pad(s.base), !!s.ramp)] : []));
      const rails = (d.rails ?? []).flatMap((r) => {
        const on = pad(r.pad);
        return on ? [{ wood: !!r.wood, stone: on.kind === 'platform', bare: r.bare, bars: r.bars, runs: fence(r.line.map(local), on, r.gap && { at: local(r.gap.at), width: r.gap.width }) }] : [];
      });
      // 階梯兩側的欄杆
      stairs.forEach((s, k) => rails.push({ wood: false, stone: !!d.stairs![k]?.wall, bare: !!d.stairs![k]?.wall, bars: s.ramp, runs: [-1, 1].flatMap((k) => s.line.slice(1).map((b, i) => ({ a: beside(s, i, k), b: beside(s, i + 1, k, b) }))) }));
      const blocks = (d.blocks ?? []).map((b): Block => {
        const [p, q, r] = b.poly.map(local);
        const mid: Pt = [(p[0] + r[0]) / 2, (p[1] + r[1]) / 2];
        const on = pad(b.pad);
        const ground = on ? on.y(...mid) : NaN;
        const yaw = Math.atan2(q[0] - p[0], q[1] - p[1]);
        const o = b.origin && local(b.origin);
        return { id: b.id, name: b.name, hidden: b.hidden, lodge: o && [o[0], ground, o[1]], at: [mid[0], ground, mid[1]], yaw, size: [Math.hypot(r[0] - q[0], r[1] - q[1]), b.height, Math.hypot(q[0] - p[0], q[1] - p[1])], foot: 1 };
      });
      const spots = (d.spots ?? []).flatMap((s): Spot[] => {
        const [x, z] = local(s.at);
        const f = local(s.face);
        if (s.kind === 'gate') {
          // 立在馬路中心線上，對齊路的方向
          const q = road.nearest(x, z).sample;
          return [{ id: s.id, kind: 'gate', name: s.name, at: [q.x, q.y, q.z], yaw: Math.atan2(f[0] - x, f[1] - z) }];
        }
        if (!s.pad && s.kind === 'model') return Math.abs(this.find(x, z).offset) < 60 ? [{ id: s.id, kind: 'model', name: s.name, at: [x, NaN, z], yaw: Math.atan2(f[0] - x, f[1] - z) }] : [];
        const on = pad(s.pad);
        if (!on) return [];
        return [{ id: s.id, kind: s.kind as SpotKind, name: s.name, at: [x, out(on, x, z) < 1.5 ? on.y(x, z) : NaN, z], yaw: Math.atan2(f[0] - x, f[1] - z) }];
      });
      const fixed = (d.bays ?? []).flatMap((b): Bay[] => {
        const [[x, z], f] = [local(b.at), local(b.face)];
        return pad(b.pad) ? [{ x, z, yaw: Math.atan2(f[0] - x, f[1] - z), taken: b.taken }] : [];
      });
      const meadows = (d.meadows ?? []).map((m): Meadow => {
        const poly = m.poly.map(local);
        const [xs, zs] = [poly.map((v) => v[0]), poly.map((v) => v[1])];
        return { id: m.id, name: m.name, poly, sheep: m.sheep, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] };
      });
      const paths = (d.paths ?? []).map((p): Path => ({ line: even(p.line.map(local)), width: p.width, steep: [], tilt: [] }));
      return { id: d.id, name: d.name, elevation: d.elevation, index: center.index, pads, stairs, rails, blocks, spots, meadows, paths, bays: fixed.concat(pads.flatMap((p) => (p.kind === 'parking' ? planBays(p, blocks, spots, d.id === 'wuling' ? 0.8 : 0.55) : []))) };
    });
  }

  /** 沒有放在鋪面上的東西（公廁、獨立的告示牌）要等整地算好才知道高度 */
  settle(ground: (x: number, z: number) => number): void {
    for (const s of this.list) {
      for (const b of s.blocks) {
        const set = !Number.isNaN(b.at[1]);
        if (set && !b.lodge) continue;
        const [c, n] = [Math.cos(b.yaw), Math.sin(b.yaw)];
        const h = [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]].map(([u, v]) => ground(b.at[0] + (u * b.size[0] * c + v * b.size[2] * n) / 2, b.at[2] + (-u * b.size[0] * n + v * b.size[2] * c) / 2));
        // 民宿的高度照鋪面；架在坡上的底下是柱子
        if (!set) b.at[1] = Math.max(...h) + 0.1;
        b.foot = b.at[1] - Math.min(...h) + 0.6;
      }
      for (const p of s.spots) if (Number.isNaN(p.at[1])) p.at[1] = ground(p.at[0], p.at[2]);
      for (const p of s.paths) this.pave(p, ground);
      for (const m of s.meadows) s.rails.push({ wood: true, hedge: true, runs: this.hedge(s, m, ground) });
    }
  }

  /** 步道的高度：比兩側的地面都高一點，再磨平；陡的地方做成階梯 */
  private pave(p: Path, ground: (x: number, z: number) => number): void {
    const n = p.line.length;
    const high = p.line.map(([x, , z], i) => {
      const [a, b] = [p.line[Math.max(0, i - 1)], p.line[Math.min(n - 1, i + 1)]];
      const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
      const [ox, oz] = [((b[2] - a[2]) / l) * (p.width / 2), (-(b[0] - a[0]) / l) * (p.width / 2)];
      const [mid, left, right] = [ground(x, z), ground(x + ox, z + oz), ground(x - ox, z - oz)];
      const t = clamp((left - right) / p.width, -0.3, 0.3);
      p.tilt.push(t);
      return Math.max(mid, left - (t * p.width) / 2, right + (t * p.width) / 2) + 0.1;
    });
    // 沿路磨平傾斜，鋪面才不會扭來扭去
    const raw = [...p.tilt];
    raw.forEach((_, i) => {
      const k = raw.slice(Math.max(0, i - 2), i + 3);
      p.tilt[i] = k.reduce((a, b) => a + b, 0) / k.length;
    });
    // 接到停車場的鋪面時和它同高
    const on = p.line.map(([x, , z]) => this.at(x, z, 0.4));
    p.line.forEach((v, i) => {
      const k = high.slice(Math.max(0, i - 2), i + 3);
      const near = on[i];
      if (near) p.tilt[i] = 0;
      v[1] = near && !near.pad.raised ? near.y + 0.03 : Math.max(high[i], k.reduce((a, b) => a + b, 0) / k.length);
    });
    p.steep = p.line.slice(1).map((b, i) => Math.abs(b[1] - p.line[i][1]) / Math.hypot(b[0] - p.line[i][0], b[2] - p.line[i][2]) > 0.2);
  }

  /** 牧場的木柵欄：沿著草地的邊緣，讓開路面、步道與停車場 */
  private hedge(s: Site, m: Meadow, ground: (x: number, z: number) => number): Run[] {
    const runs: Run[] = [];
    const line = even(this.clear([...m.poly], 1.8).concat([m.poly[0]]), 2.4);
    const open = (x: number, z: number) => Math.abs(this.find(x, z).offset) < this.road.w.edge + 1.2 || !!this.at(x, z, 1) || s.paths.some((p) => p.line.some((v) => Math.hypot(v[0] - x, v[2] - z) < p.width / 2 + 0.7));
    const ok = line.map(([x, , z]) => !open(x, z));
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      if (!ok[i - 1] || !ok[i] || open((a[0] + b[0]) / 2, (a[2] + b[2]) / 2)) continue;
      runs.push({ a: [a[0], ground(a[0], a[2]), a[2]], b: [b[0], ground(b[0], b[2]), b[2]] });
    }
    return runs;
  }

  /** 是不是在草地上 */
  meadow(x: number, z: number): boolean {
    return this.list.some((s) => s.meadows.some((m) => x > m.box[0] && x < m.box[2] && z > m.box[1] && z < m.box[3] && inside(m.poly, x, z)));
  }

  /** 牧場裡面或旁邊 15 m 內 */
  ranch(x: number, z: number): boolean {
    return this.meadow(x, z) || this.list.some((s) => s.meadows.some((m) => x > m.box[0] - 15 && x < m.box[2] + 15 && z > m.box[1] - 15 && z < m.box[3] + 15 && rim(m.poly, x, z) < 15));
  }

  /** 這塊地形要不要細一點：人走得到的草地 */
  detailed(x0: number, z0: number, size: number): boolean {
    return this.list.some((s) => s.meadows.some((m) => x0 < m.box[2] && x0 + size > m.box[0] && z0 < m.box[3] && z0 + size > m.box[1]));
  }

  /** 步道的碰撞面 */
  private trail(p: Path): Surface {
    const g = new Surface();
    for (let i = 1; i < p.line.length; i++) {
      const q = edges(p, i);
      g.quad(q[0], q[1], q[2], q[3]);
    }
    return g;
  }

  /** 草地的碰撞面：4 m 一格，只到輪廓為止（外面 2 m，柵欄外不會踩空） */
  private *lawn(m: Meadow, ground: (x: number, z: number) => number): Generator<Surface> {
    const C = 4;
    // 一塊 48 m，分開算才不會卡住
    const B = 12;
    const [x0, z0] = [Math.floor(m.box[0] / C) - 1, Math.floor(m.box[1] / C) - 1];
    const [x1, z1] = [Math.ceil(m.box[2] / C) + 1, Math.ceil(m.box[3] / C) + 1];
    const seen = new Map<number, number>();
    const h = (i: number, j: number) => {
      const key = (i - x0) * 4096 + j - z0;
      let y = seen.get(key);
      if (y === undefined) seen.set(key, (y = ground(i * C, j * C)));
      return y;
    };
    for (let bi = x0; bi < x1; bi += B)
      for (let bj = z0; bj < z1; bj += B) {
        const g = new Surface();
        for (let i = bi; i < Math.min(x1, bi + B); i++)
          for (let j = bj; j < Math.min(z1, bj + B); j++) {
            const mid: Pt = [(i + 0.5) * C, (j + 0.5) * C];
            if (!inside(m.poly, ...mid) && rim(m.poly, ...mid) > C) continue;
            if (Math.abs(this.find(...mid).offset) < this.road.w.edge + C * 0.8) continue;
            g.quad([i * C, h(i, j), j * C], [i * C, h(i, j + 1), (j + 1) * C], [(i + 1) * C, h(i + 1, j + 1), (j + 1) * C], [(i + 1) * C, h(i + 1, j), j * C]);
          }
        if (g.idx.length) yield g;
      }
  }

  /** 草地與木柵欄的碰撞：範圍很大，一塊一塊給（行駛中分散到很多幀）。wall：擋住人的直立面 */
  *pasture(s: Site, ground: (x: number, z: number) => number): Generator<{ face: Surface; wall: boolean }> {
    for (const m of s.meadows) for (const face of this.lawn(m, ground)) yield { face, wall: false };
    for (const r of s.rails) {
      if (!r.hedge) continue;
      for (let i = 0; i < r.runs.length; i += 200) {
        const face = new Surface();
        for (const { a, b } of r.runs.slice(i, i + 200)) face.panel(a, b, 1.15);
        yield { face, wall: true };
      }
    }
  }

  get pads(): Pad[] {
    return this.list.flatMap((s) => s.pads);
  }

  /** 景點附近最近的道路位置：只找前後 600 公尺 */
  private find(x: number, z: number): RoadQuery {
    const { road } = this;
    let best = 0;
    let d = Infinity;
    for (const c of this.centers)
      for (let i = Math.max(0, c - 300); i <= Math.min(road.samples.length - 1, c + 300); i += 6) {
        const p = road.samples[i];
        const e = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (e < d) [d, best] = [e, i];
      }
    return road.nearest(x, z, best);
  }

  /** 旁邊路緣的高度（沿路內插） */
  private beside(x: number, z: number): number {
    const { road } = this;
    const q = this.find(x, z);
    const side = q.offset > 0 ? 1 : -1;
    const ds = road.length / road.segments;
    const along = ((x - q.sample.x) * q.sample.fx + (z - q.sample.z) * q.sample.fz) / ds;
    const i = clamp(q.index + (along < 0 ? -1 : 0), 0, road.segments - 1);
    const t = clamp(along < 0 ? along + 1 : along, 0, 1);
    return lerp(road.point(i, side * road.w.edge)[1], road.point(i + 1, side * road.w.edge)[1], t);
  }

  /** 輪廓不可以伸進路面：太近的點往外推（每 2 m 看一次） */
  private clear(poly: Pt[], gap: number, slope: (x: number, z: number) => number = () => 0): Pt[] {
    const out: Pt[] = [];
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
      for (let k = 0; k < n; k++) {
        const [x, z] = [lerp(a[0], b[0], k / n), lerp(a[1], b[1], k / n)];
        const q = this.find(x, z);
        const min = this.road.w.edge + gap + (Math.abs(q.offset) < this.road.w.edge + 8 ? slope(x, z) : 0);
        if (Math.abs(q.offset) >= min) {
          if (k === 0 || Math.abs(q.offset) < min + 2) out.push([x, z]);
          continue;
        }
        const side = q.offset > 0 ? 1 : -1;
        out.push([x + q.sample.rx * (side * min - q.offset), z + q.sample.rz * (side * min - q.offset)]);
      }
    });
    return out;
  }

  private entry(at: Pt, to: Pt, width: number, foot: boolean, poly: Pt[]): Entry {
    const { road } = this;
    const q = this.find(...to);
    const side = q.offset > 0 ? 1 : -1;
    const l = Math.hypot(to[0] - at[0], to[1] - at[1]);
    const [dx, dz] = [(to[0] - at[0]) / l, (to[1] - at[1]) / l];
    // 沿著方向找到路緣
    let [x, z] = at;
    for (let k = 0; k < 80 && this.find(x, z).offset * side < road.w.edge - 0.05; k++) [x, z] = [x + dx * 0.1, z + dz * 0.1];
    let reach = 1;
    while (reach < 12 && !inside(poly, x + dx * reach, z + dz * reach)) reach += 0.5;
    return { x, z, dx, dz, width, reach: reach + 3, foot, side, index: this.find(x, z).index };
  }

  private stair(line: Pt[], width: number, pad: Pad, base: Pad | undefined, ramp: boolean): Stair {
    // 第一點移到路緣外面一點
    const q = this.find(...line[0]);
    const min = this.road.w.edge + 0.25;
    if (!base && Math.abs(q.offset) < min) {
      const side = q.offset > 0 ? 1 : -1;
      line = [[line[0][0] + q.sample.rx * (side * min - q.offset), line[0][1] + q.sample.rz * (side * min - q.offset)], ...line.slice(1)];
    }
    const arc = [0];
    for (let i = 1; i < line.length; i++) arc.push(arc[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
    const total = arc[arc.length - 1];
    const bottom = base ? base.y(...line[0]) : this.beside(...line[0]);
    const top = pad.y(...line[line.length - 1]);
    const n = Math.max(1, Math.ceil((top - bottom) / 0.165));
    const at = (d: number): [number, number, number] => {
      let i = 0;
      while (i < line.length - 2 && arc[i + 1] < d) i++;
      const t = (d - arc[i]) / (arc[i + 1] - arc[i]);
      return [lerp(line[i][0], line[i + 1][0], t), lerp(line[i][1], line[i + 1][1], t), Math.atan2(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1])];
    };
    return {
      width,
      ramp,
      roadside: !base,
      line: line.map(([x, z], i) => [x, lerp(bottom, top, arc[i] / total), z]),
      steps: Array.from({ length: n }, (_, k) => {
        const [x, z, yaw] = at(((k + 0.5) / n) * total);
        return { x, z, yaw, depth: total / n, y: bottom + ((k + 1) / n) * (top - bottom) };
      }),
    };
  }

  /** 這一點附近的鋪面：y 是鋪面高度，out 是離邊緣多遠（裡面是 0） */
  at(x: number, z: number, reach = 0): { pad: Pad; y: number; out: number } | null {
    let best: { pad: Pad; y: number; out: number } | null = null;
    for (const s of this.list)
      for (const p of s.pads) {
        const [x0, z0, x1, z1] = p.box;
        const m = reach + 12;
        if (x < x0 - m || x > x1 + m || z < z0 - m || z > z1 + m) continue;
        const d = out(p, x, z);
        if (d <= reach && (!best || d < best.out)) best = { pad: p, y: p.y(x, z), out: d };
      }
    return best;
  }

  /** 大地形：鋪面底下整平，外圍漸漸回到原地形；架高的平台與階梯底下只切低，不墊高 */
  ground(x: number, z: number, natural: number): { height: number; flat: number } | null {
    const near = this.at(x, z, 16);
    let height = natural;
    let flat = 0;
    if (near && !near.pad.raised) {
      flat = 1 - smoothstep(4.5, 16, near.out);
      height = lerp(natural, near.y - ABOVE, flat);
    }
    const lid = this.lid(x, z);
    if (lid < height) [height, flat] = [lid, 1];
    else if (near?.pad.raised && near.out < 2) flat = 1;
    return flat || height !== natural ? { height, flat } : null;
  }

  /** 整地之後再蓋一次：路旁的邊坡不可以高過鋪面 */
  level(x: number, z: number, height: number): number {
    const near = this.at(x, z, 2.5);
    if (near && !near.pad.raised) height = lerp(height, near.y - ABOVE, 1 - smoothstep(0.4, 2.5, near.out));
    return Math.min(height, this.lid(x, z));
  }

  /** 架高的平台與階梯底下，地面最高到哪裡 */
  private lid(x: number, z: number): number {
    let y = Infinity;
    for (const s of this.list) {
      for (const p of s.pads) if (p.cut && x > p.box[0] - 4 && x < p.box[2] + 4 && z > p.box[1] - 4 && z < p.box[3] + 4) {
        const d = out(p, x, z);
        // 外面留一格網格的寬度，內插後才不會從平台邊緣冒出來
        if (d < 3.4) y = Math.min(y, p.y(x, z) - ABOVE + Math.max(0, d - 1) * 0.5);
      }
      for (const t of s.stairs)
        for (let i = 1; i < t.line.length; i++) {
          const [a, b] = [t.line[i - 1], t.line[i]];
          const d = toSegment(x, z, [a[0], a[2]], [b[0], b[2]]) - t.width / 2;
          if (d > 1.5) continue;
          const u = clamp(((x - a[0]) * (b[0] - a[0]) + (z - a[2]) * (b[2] - a[2])) / ((b[0] - a[0]) ** 2 + (b[2] - a[2]) ** 2), 0, 1);
          y = Math.min(y, lerp(a[1], b[1], u) - 0.25);
        }
    }
    return y;
  }

  /** 護欄要留開口的取樣點 */
  *openings(): Generator<{ side: 1 | -1; from: number; to: number }> {
    const per = this.road.length / this.road.segments;
    for (const s of this.list) {
      for (const p of s.pads) for (const e of p.entries) yield { side: e.side, from: Math.round(e.index - (e.width / 2 + 0.5) / per), to: Math.round(e.index + (e.width / 2 + 0.5) / per) };
      for (const t of s.stairs) {
        if (!t.roadside) continue;
        const q = this.find(t.line[0][0], t.line[0][2]);
        yield { side: q.offset > 0 ? 1 : -1, from: q.index - 1, to: q.index + 1 };
      }
    }
  }

  /** 鋪面的網格：輪廓切成 2 m 的格子，高度逐點算。出入口的鋪面另外接到路緣。part 只要其中一部分（畫面用不同的鋪面時） */
  surface(p: Pad, part?: 'pad' | 'entry'): Surface {
    const g = new Surface();
    const C = 2;
    const [x0, z0, x1, z1] = p.box;
    if (part !== 'entry') for (let i = Math.floor(x0 / C); i * C < x1; i++)
      for (let j = Math.floor(z0 / C); j * C < z1; j++) g.fill(clip(p.poly, i * C, j * C, C), p.y);
    if (part !== 'pad') for (const e of p.entries) {
      const n = Math.ceil(e.reach);
      const m = Math.ceil(e.width / 1.5);
      for (let i = 0; i < n; i++)
        for (let j = 0; j < m; j++) {
          const at = (a: number, b: number): Pt => {
            const [t, l] = [(a / n) * e.reach - 0.05, (b / m - 0.5) * e.width];
            return [e.x + e.dx * t - e.dz * l, e.z + e.dz * t + e.dx * l];
          };
          g.fill([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], p.y);
        }
    }
    return g;
  }

  /** 階梯的碰撞面：斜坡 */
  ramp(t: Stair): Surface {
    const g = new Surface();
    for (let i = 1; i < t.line.length; i++) {
      const c = [beside(t, i - 1, -1), beside(t, i, -1), beside(t, i, 1), beside(t, i - 1, 1)];
      g.quad(c[0], c[1], c[2], c[3]);
      // 轉折處補一塊
      if (i > 1) g.quad(t.line[i - 1], c[0], c[3], t.line[i - 1]);
    }
    const [a, b] = [t.line[t.line.length - 2], t.line[t.line.length - 1]];
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const [fx, fz] = [(b[0] - a[0]) / l, (b[2] - a[2]) / l];
    const w = t.width / 2;
    // 接到平台裡面、接到路緣
    g.quad([b[0] + fz * w, b[1], b[2] - fx * w], [b[0] + fz * w + fx, b[1], b[2] - fx * w + fz], [b[0] - fz * w + fx, b[1], b[2] + fx * w + fz], [b[0] - fz * w, b[1], b[2] + fx * w]);
    return g;
  }

  /** 鋪面四周要做擋土牆與矮牆的地方：ground 是整地後的高度。low：外面比裡面低 */
  rims(p: Pad, ground: (x: number, z: number) => number): { a: Vec; b: Vec; foot: number; low: boolean }[] {
    const out: { a: Vec; b: Vec; foot: number; low: boolean }[] = [];
    const ccw = ShapeUtils.area(p.poly.map((v) => new Vector2(...v))) > 0 ? 1 : -1;
    p.poly.forEach((a, i) => {
      const b = p.poly[(i + 1) % p.poly.length];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 0.01) return;
      const n = Math.max(1, Math.round(l / 2));
      const [ox, oz] = [((b[1] - a[1]) / l) * ccw, (-(b[0] - a[0]) / l) * ccw];
      for (let k = 0; k < n; k++) {
        const at = (t: number): Vec => {
          const [x, z] = [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
          return [x, p.y(x, z), z];
        };
        const [u, v] = [at(k / n), at((k + 1) / n)];
        const [mx, mz] = [(u[0] + v[0]) / 2, (u[2] + v[2]) / 2];
        const y = (u[1] + v[1]) / 2;
        const low = Math.min(ground(mx + ox * 1.2, mz + oz * 1.2), ground(mx + ox * 3, mz + oz * 3));
        const entry = p.entries.some((e) => Math.abs(-(mx - e.x) * e.dz + (mz - e.z) * e.dx) < e.width / 2 + 0.6 && (mx - e.x) * e.dx + (mz - e.z) * e.dz < e.reach);
        // 旁邊就是木棧平台：走得過去
        const next = !!this.at(mx + ox, mz + oz, 0.3);
        out.push({ a: u, b: v, foot: Math.min(y, ground(mx + ox * 0.5, mz + oz * 0.5)) - 0.6, low: !entry && !next && y - low > 0.7 });
      }
    });
    return out;
  }

  /** 一個景點的碰撞：走得上去的面，與擋住車和人的方塊 */
  solids(s: Site, ground: (x: number, z: number) => number): { faces: Surface[]; boxes: Box[] } {
    const boxes: Box[] = [];
    const wall = (a: Vec, b: Vec, height: number, half: number) =>
      boxes.push({ center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + height / 2, (a[2] + b[2]) / 2], half: [half, height / 2 + Math.abs(a[1] - b[1]) / 2, Math.hypot(b[0] - a[0], b[2] - a[2]) / 2 + 0.05], yaw: Math.atan2(b[0] - a[0], b[2] - a[2]) });
    for (const p of s.pads) if (!p.raised) for (const r of this.rims(p, ground)) if (r.low) wall(r.a, r.b, CURB.height, CURB.half);
    for (const r of s.rails) if (!r.hedge) for (const q of r.runs) wall(q.a, q.b, 1.15, r.stone ? 0.18 : 0.08);
    for (const b of s.blocks) boxes.push({ center: [b.at[0], b.at[1] + b.size[1] / 2, b.at[2]], half: [b.size[0] / 2, b.size[1] / 2, b.size[2] / 2], yaw: b.yaw });
    for (const p of s.spots) {
      if (p.kind === 'model') continue;
      const [w, h, d] = SPOT[p.kind];
      boxes.push({ center: [p.at[0], p.at[1] + h / 2, p.at[2]], half: [w / 2, h / 2, d / 2], yaw: p.yaw });
      if (p.kind === 'gate') {
        // 兩側的拒馬與公告牌、路燈（位置和 tools/blender/cuifeng.py 的 gate 相同）
        const [c, n] = [Math.cos(p.yaw), Math.sin(p.yaw)];
        for (const [u, v, a, h, b] of [[-4.72, 0, 0.05, 1.15, 2.85], [4.72, 0, 0.05, 1.15, 2.85], [7.02, -2.55, 0.92, 3, 0.08], [8.2, 1.2, 0.08, 4, 0.08]])
          boxes.push({ center: [p.at[0] + u * c + v * n, p.at[1] + h / 2, p.at[2] - u * n + v * c], half: [a, h / 2, b], yaw: p.yaw });
      }
      // 亭子：坐板上面還有柱子與石牌
      if (p.kind === 'mount') boxes.push({ center: [p.at[0], p.at[1] + 1.2, p.at[2]], half: [0.88, 0.75, 0.12], yaw: p.yaw });
    }
    for (const b of s.bays) if (b.taken) {
      const y = this.at(b.x, b.z, 1)!.y;
      boxes.push({ center: [b.x, y + 0.75, b.z], half: [0.9, 0.72, 2.15], yaw: b.yaw });
    }
    return { faces: [...s.pads.map((p) => this.surface(p)), ...s.stairs.map((t) => this.ramp(t)), ...s.paths.map((p) => this.trail(p))], boxes };
  }
}

/** 停車場外緣的矮牆 */
export const CURB = { height: 0.72, half: 0.18 };
/** 各種設施的寬、高、深 */
export const SPOT: Record<Exclude<SpotKind, 'model'>, Vec> = { mount: [2.84, 0.45, 0.96], camera: [0.14, 4.2, 0.14], board: [1.5, 1.4, 0.14], cabinet: [0.8, 1.3, 0.4], bench: [1.8, 0.45, 0.5], bikes: [3.4, 1, 1.7], gate: [0.6, 3.9, 0.6] };

/** 離這塊鋪面（含出入口）多遠；裡面是 0 */
export function out(p: Pad, x: number, z: number): number {
  if (inside(p.poly, x, z)) return 0;
  let d = rim(p.poly, x, z);
  for (const e of p.entries) {
    const t = (x - e.x) * e.dx + (z - e.z) * e.dz;
    const l = Math.abs(-(x - e.x) * e.dz + (z - e.z) * e.dx);
    d = Math.min(d, Math.hypot(Math.max(0, -t, t - e.reach), Math.max(0, l - e.width / 2)));
  }
  return d;
}

/** 步道第 i-1 到 i 點之間的四個角：左前、左後、右後、右前 */
export function edges(p: Path, i: number): [Vec, Vec, Vec, Vec] {
  const side = (k: number, s: number): Vec => {
    const [a, b] = [p.line[Math.max(0, k - 1)], p.line[Math.min(p.line.length - 1, k + 1)]];
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    const [x, y, z] = p.line[k];
    return [x + ((b[2] - a[2]) / l) * s * (p.width / 2), y + (p.tilt[k] ?? 0) * s * (p.width / 2), z - ((b[0] - a[0]) / l) * s * (p.width / 2)];
  };
  return [side(i - 1, 1), side(i, 1), side(i, -1), side(i - 1, -1)];
}

/** 折線重新取點，間隔約 step 公尺，轉角保留 */
function even(line: Pt[], step = 1): Vec[] {
  const out: Vec[] = [];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = i > 1 ? 1 : 0; k <= n; k++) out.push([lerp(a[0], b[0], k / n), 0, lerp(a[1], b[1], k / n)]);
  }
  return out;
}

/** 階梯第 i 點左右兩側的位置 */
function beside(s: Stair, i: number, k: number, at: Vec = s.line[i]): Vec {
  const a = s.line[Math.max(0, i - 1)];
  const b = s.line[Math.min(s.line.length - 1, i + 1)];
  const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const w = (k * s.width) / 2;
  return [at[0] + ((b[2] - a[2]) / l) * w, at[1], at[2] - ((b[0] - a[0]) / l) * w];
}

/** 沿線的欄杆，離邊緣 0.15 m；gap 是階梯的開口 */
function fence(line: Pt[], p: Pad, gap?: { at: Pt; width: number }): Run[] {
  const c: Pt = [line.reduce((s, v) => s + v[0], 0) / line.length, line.reduce((s, v) => s + v[1], 0) / line.length];
  const pull = ([x, z]: Pt): Pt => {
    const l = Math.hypot(c[0] - x, c[1] - z);
    return [x + ((c[0] - x) / l) * 0.2, z + ((c[1] - z) / l) * 0.2];
  };
  const runs: Run[] = [];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [pull(line[i - 1]), pull(line[i])];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.5));
    for (let k = 0; k < n; k++) {
      const at = (t: number): Vec => {
        const [x, z] = [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
        return [x, p.y(x, z), z];
      };
      const [u, v] = [at(k / n), at((k + 1) / n)];
      if (gap && Math.hypot((u[0] + v[0]) / 2 - gap.at[0], (u[2] + v[2]) / 2 - gap.at[1]) < gap.width / 2 + 0.35) continue;
      runs.push({ a: u, b: v });
    }
  }
  return runs;
}

/** 沿著輪廓往裡面排停車格：不擋車道、出入口與設施。full 是停滿的比例 */
function planBays(p: Pad, blocks: Block[], spots: Spot[], full: number): Bay[] {
  const r = rng(Math.round(Math.abs(p.box[0] * 7 + p.poly.length)) % 9973 + 5);
  const bays: Bay[] = [];
  const corners: Pt[][] = [];
  const ccw = ShapeUtils.area(p.poly.map((v) => new Vector2(...v))) > 0 ? 1 : -1;
  const free = (c: Pt[], mid: Pt) => {
    const probe: Pt[] = [...c, ...c.map((v, i): Pt => [(v[0] + c[(i + 1) % 4][0]) / 2, (v[1] + c[(i + 1) % 4][1]) / 2]), mid];
    if (probe.some(([x, z]) => !inside(p.poly, x, z))) return false;
    for (const [x, z] of probe) {
      for (let i = 1; i < p.aisle.length; i++) if (toSegment(x, z, p.aisle[i - 1], p.aisle[i]) < 2.9) return false;
      if (p.entries.some((e) => Math.hypot(x - e.x, z - e.z) < e.width / 2 + 5 || (Math.abs(-(x - e.x) * e.dz + (z - e.z) * e.dx) < e.width / 2 + 0.5 && (x - e.x) * e.dx + (z - e.z) * e.dz < e.reach + 4))) return false;
      if (spots.some((s) => Math.hypot(x - s.at[0], z - s.at[2]) < 1.6) || blocks.some((b) => Math.hypot(x - b.at[0], z - b.at[2]) < 6)) return false;
    }
    // 和別的格子不重疊
    return !corners.some((o) => [...probe].some(([x, z]) => inside(o, x, z)) || [...o, [(o[0][0] + o[2][0]) / 2, (o[0][1] + o[2][1]) / 2] as Pt].some(([x, z]) => inside(c, x, z)));
  };
  // 輪廓為了讓開路面切得很細，先把方向相近的邊接起來
  const edges: [Pt, Pt][] = [];
  p.poly.forEach((a, i) => {
    const b = p.poly[(i + 1) % p.poly.length];
    const last = edges[edges.length - 1];
    const turn = last && Math.abs(Math.sin(Math.atan2(b[1] - last[0][1], b[0] - last[0][0]) - Math.atan2(last[1][1] - last[0][1], last[1][0] - last[0][0])));
    if (last && turn < 0.05) last[1] = b;
    else edges.push([a, b]);
  });
  for (const [a, b] of edges) {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 6) continue;
    const [fx, fz] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const [ix, iz] = [-fz * ccw, fx * ccw];
    for (let t = 0.8; t + BAY.width < l - 0.5; ) {
      const at = (u: number, v: number): Pt => [a[0] + fx * (t + u) + ix * v, a[1] + fz * (t + u) + iz * v];
      const c = [at(0.05, 0.6), at(BAY.width - 0.05, 0.6), at(BAY.width - 0.05, 0.6 + BAY.length), at(0.05, 0.6 + BAY.length)];
      const mid = at(BAY.width / 2, 0.6 + BAY.length / 2);
      if (!free(c, mid)) {
        t += 0.5;
        continue;
      }
      corners.push(c);
      bays.push({ x: mid[0], z: mid[1], yaw: Math.atan2(ix, iz) + (r() < 0.6 ? 0 : Math.PI), taken: r() < full });
      t += BAY.width;
    }
  }
  return bays;
}

/** 凹的輪廓和一個正方形格子的交集（格子是凸的，逐邊裁切） */
function clip(poly: Pt[], x0: number, z0: number, size: number): Pt[] {
  let list = poly;
  const planes: [number, number, number][] = [[1, 0, x0], [-1, 0, -(x0 + size)], [0, 1, z0], [0, -1, -(z0 + size)]];
  for (const [a, b, c] of planes) {
    const next: Pt[] = [];
    list.forEach((p, i) => {
      const q = list[(i + 1) % list.length];
      const [u, v] = [p[0] * a + p[1] * b - c, q[0] * a + q[1] * b - c];
      if (u >= 0) next.push(p);
      if (u >= 0 !== v >= 0) next.push([lerp(p[0], q[0], u / (u - v)), lerp(p[1], q[1], u / (u - v))]);
    });
    list = next;
    if (!list.length) return [];
  }
  return list;
}

/** 朝上的三角形 */
export class Surface {
  readonly pos: number[] = [];
  readonly idx: number[] = [];

  fill(poly: Pt[], y: (x: number, z: number) => number): void {
    // 去掉重複的點，裁切後可能很細
    const p = poly.filter((v, i) => Math.hypot(v[0] - poly[(i + 1) % poly.length][0], v[1] - poly[(i + 1) % poly.length][1]) > 1e-4);
    if (p.length < 3) return;
    const pts = p.map((v) => new Vector2(...v));
    if (Math.abs(ShapeUtils.area(pts)) < 1e-4) return;
    const k = this.pos.length / 3;
    for (const [x, z] of p) this.pos.push(x, y(x, z), z);
    for (const [a, b, c] of ShapeUtils.triangulateShape(pts, [])) this.face(k + a, k + b, k + c);
  }

  quad(a: Vec, b: Vec, c: Vec, d: Vec): void {
    const k = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c, ...d);
    this.face(k, k + 1, k + 2);
    this.face(k, k + 2, k + 3);
  }

  /** 直立的面（碰撞用，兩面都擋） */
  panel(a: Vec, b: Vec, h: number): void {
    const k = this.pos.length / 3;
    this.pos.push(a[0], a[1] - 0.3, a[2], b[0], b[1] - 0.3, b[2], b[0], b[1] + h, b[2], a[0], a[1] + h, a[2]);
    this.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }

  private face(a: number, b: number, c: number): void {
    const P = this.pos;
    const n = (P[b * 3 + 2] - P[a * 3 + 2]) * (P[c * 3] - P[a * 3]) - (P[b * 3] - P[a * 3]) * (P[c * 3 + 2] - P[a * 3 + 2]);
    if (Math.abs(n) < 1e-9) return;
    this.idx.push(a, ...(n > 0 ? [b, c] : [c, b]));
  }
}
