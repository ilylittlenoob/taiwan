import type { City, CityTileData, Edge } from './CityData';
import { layoutHome } from './home';
import { loadCity, loadTile } from './load';
import { prepareMesh } from './meshPrep';
import { buildNeonTile } from '../neon/town/future';
import { buildTile, owned, type Chunk, type Mesh, type TileMeshes } from './tile';

/** 城市的網格在這裡算：主執行緒只負責上傳。 */
export type CityRequest = { type: 'init'; base: string; home: [number, number] | null; neon?: boolean } | { type: 'tile'; i: number; j: number; part: 'base' | 'detail' };
export type CityReply = { type: 'ready' } | { type: 'error'; message: string; tile?: { i: number; j: number; part: 'base' | 'detail' } } | { type: 'tile'; i: number; j: number; part: 'base' | 'detail'; meshes: TileMeshes; chunks: Chunk[] };

let state: { base: string; city: City; make: typeof buildTile } | null = null;
const cache = new Map<string, { data: CityTileData; edges: Edge[] }>();
const post = (m: CityReply, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);

function transfers(meshes: TileMeshes, chunks: Chunk[]): Transferable[] {
  const out = new Set<ArrayBuffer>();
  const add = (a?: ArrayBufferView) => a && a.byteLength && out.add(a.buffer as ArrayBuffer);
  for (const v of Object.values(meshes) as (Mesh | Float32Array | Record<string, Float32Array> | undefined)[]) {
    if (!v) continue;
    if (ArrayBuffer.isView(v)) add(v);
    else for (const a of Object.values(v)) add(a as ArrayBufferView);
  }
  for (const c of chunks) {
    add(c.verts);
    add(c.idx);
  }
  return [...out];
}

self.onmessage = async (e: MessageEvent<CityRequest>) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      const city = await loadCity(m.base);
      if (m.home) layoutHome(city, ...m.home);
      state = { base: m.base, city, make: m.neon ? buildNeonTile : buildTile };
      return post({ type: 'ready' });
    }
    const { base, city, make } = state!;
    const key = `${m.i}_${m.j}`;
    let t = cache.get(key);
    if (!t) {
      t = { data: await loadTile(base, m.i, m.j), edges: owned(city, m.i, m.j) };
      cache.set(key, t);
      if (cache.size > 200) cache.delete(cache.keys().next().value!);
    }
    const { meshes, chunks } = make(city, m.i, m.j, t.data, t.edges, m.part);
    for (const v of Object.values(meshes) as unknown[]) if (v && typeof v === 'object' && 'position' in v && 'color' in v) prepareMesh(v as Mesh);
    post({ type: 'tile', i: m.i, j: m.j, part: m.part, meshes, chunks }, transfers(meshes, chunks));
  } catch (err) {
    post({ type: 'error', message: String((err as Error)?.message ?? err), tile: m.type === 'tile' ? { i: m.i, j: m.j, part: m.part } : undefined });
  }
};
