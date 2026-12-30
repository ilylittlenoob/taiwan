import type { City } from '../../city/CityData';
import { loadCity, loadTile } from '../../city/load';
import { owned, streetLamps } from '../../city/tile';
import { NEON, type Lamp } from '../kit';
import { hex } from '../mesh';
import { futures, type Future } from './future';
import { areaAt, lightUp, planCell, type NearCell } from './near';
import type { LightData } from '../lights';

/** 2087 近處的街景與光照在這裡算 */
export type NearRequest = { type: 'init'; base: string; detail: number } | { type: 'cell'; key: string; i: number; j: number } | { type: 'light'; x: number; z: number; cells: string[] };
export type NearReply = { type: 'ready' } | { type: 'cell'; key: string; meshes: NearCell | null } | { type: 'light'; data: LightData } | { type: 'error'; message: string; key?: string };

let state: { base: string; city: City; detail: number } | null = null;
interface TileInfo {
  cells: Map<string, Future[]>;
  /** 路燈 */
  posts: Lamp[];
}
const tiles = new Map<string, Promise<TileInfo>>();
const lamps = new Map<string, Lamp[]>();
const post = (m: NearReply, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);

async function readTile(i: number, j: number): Promise<TileInfo> {
  const { base, city } = state!;
  const cells = new Map<string, Future[]>();
  for (const b of futures(city, i, j, await loadTile(base, i, j))) (cells.get(b.cell) ?? cells.set(b.cell, []).get(b.cell)!).push(b);
  const posts: Lamp[] = [];
  const { lamps: tall, poles } = streetLamps(city, owned(city, i, j));
  // 大路的路燈：燈頭伸向路中 2.2 m；巷子是電線桿上的小燈
  for (const [s, out, up, power, range] of [[tall, 2.2, 8, 62, 20], [poles, 0.35, 6.5, 24, 16]] as const)
    for (let k = 0; k < s.length; k += 5) {
      const [x, y, z, yaw] = s.subarray(k, k + 4);
      const p: [number, number, number] = [x + Math.sin(yaw) * out, y + up, z + Math.cos(yaw) * out];
      const cool = Math.abs(Math.round(x * 3 + z)) % 3 === 0;
      posts.push({ a: [p[0] - 0.2, p[1], p[2]], b: [p[0] + 0.2, p[1], p[2]], n: [0, -1, 0], color: hex(cool ? 0xb8dcff : NEON.warm, power), range, flicker: 0 });
    }
  return { cells, posts };
}
const tileOf = (i: number, j: number): Promise<TileInfo> => {
  const key = `${i}_${j}`;
  let t = tiles.get(key);
  if (!t) {
    tiles.set(key, (t = readTile(i, j)));
    t.catch(() => tiles.delete(key));
    if (tiles.size > 40) tiles.delete(tiles.keys().next().value!);
  }
  return t;
};

self.onmessage = async (e: MessageEvent<NearRequest>) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      state = { base: m.base, city: await loadCity(m.base), detail: m.detail };
      return post({ type: 'ready' });
    }
    const { city, detail } = state!;
    if (m.type === 'cell') {
      const list = (await tileOf(m.i, m.j)).cells.get(m.key);
      if (!list) {
        lamps.set(m.key, []);
        return post({ type: 'cell', key: m.key, meshes: null });
      }
      const { meshes, lamps: mine } = planCell(list, detail, city);
      lamps.delete(m.key);
      lamps.set(m.key, mine);
      if (lamps.size > 400) lamps.delete(lamps.keys().next().value!);
      const move = new Set<ArrayBuffer>();
      for (const v of Object.values(meshes)) for (const a of ArrayBuffer.isView(v) ? [v] : Object.values(v)) if (ArrayBuffer.isView(a)) move.add(a.buffer as ArrayBuffer);
      return post({ type: 'cell', key: m.key, meshes }, [...move]);
    }
    const area = areaAt(city, m.x, m.z);
    const { bounds, tile } = city.info;
    const near: Promise<TileInfo>[] = [];
    for (const dx of [-120, 120]) for (const dz of [-120, 120]) near.push(tileOf(Math.floor((m.x + dx - bounds[0]) / tile), Math.floor((m.z + dz - bounds[1]) / tile)));
    const got = await Promise.allSettled(near);
    const posts = new Set(got.flatMap((r) => (r.status === 'fulfilled' ? r.value.posts : [])));
    const data = lightUp([...posts, ...m.cells.flatMap((c) => lamps.get(c) ?? [])], area);
    post({ type: 'light', data }, [data.tex.buffer as ArrayBuffer, data.volume.buffer as ArrayBuffer]);
  } catch (err) {
    post({ type: 'error', message: String((err as Error)?.message ?? err), key: m.type === 'cell' ? m.key : undefined });
  }
};
