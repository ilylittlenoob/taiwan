import { clamp } from '../core/math';
import { dirAt, type City, type Edge } from './CityData';

/**
 * 路口（純計算）：哪些節點是同一個路口、號誌的時相、行人號誌、幹道的連續綠燈。
 * 路口的每個方向分成幾組，同一組只有「對向」或「並排同向」，不同組不會同時綠燈。
 * 畫面上的燈號、車流、行人、掃描都讀這裡，不可各算各的。
 */
export interface Approach {
  edge: Edge;
  /** 沿路段正方向開進路口 */
  forward: boolean;
  node: number;
  /** 行進方向 */
  dx: number;
  dz: number;
  /** 時相的組別；-1 沒有號誌（小巷，停下來讓幹道） */
  group: number;
  /** 有左轉箭頭：綠燈時不可左轉，要等箭頭 */
  arrow: boolean;
}
/** 路口的一條腿（行人穿越線在這裡） */
export interface Leg {
  edge: Edge;
  node: number;
  /** 行人可以走的時相；-1 沒有 */
  walk: number;
}
export interface Phase {
  group: number;
  kind: 'through' | 'left';
  /** 這個時相由週期的第幾秒開始、綠燈與黃燈幾秒；之後全紅 ALL_RED 秒 */
  from: number;
  green: number;
  yellow: number;
}
export interface Junction {
  id: number;
  nodes: number[];
  approaches: Approach[];
  legs: Leg[];
  phases: Phase[];
  cycle: number;
  /** 幹道連續綠燈的時間差（秒） */
  offset: number;
  /** 半夜改成閃光號誌（沒有左轉箭頭的小路口） */
  flash: boolean;
}
/** 車子要通過的一塊：一個路口，或靠得很近的幾個岔路 */
export interface Zone {
  id: number;
  nodes: Set<number>;
  junction: Junction | null;
}

export type Light = 'green' | 'yellow' | 'red' | 'flash-yellow' | 'flash-red';
export type Turn = 'left' | 'straight' | 'right';
export const ALL_RED = 2;
/** 幹道直行的綠燈秒數，依等級 */
const GREEN = [45, 45, 42, 34, 28, 18, 12, 24];
const LEFT_GREEN = 13;
/** 共用的週期：同一條幹道上的路口週期要一樣，綠燈才接得起來 */
const CYCLES = [70, 90, 120, 150, 180];
const WALK_SPEED = 1.1;

const turned = (ax: number, az: number, bx: number, bz: number) => Math.atan2(ax * bz - az * bx, ax * bx + az * bz);
/** 由行進方向 a 轉到 b：右轉角度為正 */
export function turnOf(a: readonly [number, number], b: readonly [number, number]): Turn {
  const w = turned(a[0], a[1], b[0], b[1]);
  return Math.abs(w) < 0.62 ? 'straight' : w > 0 ? 'right' : 'left';
}
/** 兩個行進方向會不會在路口裡交叉（對向與同向不會） */
const crosses = (a: Approach, b: Approach) => {
  const w = Math.abs(turned(a.dx, a.dz, b.dx, b.dz));
  return w > 0.56 && w < Math.PI - 0.56;
};

/** 進路口的方向：取最後 12 m 的平均，路口前微彎的路才不會分錯組 */
function heading(city: City, e: Edge, forward: boolean): [number, number] {
  const [p, q] = forward ? [city.at(e, Math.max(0, e.length - 12)), city.at(e, e.length)] : [city.at(e, Math.min(e.length, 12)), city.at(e, 0)];
  const l = Math.hypot(q.x - p.x, q.z - p.z);
  return l > 0.5 ? [(q.x - p.x) / l, (q.z - p.z) / l] : dirAt(e, forward, true);
}

class Union {
  private readonly up = new Map<number, number>();
  find(n: number): number {
    let r = n;
    for (let u = this.up.get(r); u !== undefined && u !== r; u = this.up.get(r)) r = u;
    this.up.set(n, r);
    return r;
  }
  join(a: number, b: number): void {
    const [x, y] = [this.find(a), this.find(b)];
    if (x !== y) this.up.set(Math.max(x, y), Math.min(x, y));
  }
}

export function planJunctions(city: City): { junctions: Junction[]; zones: Map<number, Zone> } {
  const { edges, links } = city;
  const real = (n: number) => links[n].length > 2;
  const lit = new Set([...city.signals].filter(real));
  // ── 同一個路口的節點：分隔島兩側的幾個節點，中間只隔一小段路 ──
  const groups = new Union();
  const split = (n: number) => links[n].some((id) => edges[id].oneway && edges[id].cls <= 4);
  // 兩個號誌路口之間停不下一台車：一定是同一組號誌，不然兩邊輪流紅燈，車子永遠過不去
  const wide = (n: number, e: Edge) => Math.max(...links[n].map((id) => (edges[id] === e ? 0 : edges[id].half)));
  for (const n of lit)
    for (const id of links[n]) {
      // 中間可能還有幾個只是轉折的節點
      let e = edges[id];
      let at = e.a === n ? e.b : e.a;
      let d = e.length;
      for (let k = 0; k < 6 && links[at].length === 2 && d < 40; k++) {
        e = edges[links[at][0] === e.id ? links[at][1] : links[at][0]];
        at = e.a === at ? e.b : e.a;
        d += e.length;
      }
      if (e.cls && at !== n && lit.has(at) && d < wide(n, edges[id]) + wide(at, e) + 13) groups.join(n, at);
    }
  for (const n of [...lit]) {
    const near = [{ n, d: 0 }];
    for (let q = near.pop(); q; q = near.pop())
      for (const id of links[q.n]) {
        const e = edges[id];
        const o = e.a === q.n ? e.b : e.a;
        const d = q.d + e.length;
        if (e.cls > 4 || e.cls === 0 || e.length > 34 || d > 48 || e.bridge || e.tunnel || o === n || groups.find(o) === groups.find(n)) continue;
        if (!lit.has(o) && !(real(o) && split(o) && split(n))) continue;
        groups.join(n, o);
        lit.add(o);
        near.push({ n: o, d });
      }
  }
  const sets = new Map<number, number[]>();
  for (const n of lit) {
    const r = groups.find(n);
    const l = sets.get(r);
    if (l) l.push(n);
    else sets.set(r, [n]);
  }
  const junctions: Junction[] = [];
  for (const nodes of sets.values()) {
    const j = phasesOf(city, junctions.length, nodes.sort((a, b) => a - b));
    if (j) junctions.push(j);
  }
  coordinate(city, junctions);

  // ── 通行區：號誌路口，加上其他岔路口；隔不到一台車的岔路口併在一起 ──
  const zones = new Map<number, Zone>();
  for (const junction of junctions) {
    const z: Zone = { id: junction.id, nodes: new Set(junction.nodes), junction };
    for (const n of junction.nodes) zones.set(n, z);
  }
  let next = junctions.length;
  const close = new Union();
  for (const e of edges) if (e.length < 11 && e.a !== e.b && real(e.a) && real(e.b) && !zones.has(e.a) && !zones.has(e.b)) close.join(e.a, e.b);
  const rest = new Map<number, Zone>();
  for (let n = 0; n < links.length; n++) {
    if (!real(n) || zones.has(n)) continue;
    const r = close.find(n);
    let z = rest.get(r);
    if (!z) rest.set(r, (z = { id: next++, nodes: new Set(), junction: null }));
    z.nodes.add(n);
    zones.set(n, z);
  }
  return { junctions, zones };
}

function phasesOf(city: City, id: number, nodes: number[]): Junction | null {
  const { edges, links } = city;
  const own = new Set(nodes);
  const approaches: Approach[] = [];
  const legs: Leg[] = [];
  const out: { edge: Edge; dx: number; dz: number }[] = [];
  // 路口裡面的一小段路（中間可能有幾個只是轉折的節點）：進來時已經看過燈號，不再停第二次
  const inner = (e: Edge, node: number) => {
    let at = e.a === node ? e.b : e.a;
    let d = e.length;
    for (let k = 0; k < 6 && links[at].length === 2 && !own.has(at) && d < 40; k++) {
      e = edges[links[at][0] === e.id ? links[at][1] : links[at][0]];
      at = e.a === at ? e.b : e.a;
      d += e.length;
    }
    return own.has(at) && d < 48;
  };
  for (const node of nodes)
    for (const e of new Set(links[node].map((i) => edges[i]))) {
      if (inner(e, node) || e.cls === 0) continue;
      const forward = e.b === node;
      const [dx, dz] = heading(city, e, forward);
      legs.push({ edge: e, node, walk: -1 });
      if (!e.oneway || forward) approaches.push({ edge: e, forward, node, dx, dz, group: -1, arrow: false });
      if (!e.oneway || !forward) out.push({ edge: e, dx: -dx, dz: -dz });
    }
  if (approaches.length < 2 || legs.length < 3) return null;
  const rank = (e: Edge) => (e.cls === 7 ? 3.5 : e.cls) * 100 - e.half;
  const list: Approach[][] = [];
  for (const a of [...approaches].sort((p, q) => rank(p.edge) - rank(q.edge) || p.edge.id - q.edge.id)) {
    let g = list.findIndex((l) => l.every((o) => !crosses(a, o)));
    if (g < 0) {
      // 已經有三組：小路不再加時相，停下來讓幹道
      if (list.length >= 3 || (list.length >= 2 && a.edge.cls >= 5)) continue;
      g = list.push([]) - 1;
    }
    a.group = g;
    list[g].push(a);
  }
  if (list.length < 2) {
    // 只有一個方向有號誌（行人穿越道）：小路當成第二組
    const side = approaches.filter((a) => a.group < 0);
    if (!side.length) return null;
    side.forEach((a) => (a.group = 1));
    list.push(side);
  }
  const phases: Phase[] = [];
  list.forEach((l, group) => {
    const top = l.reduce((a, b) => (rank(b.edge) < rank(a.edge) ? b : a)).edge;
    const yellow = clamp(Math.round(top.limit / 20 + 0.5), 3, 5);
    // 對向的車多、路又寬：左轉另外給箭頭
    const facing = l.some((a) => l.some((b) => a.dx * b.dx + a.dz * b.dz < -0.8));
    const wide = l.some((a) => a.edge.lanes >= 3 || (a.edge.lanes >= 2 && a.edge.cls <= 3));
    const left = l.some((a) => out.some((o) => o.edge !== a.edge && turnOf([a.dx, a.dz], [o.dx, o.dz]) === 'left'));
    // 橫越這條路的行人要走得完
    const cross = Math.max(...legs.filter((g) => !l.some((a) => a.edge === g.edge)).map((g) => (g.edge.half * 2) / WALK_SPEED + 4), 0);
    phases.push({ group, kind: 'through', from: 0, green: Math.max(GREEN[top.cls], Math.min(38, cross)), yellow });
    if (facing && wide && left) {
      l.forEach((a) => (a.arrow = true));
      phases.push({ group, kind: 'left', from: 0, green: LEFT_GREEN, yellow: 3 });
    }
  });
  for (const g of legs) {
    // 行人走在和車子平行的那個時相；要橫越的這條路必須是紅燈
    const mine = approaches.find((a) => a.edge === g.edge)?.group;
    const self = { ...dirOf(city, g), edge: g.edge } as unknown as Approach;
    let best = -1;
    phases.forEach((p, i) => {
      if (p.kind !== 'through' || p.group === mine || !list[p.group].every((a) => crosses(a, self))) return;
      if (best < 0 || p.green > phases[best].green) best = i;
    });
    g.walk = best;
  }
  const j: Junction = { id, nodes, approaches, legs, phases, cycle: 0, offset: 0, flash: !phases.some((p) => p.kind === 'left') };
  settle(j, 0);
  return j;
}

function dirOf(city: City, g: Leg): { dx: number; dz: number } {
  const [dx, dz] = heading(city, g.edge, g.edge.b === g.node);
  return { dx, dz };
}

/** 依週期排好各時相的開始時間；多出來的時間給幹道直行 */
function settle(j: Junction, cycle: number): void {
  const least = j.phases.reduce((s, p) => s + p.green + p.yellow + ALL_RED, 0);
  j.cycle = Math.max(cycle, least);
  j.phases[0].green += j.cycle - least;
  let t = 0;
  for (const p of j.phases) {
    p.from = t;
    t += p.green + p.yellow + ALL_RED;
  }
}

/** 連續綠燈：同一條幹道上的路口用同一個週期，綠燈依速限往前推 */
function coordinate(city: City, list: Junction[]): void {
  const roads = new Map<string, Junction[]>();
  const main = (j: Junction) => j.approaches.filter((a) => a.group === 0).reduce((a, b) => (b.edge.half > a.edge.half ? b : a)).edge;
  for (const j of list) {
    const e = main(j);
    const key = e.cls <= 4 && e.name ? e.name : '';
    const l = roads.get(key);
    if (l) l.push(j);
    else roads.set(key, [j]);
  }
  const round = (t: number) => CYCLES.find((c) => c >= t - 0.5) ?? Math.ceil(t);
  const named = new Map<string, Edge[]>();
  for (const e of city.edges) if (roads.has(e.name) && e.name && e.cls <= 4) {
    const l = named.get(e.name);
    if (l) l.push(e);
    else named.set(e.name, [e]);
  }
  for (const [name, l] of roads) {
    if (!name) {
      for (const j of l) {
        settle(j, round(j.cycle));
        j.offset = (j.id * 37) % j.cycle;
      }
      continue;
    }
    const chain = chainage(named.get(name)!);
    const cycle = round(Math.max(...l.map((j) => j.cycle)));
    for (const j of l) {
      settle(j, cycle);
      const at = j.nodes.map((n) => chain.get(n)).filter((v): v is number => v !== undefined);
      const s = at.length ? at.reduce((a, b) => a + b, 0) / at.length : 0;
      j.offset = (s / ((main(j).limit / 3.6) * 0.92)) % j.cycle;
    }
  }
}

/** 一條路上各節點由一端算起的距離 */
function chainage(edges: Edge[]): Map<number, number> {
  const next = new Map<number, Edge[]>();
  for (const e of edges) for (const n of [e.a, e.b]) {
    const l = next.get(n);
    if (l) l.push(e);
    else next.set(n, [e]);
  }
  const walk = (from: number) => {
    const d = new Map([[from, 0]]);
    let front = [from];
    while (front.length) {
      const wave = new Set<number>();
      for (const n of front) for (const e of next.get(n)!) {
        const o = e.a === n ? e.b : e.a;
        const s = d.get(n)! + e.length;
        if (s < (d.get(o) ?? Infinity) - 0.01) {
          d.set(o, s);
          wave.add(o);
        }
      }
      front = [...wave];
    }
    return d;
  };
  const out = new Map<number, number>();
  for (const n of next.keys()) {
    if (out.has(n)) continue;
    // 先找最遠的一端，再由那一端量起
    const a = walk(n);
    const end = [...a].reduce((p, q) => (q[1] > p[1] ? q : p))[0];
    for (const [k, v] of walk(end)) out.set(k, v);
  }
  return out;
}

const late = (hour: number) => hour >= 23.5 || hour < 5.5;
export const flashing = (j: Junction, hour: number) => j.flash && late(hour);

/** 某個方向現在的燈號；turn 是要怎麼走（有箭頭的路口左轉看箭頭） */
export function lightOf(j: Junction, a: Approach, turn: Turn, clock: number, hour: number): Light {
  if (a.group < 0) return 'flash-red';
  if (flashing(j, hour)) return a.group === 0 ? 'flash-yellow' : 'flash-red';
  const kind = a.arrow && turn === 'left' ? 'left' : 'through';
  const t = (((clock - j.offset) % j.cycle) + j.cycle) % j.cycle;
  const p = j.phases.find((q) => q.group === a.group && q.kind === kind)!;
  const at = t - p.from;
  return at >= 0 && at < p.green ? 'green' : at >= 0 && at < p.green + p.yellow ? 'yellow' : 'red';
}

/** 行人號誌：剩幾秒可以走（0 是紅燈）；閃光號誌時沒有燈 */
export function walkOf(j: Junction, g: Leg, clock: number, hour: number): { go: boolean; left: number; off: boolean } {
  if (flashing(j, hour) || g.walk < 0) return { go: false, left: 0, off: true };
  const t = (((clock - j.offset) % j.cycle) + j.cycle) % j.cycle;
  const p = j.phases[g.walk];
  const at = t - p.from;
  // 紅燈時倒數到下一次可以走
  return at >= 0 && at < p.green ? { go: true, left: p.green - at, off: false } : { go: false, left: (p.from - t + j.cycle) % j.cycle, off: false };
}
