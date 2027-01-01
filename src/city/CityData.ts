import { clamp, smoothstep } from '../core/math';
import { planJunctions, type Approach, type Junction, type Zone } from './junctions';

/**
 * 城市關卡的資料與純計算：路網、地面高度、最近的街道、路線規劃。不依賴 DOM，worker 與測試共用。
 * 資料由 tools/build-city.py 產生（public/levels/<城市>/）。
 */
export interface CityInfo {
  /** 沒有 DTM、用平地代替（玩家下載的區域） */
  flat?: boolean;
  /** cities.json 的代號 */
  id: string;
  source: string[];
  base: number;
  /** 區域座標原點的 TM2（TWD97）座標 */
  origin: { x: number; y: number };
  bounds: [number, number, number, number];
  tile: number;
  classCell: number;
  /** unit：heights.bin 一單位的公尺數 */
  heights: { x: number; z: number; cell: number; nx: number; nz: number; unit: number };
  far: { x: number; z: number; cell: number; nx: number; nz: number };
  /** 公開版的起點（虛構的車庫） */
  home: [number, number];
  places: { name: string; at: [number, number] }[];
}

/** 原始路段：起點、終點、等級、旗標（1 單行、2 橋、4 穿山隧道）、路名、[x, z, y]（0.1 m、0.1 m、1 cm）…、國道交接 [路線, 里程, 交流道] */
export type RawEdge = [number, number, number, number, number, number[], [string, number, string]?];
export interface CityRoads {
  classes: string[];
  half: [number, number][];
  names: string[];
  nodes: number;
  signals: number[];
  edges: RawEdge[];
  /** tools/bake-city.mjs 整理過的：各路段的半寬（cm）、有橫坡的路段各頂點的橫坡（千分比） */
  halves?: number[];
  banks?: Record<number, number[]>;
  /** 寬度沿線有變化的路段：各頂點的半寬（公分） */
  widths?: Record<number, number[]>;
  /** 人行道（tools/build-walks.mjs）。runs：[路段, 側, 里程, 寬度…]（公分）；bends：[節點, 種類, 甲段, 端, 乙段, 端, 轉角半徑（公分）] */
  walks?: { runs: number[][]; bends: number[][] };
  /**
   * 車道（tools/build-lanes.mjs 由 OSM 對上的；沒有的依道路等級與寬度推估）。
   * lanes：[路段, 每個方向幾個車道]；limit：[路段, 速限 km/h]；
   * turns：[路段, 方向（1 正向、0 反向）, 由內到外各車道可以怎麼走（1 左、2 直、4 右）…]；bans：[節點, 從哪條路, 不可以轉進哪條路]
   */
  traffic?: { lanes: number[][]; limit: number[][]; turns: number[][]; bans: number[][] };
}

/** 一段人行道：街道 e 的某一側（1 是行進方向的右側），at 是里程與寬度交錯 */
export interface Run {
  e: Edge;
  k: 1 | -1;
  at: number[];
  /** 起點端、終點端接到哪裡 */
  ends: [Bend[], Bend[]];
}
export interface RunEnd {
  run: Run;
  end: 0 | 1;
}
/** 人行道在路口的接續：0 轉角、1 直接相連、2 走過巷口（路面上的斑馬線） */
export interface Bend {
  node: number;
  kind: 0 | 1 | 2;
  a: RunEnd;
  b: RunEnd;
  /** 轉角的半徑 */
  c: number;
}

/** 一塊 500 m 的土地使用（RLE）、建築 [種類, 樓層, x, z…]（0.1 m）、店面 [種類, x, z] */
export interface CityTileData {
  c: string;
  b: number[][];
  /** 來源輪廓的棟數；之後的是 tools/infill.py 依門牌補上的 */
  n?: number;
  m: [number, number, number][];
}

export interface Gate {
  /** 國道路線（n1s、n3n）與該路線的里程（公尺） */
  route: string;
  s: number;
  name: string;
}

export interface Edge {
  id: number;
  a: number;
  b: number;
  /** 等級：0 國道、1 快速道路、2 省道、3 縣道、4 一般幹道、5 巷道、6 小巷、7 匝道 */
  cls: number;
  oneway: boolean;
  bridge: boolean;
  /** 穿山隧道：地面維持原本的山，不為它整平 */
  tunnel: boolean;
  /** 起點、終點是隧道口（外側的平面道路）：整地到洞口為止 */
  mouths: [boolean, boolean];
  name: string;
  half: number;
  /** 頂點 x、z、y 交錯 */
  p: Float32Array;
  /** 各頂點的里程 */
  s: Float32Array;
  length: number;
  gate: Gate | null;
  /** 路口附近的橫坡：往行進方向右方每公尺升高多少 */
  bank: Float32Array;
  /** 各頂點的半寬；half 是其中最寬的 */
  w: Float32Array;
  /** 每個方向幾個車道（單行道就是全部） */
  lanes: number;
  /** 單行道：最左邊的車道從這裡開始（中心線左側是負的）。對向的路畫得太近、路面重疊時往右縮，兩邊的車才不會對撞 */
  left: number;
  /** 各頂點的 left；兩個方向接成一條路的地方，到節點時各走一半 */
  lefts: Float32Array;
  /** 速限（km/h） */
  limit: number;
  /** 轉向車道 [反向, 正向]：由內到外各車道可以怎麼走（1 左、2 直、4 右） */
  turns: [number[] | null, number[] | null] | null;
}

/** 建築、街道不可佔用的矩形平地（家） */
export interface Pad {
  /** 中心線起點、終點與高度 */
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y: number;
  half: number;
}

/** 起步就要迴轉的代價（秒） */
const UTURN = 90;

export interface Near {
  edge: Edge;
  /** 車頭朝哪個方向：要迴轉的路線多算 90 秒，能繞一圈就不迴轉 */
  facing?: 1 | -1;
  /** 沿路段的里程與路面高度 */
  s: number;
  x: number;
  z: number;
  y: number;
  distance: number;
  /** 路段方向（單位向量） */
  dx: number;
  dz: number;
  /** 這裡的半寬 */
  half: number;
}

/** 平面道路把地面整平的範圍：路緣外 FLAT 公尺內和路面等高，再用 FADE 公尺接回地形 */
const FLAT = 4;
const FADE = 14;
export const REACH = FLAT + FADE;
/** 地面網格對角線的長度多一點 */
const CELL = 5.4;
const BIN = 50;
/** 各等級的速限（km/h），OSM 沒有標示時使用 */
export const LIMIT = [100, 80, 60, 50, 50, 40, 30, 50];
/** 依寬度推估每個方向幾個車道 */
export const lanesFor = (half: number, oneway: boolean) => Math.max(1, Math.round(oneway ? (half * 2 - 1) / 3.3 : (half - 0.4) / 3.3));
/** 規劃路線用的平均車速（km/h） */
export const SPEED = [95, 75, 48, 42, 36, 24, 13, 45];

export class City {
  readonly edges: Edge[];
  /** 每個節點接著的路段 */
  readonly links: number[][];
  readonly node: Float32Array;
  readonly signals: Set<number>;
  /** 節點上最寬的平面道路半寬 */
  readonly span: Float32Array;
  readonly pads: Pad[] = [];
  /** 人行道：各路段的、各節點的接續 */
  readonly walks = new Map<number, Run[]>();
  readonly bends = new Map<number, Bend[]>();
  /** 轉向限制：節點 → [從哪條路, 不可以轉進哪條路]… */
  readonly bans = new Map<number, number[]>();
  private ways: Map<number, { junction: Junction; approach: Approach }> | null = null;
  private plan: { junctions: Junction[]; zones: Map<number, Zone> } | null = null;
  private readonly bins = new Map<number, number[]>();

  constructor(
    readonly info: CityInfo,
    roads: CityRoads,
    private readonly heights: Uint16Array,
    /** 省略時立刻建好；給 'later' 時由呼叫的人用 fill 分步建（開車中載入城市，畫面不可頓） */
    when: 'now' | 'later' = 'now',
  ) {
    this.edges = [];
    this.links = Array.from({ length: roads.nodes }, () => []);
    this.node = new Float32Array(roads.nodes * 3);
    this.span = new Float32Array(roads.nodes);
    this.signals = new Set(roads.signals);
    if (when === 'now') for (const _ of this.fill(roads));
  }

  private crossings(): NonNullable<City['plan']> {
    if (!this.plan) {
      this.plan = planJunctions(this);
      // 不夜城：「新竹 2087」半夜也照常變換
      if (this.info.id === 'neon') for (const j of this.plan.junctions) j.flash = false;
    }
    return this.plan;
  }
  /** 號誌路口（第一次用到時才算） */
  get junctions(): Junction[] {
    return this.crossings().junctions;
  }
  /** 沿路段（forward：正方向）開到底，是哪個號誌路口的哪個方向 */
  approach(e: Edge, forward: boolean): { junction: Junction; approach: Approach } | null {
    if (!this.ways) {
      this.ways = new Map();
      for (const junction of this.junctions) for (const a of junction.approaches) this.ways.set(a.edge.id * 2 + (a.forward ? 1 : 0), { junction, approach: a });
    }
    return this.ways.get(e.id * 2 + (forward ? 1 : 0)) ?? null;
  }
  /** 各節點屬於哪個路口；不是岔路的節點沒有 */
  get zones(): Map<number, Zone> {
    return this.crossings().zones;
  }

  *fill(roads: CityRoads): Generator<void> {
    for (let id = 0; id < roads.edges.length; id++) {
      if (id % 200 === 199) yield;
      const r = roads.edges[id];
      const [a, b, cls, flags, name, q, gate] = r;
      const n = q.length / 3;
      const p = new Float32Array(q.length);
      const s = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        p[i * 3] = q[i * 3] / 10;
        p[i * 3 + 1] = q[i * 3 + 1] / 10;
        p[i * 3 + 2] = q[i * 3 + 2] / 100;
        if (i) s[i] = s[i - 1] + Math.hypot(p[i * 3] - p[i * 3 - 3], p[i * 3 + 1] - p[i * 3 - 2]);
      }
      const half = roads.halves ? roads.halves[id] / 100 : roads.half[cls][flags & 1];
      const bank = new Float32Array(n);
      roads.banks?.[id]?.forEach((v, i) => (bank[i] = v / 1000));
      const w = new Float32Array(n).fill(half);
      roads.widths?.[id]?.forEach((v, i) => (w[i] = v / 100));
      this.links[a].push(id);
      if (b !== a) this.links[b].push(id);
      this.node.set(p.subarray(0, 3), a * 3);
      this.node.set(p.subarray(n * 3 - 3), b * 3);
      this.span[a] = Math.max(this.span[a], half);
      this.span[b] = Math.max(this.span[b], half);
      this.edges.push({ id, a, b, cls, oneway: !!(flags & 1), bridge: !!(flags & 2), tunnel: !!(flags & 4), mouths: [false, false] as [boolean, boolean], name: roads.names[name] ?? '', half, p, s, bank, w, lanes: lanesFor(half, !!(flags & 1)), left: 0.5 - half, lefts: w.map((v) => 0.5 - v), limit: LIMIT[cls], turns: null, length: s[n - 1], gate: gate ? { route: gate[0], s: gate[1], name: gate[2] } : null });
    }
    this.pave(roads.walks);
    for (const [id, n] of roads.traffic?.lanes ?? []) this.edges[id].lanes = n;
    for (const [id, v] of roads.traffic?.limit ?? []) this.edges[id].limit = v;
    for (const [id, way, ...list] of roads.traffic?.turns ?? []) (this.edges[id].turns ??= [null, null])[way] = list;
    for (const [node, from, to] of roads.traffic?.bans ?? []) this.bans.set(node, [...(this.bans.get(node) ?? []), from, to]);
    const dark = (n: number) => this.links[n].some((id) => this.edges[id].tunnel);
    for (const e of this.edges) if (!e.tunnel && !e.bridge) e.mouths = [dark(e.a), dark(e.b)];
    yield;
    this.bins.clear();
    for (const e of this.edges) {
      if (e.id % 200 === 199) yield;
      this.register(e);
    }
    yield;
    for (const e of this.edges) {
      if (e.id % 200 === 199) yield;
      this.part(e);
    }
    yield;
    // 路口的時相先算好，開車途中才不會停一下
    void this.junctions;
  }

  /** 對向的單行道畫得太近、或在前面接成一條路：內側的車道讓到兩條路的中線右邊 */
  private part(e: Edge): void {
    if (!e.oneway || e.cls > 4) return;
    const end = (o: Edge) => [o.p[o.p.length - 3] - o.p[0], o.p[o.p.length - 2] - o.p[1]] as const;
    const left = (s: number) => {
      const p = this.at(e, s);
      const hit = this.nearest(p.x, p.z, p.y, p.half + 9, (o) => {
        if (o === e || !o.oneway || o.cls > 4) return false;
        const [x, z] = end(o);
        return x * p.dx + z * p.dz < -0.8 * Math.hypot(x, z);
      }, 2);
      if (!hit) return 0.5 - p.half;
      const q = this.at(hit.edge, hit.s);
      const gap = Math.hypot(q.x - p.x, q.z - p.z);
      // 只看在左邊的；兩條路的路寬不同時照比例分
      if (gap > 0.5 && (q.x - p.x) * p.dz - (q.z - p.z) * p.dx < 0) return 0.5 - p.half;
      return clamp(0.35 - (gap * p.half) / (p.half + q.half), 0.5 - p.half, 0.35);
    };
    e.s.forEach((s, i) => (e.lefts[i] = left(s)));
    if (e.length < 20) return;
    e.left = [0.3, 0.5, 0.7].map((t) => left(e.length * t)).sort((a, b) => a - b)[1];
    const lanes = Math.max(1, Math.min(e.lanes, Math.floor((e.half - 0.5 - e.left) / 2.6)));
    if (lanes !== e.lanes && e.left > 0.55 - e.half) [e.lanes, e.turns] = [lanes, null];
  }

  /** 讀入人行道 */
  pave(walks: CityRoads['walks']): void {
    this.walks.clear();
    this.bends.clear();
    if (!walks) return;
    const put = <T>(map: Map<number, T[]>, key: number, v: T) => void (map.get(key)?.push(v) ?? map.set(key, [v]));
    const runs = walks.runs.map(([id, k, ...at]): Run => ({ e: this.edges[id], k: k as 1 | -1, at: at.map((v) => v / 100), ends: [[], []] }));
    for (const r of runs) put(this.walks, r.e.id, r);
    for (const [node, kind, a, i, b, j, c] of walks.bends) {
      const bend: Bend = { node, kind: kind as Bend['kind'], a: { run: runs[a], end: i as 0 | 1 }, b: { run: runs[b], end: j as 0 | 1 }, c: c / 100 };
      put(this.bends, node, bend);
      runs[a].ends[i].push(bend);
      runs[b].ends[j].push(bend);
    }
  }

  /** 依位置找路段用的格子 */
  index(): void {
    this.bins.clear();
    for (const e of this.edges) this.register(e);
  }

  private register(e: Edge): void {
    for (let i = 0; i < e.s.length - 1; i++) {
      const k = i * 3;
      const r = e.half + REACH;
      const [i0, i1] = [Math.floor((Math.min(e.p[k], e.p[k + 3]) - r) / BIN), Math.floor((Math.max(e.p[k], e.p[k + 3]) + r) / BIN)];
      const [j0, j1] = [Math.floor((Math.min(e.p[k + 1], e.p[k + 4]) - r) / BIN), Math.floor((Math.max(e.p[k + 1], e.p[k + 4]) + r) / BIN)];
      for (let j = j0; j <= j1; j++)
        for (let m = i0; m <= i1; m++) {
          const key = (m + 2000) * 4096 + j + 2000;
          const list = this.bins.get(key);
          if (list) list.push(e.id, i);
          else this.bins.set(key, [e.id, i]);
        }
    }
  }

  /** 在 from～to 之間補點，間隔約 step 公尺；形狀不變 */
  refine(e: Edge, step: number, from: number, to: number): void {
    const at: number[] = [];
    for (let i = 0; i < e.s.length; i++) {
      at.push(e.s[i]);
      const l = (e.s[i + 1] ?? 0) - e.s[i];
      if (l < step * 1.6 || e.s[i + 1] < from || e.s[i] > to) continue;
      const n = Math.round(l / step);
      for (let q = 1; q < n; q++) at.push(e.s[i] + (l * q) / n);
    }
    if (at.length === e.s.length) return;
    const [p, bank, w] = [new Float32Array(at.length * 3), new Float32Array(at.length), new Float32Array(at.length)];
    at.forEach((s, i) => {
      const q = this.at(e, s);
      p.set([q.x, q.z, q.y], i * 3);
      bank[i] = q.bank;
      w[i] = q.half;
    });
    e.p = p;
    e.bank = bank;
    e.w = w;
    e.s = new Float32Array(at);
  }

  /** 這一點是不是在別條高度相近的路面上 */
  covered(x: number, z: number, y: number, skip: Edge, margin = 0.1): boolean {
    const list = this.around(x, z);
    for (let q = 0; q < list.length; q += 2) {
      const e = this.edges[list[q]];
      if (e === skip) continue;
      const i = list[q + 1];
      const k = i * 3;
      const p = e.p;
      const dx = p[k + 3] - p[k];
      const dz = p[k + 4] - p[k + 1];
      const t = clamp(((x - p[k]) * dx + (z - p[k + 1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      if (Math.abs(p[k + 2] + (p[k + 5] - p[k + 2]) * t - y) < 1.5 && Math.hypot(x - p[k] - dx * t, z - p[k + 1] - dz * t) < e.w[i] + (e.w[i + 1] - e.w[i]) * t - margin) return true;
    }
    return false;
  }

  /** 沒有道路時的地形（二次 B-spline，坡度連續） */
  terrain(x: number, z: number): number {
    const h = this.info.heights;
    const u = clamp((x - h.x) / h.cell, 1, h.nx - 2.001);
    const v = clamp((z - h.z) / h.cell, 1, h.nz - 2.001);
    const i = Math.floor(u + 0.5);
    const j = Math.floor(v + 0.5);
    const a = u - i;
    const b = v - j;
    const wa = [0.5 * (0.5 - a) ** 2, 0.75 - a * a, 0.5 * (0.5 + a) ** 2];
    const wb = [0.5 * (0.5 - b) ** 2, 0.75 - b * b, 0.5 * (0.5 + b) ** 2];
    let sum = 0;
    for (let dj = 0; dj < 3; dj++) for (let di = 0; di < 3; di++) sum += this.heights[(j + dj - 1) * h.nx + i + di - 1] * wa[di] * wb[dj];
    return sum * h.unit;
  }

  /** 這一格附近的路段線段 [路段, 第幾段, …] */
  around(x: number, z: number): number[] {
    return this.bins.get((Math.floor(x / BIN) + 2000) * 4096 + Math.floor(z / BIN) + 2000) ?? [];
  }

  /** 整平道路與家之後的地面；road 是到最近平面道路邊緣的距離（路面上為負） */
  ground(x: number, z: number): { y: number; road: number } {
    const base = this.terrain(x, z);
    let sum = 0;
    let weight = 0;
    let top = 0;
    let road = Infinity;
    // 每條路旁一個網格（5 m）內的地面都不可以高過路面，橋則是不高過橋面底下：高低不同的路靠在一起時由低的決定
    let cap = Infinity;
    const add = (d: number, half: number, y: number) => {
      const out = d - half;
      road = Math.min(road, out);
      const w = 1 - smoothstep(FLAT, REACH, out);
      if (w <= 0) return;
      top = Math.max(top, w);
      const k = w / (d * d + 0.5) ** 2;
      sum += k * y;
      weight += k;
    };
    const list = this.around(x, z);
    for (let q = 0; q < list.length; q += 2) {
      const e = this.edges[list[q]];
      if (e.tunnel) continue;
      const k = list[q + 1] * 3;
      const p = e.p;
      const dx = p[k + 3] - p[k];
      const dz = p[k + 4] - p[k + 1];
      const raw = ((x - p[k]) * dx + (z - p[k + 1]) * dz) / (dx * dx + dz * dz || 1);
      if ((raw < 0 && !k && e.mouths[0]) || (raw > 1 && k === p.length - 6 && e.mouths[1])) continue;
      const t = clamp(raw, 0, 1);
      const i = list[q + 1];
      const half = e.w[i] + (e.w[i + 1] - e.w[i]) * t;
      if (e.bridge) {
        const out = Math.hypot(x - p[k] - dx * t, z - p[k + 1] - dz * t) - half;
        cap = Math.min(cap, p[k + 2] + (p[k + 5] - p[k + 2]) * t - 0.7 + Math.max(0, out - CELL));
        continue;
      }
      const side = clamp(((x - p[k]) * -dz + (z - p[k + 1]) * dx) / (Math.hypot(dx, dz) || 1), -half - 1, half + 1);
      const d = Math.hypot(x - p[k] - dx * t, z - p[k + 1] - dz * t);
      const y = p[k + 2] + (p[k + 5] - p[k + 2]) * t + (e.bank[i] + (e.bank[i + 1] - e.bank[i]) * t) * side;
      add(d, half, y);
      cap = Math.min(cap, y + Math.max(0, d - half - CELL));
    }
    for (const p of this.pads) {
      const dx = p.x1 - p.x0;
      const dz = p.z1 - p.z0;
      const t = clamp(((x - p.x0) * dx + (z - p.z0) * dz) / (dx * dx + dz * dz), 0, 1);
      const d = Math.hypot(x - p.x0 - dx * t, z - p.z0 - dz * t);
      add(d, p.half, p.y);
      // 家的地坪一定是平的
      if (d < p.half + 1) cap = Infinity;
    }
    const y = weight ? base + (sum / weight - base) * top : base;
    return { y: Math.min(y, cap), road };
  }

  /** 最近的街道。y 有值時，忽略高度差 4 m 以上的（橋上與橋下）；range 是最遠距離 */
  nearest(x: number, z: number, y: number | null = null, range = 60, accept?: (e: Edge) => boolean, tall = 4): Near | null {
    let found = -1;
    let seg = 0;
    let along = 0;
    let limit = range * range;
    const [ci, cj] = [Math.floor(x / BIN), Math.floor(z / BIN)];
    const scan = (list: number[] | undefined) => {
      if (!list) return;
      for (let q = 0; q < list.length; q += 2) {
        const e = this.edges[list[q]];
        const i = list[q + 1];
        const k = i * 3;
        const p = e.p;
        const dx = p[k + 3] - p[k];
        const dz = p[k + 4] - p[k + 1];
        const t = clamp(((x - p[k]) * dx + (z - p[k + 1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        const ox = x - p[k] - dx * t;
        const oz = z - p[k + 1] - dz * t;
        const d = ox * ox + oz * oz;
        if (d > limit || (d === limit && found >= 0)) continue;
        if (y !== null && Math.abs(p[k + 2] + (p[k + 5] - p[k + 2]) * t - y) > tall) continue;
        if (accept && !accept(e)) continue;
        limit = d;
        found = list[q];
        seg = i;
        along = t;
      }
    };
    // 每格登記了 REACH 以外路寬內的所有路段：近距離只要看自己這一格
    scan(this.around(x, z));
    if (range > REACH)
      for (let n = 1; n * BIN <= range + BIN; n++) {
        if (found >= 0 && Math.sqrt(limit) < Math.max(REACH, (n - 1) * BIN)) break;
        for (let j = -n; j <= n; j++)
          for (let i = -n; i <= n; i++) if (Math.max(Math.abs(i), Math.abs(j)) === n) scan(this.bins.get((ci + i + 2000) * 4096 + cj + j + 2000));
      }
    if (found < 0) return null;
    const e = this.edges[found];
    const k = seg * 3;
    const p = e.p;
    const [dx, dz] = [p[k + 3] - p[k], p[k + 4] - p[k + 1]];
    const l = Math.hypot(dx, dz) || 1;
    const best: Near = { edge: e, s: e.s[seg] + l * along, x: p[k] + dx * along, z: p[k + 1] + dz * along, y: p[k + 2] + (p[k + 5] - p[k + 2]) * along, distance: Math.sqrt(limit), dx: dx / l, dz: dz / l, half: e.w[seg] + (e.w[seg + 1] - e.w[seg]) * along };
    return best;
  }

  /** 路段上里程 s 的位置與方向 */
  at(e: Edge, s: number): { x: number; z: number; y: number; dx: number; dz: number; bank: number; half: number; left: number } {
    let i = 0;
    while (i < e.s.length - 2 && e.s[i + 1] < s) i++;
    const k = i * 3;
    const l = e.s[i + 1] - e.s[i] || 1;
    const t = clamp((s - e.s[i]) / l, 0, 1);
    const p = e.p;
    return { x: p[k] + (p[k + 3] - p[k]) * t, z: p[k + 1] + (p[k + 4] - p[k + 1]) * t, y: p[k + 2] + (p[k + 5] - p[k + 2]) * t, dx: (p[k + 3] - p[k]) / l, dz: (p[k + 4] - p[k + 1]) / l, bank: e.bank[i] + (e.bank[i + 1] - e.bank[i]) * t, half: e.w[i] + (e.w[i + 1] - e.w[i]) * t, left: e.lefts[i] + (e.lefts[i + 1] - e.lefts[i]) * t };
  }

  /** 從某個位置開到第一個符合 goal 的路段，回傳依序的路段與方向（依時間最短；遵守單行道） */
  route(from: Near, goal: (e: Edge, end: number) => boolean, avoid?: (e: Edge) => boolean): { edge: Edge; forward: boolean }[] | null {
    const cost = new Map<number, number>();
    const prev = new Map<number, { edge: Edge; forward: boolean; node: number }>();
    const heap = new Heap();
    const slow = (e: Edge) => 3.6 / SPEED[e.cls];
    const start = from.edge;
    const push = (node: number, c: number, edge: Edge, forward: boolean, at: number) => {
      if (c >= (cost.get(node) ?? Infinity)) return;
      cost.set(node, c);
      prev.set(node, { edge, forward, node: at });
      heap.push(c, node);
    };
    push(start.b, (start.length - from.s) * slow(start) + (from.facing === -1 ? UTURN : 0), start, true, -1);
    if (!start.oneway) push(start.a, from.s * slow(start) + (from.facing === 1 ? UTURN : 0), start, false, -1);
    const done = new Set<number>();
    for (let q = heap.pop(); q; q = heap.pop()) {
      const [c, n] = q;
      if (done.has(n)) continue;
      done.add(n);
      const back = prev.get(n)!;
      if (goal(back.edge, n)) {
        const out: { edge: Edge; forward: boolean }[] = [];
        for (let k: number = n; k >= 0; ) {
          const p = prev.get(k)!;
          out.push({ edge: p.edge, forward: p.forward });
          k = p.node;
        }
        return out.reverse();
      }
      for (const id of this.links[n]) {
        const e = this.edges[id];
        const forward = e.a === n;
        if ((!forward && e.oneway) || e.id === back.edge.id || avoid?.(e)) continue;
        // 轉彎與號誌的時間；不在路口急迴轉
        const a = dirAt(back.edge, back.forward, true);
        const b = dirAt(e, forward, false);
        const dot = a[0] * b[0] + a[1] * b[1];
        if (dot < -0.85) continue;
        push(forward ? e.b : e.a, c + e.length * slow(e) + (dot < 0.6 ? 6 : 0) + (this.signals.has(n) ? 8 : 0), e, forward, n);
      }
    }
    return null;
  }
}

/** 沿行進方向，路段離開（end）或進入時的方向 */
export function dirAt(e: Edge, forward: boolean, end: boolean): [number, number] {
  const last = e.s.length - 1;
  const i = (end === forward ? last - 1 : 0) * 3;
  const l = Math.hypot(e.p[i + 3] - e.p[i], e.p[i + 4] - e.p[i + 1]) || 1;
  const k = forward ? 1 / l : -1 / l;
  return [(e.p[i + 3] - e.p[i]) * k, (e.p[i + 4] - e.p[i + 1]) * k];
}

class Heap {
  private readonly q: [number, number][] = [];
  push(c: number, n: number): void {
    const q = this.q;
    let i = q.push([c, n]) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (q[p][0] <= q[i][0]) break;
      [q[p], q[i]] = [q[i], q[p]];
      i = p;
    }
  }
  pop(): [number, number] | null {
    const q = this.q;
    if (!q.length) return null;
    const top = q[0];
    const last = q.pop()!;
    if (q.length) {
      q[0] = last;
      for (let i = 0; ; ) {
        let m = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < q.length && q[c][0] < q[m][0]) m = c;
        if (m === i) break;
        [q[m], q[i]] = [q[i], q[m]];
        i = m;
      }
    }
    return top;
  }
}

/** 導航的轉彎提示 */
export type TurnKind = 'straight' | 'left' | 'right' | 'uturn' | 'ramp' | 'arrive';
export interface Turn {
  s: number;
  text: string;
  kind: TurnKind;
}

/** 路線的折線（[x, y, z]）、轉彎提示與總長 */
export function guide(city: City, route: { edge: Edge; forward: boolean }[], from: Near, lead: [number, number, number][] = [], to: Near | null = null): { points: [number, number, number][]; turns: Turn[]; gate: Gate | null } {
  const points: [number, number, number][] = [...lead];
  const turns: Turn[] = [];
  let s = 0;
  const put = (x: number, y: number, z: number) => {
    const l = points.at(-1);
    const d = l ? Math.hypot(l[0] - x, l[2] - z) : Infinity;
    if (d < 1.5) return;
    if (l) s += d;
    points.push([x, y, z]);
  };
  for (let i = 1; i < lead.length; i++) s += Math.hypot(lead[i][0] - lead[i - 1][0], lead[i][2] - lead[i - 1][2]);
  put(from.x, from.y, from.z);
  route.forEach(({ edge: e, forward }, k) => {
    if (k) {
      const back = route[k - 1];
      const [ax, az] = dirAt(back.edge, back.forward, true);
      const [bx, bz] = dirAt(e, forward, false);
      // 右方是 (-dz, dx)；cross > 0 是右轉
      const angle = Math.atan2(ax * bz - az * bx, ax * bx + az * bz) * (180 / Math.PI);
      const junction = city.links[forward ? e.a : e.b].length > 2;
      const onto = e.name && e.name !== back.edge.name ? `進入${e.name}` : '';
      const ramp = e.cls === 7 && back.edge.cls !== 7;
      const text = ramp ? '進入匝道' : junction && Math.abs(angle) > 32 ? `${Math.abs(angle) > 140 ? '迴轉' : angle > 0 ? '右轉' : '左轉'}${onto && ` ${onto}`}` : onto && e.cls < 5 ? onto : '';
      if (text && s - (turns.at(-1)?.s ?? -99) > 12) turns.push({ s, text, kind: ramp ? 'ramp' : !(junction && Math.abs(angle) > 32) ? 'straight' : Math.abs(angle) > 140 ? 'uturn' : angle > 0 ? 'right' : 'left' });
    }
    const n = e.s.length;
    for (let j = 0; j < n; j++) {
      const i = (forward ? j : n - 1 - j) * 3;
      if (k === 0 && (forward ? e.s[j] < from.s : e.s[n - 1 - j] > from.s)) continue;
      // 目的地在這條路的中間：停在那裡，不要開到路底
      if (to && k === route.length - 1 && (forward ? e.s[j] > to.s : e.s[n - 1 - j] < to.s)) break;
      put(e.p[i], e.p[i + 2], e.p[i + 1]);
    }
  });
  if (to) put(to.x, to.y, to.z);
  const gate = route.at(-1)?.edge.gate ?? null;
  if (gate) turns.push({ s, text: `${gate.name}　國道 ${gate.route === 'n1s' ? '1 號南下' : '3 號北上'}`, kind: 'ramp' });
  return { points, turns, gate };
}

/** 土地使用格子解碼：每個位元組高 4 位是種類、低 4 位是重複次數 − 1 */
export function classes(data: string, n: number): Uint8Array {
  const raw = atob(data);
  const out = new Uint8Array(n * n);
  let k = 0;
  for (let i = 0; i < raw.length; i++) {
    const b = raw.charCodeAt(i);
    const m = (b & 15) + 1;
    out.fill(b >> 4, k, k + m);
    k += m;
  }
  return out;
}

/** 在節點上直直接下去的兩個路段（橋與引道、同一條路的前後段）；其他的是岔路或橫街 */
export function through(city: City, node: number): [Edge, Edge] | null {
  const list = [...new Set(city.links[node])].map((id) => city.edges[id]).filter((e) => e.a !== e.b);
  if (list.length < 2) return null;
  const out = list.map((e) => {
    const p = city.at(e, e.a === node ? Math.min(3, e.length / 2) : Math.max(e.length - 3, e.length / 2));
    return e.a === node ? [p.dx, p.dz] : [-p.dx, -p.dz];
  });
  let best = Infinity;
  let pair: [Edge, Edge] | null = null;
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const straight = -(out[i][0] * out[j][0] + out[i][1] * out[j][1]);
      if (straight < (list.length === 2 ? 0.5 : 0.93)) continue;
      const rank = (e: Edge) => (e.cls === 7 ? 3 : e.cls);
      const cost = Math.max(rank(list[i]), rank(list[j])) + (1 - straight) * 20;
      if (cost < best) [best, pair] = [cost, [list[i], list[j]]];
    }
  return pair;
}
