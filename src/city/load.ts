import { City, type CityInfo, type CityRoads, type CityTileData } from './CityData';

/** 城市資料的下載。主執行緒與 cityWorker 共用；base 是 public/levels/hsinchu/ 的網址。 */
async function get(url: string): Promise<Response> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`城市資料下載失敗（${r.status}）：${url.split('/').at(-1)}`);
  return r;
}
const u16 = async (url: string) => new Uint16Array(await (await get(url)).arrayBuffer());

export async function loadCity(base: string): Promise<City> {
  const [info, roads, heights] = await Promise.all([get(`${base}city.json`).then((r) => r.json()) as Promise<CityInfo>, get(`${base}roads.json`).then((r) => r.json()) as Promise<CityRoads>, u16(`${base}heights.bin`)]);
  return new City(info, roads, heights);
}

export const loadTile = async (base: string, i: number, j: number): Promise<CityTileData> => (await get(`${base}t/${i}_${j}.json`)).json() as Promise<CityTileData>;

/** 遠景：200 m 的大地形、100 m 的土地使用、鐵路 */
export interface CityFar {
  far: Uint16Array;
  cover: Uint8Array;
  rails: number[][];
  /** 高樓的方塊，格式見 boxes.ts 的 Skyline */
  skyline: Int16Array;
}
export async function loadFar(base: string): Promise<CityFar> {
  const [far, cover, rails, skyline] = await Promise.all([u16(`${base}far.bin`), get(`${base}cover.bin`).then(async (r) => new Uint8Array(await r.arrayBuffer())), get(`${base}rails.json`).then((r) => r.json()) as Promise<number[][]>, u16(`${base}skyline.bin`)]);
  return { far, cover, rails, skyline: new Int16Array(skyline.buffer) };
}
