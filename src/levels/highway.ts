import { clamp, lerp, smoothstep } from '../core/math';
import { BASE, type EnvironmentPreset } from '../env/presets';
import { motorway } from './RoadPath';
import { loadScenery } from './scenery/data';
import type { Building, LevelDefinition, LevelMode, Lot } from './types';

/**
 * 國道：台北 ⇄ 高雄。tools/build-highway.mjs 的輸出是整條路線（三、四百公里）在全島共用的區域座標，
 * 遊戲把它切成約 24 km 一段（leg），每段有自己的座標原點，離原點最遠十幾公里，
 * float32 的誤差維持在 1～2 mm。開到下一段時 Game 整個換成下一段的關卡並把車子平移過去（浮動原點）。
 */

/** build-highway.mjs 的路線格式 */
export interface HighwayRoute {
  id: string;
  name: string;
  ref: string;
  roadName: string;
  source: string[];
  origin: { x: number; y: number };
  heightScale: number;
  step: number;
  kmStart: number;
  kms: [number, number][];
  points: [number, number, number][];
  lanes: [number, number][];
  bridges: Span[];
  tunnels: Span[];
  exits: { s: number; name: string; ref: string | null; to: string[] }[];
  services: { s: number; name: string; side: 1 | -1; offset: number }[];
  gantries: { s: number; ref: string | null }[];
  cameras: { s: number; limit: number | null }[];
  walls: { from: number; to: number; side: 1 | -1 }[];
  ramps: { kind: 'on' | 'off'; s: number; side: 1 | -1; name: string | null }[];
}
interface Span {
  from: number;
  to: number;
  name: string | null;
}
interface HighwayIndex {
  origin: { x: number; y: number };
  heightScale: number;
  chunk: { size: number; cell: number; n: number; keys: string[] };
  far: { size: number; cell: number; n: number; keys: string[] };
  routes: Record<string, { name: string; length: number; points: number }>;
}

/** 國道的設施與分段資訊（給路邊規則、HUD 與 Game 換段用） */
export interface MotorwayInfo {
  route: string;
  ref: string;
  lanes: number;
  speedLimit: number;
  exits: HighwayRoute['exits'];
  services: HighwayRoute['services'];
  gantries: HighwayRoute['gantries'];
  cameras: HighwayRoute['cameras'];
  walls: HighwayRoute['walls'];
  bridges: Span[];
  tunnels: Span[];
  leg: {
    route: string;
    index: number;
    count: number;
    /** 這一段的座標原點（全島區域座標） */
    origin: [number, number];
    /** 這一段的里程 0 在整條路線上的里程 */
    from: number;
    /** 開到這一段的這個里程就換下一段 */
    handoff: number;
  };
  /** 全島地圖：兩條路線的輪廓（全島區域座標，約每 1 km 一點）與服務區（路線里程） */
  map: RouteMap[];
}

export interface RouteMap {
  route: string;
  name: string;
  length: number;
  outline: [number, number][];
  services: { s: number; name: string }[];
  exits: { s: number; name: string }[];
}

/** 路線代號 → 名稱 */
export const ROUTES: Record<string, string> = { n1s: '國1 南下', n3n: '國3 北上' };

/** 兩條路線的地圖資料（之前讀過的 JSON 有快取） */
export async function routeMaps(): Promise<RouteMap[]> {
  return Promise.all(
    Object.keys(ROUTES).map(async (route) => {
      const r = await json<HighwayRoute>(`${route}.json`);
      const every = Math.max(1, Math.round(1000 / r.step));
      return {
        route,
        name: r.name,
        length: (r.points.length - 1) * r.step,
        outline: r.points.filter((_, i) => i % every === 0 || i === r.points.length - 1).map(([x, , z]) => [x, z] as [number, number]),
        services: r.services.map((v) => ({ s: v.s, name: v.name })),
        exits: r.exits.map((v) => ({ s: v.s, name: v.name })),
      };
    }),
  );
}

/** 整條路線的中心線（全島區域座標，每 step 公尺一點）：地圖點選時找最近的里程 */
export async function routeLine(route: string): Promise<{ step: number; points: [number, number, number][] }> {
  const r = await json<HighwayRoute>(`${route}.json`);
  return { step: r.step, points: r.points };
}

/** 路線里程在第幾段、段內里程多少 */
export async function legAt(route: string, s: number): Promise<{ leg: number; s: number }> {
  const count = await legCount(route);
  const leg = clamp(Math.floor(s / LEG), 0, count - 1);
  return { leg, s: s - Math.max(0, leg * LEG - (leg > 0 ? OVERLAP : 0)) };
}

/** 一段的長度與前後重疊 */
export const LEG = 24000;
const OVERLAP = 3000;

const haze = (env: EnvironmentPreset): EnvironmentPreset => ({ ...env, silhouettes: false, fogDensity: Math.max(env.fogDensity, 0.00018) });
export const HIGHWAY_MODES: LevelMode[] = [
  { id: 'day', name: '晴天', description: '午後的西部平原，遠處是中央山脈。', env: haze({ ...BASE, hour: 14.5, cloudCover: 0.45 }) },
  { id: 'dusk', name: '黃昏', description: '夕陽從台灣海峽照過來。', env: haze({ ...BASE, hour: 17.6, turbidity: 4, cloudCover: 0.4 }) },
  { id: 'rain', name: '雨天', description: '濕滑路面，水花與能見度下降。', env: haze({ ...BASE, hour: 15, rain: 0.8, wet: 1, overcast: 0.8, fogDensity: 0.0018 }) },
  { id: 'night', name: '夜間', description: '城市的燈光與前車的尾燈。', env: haze({ ...BASE, hour: 21.5, wet: 0.2 }) },
];

const cache = new Map<string, Promise<unknown>>();
const base = () => `${import.meta.env.BASE_URL}levels/highway/`;
function json<T>(name: string): Promise<T> {
  const key = `json:${name}`;
  if (!cache.has(key))
    cache.set(
      key,
      fetch(`${base()}${name}`).then((r) => {
        if (!r.ok || !r.headers.get('content-type')?.includes('json')) throw new Error('找不到國道的地理資料，請先執行 node tools/fetch-highway.mjs 與 node tools/build-highway.mjs');
        return r.json();
      }),
    );
  return cache.get(key) as Promise<T>;
}
async function bin(dir: string, key: string): Promise<Uint16Array | null> {
  const res = await fetch(`${base()}${dir}/${key}.bin`);
  return res.ok ? new Uint16Array(await res.arrayBuffer()) : null;
}

/** 這條路線分成幾段 */
export async function legCount(route: string): Promise<number> {
  const index = await json<HighwayIndex>('index.json');
  const length = index.routes[route]?.length;
  if (!length) throw new Error(`沒有國道路線 ${route}`);
  return Math.max(1, Math.ceil((length - OVERLAP) / LEG));
}

/** 關卡 id：highway-<路線>-<段> */
export const legId = (route: string, index: number) => `highway-${route}-${index}`;

/** 讀取一段：只抓這一段附近的高度區塊 */
export async function loadLeg(route: string, index: number): Promise<LevelDefinition> {
  const [idx, r] = await Promise.all([json<HighwayIndex>('index.json'), json<HighwayRoute>(`${route}.json`)]);
  const count = await legCount(route);
  const k = clamp(index, 0, count - 1);
  const total = (r.points.length - 1) * r.step;
  const from = Math.max(0, k * LEG - (k > 0 ? OVERLAP : 0));
  const to = Math.min(total, (k + 1) * LEG + OVERLAP);
  const i0 = Math.round(from / r.step);
  const i1 = Math.round(to / r.step);
  const slice = r.points.slice(i0, i1 + 1);
  // 原點：這一段範圍的中心，對齊 1 km 的區塊
  const xs = slice.map((p) => p[0]);
  const zs = slice.map((p) => p[2]);
  const C = idx.chunk.size;
  const ox = Math.round((Math.min(...xs) + Math.max(...xs)) / 2 / C) * C;
  const oz = Math.round((Math.min(...zs) + Math.max(...zs)) / 2 / C) * C;
  const s0 = i0 * r.step;
  const local = (s: number) => s - s0;
  const inLeg = (s: number) => s >= s0 && s <= i1 * r.step;

  // 高度區塊：這一段兩側 1.2 km 的近景、14 km 的遠景
  const keys = new Set(idx.chunk.keys);
  const farKeys = new Set(idx.far.keys);
  const want = new Set<string>();
  const wantFar = new Set<string>();
  for (let i = 0; i < slice.length; i += 60) {
    const [x, , z] = slice[i];
    for (let dx = -1200; dx <= 1200; dx += 400) for (let dz = -1200; dz <= 1200; dz += 400) want.add(`${Math.floor((x + dx) / C)}_${Math.floor((z + dz) / C)}`);
    const F = idx.far.size;
    if (i % 600 === 0) for (let dx = -14000; dx <= 14000; dx += F / 2) for (let dz = -14000; dz <= 14000; dz += F / 2) wantFar.add(`${Math.floor((x + dx) / F)}_${Math.floor((z + dz) / F)}`);
  }
  const chunks = new Map<string, Uint16Array>();
  const far = new Map<string, Uint16Array>();
  await Promise.all([
    ...[...want].filter((key) => keys.has(key)).map(async (key) => {
      const b = await bin('chunks', key);
      if (b) chunks.set(key, b);
    }),
    ...[...wantFar].filter((key) => farKeys.has(key)).map(async (key) => {
      const b = await bin('far', key);
      if (b) far.set(key, b);
    }),
  ]);
  const scenery = await loadScenery(`${base()}scenery/`, slice, ox, oz);
  const { macro, farHeight } = sampler(idx, chunks, far, ox, oz);

  // 車道數先統一三線（OSM 各段 2～6 線，之後再做變化）
  const lanes = 3;
  const services = r.services.filter((x) => inLeg(x.s)).map((x) => ({ ...x, s: local(x.s) }));
  const lots: Lot[] = services.map((x) => ({ kind: 'service', name: x.name, s: x.s, side: 1, length: 260, depth: 64 }));
  const shiftSpan = (x: Span) => ({ ...x, from: local(x.from), to: local(x.to) });
  const motorway: MotorwayInfo = {
    route: r.name,
    ref: r.ref,
    lanes,
    speedLimit: 110,
    exits: r.exits.filter((x) => inLeg(x.s)).map((x) => ({ ...x, s: local(x.s) })),
    services,
    gantries: r.gantries.filter((x) => inLeg(x.s)).map((x) => ({ ...x, s: local(x.s) })),
    cameras: r.cameras.filter((x) => inLeg(x.s)).map((x) => ({ ...x, s: local(x.s) })),
    walls: r.walls.filter((x) => x.to >= s0 && x.from <= i1 * r.step).map((x) => ({ ...x, from: local(x.from), to: local(x.to) })),
    bridges: r.bridges.filter((x) => x.to >= s0 && x.from <= i1 * r.step).map(shiftSpan),
    tunnels: r.tunnels.filter((x) => x.to >= s0 && x.from <= i1 * r.step).map(shiftSpan),
    leg: { route, index: k, count, origin: [ox, oz], from: s0, handoff: (k + 1) * LEG - s0 },
    map: await routeMaps(),
  };
  const kms = r.kms.filter(([s]) => s >= s0 - 1000 && s <= i1 * r.step + 1000).map(([s, km]) => [local(s), km] as [number, number]);
  const kmAtLocal = (s: number) => {
    let i = 0;
    while (i < kms.length - 2 && kms[i + 1][0] < s) i++;
    const [a, b] = [kms[i], kms[Math.min(i + 1, kms.length - 1)]];
    return b[0] === a[0] ? a[1] : a[1] + ((b[1] - a[1]) * (s - a[0])) / (b[0] - a[0]);
  };
  return {
    id: legId(route, k),
    name: `國道：${r.name}`,
    description: `${r.roadName}，第 ${k + 1}／${count} 段`,
    points: centerline(slice, lanes).map(([x, y, z]) => [x - ox, y, z - oz]),
    closed: false,
    macro,
    terrain: { margin: 900, blend: [40, 140], rough: 1, far: { size: 12000, cell: 200, height: farHeight } },
    baseAltitude: 0,
    kmStart: kmAtLocal(0),
    kms,
    route: `國${r.ref}`,
    lots,
    tunnels: motorway.tunnels.map((t) => [t.from, t.to] as [number, number]),
    motorway,
    scenery,
    stream: { section: 500 },
    buildings: [] as Building[],
    modes: HIGHWAY_MODES,
  };
}

/**
 * OSM 的主線是南下（或北上）這一側車道的中心。遊戲的道路中心線在中央分隔上，
 * 所以往左平移半個單向路寬。
 */
function centerline(points: [number, number, number][], lanes: number): [number, number, number][] {
  const w = motorway(lanes);
  const shift = (w.median! + w.rail) / 2;
  const n = points.length;
  return points.map(([x, y, z], i) => {
    const a = points[Math.max(0, i - 2)];
    const b = points[Math.min(n - 1, i + 2)];
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    const fx = (b[0] - a[0]) / len;
    const fz = (b[2] - a[2]) / len;
    // 右方是 (-fz, fx)，左方相反
    return [x + fz * shift, y, z - fx * shift];
  });
}

/** 近景 1 km 區塊（20 m）與遠景 10 km 區塊（200 m）合成的地形，座標換成這一段的區域座標 */
function sampler(idx: HighwayIndex, chunks: Map<string, Uint16Array>, far: Map<string, Uint16Array>, ox: number, oz: number) {
  const scale = idx.heightScale;
  const grid = (map: Map<string, Uint16Array>, size: number, n: number) => {
    const cell = size / (n - 1);
    return (x: number, z: number): number | null => {
      const ci = Math.floor(x / size);
      const cj = Math.floor(z / size);
      const c = map.get(`${ci}_${cj}`);
      if (!c) return null;
      const u = clamp((x - ci * size) / cell, 0, n - 1.001);
      const v = clamp((z - cj * size) / cell, 0, n - 1.001);
      const i = Math.floor(u);
      const j = Math.floor(v);
      const a = j * n + i;
      return lerp(lerp(c[a], c[a + 1], u - i), lerp(c[a + n], c[a + n + 1], u - i), v - j) * scale;
    };
  };
  const nearAt = grid(chunks, idx.chunk.size, idx.chunk.n);
  const farAt = grid(far, idx.far.size, idx.far.n);
  const size = idx.chunk.size;
  const corner = (ci: number, cj: number) => (chunks.has(`${ci}_${cj}`) && chunks.has(`${ci - 1}_${cj}`) && chunks.has(`${ci}_${cj - 1}`) && chunks.has(`${ci - 1}_${cj - 1}`) ? 1 : 0);
  const farHeight = (x: number, z: number) => farAt(x + ox, z + oz) ?? 0;
  const macro = (lx: number, lz: number): number => {
    const x = lx + ox;
    const z = lz + oz;
    const fh = farAt(x, z) ?? 0;
    const h = nearAt(x, z);
    if (h === null) return fh;
    const ci = Math.floor(x / size);
    const cj = Math.floor(z / size);
    const u = smoothstep(0, 1, x / size - ci);
    const v = smoothstep(0, 1, z / size - cj);
    const w = lerp(lerp(corner(ci, cj), corner(ci + 1, cj), u), lerp(corner(ci, cj + 1), corner(ci + 1, cj + 1), u), v);
    return lerp(fh, h, w);
  };
  return { macro, farHeight };
}
