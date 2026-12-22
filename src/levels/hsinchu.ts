import { guide, type City, type CityTileData, type Gate, type Turn } from '../city/CityData';
import { HOME_STYLE, layoutHome, tm2, type HomePlan, type HomeStyle } from '../city/home';
import { loadCity, loadFar, loadTile, type CityFar } from '../city/load';
import { BASE, type EnvironmentPreset } from '../env/presets';
import type { LevelDefinition, LevelMode } from './types';

/** 城市關卡的資料：LevelDefinition.points 只是導航路線，街道由 CityStream 建 */
export interface CityWorld {
  city: City;
  base: string;
  /** 起點（家）的區域座標，worker 要用同一個 */
  at: [number, number];
  home: HomePlan;
  style: HomeStyle;
  far: CityFar;
  seed: Map<string, CityTileData>;
  turns: Turn[];
  gate: Gate | null;
}

const PLAIN: EnvironmentPreset = { ...BASE, turbidity: 0.9, rayleigh: 1.9, cloudCover: 0.25, fogDensity: 0.00006, cloudShadow: 0.35, valleyFog: { y: 20, density: 0.00016, falloff: 0.02 } };
export const HSINCHU_MODES: LevelMode[] = [
  { id: 'dawn', name: '清晨', description: '天剛亮，鐵捲門慢慢升起，從家裡開出巷子。', env: { ...PLAIN, hour: 6.4, godRays: 0.7, valleyFog: { y: 20, density: 0.0006, falloff: 0.03 }, grade: { shadows: [0.98, 0.99, 1.04], highlights: [1.04, 1, 0.95], saturation: 1.08, contrast: 1.05 } } },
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

export async function loadHsinchu(): Promise<LevelDefinition> {
  const path = `${import.meta.env.BASE_URL}levels/hsinchu/`;
  // worker 的相對路徑基準不同，一律用完整網址
  const base = typeof document === 'undefined' ? path : new URL(path, document.baseURI).href;
  const [city, far, mine] = await Promise.all([loadCity(base), loadFar(base), localHome()]);
  const { origin, bounds, tile } = city.info;
  let at = city.info.home;
  if (mine) {
    const [x, y] = tm2(mine.lat, mine.lng);
    const p: [number, number] = [x - origin.x, origin.y - y];
    if (p[0] > bounds[0] + 600 && p[0] < bounds[2] - 600 && p[1] > bounds[1] + 600 && p[1] < bounds[3] - 600) at = p;
  }
  const home = layoutHome(city, ...at);
  const seed = new Map<string, CityTileData>();
  const jobs: Promise<void>[] = [];
  const [ci, cj] = [Math.floor((home.x - bounds[0]) / tile), Math.floor((home.z - bounds[1]) / tile)];
  for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) jobs.push(loadTile(base, i, j).then((d) => void seed.set(`${i}_${j}`, d)));
  await Promise.all(jobs);

  const plan = planRoute(city, home, null);
  return {
    id: 'hsinchu', name: '新竹：從家裡出發', points: plan.points, closed: false, baseAltitude: city.info.base, modes: HSINCHU_MODES,
    city: { city, base, at, home, style: { ...HOME_STYLE, ...mine?.style }, far, seed, turns: plan.turns, gate: plan.gate },
  };
}

/** 導航：從家（from 為 null）或某個位置到 goal；goal 為 null 時是最近的國道 */
export function planRoute(city: City, home: HomePlan, from: { x: number; y: number; z: number } | null, goal: [number, number] | null = null): { points: [number, number, number][]; turns: Turn[]; gate: Gate | null } {
  const near = from ? city.nearest(from.x, from.z, from.y, 300) : home.road;
  if (!near) throw new Error('附近沒有道路');
  // 回家：終點是家門口那條巷子
  const back = !!goal && Math.hypot(goal[0] - home.x, goal[1] - home.z) < 1;
  const end = back ? home.road : goal ? city.nearest(goal[0], goal[1], null, 600, (e) => e.cls >= 2 && !e.bridge) : null;
  // 市區的目的地不走國道：開上國道主線會接到國道關卡
  const route = city.route(near, end ? (e) => e === end.edge : (e) => !!e.gate, end ? (e) => !!e.gate : undefined) ?? city.route(near, (e) => !!e.gate);
  if (!route) throw new Error('找不到路線');
  const lead: [number, number, number][] = from ? [] : [[home.x, home.y, home.z], [(home.front[0] * 2 + home.road.x) / 3, home.y, (home.front[1] * 2 + home.road.z) / 3]];
  const g = guide(city, route, near, lead);
  // 家附近的巷名不顯示
  const total = route.reduce((s, r) => s + r.edge.length, 0);
  const hide = (s: number) => (!from && s < 160) || (back && s > total - 400);
  const turns = g.turns.map((t) => (hide(t.s) ? { ...t, text: t.text.split(' ')[0].replace(/^進入.*/, '') } : t)).filter((t) => t.text);
  return { ...g, points: thin(g.points), turns };
}

/** 去掉太密的點：RoadPath 的曲線在很短的線段會打結 */
function thin(p: [number, number, number][]): [number, number, number][] {
  const out = [p[0]];
  for (let i = 1; i < p.length - 1; i++) if (Math.hypot(p[i][0] - out.at(-1)![0], p[i][2] - out.at(-1)![2]) > 4) out.push(p[i]);
  out.push(p.at(-1)!);
  return out;
}
