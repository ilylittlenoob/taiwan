import { clamp, lerp } from '../core/math';
import { dirAt, type City, type Edge } from './CityData';
import { turnOf, type Approach, type Junction, type Turn, type Zone } from './junctions';
import { clearance, lanesOf, parkable } from './tile';

/**
 * 車道的幾何（純計算）：車道在路面上的位置、停止線、經過路口的曲線。
 * 里程 s 一律是「沿行進方向」，橫向以行進方向的右側為正。
 */
export interface Leg {
  edge: Edge;
  forward: boolean;
}
export interface Spot {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** 經過一個路口（或兩條路相接處）的曲線 */
export interface Curve {
  from: Leg;
  to: Leg;
  kind: Turn;
  zone: Zone | null;
  junction: Junction | null;
  /** 看哪一個方向的號誌 */
  approach: Approach | null;
  laneIn: number;
  laneOut: number;
  /** 曲線由 from 的這個里程開始、接到 to 的這個里程 */
  a0: number;
  b0: number;
  /** 車頭要停在 from 的這個里程以前（停止線） */
  line: number;
  /** x, y, z, 里程 */
  pts: Float32Array;
  length: number;
  /** 由停止線開始的整段 [x, y, z, 里程]，曲線以前的里程是負的；判斷會不會和別的車相撞用 */
  sweep: Float32Array;
  /** 兩段式左轉的第二段：在待轉區等橫向道路的綠燈再走 */
  after: Curve | null;
}

/** 有畫停止線、機車停等區的路口（和 tile.ts 的標線一致） */
export const marked = (city: City, e: Edge, node: number) =>
  city.signals.has(node) && city.links[node].length > 2 && !e.bridge && e.half >= 3 && e.length - clearance(city, e, e.a) - clearance(city, e, e.b) >= 24;
export const boxed = (city: City, e: Edge, node: number) => marked(city, e, node) && e.cls <= 4 && e.half > 4;

/** 車道中央離中心線多遠；half 是這裡的半寬。lane 可以是小數（換車道途中） */
export function laneOffset(e: Edge, half: number, lane: number, scooter: boolean, edge = e.left): number {
  const lanes = lanesOf(e);
  if (e.oneway) {
    const left = Math.max(0.5 - half, edge);
    const w = (half - 0.5 - left) / lanes;
    return scooter ? half - 1.1 - lane * 0.8 : left + (Math.min(lane, lanes - 1) + 0.5) * w;
  }
  // 有停車格的路，靠中間一點
  const parked = parkable(e);
  const n = Math.max(1, parked ? lanes - 1 : lanes);
  const w = (half - (parked ? 2.5 : 0.4)) / n;
  if (scooter) return parked ? half - 2.95 : half - 0.95 - (half > 5 ? lane * 0.8 : 0);
  return Math.max(half < 3.4 ? half * 0.42 : 1.25, (Math.min(lane, n - 1) + 0.5) * w);
}
/** 汽車可以開的車道數（外側有停車格時少一道） */
export const usable = (e: Edge) => Math.max(1, !e.oneway && parkable(e) ? lanesOf(e) - 1 : lanesOf(e));

/** 沿行進方向里程 s、離中心線 off 的位置 */
export function onLeg(city: City, { edge: e, forward }: Leg, s: number, off: number): Spot {
  const c = forward ? s : e.length - s;
  const p = city.at(e, c);
  // 路段中間也會有急彎：方向取前後 3 m 的平均，車子才不會瞬間轉向與橫移
  const [a, b] = [city.at(e, c - 3), city.at(e, c + 3)];
  const l = Math.hypot(b.x - a.x, b.z - a.z);
  const [dx, dz] = l > 0.5 ? [(b.x - a.x) / l, (b.z - a.z) / l] : [p.dx, p.dz];
  const k = forward ? 1 : -1;
  const d = off * k;
  return { x: p.x - dz * d, y: p.y + p.bank * d + 0.01, z: p.z + dx * d, yaw: Math.atan2(dx * k, dz * k) };
}
/** 沿行進方向里程 s 處，車道中央離中心線多遠 */
export function laneAt(city: City, leg: Leg, s: number, lane: number, scooter: boolean): number {
  const p = city.at(leg.edge, leg.forward ? s : leg.edge.length - s);
  return laneOffset(leg.edge, p.half, lane, scooter, p.left);
}
export const halfAt = (city: City, { edge: e, forward }: Leg, s: number) => city.at(e, forward ? s : e.length - s).half;

/** 曲線離節點多遠開始 */
const trim = (city: City, e: Edge, node: number) => Math.min(e.length * 0.45, Math.max(3.5, clearance(city, e, node) + 1));

/** 二次曲線：控制點是兩條車道延長線的交點；幾乎平行時取中點 */
function bezier(p: Spot, q: Spot): Float32Array {
  const [ax, az, bx, bz] = [Math.sin(p.yaw), Math.cos(p.yaw), Math.sin(q.yaw), Math.cos(q.yaw)];
  const cross = ax * bz - az * bx;
  const chord = Math.hypot(q.x - p.x, q.z - p.z);
  const n = clamp(Math.ceil(chord / 1.1), 4, 40);
  const pts = new Float32Array((n + 1) * 4);
  let ctrl: [number, number] | null = null;
  if (Math.abs(cross) > 0.25) {
    // 交點要在兩端之間，太遠會甩出去再折回來
    const k = ((q.x - p.x) * bz - (q.z - p.z) * bx) / cross;
    const [ix, iz] = [p.x + ax * k, p.z + az * k];
    const back = (q.x - ix) * bx + (q.z - iz) * bz;
    if (k > 0 && back > 0 && k < chord * 1.1 && back < chord * 1.1) ctrl = [ix, iz];
  }
  // 交點不合用：三次曲線，兩端都順著車道
  const h = chord * 0.36;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const at = (a: number, b: number, c: number, d: number, m?: number) => (m === undefined ? u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d : u * u * a + 2 * u * t * m + t * t * d);
    pts[i * 4] = at(p.x, p.x + ax * h, q.x - bx * h, q.x, ctrl?.[0]);
    pts[i * 4 + 1] = lerp(p.y, q.y, t);
    pts[i * 4 + 2] = at(p.z, p.z + az * h, q.z - bz * h, q.z, ctrl?.[1]);
    pts[i * 4 + 3] = i ? pts[i * 4 - 1] + Math.hypot(pts[i * 4] - pts[i * 4 - 4], pts[i * 4 + 2] - pts[i * 4 - 2]) : 0;
  }
  return pts;
}

/** 曲線上里程 u 的位置 */
export function onCurve(c: Curve, u: number): Spot {
  const { pts } = c;
  const n = pts.length / 4;
  let i = 0;
  while (i < n - 2 && pts[i * 4 + 7] < u) i++;
  const k = i * 4;
  const l = pts[k + 7] - pts[k + 3] || 1;
  const t = clamp((u - pts[k + 3]) / l, 0, 1);
  const yaw = (j: number) => {
    const q = clamp(j, 0, n - 2) * 4;
    return Math.atan2(pts[q + 4] - pts[q], pts[q + 6] - pts[q + 2]);
  };
  // 折線的方向在線段中點最準，中間內插
  const [a, b] = t < 0.5 ? [yaw(i - 1), yaw(i)] : [yaw(i), yaw(i + 1)];
  const f = t < 0.5 ? t + 0.5 : t - 0.5;
  return { x: lerp(pts[k], pts[k + 4], t), y: lerp(pts[k + 1], pts[k + 5], t), z: lerp(pts[k + 2], pts[k + 6], t), yaw: a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * f };
}

/** 由某個位置開始的曲線（進路口時用車子當下的位置重算，才不會跳） */
export function bend(c: Curve, start: Spot, end: Spot): Curve {
  const pts = bezier(start, end);
  return { ...c, pts, length: pts[pts.length - 1] };
}

/** 一條路的盡頭可以接到哪裡：經過路口裡面的短路段，不迴轉、不逆向、不違反轉向限制、不上國道 */
export function exits(city: City, leg: Leg): { to: Leg; kind: Turn; zone: Zone | null }[] {
  const { edges, links, zones, bans } = city;
  const node = leg.forward ? leg.edge.b : leg.edge.a;
  const zone = zones.get(node) ?? null;
  const from = dirAt(leg.edge, leg.forward, true);
  const out: { to: Leg; kind: Turn; zone: Zone | null }[] = [];
  const seen = new Set([node]);
  const look = (n: number, via: Edge, depth: number) => {
    const no = bans.get(n);
    for (const id of new Set(links[n])) {
      const e = edges[id];
      if (e === via || e === leg.edge || e.cls === 0) continue;
      const forward = e.a === n;
      if (!forward && e.oneway) continue;
      let banned = false;
      for (let i = 0; no && i < no.length; i += 2) if (no[i] === via.id && no[i + 1] === id) banned = true;
      if (banned) continue;
      const end = forward ? e.b : e.a;
      if (zone?.nodes.has(end) && zone.nodes.has(n)) {
        if (depth < 4 && !seen.has(end)) {
          seen.add(end);
          look(end, e, depth + 1);
        }
        continue;
      }
      const d = dirAt(e, forward, false);
      if (from[0] * d[0] + from[1] * d[1] < -0.7) continue;
      out.push({ to: { edge: e, forward }, kind: links[node].length === 2 && !zone ? 'straight' : turnOf(from, d), zone });
    }
  };
  look(node, leg.edge, 0);
  return out;
}

/** 依要轉的方向，可以用的車道（由內到外） */
export function lanesForTurn(leg: Leg, kind: Turn, n: number): [number, number] {
  const list = leg.edge.turns?.[leg.forward ? 1 : 0];
  if (list && list.length === n) {
    const bit = kind === 'left' ? 1 : kind === 'right' ? 4 : 2;
    const ok = list.flatMap((m, i) => (m & bit ? [i] : []));
    if (ok.length) return [ok[0], ok[ok.length - 1]];
  }
  return kind === 'left' ? [0, 0] : kind === 'right' ? [n - 1, n - 1] : [0, n - 1];
}

const backs = new WeakMap<City, Map<number, number>>();
/** 斜斜交叉的路口，停止線的位置可能已經伸進橫向的車道：車頭最前面只能停到哪裡才不會擋到人 */
function setBack(city: City, from: Leg, zone: Zone, line: number): number {
  let known = backs.get(city);
  if (!known) backs.set(city, (known = new Map()));
  const k = from.edge.id * 2 + (from.forward ? 1 : 0);
  const old = known.get(k);
  if (old !== undefined) return old;
  const near = new Set([...zone.nodes].flatMap((n) => city.links[n]));
  const e = from.edge;
  // 汽車的車道、靠右的機車
  const lanes: [number, boolean][] = [[0, false], [usable(e) - 1, false], [0, true]];
  const hit = (s: number) => lanes.some(([lane, scooter]) => {
    const p = onLeg(city, from, s, laneAt(city, from, s, lane, scooter));
    const [dx, dz] = [Math.sin(p.yaw), Math.cos(p.yaw)];
    for (const id of near) {
      const o = city.edges[id];
      if (o === e || o.length < 6) continue;
      const q = city.nearest(p.x, p.z, p.y, 12, (g) => g === o);
      if (q && Math.abs(q.dx * dx + q.dz * dz) < 0.85 && q.distance < q.half + 0.4 && q.s > 0.5 && q.s < o.length - 0.5) return true;
    }
    return false;
  });
  let d = 0;
  while (d < 12 && line - d > 7 && hit(line - d)) d += 1;
  known.set(k, d ? line - d : Infinity);
  return known.get(k)!;
}

/** 規劃經過路口的曲線。lane 是進路口時的車道；機車在大路口左轉走兩段式 */
export function planCurve(city: City, from: Leg, pick: { to: Leg; kind: Turn; zone: Zone | null }, lane: number, scooter: boolean, slot = 0): Curve {
  const { to, kind, zone } = pick;
  const [na, nb] = [from.forward ? from.edge.b : from.edge.a, to.forward ? to.edge.a : to.edge.b];
  const a0 = from.edge.length - trim(city, from.edge, na);
  const b0 = trim(city, to.edge, nb);
  const n = scooter ? 2 : usable(to.edge);
  const laneOut = scooter ? Math.min(lane, 1) : kind === 'left' ? 0 : kind === 'right' ? n - 1 : clamp(Math.round(lane), 0, n - 1);
  const junction = zone?.junction ?? null;
  const approach = junction?.approaches.find((a) => a.edge === from.edge && a.forward === from.forward) ?? null;
  const p = onLeg(city, from, a0, laneAt(city, from, a0, lane, scooter));
  const q = onLeg(city, to, b0, laneAt(city, to, b0, laneOut, scooter));
  const c = clearance(city, from.edge, na);
  const room = from.edge.length - c;
  const mark = !zone ? Infinity : marked(city, from.edge, na) ? room - (!scooter && boxed(city, from.edge, na) ? 8.7 : 4.6) : room - 1.2; // 路口前的路段很短時是負的：停止線其實在更前面那一段
  const line = zone && mark > 7 ? Math.min(mark, setBack(city, from, zone, room - (marked(city, from.edge, na) ? 4.6 : 1.2))) : mark;
  const base = { from, to, kind, zone, junction, approach, laneIn: lane, laneOut, a0, b0, line, after: null };
  const whole: Curve = { ...base, pts: new Float32Array(8), length: 0, sweep: new Float32Array(0) };
  if (scooter && kind === 'left' && junction && approach && approach.group >= 0 && from.edge.cls <= 4 && from.edge.half > 4.5) {
    // 待轉區：橫向道路（要左轉進去的方向）停止線前方
    const w = Math.atan2(Math.sin(q.yaw), Math.cos(q.yaw));
    const wait = junction.approaches.filter((a) => a.group >= 0 && a.group !== approach.group && a.dx * Math.sin(w) + a.dz * Math.cos(w) > 0.85).sort((a, b) => a.edge.cls - b.edge.cls)[0];
    const back = wait && wait.edge.length - clearance(city, wait.edge, wait.node) - 0.5;
    // 橫向道路要真的有停等區，不然待轉的機車會擋在人家的停止線前面
    if (wait && back > 1.5 && boxed(city, wait.edge, wait.node)) {
      const leg = { edge: wait.edge, forward: wait.forward };
      const s = Math.max(1, back - slot * 1.9);
      const hold = onLeg(city, leg, s, laneAt(city, leg, s, lane * 0.9, true));
      // 待轉區要在前方
      if ((hold.x - p.x) * Math.sin(p.yaw) + (hold.z - p.z) * Math.cos(p.yaw) > 4) {
        const second = swept(city, { ...bend({ ...whole, approach: wait, kind: 'straight' }, hold, q), a0: 0, line: 0 }, hold, scooter);
        return { ...swept(city, { ...bend(whole, p, hold), after: second }, p, scooter), kind: 'straight' };
      }
    }
  }
  return swept(city, bend(whole, p, q), p, scooter);
}

/** 判斷相撞用的整段：停止線到曲線起點、曲線、再沿出口的車道往前 6 m（車身還在那裡） */
function swept(city: City, c: Curve, p: Spot, scooter: boolean): Curve {
  const out: number[] = [];
  const n = Math.max(0, Math.min(14, Math.ceil((c.a0 - c.line) / 1.5)));
  for (let d = n * 1.5; d > 0; d -= 1.5) out.push(p.x - Math.sin(p.yaw) * d, p.y, p.z - Math.cos(p.yaw) * d, -d);
  out.push(...c.pts);
  if (!c.after) for (let d = 1.5; d <= 6 && c.b0 + d < c.to.edge.length; d += 1.5) {
    const q = onLeg(city, c.to, c.b0 + d, laneAt(city, c.to, c.b0 + d, c.laneOut, scooter));
    out.push(q.x, q.y, q.z, c.length + d);
  }
  return { ...c, sweep: new Float32Array(out) };
}

/** 兩條曲線的車身會不會互相碰到。b 只看里程 from 以後（前面的已經開過去了） */
export function conflict(a: Curve, wa: number, b: Curve, wb: number, from = 0): boolean {
  const [p, q] = [a.sweep, b.sweep];
  const same = a.from.edge === b.from.edge && a.from.forward === b.from.forward;
  // 同一條路並排出發的機車本來就靠得近
  const need = (wa + wb) / 2 + (same ? 0.1 : 0.45);
  const dist = (i: number, j: number) => Math.hypot(p[i] - q[j], p[i + 2] - q[j + 2]);
  // 同一條車道出發：跟著前車走就好；不同車道出發才看有沒有交叉
  if (same && dist(0, 0) < need) return false;
  for (let i = 0; i < p.length; i += 4) for (let j = 0; j < q.length; j += 4) if (q[j + 3] >= from - 1.5 && dist(i, j) < need) return true;
  return false;
}
