import { clamp, smoothstep } from '../core/math';

/**
 * 城市關卡的資料與純計算：路網、地面高度、最近的街道、路線規劃。不依賴 DOM，worker 與測試共用。
 * 資料由 tools/build-city.py 產生（public/levels/hsinchu/）。
 */
export interface CityInfo {
  source: string[];
  base: number;
  /** 區域座標原點的 TM2（TWD97）座標 */
  origin: { x: number; y: number };
  bounds: [number, number, number, number];
  tile: number;
  classCell: number;
  heights: { x: number; z: number; cell: number; nx: number; nz: number };
  far: { x: number; z: number; cell: number; nx: number; nz: number };
  /** 公開版的起點（虛構的家，竹東市區） */
  home: [number, number];
  places: { name: string; at: [number, number] }[];
}

/** 原始路段：起點、終點、等級、旗標（1 單行、2 橋）、路名、[x, z, y]（0.1 m、0.1 m、1 cm）…、國道交接 [路線, 里程, 交流道] */
type RawEdge = [number, number, number, number, number, number[], [string, number, string]?];
export interface CityRoads {
  classes: string[];
  half: [number, number][];
  names: string[];
  nodes: number;
  signals: number[];
  edges: RawEdge[];
}

/** 一塊 500 m 的土地使用（RLE）、建築 [種類, 樓層, x, z…]（0.1 m）、店面 [種類, x, z] */
export interface CityTileData {
  c: string;
  b: number[][];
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
  name: string;
  half: number;
  /** 頂點 x、z、y 交錯 */
  p: Float32Array;
  /** 各頂點的里程 */
  s: Float32Array;
  length: number;
  gate: Gate | null;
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

export interface Near {
  edge: Edge;
  /** 沿路段的里程與路面高度 */
  s: number;
  x: number;
  z: number;
  y: number;
  distance: number;
  /** 路段方向（單位向量） */
  dx: number;
  dz: number;
}

/** 平面道路把地面整平的範圍：路緣外 FLAT 公尺內和路面等高，再用 FADE 公尺接回地形 */
const FLAT = 4;
const FADE = 14;
export const REACH = FLAT + FADE;
const BIN = 50;
/** 規劃路線用的平均車速（km/h） */
const SPEED = [95, 75, 48, 42, 36, 24, 13, 45];

export class City {
  readonly edges: Edge[];
  /** 每個節點接著的路段 */
  readonly links: number[][];
  readonly node: Float32Array;
  readonly signals: Set<number>;
  /** 節點上最寬的平面道路半寬 */
  readonly span: Float32Array;
  readonly pads: Pad[] = [];
  private readonly bins = new Map<number, number[]>();

  constructor(
    readonly info: CityInfo,
    roads: CityRoads,
    private readonly heights: Uint16Array,
  ) {
    this.links = Array.from({ length: roads.nodes }, () => []);
    this.node = new Float32Array(roads.nodes * 3);
    this.span = new Float32Array(roads.nodes);
    this.signals = new Set(roads.signals);
    this.edges = roads.edges.map((r, id) => {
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
      const half = roads.half[cls][flags & 1];
      this.links[a].push(id);
      if (b !== a) this.links[b].push(id);
      this.node.set(p.subarray(0, 3), a * 3);
      this.node.set(p.subarray(n * 3 - 3), b * 3);
      this.span[a] = Math.max(this.span[a], half);
      this.span[b] = Math.max(this.span[b], half);
      return { id, a, b, cls, oneway: !!(flags & 1), bridge: !!(flags & 2), name: roads.names[name] ?? '', half, p, s, length: s[n - 1], gate: gate ? { route: gate[0], s: gate[1], name: gate[2] } : null };
    });
    for (const e of this.edges)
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
    return sum / 100;
  }

  /** 這一格附近的路段線段 [路段, 第幾段, …] */
  private around(x: number, z: number): number[] {
    return this.bins.get((Math.floor(x / BIN) + 2000) * 4096 + Math.floor(z / BIN) + 2000) ?? [];
  }

  /** 整平道路與家之後的地面；road 是到最近平面道路邊緣的距離（路面上為負） */
  ground(x: number, z: number): { y: number; road: number } {
    const base = this.terrain(x, z);
    let sum = 0;
    let weight = 0;
    let top = 0;
    let road = Infinity;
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
      if (e.bridge) continue;
      const k = list[q + 1] * 3;
      const p = e.p;
      const dx = p[k + 3] - p[k];
      const dz = p[k + 4] - p[k + 1];
      const t = clamp(((x - p[k]) * dx + (z - p[k + 1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      add(Math.hypot(x - p[k] - dx * t, z - p[k + 1] - dz * t), e.half, p[k + 2] + (p[k + 5] - p[k + 2]) * t);
    }
    for (const p of this.pads) {
      const dx = p.x1 - p.x0;
      const dz = p.z1 - p.z0;
      const t = clamp(((x - p.x0) * dx + (z - p.z0) * dz) / (dx * dx + dz * dz), 0, 1);
      add(Math.hypot(x - p.x0 - dx * t, z - p.z0 - dz * t), p.half, p.y);
    }
    return { y: weight ? base + (sum / weight - base) * top : base, road };
  }

  /** 最近的街道。y 有值時，忽略高度差 4 m 以上的（橋上與橋下）；range 是最遠距離 */
  nearest(x: number, z: number, y: number | null = null, range = 60, accept?: (e: Edge) => boolean): Near | null {
    let best: Near | null = null;
    const seen = new Set<number>();
    for (let r = 0; r <= range + BIN; r += BIN) {
      const n = r / BIN;
      const [ci, cj] = [Math.floor(x / BIN), Math.floor(z / BIN)];
      for (let j = -n; j <= n; j++)
        for (let i = -n; i <= n; i++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== n) continue;
          const list = this.bins.get((ci + i + 2000) * 4096 + cj + j + 2000);
          if (!list) continue;
          for (let q = 0; q < list.length; q += 2) {
            const e = this.edges[list[q]];
            const key = list[q] * 512 + list[q + 1];
            if (seen.has(key) || (accept && !accept(e))) continue;
            seen.add(key);
            const k = list[q + 1] * 3;
            const p = e.p;
            const dx = p[k + 3] - p[k];
            const dz = p[k + 4] - p[k + 1];
            const l = Math.hypot(dx, dz) || 1;
            const t = clamp(((x - p[k]) * dx + (z - p[k + 1]) * dz) / (l * l), 0, 1);
            const [px, pz, py] = [p[k] + dx * t, p[k + 1] + dz * t, p[k + 2] + (p[k + 5] - p[k + 2]) * t];
            if (y !== null && Math.abs(py - y) > 4) continue;
            const distance = Math.hypot(x - px, z - pz);
            if (distance <= range && (!best || distance < best.distance)) best = { edge: e, s: e.s[list[q + 1]] + l * t, x: px, z: pz, y: py, distance, dx: dx / l, dz: dz / l };
          }
        }
      if (best && (best as Near).distance < r) break;
    }
    return best;
  }

  /** 路段上里程 s 的位置與方向 */
  at(e: Edge, s: number): { x: number; z: number; y: number; dx: number; dz: number } {
    let i = 0;
    while (i < e.s.length - 2 && e.s[i + 1] < s) i++;
    const k = i * 3;
    const l = e.s[i + 1] - e.s[i] || 1;
    const t = clamp((s - e.s[i]) / l, 0, 1);
    const p = e.p;
    return { x: p[k] + (p[k + 3] - p[k]) * t, z: p[k + 1] + (p[k + 4] - p[k + 1]) * t, y: p[k + 2] + (p[k + 5] - p[k + 2]) * t, dx: (p[k + 3] - p[k]) / l, dz: (p[k + 4] - p[k + 1]) / l };
  }

  /** 從某個位置開到第一個符合 goal 的路段，回傳依序的路段與方向（依時間最短；遵守單行道） */
  route(from: Near, goal: (e: Edge) => boolean): { edge: Edge; forward: boolean }[] | null {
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
    push(start.b, (start.length - from.s) * slow(start), start, true, -1);
    if (!start.oneway) push(start.a, from.s * slow(start), start, false, -1);
    const done = new Set<number>();
    for (let q = heap.pop(); q; q = heap.pop()) {
      const [c, n] = q;
      if (done.has(n)) continue;
      done.add(n);
      const back = prev.get(n)!;
      if (goal(back.edge)) {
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
        if ((!forward && e.oneway) || e.id === back.edge.id) continue;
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
export interface Turn {
  s: number;
  text: string;
}

/** 路線的折線（[x, y, z]）、轉彎提示與總長 */
export function guide(city: City, route: { edge: Edge; forward: boolean }[], from: Near, lead: [number, number, number][] = []): { points: [number, number, number][]; turns: Turn[]; gate: Gate | null } {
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
      if (text && s - (turns.at(-1)?.s ?? -99) > 12) turns.push({ s, text });
    }
    const n = e.s.length;
    for (let j = 0; j < n; j++) {
      const i = (forward ? j : n - 1 - j) * 3;
      if (k === 0 && (forward ? e.s[j] < from.s : e.s[n - 1 - j] > from.s)) continue;
      put(e.p[i], e.p[i + 2], e.p[i + 1]);
    }
  });
  const gate = route.at(-1)?.edge.gate ?? null;
  if (gate) turns.push({ s, text: `${gate.name}　國道 ${gate.route === 'n1s' ? '1 號南下' : '3 號北上'}` });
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

/**
 * 號誌：同一個路口（約 60 m 內的節點）同步。axis 是車子的行進方向；
 * 每個路口兩個時相，各綠燈 24 秒、黃燈 3 秒、全紅 2 秒。
 */
export function signal(x: number, z: number, dx: number, dz: number, time: number): 'green' | 'yellow' | 'red' {
  const [ci, cj] = [Math.round(x / 60), Math.round(z / 60)];
  const h = Math.abs(Math.imul(ci, 73856093) ^ Math.imul(cj, 19349663)) % 58;
  // 竹科與市區的主要道路大致是西北—東南、東北—西南走向
  const phase = Math.abs(dx + dz) > Math.abs(dx - dz) ? 0 : 29;
  const t = (time + h + phase) % 58;
  return t < 24 ? 'green' : t < 27 ? 'yellow' : 'red';
}
