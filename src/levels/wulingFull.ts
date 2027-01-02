import { clamp, lerp, smoothstep } from '../core/math';
import { WULING_AFTERNOON, WULING_DAWN, WULING_NIGHT, WULING_WINTER, descend, type EnvironmentPreset } from '../env/presets';
import { RoadPath } from './RoadPath';
import { gatesOn, islandOn, sitesOn } from './sites';
import { sAtKm, type Building, type Checkpoint, type LevelDefinition, type LevelMode, type Lot } from './types';

/** tools/build-wuling-full.mjs 的輸出格式 */
export interface WulingFullRoad {
  source: string[];
  origin: { x: number; y: number; elevation: number };
  heightScale: number;
  kmStart: number;
  kms: [number, number][];
  points: [number, number, number][];
  places: Record<string, { name: string; at: [number, number]; s: number; km: number; elevation: number }>;
  checkpoints: string[];
  hamlets: { name: string; s: number; kind: string }[];
  peaks: { name: string; at: [number, number]; elevation: number }[];
  buildings: Building[];
  chunk: { size: number; cell: number; n: number; keys: string[] };
  far: { x: number; z: number; cell: number; nx: number; nz: number };
}

/**
 * 武嶺關卡的光影設定，雲海改放在同樣的海拔：
 * 那邊世界 y = 0 是海拔 2749 m，這裡是霧社的 1158 m。
 */
const lift = (env: EnvironmentPreset): EnvironmentPreset => descend(env, 1158);

export const WULING_FULL_MODES: LevelMode[] = [
  { id: 'afternoon', name: '午後', description: '從霧社的檳榔與竹林、清境的果園與民宿，爬上翠峰的冷杉林，鳶峰附近衝出雲海到武嶺。', env: lift(WULING_AFTERNOON) },
  { id: 'dawn', name: '清晨', description: '清晨從霧社出發，雲海在鳶峰下方，山頂迎著日出。', env: lift(WULING_DAWN) },
  { id: 'winter', name: '冬季', description: '過了清境開始積雪，翠峰以上一片白，背陽處路面結冰，抓地力大幅下降。', env: lift(WULING_WINTER) },
  { id: 'night', name: '星空', description: '凌晨的山路，沒有路燈，只有你的車燈。', env: lift(WULING_NIGHT) },
];

/** 一條 uint16 高度網格的雙線性取樣 */
function bilinear(data: Uint16Array, nx: number, nz: number, u: number, v: number): number {
  const fu = clamp(u, 0, nx - 1.001);
  const fv = clamp(v, 0, nz - 1.001);
  const i = Math.floor(fu);
  const j = Math.floor(fv);
  const a = j * nx + i;
  return lerp(lerp(data[a], data[a + 1], fu - i), lerp(data[a + nx], data[a + nx + 1], fu - i), fv - j);
}

/**
 * 近景 20 m 區塊與遠景 100 m 網格合成的大地形。
 * 區塊的角落四周都有區塊時權重 1，否則 0，雙線性內插權重，近景範圍邊緣平滑接到遠景。
 */
export function terrainSampler(data: WulingFullRoad, chunks: Map<string, Uint16Array>, farBin: Uint16Array) {
  const base = data.origin.elevation;
  const scale = data.heightScale;
  const { size, n } = data.chunk;
  const cell = size / (n - 1);
  const f = data.far;
  const far = (x: number, z: number) => bilinear(farBin, f.nx, f.nz, (x - f.x) / f.cell, (z - f.z) / f.cell) * scale - base;
  const corner = (ci: number, cj: number) => (chunks.has(`${ci}_${cj}`) && chunks.has(`${ci - 1}_${cj}`) && chunks.has(`${ci}_${cj - 1}`) && chunks.has(`${ci - 1}_${cj - 1}`) ? 1 : 0);
  const near = (x: number, z: number): number | null => {
    const ci = Math.floor(x / size);
    const cj = Math.floor(z / size);
    const c = chunks.get(`${ci}_${cj}`);
    if (!c) return null;
    return bilinear(c, n, n, (x - ci * size) / cell, (z - cj * size) / cell) * scale - base;
  };
  const macro = (x: number, z: number): number => {
    const h = near(x, z);
    const fh = far(x, z);
    if (h === null) return fh;
    const ci = Math.floor(x / size);
    const cj = Math.floor(z / size);
    const u = smoothstep(0, 1, x / size - ci);
    const v = smoothstep(0, 1, z / size - cj);
    const w = lerp(lerp(corner(ci, cj), corner(ci + 1, cj), u), lerp(corner(ci, cj + 1), corner(ci + 1, cj + 1), u), v);
    return lerp(fh, h, w);
  };
  return { macro, far };
}

/** 台14甲 霧社到武嶺全程（約 31 km、海拔 1150 → 3275 m） */
export function buildWulingFull(data: WulingFullRoad, chunks: Map<string, Uint16Array>, farBin: Uint16Array): LevelDefinition {
  const { macro, far } = terrainSampler(data, chunks, farBin);
  const road = new RoadPath(data.points, false);
  const { places } = data;
  const origin: [number, number] = [data.origin.x, data.origin.y];
  const lot = (kind: Lot['kind'], place: { name: string; s: number }, length: number, depth: number): Lot => {
    const i = road.nearestS(place.s);
    const drop = (side: 1 | -1) => {
      const [x, y, z] = road.point(i, side * (road.w.edge + depth / 2));
      return Math.abs(macro(x, z) - y);
    };
    return { kind, name: place.name, s: place.s, side: drop(1) <= drop(-1) ? 1 : -1, length, depth };
  };
  const end = Math.min(places.wuling.s, road.length - 50);
  const checkpoints: Checkpoint[] = [
    { id: 'wushe', name: places.wushe.name, s: 60, elevation: places.wushe.elevation },
    ...data.checkpoints.map((id) => ({ id, name: places[id].name, s: id === 'wuling' ? end : places[id].s, elevation: places[id].elevation })),
  ];
  return {
    id: 'wuling-full',
    name: '台14甲 全程：霧社 → 武嶺',
    description: '霧社出發，經清境、翠峰、鳶峰、昆陽到武嶺。',
    points: data.points,
    closed: false,
    traffic: true,
    macro,
    terrain: { margin: 1300, blend: [35, 110], rough: 3, far: { size: 13000, cell: 100, height: far } },
    baseAltitude: data.origin.elevation,
    origin,
    kmStart: data.kmStart,
    kms: data.kms,
    route: '台14甲',
    lots: [
      lot('rest', places.qingjing, 60, 16),
      lot('viewpoint', places.cuifeng, 46, 14),
      lot('viewpoint', places.yuanfeng, 50, 15),
    ],
    sites: sitesOn(road, origin),
    island: islandOn(road, origin),
    // 翠峰以上的霧林帶
    fogs: [{ s: sAtKm(data, 18.7), reach: 1900, always: 0.35 }],
    gates: gatesOn(road, origin),
    glaze: [[sAtKm(data, 31.4), sAtKm(data, 32.7)]],
    closure: { s: sAtKm(data, 18), dir: 1, text: '18K～41.5K' },
    highway: true,
    signs: { route: '14甲', speedLimit: 40, altitudeStep: 100 },
    stream: { section: 500 },
    checkpoints,
    segments: [
      { name: '霧社', s: 0 },
      { name: '霧社—清境', s: 900 },
      { name: '清境', s: places.qingjing.s - 900 },
      { name: '清境—翠峰', s: places.qingjing.s + 900 },
      { name: '翠峰—鳶峰', s: places.cuifeng.s },
      { name: '鳶峰—昆陽', s: places.yuanfeng.s },
      { name: '昆陽—武嶺', s: places.kunyang.s },
    ],
    buildings: data.buildings,
    // 自由駕駛時翻過武嶺接著往大禹嶺開（src/world/trip.ts 的第一段前 3 km 和這裡重疊）
    leg: { index: 0, count: 1, from: 0, prev: null, next: { id: 'trip-lanyang-0', at: road.length - 1400 } },
    modes: WULING_FULL_MODES,
  };
}

export async function loadWulingFull(): Promise<LevelDefinition> {
  const base = `${import.meta.env.BASE_URL}levels/wuling-full/`;
  const [road, far] = await Promise.all([fetch(`${base}road.json`), fetch(`${base}far.bin`)]);
  if (!road.ok || !far.ok || !road.headers.get('content-type')?.includes('json')) throw new Error('找不到台14甲全程的地理資料，請先執行 node tools/build-wuling-full.mjs');
  const data = (await road.json()) as WulingFullRoad;
  // 區塊一共約 0.6 MB，一次全部讀進來；畫面與物理仍依車子位置分段建
  const chunks = new Map<string, Uint16Array>();
  await Promise.all(
    data.chunk.keys.map(async (key) => {
      const res = await fetch(`${base}chunks/${key}.bin`);
      if (res.ok) chunks.set(key, new Uint16Array(await res.arrayBuffer()));
    }),
  );
  return buildWulingFull(data, chunks, new Uint16Array(await far.arrayBuffer()));
}
