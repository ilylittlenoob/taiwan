import { clamp } from '../core/math';
import type { RoadPath } from './RoadPath';
import type { TerrainField } from './TerrainField';
import type { LevelDefinition } from './types';

/** 路邊設施的自動配置規則。純計算，畫面由 RoadMesh 與 Props 負責。 */

export type EdgeKind = 'rail' | 'wall' | 'concrete';

/** 駁坎最低與最高的高度 */
const WALL = { min: 0.85, max: 3.6 };

/** 路邊的完整規劃：種類與駁坎高度 */
export interface EdgePlan {
  kinds: EdgeKind[];
  /** 駁坎頂離路面的高度；非駁坎處為 0，交界處平滑漸變 */
  wall: number[];
}
/** 1 為道路右側，-1 為左側 */
export type Side = 1 | -1;

export interface Curve {
  start: number;
  end: number;
  apex: number;
  /** 彎心曲率，正為右彎 */
  k: number;
}

export interface RoadProp {
  kind: 'mirror' | 'curve' | 'route' | 'altitude' | 'speed' | 'summit' | 'km' | 'winding' | 'rockfall' | 'ice' | 'trail';
  index: number;
  side: Side;
  /** 1：給順向駕駛看；-1：給對向看 */
  facing: 1 | -1;
  text?: string;
  /** 彎道標誌：駕駛看到的彎向，1 為右 */
  turn?: 1 | -1;
  /** 反光鏡：急彎用兩面 */
  double?: boolean;
}

/** 靠山側是駁坎，臨谷側（或平緩處）是護欄。 */
export function planEdge(road: RoadPath, terrain: TerrainField | null, side: Side): EdgeKind[] {
  const n = road.samples.length;
  if (!terrain) return Array<EdgeKind>(n).fill('rail');
  const rel = road.samples.map((p, i) => {
    const [x, , z] = road.point(i, side * 10);
    return terrain.sample(x, z).height - p.y;
  });
  const kinds = rel.map((_, i): EdgeKind => {
    let sum = 0;
    for (let j = -5; j <= 5; j++) sum += rel[Math.min(n - 1, Math.max(0, i + j))];
    return sum / 11 > 1 ? 'wall' : 'rail';
  });
  // 太短的片段併入前一段，避免護欄與駁坎一直交替
  for (const r of runs(kinds)) {
    if (r.to - r.from < 14 && r.from > 0) kinds.fill(kinds[r.from - 1], r.from, r.to + 1);
  }
  return kinds;
}

/** 種類加上駁坎高度；highway 時部分長護欄改成水泥護欄。 */
export function planEdges(road: RoadPath, terrain: TerrainField | null, side: Side, highway = false): EdgePlan {
  const kinds = planEdge(road, terrain, side);
  const n = kinds.length;
  if (highway)
    for (const r of runs(kinds))
      if (r.kind === 'rail')
        for (let i = r.from + 20; i + 50 < r.to; i += 170) if (((i * 7919) >> 3) % 3 === 0) kinds.fill('concrete', i, i + 45);
  const raw = kinds.map((k, i) => {
    if (k !== 'wall' || !terrain) return 0;
    const [x, , z] = road.point(i, side * 11);
    // 坡面越高駁坎越高，但不完全跟滿，留一段自然邊坡
    return clamp((terrain.sample(x, z).height - road.at(i).y) * 0.6, WALL.min, WALL.max);
  });
  const wall = raw.map((_, i) => {
    let s = 0;
    for (let j = -4; j <= 4; j++) s += raw[clamp(i + j, 0, n - 1)] / 9;
    return s;
  });
  return { kinds, wall };
}

/** 把連續相同的種類合併成區段，to 包含在內。 */
export function runs(kinds: EdgeKind[]): { kind: EdgeKind; from: number; to: number }[] {
  const out: { kind: EdgeKind; from: number; to: number }[] = [];
  kinds.forEach((kind, i) => {
    const last = out[out.length - 1];
    if (last?.kind === kind) last.to = i;
    else out.push({ kind, from: i, to: i });
  });
  return out;
}

/** 找出需要警示的彎道：彎心半徑小於 minRadius。 */
export function findCurves(road: RoadPath, minRadius = 60): Curve[] {
  const out: Curve[] = [];
  let cur: Curve | null = null;
  road.samples.forEach(({ k }, i) => {
    if (Math.abs(k) < 1 / 110 || (cur && Math.sign(k) !== Math.sign(cur.k))) cur = null;
    if (Math.abs(k) < 1 / 110) return;
    if (!cur) out.push((cur = { start: i, end: i, apex: i, k }));
    cur.end = i;
    if (Math.abs(k) > Math.abs(cur.k)) {
      cur.k = k;
      cur.apex = i;
    }
  });
  return out
    .filter((c) => Math.abs(c.k) > 1 / minRadius)
    .map((c) => {
      // 髮夾彎的最大曲率可能偏一邊，反光鏡要放在彎的正中央
      const tight = [];
      for (let i = c.start; i <= c.end; i++) if (Math.abs(road.at(i).k) > Math.abs(c.k) * 0.8) tight.push(i);
      return { ...c, apex: tight[Math.floor(tight.length / 2)] };
    });
}

export function planProps(
  road: RoadPath,
  level: LevelDefinition,
  extra: { edges?: Record<Side, EdgePlan>; ice?: Float32Array } = {},
): RoadProp[] {
  const signs = level.signs;
  if (!signs) return [];
  const n = road.samples.length;
  const props: RoadProp[] = [];

  /** 位置被占用時往駕駛來向挪，確保標誌之間至少 14 m */
  const place = (p: RoadProp) => {
    for (let i = p.index, tries = 0; tries < 30; i -= p.facing, tries++) {
      if (i < 6 || i > n - 7) return;
      if (props.some((o) => o.side === p.side && Math.abs(o.index - i) < 7)) continue;
      props.push({ ...p, index: i });
      return;
    }
  };

  if (signs.summit) place({ kind: 'summit', index: n - 12, side: 1, facing: 1 });

  // 里程牌與登山口的位置固定，優先放
  if (level.kmStart !== undefined)
    for (let km = Math.ceil(level.kmStart); (km - level.kmStart) * 1000 < road.length; km++)
      place({ kind: 'km', index: Math.round((((km - level.kmStart) * 1000) / road.length) * road.segments), side: 1, facing: 1, text: String(km) });
  for (const t of level.trailheads ?? [])
    place({ kind: 'trail', index: Math.round((t.s / road.length) * road.segments), side: 1, facing: 1, text: t.name });

  const curves = findCurves(road);
  for (const c of curves) {
    // 反光鏡在彎道外側：右彎放左側
    const outside: Side = c.k > 0 ? -1 : 1;
    place({ kind: 'mirror', index: c.apex, side: outside, facing: 1, double: Math.abs(c.k) > 1 / 32 });
  }
  for (const c of curves) {
    const turn = c.k > 0 ? 1 : -1;
    // 兩個方向各一面，都在駕駛的右手邊，入彎前約 40 m
    place({ kind: 'curve', index: c.start - 20, side: 1, facing: 1, turn });
    place({ kind: 'curve', index: c.end + 20, side: -1, facing: -1, turn: turn === 1 ? -1 : 1 });
  }

  if (level.highway) {
    // 連續彎路：接下來 300 m 內有三個以上的急彎
    let last = -400;
    for (const c of curves) {
      const ahead = curves.filter((o) => o.start >= c.start && o.start < c.start + 150).length;
      if (ahead < 3 || c.start - last < 350) continue;
      last = c.start;
      place({ kind: 'winding', index: c.start - 34, side: 1, facing: 1 });
    }
    last = -400;
    extra.edges?.[1].wall.forEach((h, i) => {
      if (h < 2.2 || i - last < 420) return;
      last = i;
      place({ kind: 'rockfall', index: i - 12, side: 1, facing: 1 });
    });
    last = -400;
    extra.ice?.forEach((v, i) => {
      if (v < 0.5 || i - last < 500) return;
      last = i;
      place({ kind: 'ice', index: i - 20, side: 1, facing: 1 });
    });
  }

  place({ kind: 'speed', index: 22, side: 1, facing: 1, text: String(signs.speedLimit) });
  for (let i = 45; i < n - 30; i += 300) place({ kind: 'route', index: i, side: 1, facing: 1, text: signs.route });
  for (let i = n - 60; i > 30; i -= 300) place({ kind: 'route', index: i, side: -1, facing: -1, text: signs.route });

  if (signs.altitudeStep) {
    const alt = (i: number) => road.at(i).y + (level.baseAltitude ?? 0);
    for (let i = 1; i < n; i++) {
      const step = Math.floor(alt(i) / signs.altitudeStep);
      if (step > Math.floor(alt(i - 1) / signs.altitudeStep))
        place({ kind: 'altitude', index: i, side: 1, facing: 1, text: String(step * signs.altitudeStep) });
    }
  }
  return props;
}
