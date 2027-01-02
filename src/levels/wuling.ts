import { clamp, lerp, smoothstep } from '../core/math';
import { WULING_AFTERNOON, WULING_DAWN, WULING_WINTER, WULING_NIGHT } from '../env/presets';
import { RoadPath } from './RoadPath';
import { gatesOn, sitesOn } from './sites';
import { sAtKm } from './types';
import type { LevelDefinition, LevelMode, Lot } from './types';

/** tools/build-wuling.mjs 的輸出格式 */
export interface WulingRoad {
  source: string[];
  origin: { x: number; y: number; elevation: number };
  heightScale: number;
  kmStart: number;
  /** 里程對照（tools/build-kms.mjs） */
  kms?: [number, number][];
  points: [number, number, number][];
  places: Record<'yuanfeng' | 'kunyang' | 'trailhead' | 'wuling', { name: string; s: number }>;
  peaks: { name: string; at: [number, number]; elevation: number }[];
  grids: Record<'near' | 'far', { x: number; z: number; cell: number; nx: number; nz: number; offset: number }>;
}

export const WULING_MODES: LevelMode[] = [
  { id: 'dawn', name: '清晨', description: '日出從東方照過來，雲海在山谷下方。春夏，杜鵑盛開。', env: WULING_DAWN },
  { id: 'afternoon', name: '午後', description: '雲霧從山谷往上湧，能見度忽高忽低。秋天，箭竹偏黃。', env: WULING_AFTERNOON },
  { id: 'winter', name: '冬季', description: '路邊積雪，背陽處路面結冰，抓地力大幅下降。', env: WULING_WINTER },
  { id: 'night', name: '星空', description: '凌晨兩點半，銀河橫過山頂。沒有路燈，只有你的車燈。', env: WULING_NIGHT },
];

/** 高度圖的一塊網格，雙線性取樣，超出範圍時取邊界值。 */
function sampler(data: Uint16Array, scale: number, base: number, g: WulingRoad['grids']['near']) {
  return (x: number, z: number): number => {
    const u = clamp((x - g.x) / g.cell, 0, g.nx - 1.001);
    const v = clamp((z - g.z) / g.cell, 0, g.nz - 1.001);
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = g.offset + j * g.nx + i;
    const top = lerp(data[a], data[a + 1], u - i);
    const bottom = lerp(data[a + g.nx], data[a + g.nx + 1], u - i);
    return lerp(top, bottom, v - j) * scale - base;
  };
}

/** 台14甲 鳶峰到武嶺，道路取自 OpenStreetMap、地形取自內政部 20 m DTM。 */
export function buildWuling(data: WulingRoad, heights: Uint16Array): LevelDefinition {
  const base = data.origin.elevation;
  const near = sampler(heights, data.heightScale, base, data.grids.near);
  const far = sampler(heights, data.heightScale, base, data.grids.far);
  const g = data.grids.near;
  const [x1, z1] = [g.x + (g.nx - 1) * g.cell, g.z + (g.nz - 1) * g.cell];
  const macro = (x: number, z: number) => {
    // 近景網格的邊緣漸變到遠景網格
    const inside = Math.min(x - g.x, x1 - x, z - g.z, z1 - z);
    if (inside <= 0) return far(x, z);
    return lerp(far(x, z), near(x, z), smoothstep(0, 200, inside));
  };

  const road = new RoadPath(data.points, false);
  const { places } = data;
  const lot = (kind: Lot['kind'], place: { name: string; s: number }, length: number, depth: number): Lot => {
    // 放在地勢與路面較接近的一側，整地幅度最小
    const i = road.nearestS(place.s);
    const drop = (side: 1 | -1) => {
      const [x, y, z] = road.point(i, side * (road.w.edge + depth / 2));
      return Math.abs(macro(x, z) - y);
    };
    return { kind, name: place.name, s: place.s, side: drop(1) <= drop(-1) ? 1 : -1, length, depth };
  };
  const origin: [number, number] = [data.origin.x, data.origin.y];

  return {
    id: 'wuling',
    name: '武嶺（台14甲）',
    points: data.points,
    closed: false,
    traffic: true,
    macro,
    terrain: {
      margin: 1450,
      blend: [35, 110],
      rough: 3,
      far: { size: 13500, cell: 100, height: far },
    },
    baseAltitude: base,
    origin,
    kmStart: data.kmStart,
    kms: data.kms,
    glaze: data.kms && [[sAtKm(data, 31.4), sAtKm(data, 32.7)]],
    route: '台14甲',
    lots: [lot('viewpoint', places.yuanfeng, 50, 15)],
    sites: sitesOn(road, origin),
    gates: gatesOn(road, origin),
    trailheads: [{ name: places.trailhead.name, s: places.trailhead.s }],
    highway: true,
    signs: {
      route: '14甲',
      speedLimit: 40,
      altitudeStep: 100,
    },
    modes: WULING_MODES,
  };
}

export async function loadWuling(): Promise<LevelDefinition> {
  const base = `${import.meta.env.BASE_URL}levels/wuling/`;
  const [road, bin] = await Promise.all([fetch(`${base}road.json`), fetch(`${base}heightmap.bin`)]);
  if (!road.ok || !bin.ok || !road.headers.get('content-type')?.includes('json'))
    throw new Error('找不到武嶺的地理資料，請先執行 node tools/build-wuling.mjs');
  return buildWuling((await road.json()) as WulingRoad, new Uint16Array(await bin.arrayBuffer()));
}
