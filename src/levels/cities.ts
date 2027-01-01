import { guide, SPEED, type City, type CityTileData, type Edge, type Gate, type Near, type Turn } from '../city/CityData';
import { curbside, HOME_STYLE, layoutHome, tm2, type HomePlan, type HomeStyle } from '../city/home';
import { citySetup, cityTitle, isNeon, isRegion, type CityId } from '../city/landmarks';
import { loadCity, loadFar, loadTile, type CityFar } from '../city/load';
import { NEON_MODES } from '../neon/modes';
import { buildTile } from '../city/tile';
import { buildNeonTile, futureSkyline } from '../neon/town/future';
import { BASE, type EnvironmentPreset } from '../env/presets';
import type { LevelDefinition, LevelMode } from './types';

/** 城市關卡的資料：LevelDefinition.points 只是導航路線，街道由 CityStream 建 */
export interface CityWorld {
  city: City;
  base: string;
  /** 街區的建法；「新竹 2087」換成未來的建築 */
  build: typeof buildTile;
  /** 起點（家）的區域座標，worker 要用同一個 */
  at: [number, number];
  home: HomePlan;
  /** 起點在畫面上的名稱：新竹是「家」，其他城市是「車庫」 */
  label: string;
  style: HomeStyle;
  far: CityFar;
  seed: Map<string, CityTileData>;
  turns: Turn[];
  gate: Gate | null;
  /** 導航路線會經過的國道路段：開在上面不換到國道關卡 */
  pass: Set<Edge>;
  /** 導航路線依序經過的路段，與停下來的地方（接國道時是 null）；自動駕駛用 */
  steps: Steps;
  finish: { edge: Edge; s: number } | null;
}

const PLAIN: EnvironmentPreset = { ...BASE, turbidity: 0.9, rayleigh: 1.9, cloudCover: 0.25, fogDensity: 0.00006, cloudShadow: 0.35, valleyFog: { y: 20, density: 0.00016, falloff: 0.02 } };
export const CITY_MODES: LevelMode[] = [
  { id: 'dawn', name: '清晨', description: '天剛亮，鐵捲門慢慢升起，從車庫開出巷子。', env: { ...PLAIN, hour: 6.4, godRays: 0.7, valleyFog: { y: 20, density: 0.0006, falloff: 0.03 }, grade: { shadows: [0.98, 0.99, 1.04], highlights: [1.04, 1, 0.95], saturation: 1.08, contrast: 1.05 } } },
  { id: 'day', name: '上午', description: '天氣晴朗，路上車子和機車很多。', env: { ...PLAIN, hour: 9.6, grade: { shadows: [0.98, 0.99, 1.02], highlights: [1, 1, 0.99], saturation: 1.1, contrast: 1.1 } } },
  { id: 'dusk', name: '黃昏', description: '下班時間，招牌一盞一盞亮起來。', env: { ...PLAIN, hour: 17.7, turbidity: 5, rayleigh: 2.2, godRays: 0.8, grade: { shadows: [0.99, 0.96, 1.06], highlights: [1.07, 1, 0.9], saturation: 1.1, contrast: 1.05 } } },
  { id: 'night', name: '夜晚', description: '路燈、招牌與窗戶的燈光。', env: { ...PLAIN, hour: 20.5, cloudCover: 0.1, cloudShadow: 0, godRays: 0 } },
];

interface LocalHome {
  lat: number;
  lng: number;
  style?: Partial<HomeStyle>;
}

/**
 * 自己家的位置：只有在本機用 npm run dev 時，vite.config.ts 才會提供 config/home.local.json 的座標（不含住址）。
 * 打包後的版本沒有這個網址，自動改用公開版的虛構起點。
 */
async function localHome(): Promise<LocalHome | null> {
  if (!import.meta.env.DEV || typeof document === 'undefined') return null;
  try {
    const r = await fetch('/__home');
    const j = r.ok && r.headers.get('content-type')?.includes('json') ? ((await r.json()) as LocalHome) : null;
    return j && Number.isFinite(j.lat) && Number.isFinite(j.lng) ? j : null;
  } catch {
    return null;
  }
}

/** 主要起點（車庫）的座標：有本機設定就用自己家 */
function garageOf({ info: { origin, bounds, home } }: Pick<City, 'info'>, mine: LocalHome | null): [number, number] {
  if (!mine) return home;
  const [x, y] = tm2(mine.lat, mine.lng);
  const p: [number, number] = [x - origin.x, origin.y - y];
  return p[0] > bounds[0] + 600 && p[0] < bounds[2] - 600 && p[1] > bounds[1] + 600 && p[1] < bounds[3] - 600 ? p : home;
}

export const cityBase = (id: CityId) => {
  const path = `${import.meta.env.BASE_URL}levels/${id}/`;
  // worker 的相對路徑基準不同，一律用完整網址
  return typeof document === 'undefined' ? path : new URL(path, document.baseURI).href;
};

/** 新竹主要起點的座標：從別張地圖搜尋地址時，旁邊的地址一樣只能顯示「家」 */
export async function homeSpot(): Promise<[number, number]> {
  const [info, mine] = await Promise.all([fetch(`${cityBase('hsinchu')}city.json`).then((r) => r.json() as Promise<City['info']>), localHome()]);
  return garageOf({ info }, mine);
}

/** 從國道下來的安排：在國道里程 s 換到城市地圖（下匝道前約 1.4 km），還要開多遠 */
export interface ExitPlan {
  s: number;
  /** 從哪個交流道下去 */
  name: string;
  /** 換圖之後的距離（公尺） */
  length: number;
  /** 只是借道，會接上另一條國道 */
  gate: Gate | null;
}
const EARLY = 1400;

/** 沿國道開到哪裡下去最好。goal：地點（'home' 是車庫）或另一條國道；after：目前里程，之前的不能用 */
export function exitFrom(city: City, home: HomePlan, route: string, after: number, goal: RouteGoal | 'home'): ExitPlan | null {
  const gates = city.edges.filter((e) => e.gate?.route === route && e.gate.s > after).sort((a, b) => a.gate!.s - b.gate!.s);
  const to: RouteGoal = goal === 'home' ? [home.x, home.z] : goal;
  for (let k = 0; k < gates.length; k += Math.max(1, Math.floor(gates.length / 10))) {
    const e = gates[k];
    const p = city.at(e, 0);
    try {
      const plan = planRoute(city, home, { x: p.x, y: p.y, z: p.z }, to);
      // 一開始沿著國道的那一段，最後一塊就是要下去的地方
      const main = plan.steps.findIndex((v) => v.edge.gate?.route !== route);
      if (main <= 0) continue;
      const last = plan.steps[main - 1].edge;
      const s = Math.max(e.gate!.s, last.gate!.s + last.length - EARLY);
      const total = plan.points.reduce((a, q, i) => (i ? a + Math.hypot(q[0] - plan.points[i - 1][0], q[2] - plan.points[i - 1][2]) : 0), 0);
      return { s, name: last.gate!.name, length: Math.max(0, total - (s - e.gate!.s)), gate: plan.gate };
    } catch {
      // 這一段下不去，再往前找
    }
  }
  return null;
}

/** 從國道下來：里程 s 在這座城市的位置與方向 */
export function entrance(city: City, route: string, s: number): { x: number; y: number; z: number; yaw: number } | null {
  const list = city.edges.filter((e) => e.gate?.route === route);
  const off = (e: Edge) => (s < e.gate!.s ? e.gate!.s - s : Math.max(0, s - e.gate!.s - e.length));
  if (!list.length) return null;
  const e = list.reduce((a, b) => (off(b) < off(a) ? b : a));
  const p = city.at(e, Math.min(e.length, Math.max(0, s - e.gate!.s)));
  return { x: p.x, y: p.y, z: p.z, yaw: Math.atan2(p.dx, p.dz) };
}

/** start 是 cities.json 的 starts 其中一個；省略就是城市的主要起點 */
/** have：快速傳送的地圖已經讀過的路網，不用再讀一次 */
export async function loadTown(id: CityId, start?: string, have?: Promise<City> | null): Promise<LevelDefinition> {
  const base = cityBase(id);
  const [city, far, mine] = await Promise.all([have ?? loadCity(base), loadFar(base), id === 'hsinchu' && !start ? localHome() : null]);
  const { bounds, tile } = city.info;
  let at = garageOf(city, mine);
  if (start) {
    const spot = citySetup(id).starts?.[start];
    if (!spot) throw new Error(`沒有起點 ${start}`);
    at = spot;
  }
  const neon = isNeon(id);
  // 2087 的國道沒有接到別的關卡，只是一般的路
  if (neon) for (const e of city.edges) e.gate = null;
  const home = neon ? curbside(city, ...at) : layoutHome(city, ...at);
  const seed = new Map<string, CityTileData>();
  const jobs: Promise<void>[] = [];
  const [ci, cj] = [Math.floor((home.x - bounds[0]) / tile), Math.floor((home.z - bounds[1]) / tile)];
  for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) jobs.push(loadTile(base, i, j).then((d) => void seed.set(`${i}_${j}`, d)));
  await Promise.all(jobs);

  const plan = isRegion(id) ? roam(city, home) : planRoute(city, home, null);
  return {
    id, name: cityTitle(id), points: plan.points, closed: false, baseAltitude: city.info.base, modes: neon ? NEON_MODES : CITY_MODES, neon: neon || undefined,
    city: { city, base, build: neon ? buildNeonTile : buildTile, at, home, label: neon ? '起點' : id === 'hsinchu' && !start ? '家' : '車庫', style: { ...HOME_STYLE, ...mine?.style }, far: neon ? { ...far, skyline: futureSkyline(city, far.skyline) } : far, seed, turns: plan.turns, gate: plan.gate, pass: plan.pass, steps: plan.steps, finish: plan.finish },
  };
}

/** 下載的區域沒有國道：路線只是給車機用的，隨便帶到遠一點的地方 */
function roam(city: City, home: HomePlan): ReturnType<typeof planRoute> {
  const far = city.edges.filter((e) => e.cls >= 2 && e.cls <= 5).map((e) => ({ e, d: Math.hypot(e.p[0] - home.x, e.p[1] - home.z) })).sort((a, b) => b.d - a.d);
  for (let k = 0; k < far.length; k += Math.max(1, Math.floor(far.length / 40))) {
    const { e } = far[k];
    try {
      return planRoute(city, home, null, [e.p[0], e.p[1]]);
    } catch {
      // 開不到，換下一個
    }
  }
  throw new Error('這個區域沒有連在一起的道路');
}

/** 導航的終點：座標、指定的國道方向（開到某個里程之前的交流道），null 是最近的國道 */
export type RouteGoal = [number, number] | { route: string; s: number } | null;

export type Steps = { edge: Edge; forward: boolean }[];

/** 開到某條路的中間：從兩頭開進去各算一次，選比較快的 */
function routeTo(city: City, near: Near, end: Near): Steps | null {
  const { edge, s } = end;
  const ahead = s >= near.s;
  if (edge === near.edge && (ahead || !edge.oneway) && (near.facing ?? (ahead ? 1 : -1)) === (ahead ? 1 : -1)) return [{ edge, forward: s >= near.s }];
  // 市區的目的地不走國道：開上國道主線會接到國道關卡。剛從國道下來的時候例外
  const motorway = near.edge.gate ? undefined : (e: Edge) => !!e.gate;
  const seconds = (r: Steps) => r.reduce((t, v) => t + v.edge.length / SPEED[v.edge.cls], 0);
  const options = [{ node: edge.a, forward: true, rest: s }, ...(edge.oneway ? [] : [{ node: edge.b, forward: false, rest: edge.length - s }])].flatMap((o) => {
    const r = city.route(near, (_, n) => n === o.node, motorway);
    return r ? [{ steps: [...r, { edge, forward: o.forward }], time: seconds(r) + o.rest / SPEED[edge.cls] }] : [];
  });
  return options.sort((p, q) => p.time - q.time)[0]?.steps ?? null;
}

/** 導航：從家（from 為 null）或某個位置到 goal */
export function planRoute(city: City, home: HomePlan, from: { x: number; y: number; z: number; yaw?: number } | null, goal: RouteGoal = null): { points: [number, number, number][]; turns: Turn[]; gate: Gate | null; pass: Set<Edge>; steps: Steps; finish: CityWorld['finish'] } {
  let near = from ? city.nearest(from.x, from.z, from.y, 300) : home.road;
  if (!near) throw new Error('附近沒有道路');
  const face = (q: Near | null) => {
    if (q && from?.yaw !== undefined) q.facing = Math.sin(from.yaw) * q.dx + Math.cos(from.yaw) * q.dz >= 0 ? 1 : -1;
  };
  face(near);
  const spot = Array.isArray(goal) ? goal : null;
  const way = goal && !Array.isArray(goal) ? goal : null;
  // 回家：終點是家門口那條巷子
  const back = !!spot && Math.hypot(spot[0] - home.x, spot[1] - home.z) < 1;
  const gate = (e: Edge) => !!e.gate && (!way || (e.gate.route === way.route && e.gate.s < way.s - 500));
  let end: Near | null = null;
  let route: Steps | null = null;
  // 停在只進不出的單行道盡頭時，改從旁邊的路出發
  const stuck = new Set<Edge>();
  for (let k = 0; k < 6 && near && !route; k++) {
    if (!spot) route = city.route(near, gate);
    else {
      // 最近的路可能是開不到的孤立小段，換下一條
      const tried = new Set<Edge>();
      for (let q = 0; q < (k ? 3 : 12) && !route; q++) {
        end = back && !q ? home.road : city.nearest(spot[0], spot[1], null, 600, (e) => e.cls >= 2 && e.cls !== 7 && !e.bridge && !e.tunnel && !tried.has(e));
        if (!end) break;
        tried.add(end.edge);
        route = routeTo(city, near, end);
      }
    }
    if (route || !from) break;
    stuck.add(near.edge);
    near = city.nearest(from.x, from.z, from.y, 300, (e) => !stuck.has(e));
    face(near);
  }
  if (!route || !near) throw new Error('找不到路線');
  const lead: [number, number, number][] = from ? [] : [[home.x, home.y, home.z], [(home.front[0] * 2 + home.road.x) / 3, home.y, (home.front[1] * 2 + home.road.z) / 3]];
  const g = guide(city, route, near, lead, end);
  // 家附近的巷名不顯示
  const total = g.points.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - g.points[i - 1][0], p[2] - g.points[i - 1][2]) : 0), 0);
  const hide = (s: number) => (!from && s < 160) || (back && s > total - 400);
  const turns = g.turns.map((t) => (hide(t.s) ? { ...t, text: t.text.split(' ')[0].replace(/^進入.*/, '') } : t)).filter((t) => t.text);
  const pass = new Set((spot ? route : route.slice(0, -1)).map((v) => v.edge).filter((e) => e.gate));
  const last = route.at(-1)!;
  const finish = end && { edge: end.edge, s: last.forward ? end.s : end.edge.length - end.s };
  return { points: thin(g.points), turns, gate: spot ? null : g.gate, pass, steps: route, finish };
}

/** 去掉太密的點：RoadPath 的曲線在很短的線段會打結 */
function thin(p: [number, number, number][]): [number, number, number][] {
  const out = [p[0]];
  for (let i = 1; i < p.length - 1; i++) if (Math.hypot(p[i][0] - out.at(-1)![0], p[i][2] - out.at(-1)![2]) > 4) out.push(p[i]);
  out.push(p.at(-1)!);
  // 路線會做成平滑曲線：長直線中間補點，曲線才不會彎出巷子
  return out.flatMap((q, i) => {
    if (!i) return [q];
    const o = out[i - 1];
    const n = Math.ceil(Math.hypot(q[0] - o[0], q[2] - o[2]) / 14);
    return Array.from({ length: n }, (_, k): [number, number, number] => [0, 1, 2].map((a) => o[a] + ((q[a] - o[a]) * (k + 1)) / n) as [number, number, number]);
  });
}
