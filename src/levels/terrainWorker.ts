/// <reference lib="webworker" />
/**
 * 地形 worker：自己載入同一個關卡、建一份相同的道路與整地（levelCore），
 * 依主執行緒的要求算出一段路的近景網格與一直載入的粗網格，把頂點陣列轉移回去。
 */
import type * as THREE from 'three';
import { levelCore, loadById } from './registry';
import { coarseTiles, joinTiles, paint, planTiles, terrainGeometries, vergeGeometries, type TilePlan } from './TerrainMesh';
import { placePlants, plantRules, type PlantBatch, type PlantRule } from './Vegetation';
import type { Mesh } from '../city/tile';
import { houseMesh } from './scenery/houses';
import type { TerrainField } from './TerrainField';
import type { Corridor } from './Corridor';
import type { LevelDefinition } from './types';

export type TerrainQuality = { viewDistance: number; terrainCell: number; shadowFar: number; grass: number; props: number; detailedTrees: boolean };
export interface PackedGeometry {
  attributes: Record<string, { array: Float32Array; itemSize: number }>;
  index: Uint32Array | Uint16Array | null;
  cast: boolean;
}
export type WorkerRequest =
  | { type: 'init'; id: string; q: TerrainQuality }
  | { type: 'tiles'; job: number; from: number; to: number }
  | { type: 'coarse'; job: number; spans: { from: number; to: number }[] };
export type WorkerReply =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'tiles'; job: number; parts: PackedGeometry[]; verge: PackedGeometry[]; plants: PlantBatch[]; houses?: Mesh }
  | { type: 'coarse'; job: number; parts: (PackedGeometry | null)[] };

export function pack(g: THREE.BufferGeometry, cast: boolean, transfer: Transferable[]): PackedGeometry {
  const attributes: PackedGeometry['attributes'] = {};
  for (const [name, a] of Object.entries(g.attributes)) {
    const array = a.array as Float32Array;
    attributes[name] = { array, itemSize: a.itemSize };
    transfer.push(array.buffer);
  }
  const index = (g.index?.array as Uint32Array | Uint16Array | undefined) ?? null;
  if (index) transfer.push(index.buffer);
  return { attributes, index, cast };
}

let state: { def: LevelDefinition; corridor: Corridor; field: TerrainField; plan: TilePlan; q: TerrainQuality; rules: PlantRule[] } | null = null;
const post = (m: WorkerReply, transfer: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      const def = await loadById(m.id);
      const { corridor, road, terrain } = levelCore(def);
      if (!corridor || !terrain) throw new Error('這個關卡沒有地形');
      state = { def, corridor, field: terrain, plan: planTiles(def, corridor, m.q), q: m.q, rules: plantRules(def, road, m.q) };
      post({ type: 'ready' });
      return;
    }
    if (!state) throw new Error('worker 還沒初始化');
    const { def, corridor, plan, q, field, rules } = state;
    const base = def.baseAltitude ?? 0;
    const transfer: Transferable[] = [];
    if (m.type === 'tiles') {
      const span = { from: m.from, to: m.to };
      const verge = vergeGeometries(corridor, span).map((g) => {
        paint(g, base, field.sites);
        return pack(g, true, transfer);
      });
      const plants = placePlants(rules, corridor.road, field, base, span);
      for (const p of plants) transfer.push(p.matrices.buffer);
      const parts = joinTiles(terrainGeometries(def, corridor, q, span, plan).filter((p) => p.tag === 'tile'))
        .map((p) => {
          paint(p.geometry, base, field.sites);
          return pack(p.geometry, p.cast, transfer);
        });
      const houses = def.scenery && houseMesh(def.scenery, corridor, span);
      if (houses) transfer.push(houses.position.buffer, houses.normal.buffer, houses.color.buffer, houses.index.buffer, houses.facade!.buffer);
      post({ type: 'tiles', job: m.job, parts, verge, plants, houses }, transfer);
    } else {
      const parts = m.spans.map((span) => {
        const g = coarseTiles(corridor, plan, span);
        if (!g) return null;
        paint(g, base, field.sites);
        return pack(g, false, transfer);
      });
      post({ type: 'coarse', job: m.job, parts }, transfer);
    }
  } catch (err) {
    post({ type: 'error', message: String((err as Error)?.message ?? err) });
  }
};
