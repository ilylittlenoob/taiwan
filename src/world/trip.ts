import { clamp, lerp, smoothstep } from '../core/math';
import { BASE, WULING_AFTERNOON, WULING_DAWN, WULING_WINTER, WULING_NIGHT, descend, type EnvironmentPreset } from '../env/presets';
import { RoadPath } from '../levels/RoadPath';
import { gatesOn, sitesOn } from '../levels/sites';
import { sAtKm, type LevelDefinition, type LevelMode, type RoadSection } from '../levels/types';
import { CHUNK, decodeGrid, heightIn, PACK, packOf, sliceOf, type Grid } from './chunks';
import { inflate } from './network';

/**
 * 由全島路網產生的山路（tools/world/build-trip.mjs）：資料是整條路的 TWD97 TM2 座標，
 * 遊戲切成一段一段（浮動原點），開到換段點時 Game 換成下一段，不用載入畫面。地形直接讀全島的 1 km 區塊。
 */
interface TripFile {
  id: string;
  name: string;
  step: number;
  overlap: number;
  sections: { ref: string; from: number; to: number; kms: [number, number][] }[];
  bridges: [number, number][];
  tunnels: [number, number][];
  places: { key: string; name: string; s: number }[];
  /** 東、北、海拔 */
  points: [number, number, number][];
}
/** 世界 y = 0 的海拔：和台14甲全程相同，換段時高度不用跟著變 */
const DATUM = 1158;
/** 一段的長度；前後各多 overlap 公尺，和鄰段重疊 */
const LEG = 12000;
/** 遠景看多遠（公尺） */
const VIEW = 13000;

export const TRIP_ID = 'lanyang';
export const tripLeg = (k: number) => `trip-${TRIP_ID}-${k}`;

const lift = (env: EnvironmentPreset): EnvironmentPreset => descend(env, DATUM);
export const TRIP_MODES: LevelMode[] = [
  { id: 'afternoon', name: '午後', description: '從武嶺下大禹嶺，沿著中橫到梨山，翻過思源埡口，順著蘭陽溪到宜蘭。', env: lift(WULING_AFTERNOON) },
  { id: 'dawn', name: '清晨', description: '武嶺看完日出再下山。', env: lift(WULING_DAWN) },
  { id: 'fog', name: '濃霧', description: '午後起霧，能見度只剩幾十公尺。', env: lift({ ...BASE, hour: 15.5, cloudCover: 0.9, overcast: 0.75, fogDensity: 0.009, wet: 0.6 }) },
  { id: 'winter', name: '冬季', description: '高海拔路段積雪、背陽處結冰。', env: lift(WULING_WINTER) },
  { id: 'night', name: '星空', description: '沒有路燈的山路。', env: lift(WULING_NIGHT) },
];

const cache = new Map<string, Promise<TripFile>>();
const file = (id: string): Promise<TripFile> => {
  let p = cache.get(id);
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}world/trips/${id}.json`).then((r) => {
      if (!r.ok || !r.headers.get('content-type')?.includes('json')) throw new Error('找不到路線資料，請先執行 node tools/world/build-trip.mjs');
      return r.json() as Promise<TripFile>;
    });
    cache.set(id, p);
    p.catch(() => cache.delete(id));
  }
  return p;
};
const legsOf = (t: TripFile) => Math.ceil(((t.points.length - 1) * t.step - t.overlap) / LEG);
export const legCountOf = async (id: string): Promise<number> => legsOf(await file(id));

/** 整條路線的中心線與地點，地圖和傳送用（不載入地形） */
export interface TripLine {
  step: number;
  /** 東、北、海拔 */
  points: [number, number, number][];
  sections: { ref: string; from: number; to: number }[];
  tunnels: [number, number][];
  places: { name: string; s: number }[];
}
export const tripLine = async (id = TRIP_ID): Promise<TripLine> => file(id);
/** 從這個里程出發要用哪一段：離換段點遠一點的那段 */
export const tripLegAt = (t: TripLine, s: number): number => clamp(Math.floor((s - 1500) / LEG), 0, Math.ceil(((t.points.length - 1) * t.step - 3000) / LEG) - 1);

/** 一段附近的地形：主要道路旁 20 m、其他 100 m，交界處漸變 */
async function terrainOf(points: [number, number, number][]): Promise<(x: number, y: number, coarse?: boolean) => number> {
  const packs = new Set<string>();
  for (let i = 0; i < points.length; i += 40) {
    const [x, y] = points[i];
    for (let a = -VIEW; a <= VIEW; a += VIEW / 3) for (let b = -VIEW; b <= VIEW; b += VIEW / 3) packs.add(packOf(Math.floor((x + a) / CHUNK), Math.floor((y + b) / CHUNK)));
  }
  const grids = new Map<number, Grid>();
  const id = (i: number, j: number) => i * 10000 + j;
  await Promise.all([...packs].map(async (key) => {
    const r = await fetch(`${import.meta.env.BASE_URL}world/terrain/${key}.bin`);
    if (!r.ok || r.headers.get('content-type')?.includes('html')) return; // 外海沒有檔案
    const buf = await r.arrayBuffer();
    const [pi, pj] = key.split('_').map((v) => Number(v) * PACK);
    await Promise.all(Array.from({ length: PACK * PACK }, async (_, k) => {
      const [i, j] = [pi + (k % PACK), pj + Math.floor(k / PACK)];
      const s = sliceOf(buf, i, j);
      if (s) grids.set(id(i, j), decodeGrid(new Uint8Array(await inflate(s))));
    }));
  }));
  /** 角落四周都是細的區塊才完全用細的高度 */
  const fine = (i: number, j: number) => ((grids.get(id(i, j))?.n ?? 0) > 11 ? 1 : 0);
  const corner = (i: number, j: number) => fine(i, j) & fine(i - 1, j) & fine(i, j - 1) & fine(i - 1, j - 1);
  /** 每 100 m 一點的高度：細的區塊也只取這些點 */
  const sparse = (g: Grid, u: number, v: number): number => {
    const k = (g.n - 1) / 10;
    const [x, y] = [clamp(u / 100, 0, 9.99999), clamp(v / 100, 0, 9.99999)];
    const [a, b] = [Math.floor(x), Math.floor(y)];
    const at = (p: number, q: number) => g.h[(b + q) * k * g.n + (a + p) * k] || 0;
    return lerp(lerp(at(0, 0), at(1, 0), x - a), lerp(at(0, 1), at(1, 1), x - a), y - b);
  };
  return (x, y, coarse = false) => {
    const [i, j] = [Math.floor(x / CHUNK), Math.floor(y / CHUNK)];
    const g = grids.get(id(i, j));
    if (!g) return 0;
    const [u, v] = [x - i * CHUNK, y - j * CHUNK];
    const far = sparse(g, u, v);
    if (coarse || g.n <= 11) return far;
    const [su, sv] = [smoothstep(0, 1, u / CHUNK), smoothstep(0, 1, v / CHUNK)];
    const w = lerp(lerp(corner(i, j), corner(i + 1, j), su), lerp(corner(i, j + 1), corner(i + 1, j + 1), su), sv);
    return w ? lerp(far, heightIn(g, u, v), w) : far;
  };
}

/**
 * 各點的實際里程。資料裡的里程每點 step 公尺（直線距離），遊戲的路是平滑曲線，髮夾彎會長一點；
 * 隧道、橋、里程牌都要換算，不然開十幾公里後會差幾十公尺。
 */
function arcs(p: [number, number, number][]): Float64Array {
  const s = new Float64Array(p.length);
  for (let i = 1; i < p.length; i++) {
    const chord = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1], p[i][2] - p[i - 1][2]);
    const turn = (a: number) => {
      if (a < 1 || a > p.length - 2) return 0;
      const d = Math.atan2(p[a + 1][1] - p[a][1], p[a + 1][0] - p[a][0]) - Math.atan2(p[a][1] - p[a - 1][1], p[a][0] - p[a - 1][0]);
      return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
    };
    const bend = (turn(i) + turn(i - 1)) / 2;
    s[i] = s[i - 1] + chord * (1 + (bend * bend) / 24);
  }
  return s;
}

/** 讀取第 k 段 */
export async function loadTripLeg(id: string, k: number): Promise<LevelDefinition> {
  const t = await file(id);
  const count = legsOf(t);
  const index = clamp(k, 0, count - 1);
  const total = (t.points.length - 1) * t.step;
  const from = Math.max(0, index * LEG);
  const to = index === count - 1 ? total : Math.min(total, (index + 1) * LEG + t.overlap);
  const points = t.points.slice(Math.round(from / t.step), Math.round(to / t.step) + 1);
  const mid = (c: number) => Math.round((Math.min(...points.map((p) => p[c])) + Math.max(...points.map((p) => p[c]))) / 2 / CHUNK) * CHUNK;
  const [ox, oy] = [mid(0), mid(1)];
  const arc = arcs(points);
  /** 整條路線的里程 → 這一段的里程 */
  const local = (s: number) => {
    const u = clamp((s - from) / t.step, 0, points.length - 1);
    const i = Math.min(points.length - 2, Math.floor(u));
    return arc[i] + (arc[i + 1] - arc[i]) * (u - i);
  };
  const ground = await terrainOf(points);
  const inside = (spans: [number, number][]) => spans.filter(([a, b]) => b > from && a < to).map(([a, b]) => [local(a), local(b)] as [number, number]);
  const roads: RoadSection[] = t.sections
    .filter((r) => r.to > from && r.from < to)
    .map((r) => ({ ref: r.ref, from: local(r.from), to: local(r.to), kms: r.kms.map(([s, km]) => [s < from ? s - from : s > to ? s - to + arc[arc.length - 1] : local(s), km]) }));
  const places = t.places.filter((p) => p.s >= from && p.s <= to);
  const nodes = points.map(([x, y, h]) => [x - ox, h - DATUM, oy - y] as [number, number, number]);
  const macro = (x: number, z: number) => ground(ox + x, oy - z) - DATUM;
  const road = new RoadPath(nodes, false);
  // 合歡山的「水晶宮」：武嶺往松雪樓的背陽下坡，冬天整段結冰
  const crystal = roads.find((r) => r.ref === '台14甲');
  // 雪季封閉 18K 翠峰～41.5K 大禹嶺：這一頭的管制點
  const shut = crystal ? sAtKm(crystal, 41.5) : -1;
  const glaze = crystal ? [[sAtKm(crystal, 31.4), sAtKm(crystal, 32.7)] as [number, number]].filter(([a, b]) => b > 0 && a < road.length && b > crystal.from && a < crystal.to) : [];
  return {
    id: tripLeg(index),
    name: t.name,
    description: `${roads.map((r) => r.ref).join('、')}，第 ${index + 1}／${count} 段`,
    points: nodes,
    closed: false,
    traffic: true,
    macro,
    sites: sitesOn(road, [ox, oy]),
    gates: gatesOn(road, [ox, oy]),
    glaze,
    closure: crystal && shut > crystal.from && shut < crystal.to ? { s: shut, dir: -1, text: '41.5K～18K' } : undefined,
    terrain: { margin: 1100, blend: [35, 110], rough: 3, far: { size: VIEW, cell: 100, height: (x, z) => ground(ox + x, oy - z, true) - DATUM } },
    baseAltitude: DATUM,
    origin: [ox, oy],
    kmStart: 0,
    start: index ? undefined : local(t.overlap - 60),
    roads,
    route: roads[0].ref,
    highway: true,
    signs: { route: roads[0].ref.replace('台', ''), speedLimit: 40, altitudeStep: 100 },
    stream: { section: 500 },
    tunnels: inside(t.tunnels),
    bridges: inside(t.bridges),
    fogs: places.filter((p) => p.key === 'siyuan').map((p) => ({ s: local(p.s), reach: 1400 })),
    segments: [...(places[0]?.s > from + 800 || !places.length ? [{ name: legName(t, from), s: 0 }] : []), ...places.map((p) => ({ name: p.name, s: local(p.s) }))],
    leg: {
      index, count, from,
      // 換段點兩邊都還看得到一公里多的路；往回開的換段點早一點，才不會在交界來回換
      prev: { id: index ? tripLeg(index - 1) : 'wuling-full', at: local(from + t.overlap / 2 - 100) },
      next: index < count - 1 ? { id: tripLeg(index + 1), at: local(from + LEG + t.overlap / 2 + 100) } : null,
    },
    modes: TRIP_MODES,
  };
}
/** 這個里程在哪兩個地點之間 */
function legName(t: TripFile, s: number): string {
  const after = t.places.find((p) => p.s > s);
  const before = [...t.places].reverse().find((p) => p.s <= s);
  return [before?.name, after?.name].filter(Boolean).join('—');
}
