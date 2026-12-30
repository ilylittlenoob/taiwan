import * as THREE from 'three';
import { Gradually, type Step } from '../../core/pause';
import type { City } from '../../city/CityData';
import { geometryOf } from '../life';
import type { LightData } from '../lights';
import type { NeonMaterials } from '../materials';
import type { Packed } from '../pack';
import { CELL } from './future';
import { STEP, type NearCell } from './near';
import type { NearReply, NearRequest } from './nearWorker';

/** 只在主畫面出現、倒影裡省略的細小零件 */
export const FINE_LAYER = 1;
const INFLIGHT = 2;

interface Cell {
  root: THREE.Group | null;
  walks?: Float32Array;
  state: 'wait' | 'ready';
}

/** 車子附近的店面與騎樓：62.5 m 一格，worker 產生；出現時請街區外殼把那一段低樓層收起來 */
export class NearStream {
  readonly root = new THREE.Group();
  private readonly cells = new Map<string, Cell>();
  private readonly work = new Gradually();
  private worker: Worker | null = null;
  private ready = false;
  private inflight = 0;
  private lighting = false;
  private lit = '';
  private changed = 0;
  private retry = 0;
  private later: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly city: City,
    private readonly mats: NeonMaterials,
    /** 精細街景的半徑、零件的多寡 */
    private readonly o: { base: string; range: number; detail: number },
    private readonly bare: (key: string, on: boolean) => void,
    private readonly relit: (d: LightData) => void,
  ) {
    this.start();
  }

  private start(): void {
    if (typeof Worker === 'undefined') return;
    const w = (this.worker = new Worker(new URL('./nearWorker.ts', import.meta.url), { type: 'module' }));
    w.onmessage = (e: MessageEvent<NearReply>) => this.receive(e.data);
    w.onerror = (e) => {
      console.warn('2087 worker 停止：', e.message);
      w.terminate();
      this.ready = this.lighting = false;
      this.inflight = 0;
      this.lit = '';
      for (const [k, c] of this.cells) if (c.state === 'wait') this.cells.delete(k);
      this.later = setTimeout(() => this.start(), 1500);
    };
    w.postMessage({ type: 'init', base: this.o.base, detail: this.o.detail } satisfies NearRequest);
  }

  private receive(m: NearReply): void {
    if (m.type === 'ready') this.ready = true;
    else if (m.type === 'light') {
      this.lighting = false;
      this.mats.relight(m.data);
      this.relit(m.data);
    } else if (m.type === 'cell') {
      this.inflight--;
      const c = this.cells.get(m.key);
      if (c) this.work.add(this.place(m.key, c, m.meshes));
    } else {
      console.warn('2087 worker：', m.message);
      this.retry = performance.now() + 1500;
      if (m.key) {
        this.inflight--;
        this.cells.delete(m.key);
      } else {
        this.lighting = false;
        this.lit = '';
      }
    }
  }

  private *place(key: string, c: Cell, m: NearCell | null): Generator<Step> {
    const g = new THREE.Group();
    c.root = g;
    const { wall, glass, glow, sign, holo } = this.mats;
    const list: [Packed | undefined, THREE.Material, number][] = [[m?.wall, wall, 0], [m?.fine, wall, FINE_LAYER], [m?.glass, glass, 0], [m?.glow, glow, 0], [m?.sign, sign, 0], [m?.holo, holo, 0]];
    for (const [a, mat, layer] of list) {
      if (!a) continue;
      if (this.cells.get(key) !== c) return this.drop(g);
      const o = new THREE.Mesh(geometryOf(a), mat);
      o.layers.set(layer);
      o.receiveShadow = true;
      o.matrixAutoUpdate = false;
      if (mat === holo) o.renderOrder = 28;
      o.userData.timer = '街景';
      g.add(o);
      yield true;
    }
    if (this.cells.get(key) !== c) return this.drop(g);
    this.root.add(g);
    c.state = 'ready';
    c.walks = m?.walks;
    this.bare(key, true);
    this.changed++;
  }

  private drop(g: THREE.Group): void {
    g.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    g.removeFromParent();
  }

  /** 換過格子就加一；行人依這個更新 */
  get stamp(): number {
    return this.changed;
  }
  *walks(): Generator<Float32Array> {
    for (const c of this.cells.values()) if (c.walks && c.state === 'ready') yield c.walks;
  }

  /** 附近的格子都有了 */
  settled(x: number, z: number): boolean {
    return !this.worker || (this.ready && this.lit !== '' && !this.lighting && this.wanted(x, z, 70).every((k) => this.cells.get(k.key)?.state === 'ready'));
  }

  private wanted(x: number, z: number, r: number): { key: string; i: number; j: number; d: number }[] {
    const out: { key: string; i: number; j: number; d: number }[] = [];
    const n = Math.ceil(r / CELL);
    const [ci, cj] = [Math.floor(x / CELL), Math.floor(z / CELL)];
    for (let j = cj - n; j <= cj + n; j++)
      for (let i = ci - n; i <= ci + n; i++) {
        const d = Math.hypot(Math.max(i * CELL - x, 0, x - (i + 1) * CELL), Math.max(j * CELL - z, 0, z - (j + 1) * CELL));
        if (d < r) out.push({ key: `${i},${j}`, i, j, d });
      }
    return out.sort((a, b) => a.d - b.d);
  }

  update(x: number, z: number): void {
    this.work.run();
    if (!this.ready || !this.worker) return;
    const { bounds, tile } = this.city.info;
    if (this.inflight < INFLIGHT && performance.now() > this.retry)
      for (const c of this.wanted(x, z, this.o.range)) {
        if (this.inflight >= INFLIGHT) break;
        if (this.cells.has(c.key)) continue;
        const [i, j] = [Math.floor(((c.i + 0.5) * CELL - bounds[0]) / tile), Math.floor(((c.j + 0.5) * CELL - bounds[1]) / tile)];
        if (i < 0 || j < 0 || i >= (bounds[2] - bounds[0]) / tile || j >= (bounds[3] - bounds[1]) / tile) continue;
        this.cells.set(c.key, { root: null, state: 'wait' });
        this.inflight++;
        this.worker.postMessage({ type: 'cell', key: c.key, i, j } satisfies NearRequest);
      }
    const keep = new Set(this.wanted(x, z, this.o.range + CELL * 0.8).map((c) => c.key));
    for (const [key, c] of this.cells)
      if (!keep.has(key) && c.state === 'ready') {
        this.bare(key, false);
        this.drop(c.root!);
        this.cells.delete(key);
      }
    const now = `${Math.round(x / STEP)},${Math.round(z / STEP)},${this.changed}`;
    if (!this.lighting && now !== this.lit) {
      this.lighting = true;
      this.lit = now;
      this.worker.postMessage({ type: 'light', x, z, cells: [...this.cells].filter(([, c]) => c.state === 'ready').map(([k]) => k) } satisfies NearRequest);
    }
  }

  dispose(): void {
    clearTimeout(this.later);
    this.worker?.terminate();
    this.worker = null;
    this.work.clear();
    for (const c of this.cells.values()) if (c.root) this.drop(c.root);
    this.cells.clear();
  }
}
