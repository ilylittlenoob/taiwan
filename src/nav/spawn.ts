import type { City, Edge, Near } from '../city/CityData';
import { clearance, lanesOf, parkable } from '../city/tile';
import { clamp } from '../core/math';
import type { RoadPath } from '../levels/RoadPath';
import { routeAt, type LevelDefinition } from '../levels/types';

/**
 * 出生在路上（純計算）：把任意一點變成「某條車道的中央、車頭朝行車方向」的位置。
 * 快速傳送、選地址出發、重置到最近道路都用這裡；測試在 Node 直接執行。
 * 方位角 heading 一律是度數，北 0、東 90。遊戲座標 x 向東、z 向南。
 */
export interface Landing {
  x: number;
  y: number;
  z: number;
  /** 繞 Y 軸，0 朝 +Z */
  yaw: number;
  /** 往車頭方向每公尺升高多少、往車身右方每公尺升高多少 */
  grade: number;
  bank: number;
  /** 路名；沒有名稱的路是等級 */
  name: string;
  heading: number;
  oneway: boolean;
  /** 指定的點到道路中心線的距離 */
  distance: number;
  /** 車道左右邊界：離車子的距離（公尺），測試用 */
  room: [number, number];
}

export interface LandingOptions {
  /** 希望的方位角；省略時依指定的點在路的哪一側決定（靠右行駛） */
  heading?: number;
  /** 玩家直接指定：國道主線、匝道、橋上、隧道也可以 */
  special?: boolean;
  /** 不開放汽車的路段編號（nocar.json） */
  nocar?: ReadonlySet<number>;
  /** 這個位置被車子或障礙物佔住 */
  blocked?: (p: Landing) => boolean;
  range?: number;
  /** 車子目前的高度：立體交叉時先找同一層的路（重置到最近道路用） */
  y?: number;
}

/** 距離路口至少這麼遠（從路口中心算；大路口從路口鋪面的邊緣再退 4 m） */
export const JUNCTION = 15;
/** 沿路往前找空位的上限 */
const WALK = 260;
/** 車身半寬加一點餘裕 */
const BODY = 1.05;
export const CLASS_NAMES = ['國道', '快速道路', '省道', '縣道', '市區道路', '巷道', '小巷', '匝道'];

const DEG = 180 / Math.PI;
export const headingOf = (dx: number, dz: number): number => (Math.atan2(dx, -dz) * DEG + 360) % 360;
export const yawOf = (heading: number): number => Math.atan2(Math.sin(heading / DEG), -Math.cos(heading / DEG));
/** 方位角的文字：「東北」 */
export const compass = (heading: number): string => ['北', '東北', '東', '東南', '南', '西南', '西', '西北'][Math.round((((heading % 360) + 360) % 360) / 45) % 8];

/** 這條路可以當出生點 */
export function drivable(e: Edge, o: LandingOptions = {}): boolean {
  if (o.nocar?.has(e.id)) return false;
  return o.special ? true : e.cls > 0 && e.cls !== 7 && !e.gate && !e.bridge && !e.tunnel;
}

/** 車道中央到路中心線的距離（行進方向的右側為正），以及車道的左右邊界 */
export function laneOf(e: Edge, half: number): { at: number; from: number; to: number } {
  const lanes = lanesOf(e);
  if (e.oneway) {
    // 最右邊的車道
    const w = (e.half * 2 - 1) / lanes;
    const at = -e.half + 0.5 + (lanes - 0.5) * w;
    return { at: clamp(at, -Math.max(0, half - BODY), Math.max(0, half - BODY)), from: Math.max(-half, at - w / 2), to: Math.min(half, at + w / 2) };
  }
  // 沒有畫中線的窄巷：盡量靠右，但不超出路面
  if (half < 3) return { at: Math.max(0, Math.min(half * 0.42, half - BODY)), from: -half, to: half };
  const n = parkable(e) ? Math.max(1, lanes - 1) : lanes;
  const w = (e.half - (parkable(e) ? 2.5 : 0.4)) / n;
  return { at: Math.min(w / 2, half - BODY), from: 0, to: Math.min(half, w) };
}

/** 路段上里程 s、行進方向 forward 的出生位置 */
function onEdge(city: City, e: Edge, s: number, forward: boolean, distance: number): Landing {
  const p = city.at(e, s);
  // 車子有長度：方向與坡度取前後輪之間
  const [a, b] = [city.at(e, Math.max(0, s - 1.4)), city.at(e, Math.min(e.length, s + 1.4))];
  const k = forward ? 1 : -1;
  const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const [dx, dz] = [((b.x - a.x) / l) * k, ((b.z - a.z) / l) * k];
  const lane = laneOf(e, p.half);
  const d = lane.at;
  // bank 是往路段方向右側每公尺升高多少
  const bank = p.bank * k;
  return {
    x: p.x - dz * d, y: p.y + bank * d, z: p.z + dx * d, yaw: Math.atan2(dx, dz), grade: ((b.y - a.y) / l) * k, bank,
    name: e.name || CLASS_NAMES[e.cls], heading: headingOf(dx, dz), oneway: e.oneway, distance, room: [d - lane.from, lane.to - d],
  };
}

/** 路口：三條以上的路，或有號誌 */
const junction = (city: City, node: number) => city.links[node].length >= 3 || city.signals.has(node);

/** 這條路段可以停的里程範圍（避開兩端的路口） */
function clear(city: City, e: Edge): [number, number] {
  const cut = (node: number) => (junction(city, node) ? Math.max(JUNCTION, clearance(city, e, node) + 4) : 3);
  return [cut(e.a), e.length - cut(e.b)];
}

/** 從路口直直接下去的路段 */
function ahead(city: City, e: Edge, forward: boolean, o: LandingOptions): { edge: Edge; forward: boolean } | null {
  const node = forward ? e.b : e.a;
  const dir = (g: Edge, out: boolean): [number, number] => {
    // out：離開 node 的方向
    const p = g.p;
    const start = g.a === node;
    const n = p.length;
    const [x0, z0, x1, z1] = start ? [p[0], p[1], p[3], p[4]] : [p[n - 3], p[n - 2], p[n - 6], p[n - 5]];
    const l = (Math.hypot(x1 - x0, z1 - z0) || 1) * (out ? 1 : -1);
    return [(x1 - x0) / l, (z1 - z0) / l];
  };
  const from = dir(e, false);
  let best: { edge: Edge; forward: boolean } | null = null;
  let score = -0.2;
  for (const id of city.links[node]) {
    const g = city.edges[id];
    const f = g.a === node;
    if (g === e || (g.oneway && !f) || !drivable(g, o)) continue;
    const to = dir(g, true);
    const v = from[0] * to[0] + from[1] * to[1] + (g.name && g.name === e.name ? 0.4 : 0);
    if (v > score) [best, score] = [{ edge: g, forward: f }, v];
  }
  return best;
}

/**
 * 城市：最近的可行駛道路上的出生位置。
 * 太靠近路口、被佔住時沿行車方向往前找；前面沒有空位就換旁邊的下一條路。
 */
export function cityLanding(city: City, x: number, z: number, o: LandingOptions = {}): Landing | null {
  const range = o.range ?? 3000;
  const tried = new Set<Edge>();
  let first: Near | null = null;
  for (let n = 0; n < 14; n++) {
    const ok = (e: Edge) => !tried.has(e) && drivable(e, o);
    const q = (o.y === undefined ? null : city.nearest(x, z, o.y, 60, ok, 3)) ?? city.nearest(x, z, null, range, ok);
    if (!q) break;
    first ??= q;
    // 換了好幾條路還是不行：離原本指定的地方太遠就不要了
    if (n && q.distance > first.distance + 250) break;
    tried.add(q.edge);
    const hit = along(city, q, x, z, o, first.distance);
    if (hit) return hit;
  }
  return null;
}

function along(city: City, q: Near, x: number, z: number, o: LandingOptions, distance: number): Landing | null {
  const e = q.edge;
  const right = (x - q.x) * -q.dz + (z - q.z) * q.dx;
  let forward = right >= 0;
  if (o.heading !== undefined) forward = Math.sin(o.heading / DEG) * q.dx - Math.cos(o.heading / DEG) * q.dz >= 0;
  if (e.oneway) forward = true;
  let at: { edge: Edge; forward: boolean } | null = { edge: e, forward };
  let s = q.s;
  let walked = 0;
  const seen = new Set<Edge>();
  // 指定的點剛好在路口：先看同一條路上最近的合格位置（往後退也可以），再一路往前
  const [lo, hi] = clear(city, e);
  if (lo <= hi) {
    const near = clamp(s, lo, hi);
    const p = onEdge(city, e, near, forward, distance);
    if (!o.blocked?.(p)) return p;
    s = near;
  }
  while (at && walked < WALK && !seen.has(at.edge)) {
    const { edge, forward: f } = at;
    seen.add(edge);
    const [a, b] = clear(city, edge);
    for (; f ? s <= edge.length : s >= 0; s += f ? 3 : -3, walked += 3) {
      if (s < a || s > b) continue;
      const p = onEdge(city, edge, s, f, distance);
      if (!o.blocked?.(p)) return p;
      if (walked > WALK) return null;
    }
    at = ahead(city, edge, f, o);
    if (at) s = at.forward ? 0 : at.edge.length;
  }
  return null;
}

/** 只有一條路的關卡：山路（雙向）與國道（只有行車方向） */
export function roadLanding(road: RoadPath, def: LevelDefinition, x: number, z: number, o: LandingOptions = {}): Landing | null {
  const q = road.nearest(x, z);
  const distance = Math.hypot(x - q.sample.x, z - q.sample.z);
  const m = def.motorway;
  const per = road.length / road.segments;
  const name = def.motorway ? `國${def.motorway.ref} ${def.motorway.route}` : (def.roads ? routeAt(def, q.sample.s) : (def.route ?? def.name));
  // 服務區：停車場靠近入口的車道，不在主線上
  const lot = m && def.lots?.find((l) => l.kind === 'service' && Math.abs(road.at(q.index).s - l.s) < l.length / 2 + 40 && q.offset * l.side > road.w.edge - 1 && q.offset * l.side < road.w.edge + l.depth + 60);
  let forward = true;
  if (!m) {
    const p = q.sample;
    forward = o.heading === undefined ? q.offset >= 0 : Math.sin(o.heading / DEG) * p.fx - Math.cos(o.heading / DEG) * p.fz >= 0;
  }
  const at = (i: number): Landing => {
    const [a, b] = [road.at(i - 1), road.at(i + 1)];
    const p = road.at(i);
    const k = forward ? 1 : -1;
    const base = { yaw: Math.atan2(p.fx * k, p.fz * k), grade: ((b.y - a.y) / (2 * per)) * k, heading: headingOf(p.fx * k, p.fz * k), oneway: !!m, distance };
    if (lot) {
      const d = road.w.edge + 12;
      const [px, , pz] = road.point(i, lot.side * d);
      return { ...base, x: px, y: road.point(i, lot.side * road.w.edge)[1] + 0.07, z: pz, bank: 0, name: lot.name, room: [4, 4] };
    }
    const lane = road.w.spawn;
    const [px, py, pz] = road.point(i, lane * k);
    return { ...base, x: px, y: py, z: pz, bank: p.bank * k, name, room: m ? [1.875, 1.875] : [lane, road.w.lane - lane] };
  };
  const from = (def.tunnels ?? []).concat(def.motorway ? def.motorway.bridges.map((b) => [b.from, b.to] as [number, number]) : []);
  const banned = (i: number) => {
    const s = road.at(i).s;
    return !o.special && !lot && from.some(([a, b]) => s > a - 5 && s < b + 5);
  };
  const end = 14;
  const step = forward ? 1 : -1;
  const start = clamp(lot ? road.nearestS(lot.s) - 20 : q.index, end, road.segments - end);
  for (const dir of [step, -step])
    for (let i = start; i >= end && i <= road.segments - end && Math.abs(i - start) < (banned(start) ? 2500 : WALK / 2); i += dir) {
      if (banned(i)) continue;
      const p = at(i);
      if (!o.blocked?.(p)) return p;
    }
  return null;
}
