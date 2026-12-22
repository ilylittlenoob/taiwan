import type { RoadPath } from './RoadPath';
import type { Lot } from './types';

/**
 * 國道服務區的配置（純計算，畫面、碰撞、Game 的停車判斷共用）。
 * 每棟建築一個座標框：原點在地面、本地 +Z 朝向道路、+X 沿路。
 * 入口端（里程小）是可以開進去的車庫，中間是餐飲大樓，出口端是加油站。
 */

export interface Frame {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** 碰撞用的方塊：中心、半邊長（本地軸）、繞 Y 旋轉 */
export interface SolidBox {
  x: number;
  y: number;
  z: number;
  hx: number;
  hy: number;
  hz: number;
  yaw: number;
}

export type ZoneKind = 'fuel' | 'garage';

/** 停在裡面會觸發服務的區域（本地矩形） */
export interface Zone {
  kind: ZoneKind;
  frame: Frame;
  /** 本地中心與半邊長 */
  cx: number;
  cz: number;
  hx: number;
  hz: number;
}

export interface ServicePlan {
  hall: Frame;
  fuel: Frame;
  garage: Frame;
  solids: SolidBox[];
  zones: Zone[];
  /** 建築佔用的範圍（沿路取樣點），停車格與路人避開 */
  busy: [number, number][];
}

/** 車庫的尺寸（本地座標，公尺） */
export const GARAGE = { width: 22, depth: 16, height: 6, wall: 0.4, door: 9, doorHeight: 4.6 };
/** 加油機的 x 位置 */
export const PUMPS = [-7.5, -2.5, 2.5, 7.5];
/** 加油車道的 x 位置：加油島之間與最外側 */
export const FUEL_LANES = [-10.6, -5, 0, 5, 10.6];
/** 餐飲大樓：寬（沿路）、深 */
export const HALL = { width: 46, depth: 16 };

export function servicePlan(road: RoadPath, lot: Lot): ServicePlan {
  const c = road.nearestS(lot.s);
  const half = Math.round(lot.length / 4);
  const per = road.length / road.segments;
  const frame = (i: number, d: number): Frame => {
    i = Math.max(1, Math.min(road.segments - 2, i));
    const [x, , z] = road.point(i, lot.side * (road.w.edge + d));
    const s = road.at(i);
    return { x, y: road.point(i, lot.side * road.w.edge)[1] + 0.07, z, yaw: Math.atan2(-s.rx * lot.side, -s.rz * lot.side) };
  };
  const gi = c - Math.round(half * 0.55);
  const fi = c + Math.round(half * 0.62);
  const hall = frame(c, lot.depth - 9);
  const fuel = frame(fi, 22);
  const garage = frame(gi, 30);

  const solids: SolidBox[] = [];
  const add = (f: Frame, x: number, y: number, z: number, hx: number, hy: number, hz: number) => {
    const [wx, wz] = toWorld(f, x, z);
    solids.push({ x: wx, y: f.y + y, z: wz, hx, hy, hz, yaw: f.yaw });
  };
  // 餐飲大樓整棟
  add(hall, 0, 3.5, 0, HALL.width / 2, 3.5, HALL.depth / 2);
  // 加油站：四根柱子、四個加油島
  for (const x of [-9, 9]) for (const z of [-3.5, 3.5]) add(fuel, x, 2.6, z, 0.25, 2.6, 0.25);
  for (const x of PUMPS) add(fuel, x, 0.6, 0, 0.8, 0.6, 1.3);
  // 車庫：後牆、兩側牆、前面門的兩側
  const g = GARAGE;
  const hw = g.width / 2;
  const hd = g.depth / 2;
  add(garage, 0, g.height / 2, -hd + g.wall / 2, hw, g.height / 2, g.wall / 2);
  for (const s of [-1, 1]) {
    add(garage, s * (hw - g.wall / 2), g.height / 2, 0, g.wall / 2, g.height / 2, hd);
    const seg = (g.width - g.door) / 2;
    add(garage, s * (hw - seg / 2), g.height / 2, hd - g.wall / 2, seg / 2, g.height / 2, g.wall / 2);
  }

  const zones: Zone[] = [
    // 加油島之間與兩側的車道（車子朝道路方向開進來，停在加油機旁）
    ...FUEL_LANES.map((x) => ({ kind: 'fuel' as const, frame: fuel, cx: x, cz: 0, hx: 1.7, hz: 4 })),
    { kind: 'garage', frame: garage, cx: 0, cz: -0.5, hx: hw - 1.6, hz: hd - 2 },
  ];

  const span = (i: number, width: number): [number, number] => [i - Math.ceil(width / 2 / per) - 2, i + Math.ceil(width / 2 / per) + 2];
  return { hall, fuel, garage, solids, zones, busy: [span(c, HALL.width), span(gi, GARAGE.width), span(fi, 22)] };
}

/** 本地 (x, z) → 世界 (x, z)；與 three 的 rotation.y 相同 */
export function toWorld(f: Frame, x: number, z: number): [number, number] {
  const c = Math.cos(f.yaw);
  const s = Math.sin(f.yaw);
  return [f.x + x * c + z * s, f.z - x * s + z * c];
}

/** 世界 (x, z) → 本地 */
export function toLocal(f: Frame, x: number, z: number): [number, number] {
  const c = Math.cos(f.yaw);
  const s = Math.sin(f.yaw);
  const dx = x - f.x;
  const dz = z - f.z;
  return [dx * c - dz * s, dx * s + dz * c];
}

/** (x, z) 在哪個服務區域裡 */
export function zoneAt(plan: ServicePlan, x: number, z: number): Zone | null {
  for (const zone of plan.zones) {
    const [lx, lz] = toLocal(zone.frame, x, z);
    if (Math.abs(lx - zone.cx) < zone.hx && Math.abs(lz - zone.cz) < zone.hz) return zone;
  }
  return null;
}
