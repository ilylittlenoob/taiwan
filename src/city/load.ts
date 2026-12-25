import { gently } from '../core/pause';
import { citySetup } from './landmarks';
import { City, type CityInfo, type CityRoads, type CityTileData } from './CityData';

/** 城市資料的下載。主執行緒與 cityWorker 共用；base 是 public/levels/<城市>/ 的網址。 */
const TRIES = 4;
/** 手機網路常會斷一下：逾時或失敗就重試，內容也要完整收到才算成功 */
async function get<T>(url: string, read: (r: Response) => Promise<T>): Promise<T> {
  for (let n = 1; ; n++) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 20000);
    try {
      const r = await fetch(url, { signal: stop.signal });
      if (!r.ok) throw new Error(`城市資料下載失敗（${r.status}）：${url.split('/').at(-1)}`);
      return await read(r);
    } catch (err) {
      if (n >= TRIES) throw err;
      await new Promise((done) => setTimeout(done, 400 * n));
    } finally {
      clearTimeout(timer);
    }
  }
}
const json = <T>(url: string): Promise<T> => get(url, (r) => r.json() as Promise<T>);
const u16 = (url: string): Promise<Uint16Array> => get(url, async (r) => new Uint16Array(await r.arrayBuffer()));

export async function loadCity(base: string): Promise<City> {
  const [info, roads, heights] = await Promise.all([json<CityInfo>(`${base}city.json`), json<CityRoads>(`${base}roads.json`), u16(`${base}heights.bin`)]);
  const city = new City(info, roads, heights, 'later');
  await gently(city.fill(roads));
  return joinRoutes(city);
}

/** 被地圖邊界切斷的匝道（cities.json 的 joins）標成國道的交接路段 */
export function joinRoutes(city: City): City {
  for (const { at, route, s, name } of citySetup(city.info.id).joins ?? []) {
    const off = (e: City['edges'][number]) => Math.hypot(e.p[e.p.length - 3] - at[0], e.p[e.p.length - 2] - at[1]);
    const e = city.edges.reduce((a, b) => (off(b) < off(a) ? b : a));
    if (off(e) < 5 && e.oneway) e.gate = { route, s, name };
  }
  return city;
}

export const loadTile = (base: string, i: number, j: number): Promise<CityTileData> => json(`${base}t/${i}_${j}.json`);

/** 遠景：200 m 的大地形、100 m 的土地使用、鐵路 */
export interface CityFar {
  far: Uint16Array;
  cover: Uint8Array;
  rails: number[][];
  /** 高樓的方塊，格式見 boxes.ts 的 Skyline */
  skyline: Int16Array;
}
export async function loadFar(base: string): Promise<CityFar> {
  const [far, cover, rails, skyline] = await Promise.all([u16(`${base}far.bin`), get(`${base}cover.bin`, async (r) => new Uint8Array(await r.arrayBuffer())), json<number[][]>(`${base}rails.json`), u16(`${base}skyline.bin`)]);
  return { far, cover, rails, skyline: new Int16Array(skyline.buffer) };
}
