import type { City, Edge, Near, Pad } from './CityData';

/**
 * 家：台灣常見的透天厝，一樓是車庫。這裡只有尺寸、外觀參數與擺放位置（純計算），畫面在 HomeModel.ts。
 * 外觀想改成和真實的家一樣，改 HOME_STYLE，或在 config/home.local.json 加 "style": { "floors": 3, … }。
 */
export interface HomeStyle {
  /** 樓層數（含一樓車庫） */
  floors: number;
  /** 二丁掛磁磚、磁磚縫、陽台與窗框、鐵捲門、頂樓鐵皮的顏色 */
  tile: number;
  grout: number;
  trim: number;
  shutter: number;
  sheet: number;
  /** 頂樓加蓋鐵皮、水塔、鐵窗 */
  rooftop: boolean;
  tower: boolean;
  bars: boolean;
}

export const HOME_STYLE: HomeStyle = {
  floors: 4, tile: 0xb99a82, grout: 0x8d7a6a, trim: 0xe9e4da, shutter: 0x9aa3a6, sheet: 0x3d7a5a, rooftop: true, tower: true, bars: true,
};

/** 尺寸（公尺）：正面寬、深、一樓與樓上層高、鐵捲門寬高、門前空地深度 */
export const HOUSE = { width: 7.6, depth: 13, ground: 3.6, floor: 3.2, door: 5, doorHeight: 2.8, yard: 5, wall: 0.25 };

export interface HomePlan {
  /** 車子停放的位置（車庫裡）、車頭朝向（朝巷子） */
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** 房子正面（鐵捲門）的中心 */
  front: [number, number];
  /** 房子中心 */
  center: [number, number];
  road: Near;
  pad: Pad;
}

/** 依座標把房子擺在最近的巷子旁。同時把門前到屋內的地面整平（加進 city.pads）。 */
export function layoutHome(city: City, x: number, z: number): HomePlan {
  const lane = (e: Edge) => !e.bridge && !e.tunnel && e.cls >= 4 && e.cls <= 6;
  const first = city.nearest(x, z, null, 400, lane);
  if (!first) throw new Error('家附近沒有可以開車的巷子');
  // 房子在巷子的哪一側：依座標；座標就在巷子中心時兩側都可以
  const side0 = (x - first.x) * -first.dz + (z - first.z) * first.dx;
  /** 房子與門前空地離其他街道的最近距離 */
  const free = (road: Near, k: number) => {
    let worst = Infinity;
    for (let d = road.half + 3; d <= road.half + HOUSE.yard + HOUSE.depth + 1; d += 2)
      for (const w of [-HOUSE.width / 2, 0, HOUSE.width / 2]) {
        const n = city.nearest(road.x + -road.dz * k * d + road.dx * w, road.z + road.dx * k * d + road.dz * w, null, 30, (e) => e !== road.edge);
        worst = Math.min(worst, n ? n.distance - n.half : 30);
      }
    return worst;
  };
  // 有的地方房子會壓到隔壁的街道：在附近的巷子上找最近、放得下的位置
  let road = first;
  let side = Math.abs(side0) > 4 ? Math.sign(side0) : 1;
  let best = Infinity;
  const seen = new Set<Edge>();
  for (let q = 0; q < 60; q++) {
    const e = city.nearest(x, z, null, 160, (o) => lane(o) && !seen.has(o))?.edge;
    if (!e) break;
    seen.add(e);
    for (let s = Math.min(8, e.length / 2); s <= Math.max(e.length - 8, e.length / 2); s += 4) {
      const p = city.at(e, s);
      const n: Near = { edge: e, s, x: p.x, z: p.z, y: p.y, distance: 0, dx: p.dx, dz: p.dz, half: p.half };
      const away = Math.hypot(p.x - first.x, p.z - first.z);
      if (away > best) continue;
      for (const k of [1, -1]) {
        const cost = away + (e === first.edge ? 0 : 15) + (e === first.edge && Math.abs(side0) > 4 && k !== Math.sign(side0) ? 25 : 0);
        if (cost < best && free(n, k) > 1.2) [best, road, side] = [cost, n, k];
      }
    }
  }
  const reach = road.half + HOUSE.yard + HOUSE.depth;
  const [nx, nz] = [-road.dz * side, road.dx * side];
  const at = (d: number): [number, number] => [road.x + nx * d, road.z + nz * d];
  const face = road.half + HOUSE.yard;
  const front = at(face);
  const center = at(face + HOUSE.depth / 2);
  const car = at(face + 4.2);
  const back = at(reach);
  const pad: Pad = { x0: road.x, z0: road.z, x1: back[0], z1: back[1], y: road.y, half: HOUSE.width / 2 + 0.6 };
  city.pads.push(pad);
  return { x: car[0], y: road.y, z: car[1], yaw: Math.atan2(-nx, -nz), front, center, road, pad };
}

/** 沒有房子的起點（「新竹 2087」）：停在最近街道的右側車道 */
export function curbside(city: City, x: number, z: number): HomePlan {
  const road = city.nearest(x, z, null, 400, (e) => !e.bridge && !e.tunnel && e.cls >= 2 && e.cls <= 5);
  if (!road) throw new Error('起點附近沒有街道');
  const d = road.edge.oneway ? 0 : Math.min(road.half * 0.5, 1.8);
  const [px, pz] = [road.x - road.dz * d, road.z + road.dx * d];
  return { x: px, y: road.y, z: pz, yaw: Math.atan2(road.dx, road.dz), front: [px, pz], center: [px, pz], road, pad: { x0: px, z0: pz, x1: px + 1, z1: pz, y: road.y, half: 0 } };
}

/** 經緯度（TWD97／WGS84）換成 TM2 二度分帶（中央經線 121°）的公尺座標 */
export function tm2(lat: number, lng: number): [number, number] {
  const [a, f, k0] = [6378137, 1 / 298.257222101, 0.9999];
  const e2 = f * (2 - f);
  const ep = e2 / (1 - e2);
  const p = (lat * Math.PI) / 180;
  const [sin, cos, tan] = [Math.sin(p), Math.cos(p), Math.tan(p)];
  const N = a / Math.sqrt(1 - e2 * sin * sin);
  const T = tan * tan;
  const C = ep * cos * cos;
  const A = (((lng - 121) * Math.PI) / 180) * cos;
  const M = a * ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * p - ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * p) + ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * p) - ((35 * e2 ** 3) / 3072) * Math.sin(6 * p));
  const x = 250000 + k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep) * A ** 5) / 120);
  const y = k0 * (M + N * tan * (A ** 2 / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * ep) * A ** 6) / 720));
  return [x, y];
}

/** TM2 座標換回經緯度（tm2 的反算）：先估計再用牛頓法修正，誤差小於 1 mm */
export function latLng(x: number, y: number): [number, number] {
  let [lat, lng] = [y / 110700, 121 + (x - 250000) / 101500];
  for (let k = 0; k < 6; k++) {
    const [px, py] = tm2(lat, lng);
    const [ax, ay] = tm2(lat + 1e-4, lng);
    const [bx, by] = tm2(lat, lng + 1e-4);
    const [a, b, c, d] = [(ax - px) / 1e-4, (bx - px) / 1e-4, (ay - py) / 1e-4, (by - py) / 1e-4];
    const det = a * d - b * c;
    const [ex, ey] = [x - px, y - py];
    lat += (d * ex - b * ey) / det;
    lng += (a * ey - c * ex) / det;
  }
  return [lat, lng];
}
