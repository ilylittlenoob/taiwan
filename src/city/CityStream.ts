import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { drain, Gradually, type Step } from '../core/pause';
import type { Quality } from '../core/quality';
import { railHeights } from './rails';
import { BARRIER_GROUP, groups, ROAD_GROUP, SOLID } from '../levels/RoadCollision';
import { BIKES, type Parkable } from '../traffic/baked';
import { paintOf, type ModelId } from '../traffic/models';
import { Parked } from './Parked';
import { signal, type City, type CityTileData } from './CityData';
import type { CityReply, CityRequest } from './cityWorker';
import { prepareMesh } from './meshPrep';
import { Skyline } from './boxes';
import { Breakables, propKey, type BreakKind, type PropTag } from './Breakables';
import { boxAt, CityKit, mergeParts, SIGNAL_LAMPS } from './kit';
import type { CityFar } from './load';
import { buildTile, CHUNK, LAND, owned, type Chunk, type Mesh, type SpotKind, type Spots, type TileMeshes } from './tile';

/** 碰撞體只建在車子附近（公尺） */
/** 車身伸出去的長度 */
const MARGIN = 5;
const PHYSICS = 110;
const HYSTERESIS = 250;
/** 同時交給 worker 的格數 */
const INFLIGHT = 3;

const CARS: ModelId[] = ['hatch', 'sedan', 'crossover', 'suv', 'taxi', 'hatch', 'sedan', 'ev', 'crossover', 'van', 'minitruck'];
const PAINT = [0xf2f2f0, 0xe8e8e6, 0x24262a, 0x8c9196, 0xb9bcc0, 0x2b3d5e, 0x7a1c1c, 0xd8c9a8, 0x5b6068, 0xf4f4f2];
export const SCOOTER_PAINT = [0xf4f4f2, 0x1f2124, 0xb8252a, 0x2c5f9e, 0xd9d2c0, 0x4c5a58];

interface Tile {
  i: number;
  j: number;
  base: THREE.Group | null;
  detail: THREE.Group | null;
  /** 等待 worker 的部分 */
  wait: { base: boolean; detail: boolean };
  /** 上次失敗後，到這個時間才再要一次（performance.now） */
  retry: number;
  chunks: Chunk[];
  signals: { data: Spots; bulbs: THREE.InstancedMesh; state: string } | null;
}

/** 換掉街區的外觀（「新竹 2087」）：材質、街區的建法，以及多出來的網格 */
export interface CityLook {
  kit: CityKit;
  build: typeof buildTile;
  /** 街區多出來的網格放進 g；分好幾幀 */
  extra(g: THREE.Group, m: TileMeshes): Generator<Step>;
}

/** 城市的分段載入：500 m 一格。base（地面、街道、建築）到 quality.stream，detail（招牌、電線桿、機車）只在附近。 */
export class CityStream {
  readonly root = new THREE.Group();
  private readonly tiles = new Map<string, Tile>();
  readonly kit: CityKit;
  private readonly bodies = new Map<string, RAPIER.Collider[]>();
  private physics: { world: RAPIER.World; barriers: Set<number> } | null = null;
  /** 撞得斷的電線桿、樹、號誌、停著的車；接上物理之後才有 */
  props: Breakables | null = null;
  private worker: Worker | null = null;
  private ready = false;
  private inflight = 0;
  private origin: { base: string; home: [number, number] | null } | null = null;
  private later: ReturnType<typeof setTimeout> | undefined;
  private readonly nx: number;
  private readonly nz: number;
  private readonly near: number;
  private skyline!: Skyline;
  private coarse!: { mesh: THREE.Mesh; stamp: string; shown?: Uint8Array };
  private time = 0;
  /** 行駛中載入街區的工作，每幀做一點 */
  private readonly work = new Gradually();
  private readonly parked: Parked;
  private tick = 0;

  constructor(
    private readonly city: City,
    private readonly q: Quality,
    /** 起點附近幾格先下載好，開始時不必等 worker */
    private readonly seed: Map<string, CityTileData>,
    private readonly look: CityLook | null = null,
  ) {
    const { bounds, tile } = city.info;
    this.nx = (bounds[2] - bounds[0]) / tile;
    this.nz = (bounds[3] - bounds[1]) / tile;
    this.near = q.streetRange;
    this.kit = look?.kit ?? new CityKit(q);
    this.parked = new Parked(this.kit, q.trafficLod);
    this.root.add(this.parked.root);
  }

  /** 遠景、鐵路、天際線，分步建；做完才能 update */
  *build(base: string, home: [number, number] | null, far: CityFar): Generator<void> {
    const { city } = this;
    yield;
    this.coarse = { mesh: new THREE.Mesh(this.overview(far.cover), this.kit.ground), stamp: '-' };
    this.coarse.mesh.receiveShadow = false;
    this.coarse.mesh.userData.timer = '遠山';
    this.coarse.mesh.position.y = -0.8;
    yield;
    const land = new THREE.Mesh(this.land(far.far), this.kit.ground);
    land.userData.timer = '遠山';
    yield;
    this.root.add(this.coarse.mesh, land, this.railway(far.rails));
    yield;
    this.skyline = new Skyline(far.skyline, this.kit.boxes(), (x, z) => city.terrain(x, z));
    this.root.add(this.skyline.root);
    this.start(base, home);
  }

  setNight(night: number): void {
    this.kit.setNight(night);
  }

  stats(): { loaded: number; total: number; bytes: number; physics: number } {
    let bytes = 0;
    let loaded = 0;
    for (const t of this.tiles.values()) {
      if (t.base && !t.wait.base) loaded++;
      for (const g of [t.base, t.detail])
        g?.traverse((o) => {
          const geo = (o as THREE.Mesh).geometry;
          if (geo && !geo.userData.shared) for (const a of [...Object.values(geo.attributes), geo.index]) bytes += (a?.array as ArrayBufferView | undefined)?.byteLength ?? 0;
        });
    }
    return { loaded, total: this.nx * this.nz, bytes, physics: this.bodies.size };
  }

  attach(world: RAPIER.World): Set<number> {
    this.physics = { world, barriers: this.physics?.barriers ?? new Set() };
    this.props?.dispose();
    this.props = new Breakables(world, (x, z) => this.nearby(x, z), (x, z) => this.cut(x, z), (id) => this.kit.cars[id][0]);
    this.root.add(this.props.root);
    return this.physics.barriers;
  }

  /** 路面已經有碰撞體，車子可以放上去。離小格邊界很近時旁邊那格也要好了，不然有幾個輪子會踩空 */
  solid(x: number, z: number): boolean {
    for (const dx of [-MARGIN, MARGIN]) for (const dz of [-MARGIN, MARGIN]) if (!this.bodies.has(`${Math.floor((x + dx) / CHUNK)},${Math.floor((z + dz) / CHUNK)}`)) return false;
    return true;
  }

  warm(): boolean {
    return true;
  }

  /** 車子放到 (x, z)：已下載的格子立刻建好，並建立碰撞體 */
  prepare(x: number, z: number): void {
    for (const t of this.around(x, z, 260)) {
      const data = this.seed.get(`${t.i}_${t.j}`);
      if (t.base || !data) continue;
      const { meshes, chunks } = (this.look?.build ?? buildTile)(this.city, t.i, t.j, data, owned(this.city, t.i, t.j), 'base');
      drain(this.baseSteps(t, meshes, chunks));
    }
    this.collide(x, z, true);
  }

  update(camera: THREE.Vector3, car: THREE.Vector3 | null, dt = 0): void {
    this.time += dt;
    const at = car ?? camera;
    if (car) this.collide(car.x, car.z);
    if (++this.tick % 4 === 0) {
      this.request(at.x, at.z);
      this.release(at.x, at.z);
      this.refreshCoarse();
      for (const t of this.tiles.values())
        for (const o of t.detail?.children ?? []) {
          const s = o.userData.near && (o as THREE.InstancedMesh).boundingSphere;
          if (s) o.visible = Math.hypot(s.center.x - at.x, s.center.z - at.z) < this.near + s.radius;
        }
    }
    this.parked.update(camera, () => this.cars(), this.props?.broken);
    this.work.run();
    for (const t of this.tiles.values()) if (t.signals && this.distance(t, at.x, at.z) < 500) this.lights(t.signals);
  }

  /** 號誌的時間；車流也讀這個 */
  get clock(): number {
    return this.time;
  }

  dispose(): void {
    this.work.clear();
    clearTimeout(this.later);
    this.worker?.terminate();
    this.worker = null;
    if (this.physics) for (const key of [...this.bodies.keys()]) this.drop(key);
    this.props?.dispose();
    this.props = null;
    for (const t of this.tiles.values()) this.unload(t, true);
    this.tiles.clear();
    this.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.skyline.dispose();
    this.root.clear();
    this.parked.dispose();
    this.kit.dispose();
  }

  // ── 載入 ─────────────────────────────────────

  private tile(i: number, j: number): Tile | null {
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return null;
    const key = `${i}_${j}`;
    let t = this.tiles.get(key);
    if (!t) this.tiles.set(key, (t = { i, j, base: null, detail: null, wait: { base: false, detail: false }, retry: 0, chunks: [], signals: null }));
    return t;
  }

  private distance(t: { i: number; j: number }, x: number, z: number): number {
    const { bounds, tile } = this.city.info;
    const [x0, z0] = [bounds[0] + t.i * tile, bounds[1] + t.j * tile];
    return Math.hypot(Math.max(x0 - x, 0, x - x0 - tile), Math.max(z0 - z, 0, z - z0 - tile));
  }

  private around(x: number, z: number, r: number): Tile[] {
    const { bounds, tile } = this.city.info;
    const out: Tile[] = [];
    const n = Math.ceil(r / tile);
    const [ci, cj] = [Math.floor((x - bounds[0]) / tile), Math.floor((z - bounds[1]) / tile)];
    for (let j = cj - n; j <= cj + n; j++)
      for (let i = ci - n; i <= ci + n; i++) if (this.distance({ i, j }, x, z) < r) {
        const t = this.tile(i, j);
        if (t) out.push(t);
      }
    return out;
  }

  private request(x: number, z: number): void {
    if (!this.ready || !this.worker) return;
    const list: { t: Tile; part: 'base' | 'detail'; d: number }[] = [];
    if (this.inflight >= INFLIGHT) return;
    const now = performance.now();
    for (const t of this.around(x, z, this.q.stream)) {
      if (t.retry > now) continue;
      const d = this.distance(t, x, z);
      if (!t.base && !t.wait.base) list.push({ t, part: 'base', d });
      else if (t.base && !t.detail && !t.wait.detail && d < this.near) list.push({ t, part: 'detail', d: d + 150 });
    }
    list.sort((a, b) => a.d - b.d);
    for (const { t, part } of list.slice(0, INFLIGHT - this.inflight)) {
      t.wait[part] = true;
      this.inflight++;
      this.send({ type: 'tile', i: t.i, j: t.j, part });
    }
  }

  private release(x: number, z: number): void {
    for (const [key, t] of this.tiles) {
      const d = this.distance(t, x, z);
      if (d > this.near + HYSTERESIS && t.detail) this.unload(t, false);
      if (d > this.q.stream + HYSTERESIS) {
        this.unload(t, true);
        if (!t.wait.base && !t.wait.detail) this.tiles.delete(key);
      }
    }
  }

  private unload(t: Tile, all: boolean): void {
    for (const key of all ? (['base', 'detail'] as const) : (['detail'] as const)) {
      const g = t[key];
      if (!g) continue;
      g.traverse((o) => {
        const geo = (o as THREE.Mesh).geometry;
        if (geo && !geo.userData.shared) geo.dispose();
        if (o instanceof THREE.InstancedMesh) o.dispose();
      });
      g.removeFromParent();
      t[key] = null;
      if (key === 'base') this.skyline.swap(`${t.i}_${t.j}`, false);
    }
    if (all) {
      t.chunks = [];
      t.signals = null;
    }
  }

  private send(m: CityRequest): void {
    this.worker!.postMessage(m);
  }

  private start(base: string, home: [number, number] | null): void {
    if (typeof Worker === 'undefined') return;
    this.origin = { base, home };
    this.worker = new Worker(new URL('./cityWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<CityReply>) => {
      const m = e.data;
      if (m.type === 'ready') this.ready = true;
      else if (m.type === 'error') {
        console.warn('城市 worker：', m.message);
        // 一定要放開等待中的格子並再試，否則這一格永遠不會載入，車子開到就停住
        if (m.tile) {
          this.inflight = Math.max(0, this.inflight - 1);
          const t = this.tiles.get(`${m.tile.i}_${m.tile.j}`);
          if (t) {
            t.wait[m.tile.part] = false;
            t.retry = performance.now() + 1500;
          }
        } else this.later = setTimeout(() => this.restart(), 2000);
      } else {
        this.inflight--;
        const t = this.tiles.get(`${m.i}_${m.j}`);
        if (!t) return;
        // 都放進場景之後才算載入完（wait），這段時間不會再要一次
        this.work.add(m.part === 'base' ? this.baseSteps(t, m.meshes, m.chunks) : this.detailSteps(t, m.meshes));
      }
    };
    // worker 被瀏覽器結束（記憶體不足）：換一個新的，等待中的格子重新要
    this.worker.onerror = (e) => {
      console.warn('城市 worker 停止：', e.message);
      this.worker?.terminate();
      this.later = setTimeout(() => this.restart(), 1000);
    };
    this.send({ type: 'init', base, home, neon: !!this.look });
  }

  private restart(): void {
    if (!this.origin || !this.worker) return;
    this.worker.terminate();
    this.ready = false;
    this.inflight = 0;
    for (const t of this.tiles.values()) t.wait = { base: false, detail: false };
    this.start(this.origin.base, this.origin.home);
  }

  // ── 畫面 ─────────────────────────────────────

  /** 地面、街道、建築：每幀放一個大網格，上傳顯示卡的時間才不會擠在同一幀 */
  private *baseSteps(t: Tile, m: TileMeshes, chunks: Chunk[]): Generator<Step> {
    if (t.base) return void (t.wait.base = false);
    const g = new THREE.Group();
    t.base = g;
    t.chunks = chunks;
    this.root.add(g);
    try {
      yield* this.baseParts(t, g, m);
    } finally {
      t.wait.base = false;
    }
  }

  private *baseParts(t: Tile, g: THREE.Group, m: TileMeshes): Generator<Step> {
    // 途中被釋放就停下來
    const gone = () => t.base !== g;
    const { kit } = this;
    const add = (mesh: Mesh | undefined, mat: THREE.Material, cast: boolean, timer: string) => {
      if (!mesh) return;
      const o = new THREE.Mesh(geometry(mesh), mat);
      o.castShadow = cast;
      o.receiveShadow = true;
      o.userData.timer = timer;
      g.add(o);
    };
    add(m.ground, kit.ground, false, '地形');
    yield true;
    if (gone()) return;
    add(m.road, kit.road, true, '道路');
    add(m.walk, kit.walk, false, '道路');
    add(m.marks, kit.marks, false, '道路');
    yield true;
    if (gone()) return;
    add(m.rails, kit.detail, true, '道路');
    add(m.glow, kit.lampGlow, false, '道路');
    yield true;
    if (gone()) return;
    add(m.walls, kit.walls, true, '建築');
    if (this.look) yield* this.look.extra(g, m);
    if (gone()) return;
    this.skyline.swap(`${t.i}_${t.j}`, true);
    yield true;
    if (gone()) return;
    const far = this.spots(this.thin(m.spots.tree), kit.geo.far, kit.plants, undefined, 'far');
    if (far) g.add(far);
    yield;
    if (gone()) return;
    for (const k of ['bamboo', 'palm'] as const) {
      const o = this.spots(this.thin(m.spots[k]), kit.geo[k], kit.plants, undefined, k);
      if (o) g.add(o);
    }
    const s = m.spots.signal;
    if (s?.length) {
      g.add(this.spots(s, kit.geo.signal, kit.props, undefined, 'signal')!);
      const bulbs = new THREE.InstancedMesh(kit.geo.bulb, kit.bulbs, s.length / 5);
      bulbs.setColorAt(0, new THREE.Color());
      g.add(bulbs);
      t.signals = { data: s, bulbs, state: '' };
      this.lights(t.signals);
      bulbs.computeBoundingSphere();
    }
    g.updateMatrixWorld(true);
  }

  /** 招牌、電線、機車、停著的車 */
  private *detailSteps(t: Tile, m: TileMeshes): Generator<Step> {
    if (!t.base || t.detail) return void (t.wait.detail = false);
    const g = new THREE.Group();
    t.detail = g;
    this.root.add(g);
    try {
      yield* this.detailParts(t, g, m);
    } finally {
      t.wait.detail = false;
    }
  }

  private *detailParts(t: Tile, g: THREE.Group, m: TileMeshes): Generator<Step> {
    const gone = () => t.detail !== g;
    const { kit } = this;
    const full = this.q.streetDetail;
    if (full && m.detail) {
      const o = new THREE.Mesh(geometry(m.detail), kit.detail);
      o.castShadow = o.receiveShadow = true;
      o.userData.timer = '街景';
      g.add(o);
    }
    yield true;
    if (gone()) return;
    if (full && m.signs) {
      const o = new THREE.Mesh(geometry(m.signs), kit.signs);
      o.userData.timer = '街景';
      g.add(o);
    }
    if (full && m.wires?.length) {
      const w = new THREE.BufferGeometry();
      w.setAttribute('position', new THREE.BufferAttribute(m.wires, 3));
      g.add(new THREE.LineSegments(w, kit.wires));
    }
    yield true;
    if (gone()) return;
    const put = (k: SpotKind, geo: THREE.BufferGeometry, mat: THREE.Material, colors?: number[]) => {
      this.street(g, m.spots[k], geo, mat, colors, k as BreakKind);
    };
    for (const k of ['tree', 'palm', 'bamboo'] as const) {
      this.street(g, this.thin(m.spots[k]), kit.geo[k], kit.plants, undefined, k);
      yield;
      if (gone()) return;
    }
    put('pole', kit.geo.pole, kit.props);
    yield;
    if (gone()) return;
    put('lamp', kit.geo.lamp, kit.props);
    put('lamp', kit.geo.lampHead, kit.lampGlow);
    put('lamp', kit.geo.lampPool, kit.pool);
    put('pole', kit.geo.poleLamp, kit.lampGlow);
    put('pole', kit.geo.polePool, kit.pool);
    yield;
    if (gone()) return;
    if (full) {
      const s = m.spots.scooter;
      for (const [k, id] of BIKES.entries()) {
        const mine: number[] = [];
        // 電動的約佔四分之一
        for (let i = 0; s && i < s.length; i += 5) if (+((Math.abs(Math.round(s[i] * 7 + s[i + 2] * 13)) % 4) === 0) === k) mine.push(...s.subarray(i, i + 5));
        this.street(g, new Float32Array(mine), kit.cars[id][2], kit.car, SCOOTER_PAINT, 'scooter', id);
        yield;
        if (gone()) return;
      }
    }
    const cars = m.spots.car;
    if (cars?.length)
      for (const id of new Set(CARS)) {
        yield;
        if (gone()) return;
        const mine: number[] = [];
        for (let i = 0; i < cars.length; i += 5) if (CARS[cars[i + 4] % CARS.length] === id) mine.push(...cars.subarray(i, i + 5));
        this.street(g, new Float32Array(mine), kit.cars[id][2], kit.car, PAINT.map((_, i) => paintOf(id, i / PAINT.length, PAINT)), 'car', id);
      }
    g.updateMatrixWorld(true);
  }

  /** 一格的街景分成 4×4 小塊，超出範圍或在鏡頭外的小塊不畫；小塊的中心在 userData.cell */
  private split(s: Spots | undefined): Spots[] {
    if (!s?.length) return [];
    const { bounds } = this.city.info;
    const size = this.city.info.tile / 4;
    const cells = new Map<string, number[]>();
    for (let i = 0; i < s.length; i += 5) {
      const key = `${Math.floor((s[i] - bounds[0]) / size)},${Math.floor((s[i + 2] - bounds[1]) / size)}`;
      const c = cells.get(key);
      const one = s.subarray(i, i + 5);
      if (c) c.push(...one);
      else cells.set(key, [...one]);
    }
    return [...cells.values()].map((v) => new Float32Array(v));
  }

  private street(g: THREE.Group, s: Spots | undefined, geo: THREE.BufferGeometry, mat: THREE.Material, colors?: number[], kind?: BreakKind, model?: Parkable): void {
    for (const part of this.split(s)) {
      const o = this.spots(part, geo, mat, colors, kind, model)!;
      o.userData.near = true;
      g.add(o);
    }
  }

  /** 依畫質減少植被：每次留下同樣的那幾棵 */
  private thin(s: Spots | undefined): Spots | undefined {
    const keep = this.q.props;
    if (!s || keep >= 1) return s;
    const out: number[] = [];
    for (let i = 0; i < s.length; i += 5) if (((i / 5) * 0.618034) % 1 < keep) out.push(...s.subarray(i, i + 5));
    return new Float32Array(out);
  }

  /** 每 5 個數一個實例；有 colors 時第 5 個數是顏色編號，否則是大小 */
  private spots(s: Spots | undefined, geo: THREE.BufferGeometry, mat: THREE.Material, colors?: number[], kind?: BreakKind, model?: Parkable): THREE.InstancedMesh | null {
    if (!s?.length) return null;
    geo.userData.shared = true;
    const n = s.length / 5;
    const o = new THREE.InstancedMesh(geo, mat, n);
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const [x, y, z, yaw, v] = s.subarray(i * 5, i * 5 + 5);
      const k = kind && this.props?.broken.has(propKey(kind, x, z)) ? 0 : colors ? 1 : v;
      m.makeRotationY(yaw).scale(new THREE.Vector3(k, k, k)).setPosition(x, y, z);
      o.setMatrixAt(i, m);
      if (colors) o.setColorAt(i, c.set(colors[Math.floor(v) % colors.length]));
    }
    o.castShadow = mat !== this.kit.lampGlow && mat !== this.kit.pool;
    o.receiveShadow = true;
    o.computeBoundingSphere();
    o.userData.timer = '街景';
    if (kind) {
      o.userData.prop = { kind, at: s, model } satisfies PropTag;
      o.userData.flat = mat === this.kit.pool;
    }
    return o;
  }

  /** 看得到的、停在路邊的車與機車 */
  private *cars(): Generator<THREE.InstancedMesh> {
    for (const t of this.tiles.values())
      for (const o of t.detail?.children ?? []) if (o.visible && (o.userData.prop as PropTag | undefined)?.model) yield o as THREE.InstancedMesh;
  }

  /** 車子附近、撞得斷的那些實例網格 */
  private *nearby(x: number, z: number): Generator<THREE.InstancedMesh> {
    for (const t of this.tiles.values()) {
      if (!t.base || this.distance(t, x, z) > 30) continue;
      for (const g of [t.base, t.detail])
        for (const o of g?.children ?? []) {
          const ball = o.userData.prop && (o as THREE.InstancedMesh).boundingSphere;
          if (ball && Math.hypot(ball.center.x - x, ball.center.z - z) < ball.radius + 25) yield o as THREE.InstancedMesh;
        }
    }
  }

  /** 電線桿倒了：接在桿頂的電線（每段四個頂點）收成一點，就看不到了 */
  private cut(x: number, z: number): void {
    for (const t of this.tiles.values()) {
      if (!t.detail || this.distance(t, x, z) > 60) continue;
      for (const o of t.detail.children) {
        if (!(o instanceof THREE.LineSegments)) continue;
        const a = o.geometry.getAttribute('position') as THREE.BufferAttribute;
        const p = a.array as Float32Array;
        const near = (i: number) => Math.hypot(p[i] - x, p[i + 2] - z) < 1.3;
        for (let i = 0; i < p.length; i += 12) if (near(i) || near(i + 9)) {
          p.fill(0, i, i + 12);
          a.needsUpdate = true;
        }
      }
    }
  }

  /** 號誌燈號：狀態改變才重寫 */
  private lights(s: NonNullable<Tile['signals']>): void {
    const n = s.data.length / 5;
    const states = Array.from({ length: n }, (_, i) => signal(s.data[i * 5], s.data[i * 5 + 2], -Math.sin(s.data[i * 5 + 3]), -Math.cos(s.data[i * 5 + 3]), this.time));
    const gone = states.map((_, i) => !!this.props?.broken.has(propKey('signal', s.data[i * 5], s.data[i * 5 + 2])));
    const key = states.map((v, i) => (gone[i] ? '-' : v[0])).join('');
    if (key === s.state) return;
    s.state = key;
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    states.forEach((v, i) => {
      const [x, y, z, yaw] = s.data.subarray(i * 5, i * 5 + 4);
      const [lx, ly, lz] = SIGNAL_LAMPS[v];
      m.makeRotationY(yaw);
      if (gone[i]) m.makeScale(0, 0, 0);
      else m.scale(new THREE.Vector3(1, 1, 0.35));
      m.setPosition(x + lx * Math.cos(yaw) + lz * Math.sin(yaw), y + ly, z - lx * Math.sin(yaw) + lz * Math.cos(yaw));
      s.bulbs.setMatrixAt(i, m);
      s.bulbs.setColorAt(i, c.set(v === 'red' ? 0xff2414 : v === 'yellow' ? 0xffb010 : 0x18f070).multiplyScalar(2.2));
    });
    s.bulbs.instanceMatrix.needsUpdate = true;
    s.bulbs.instanceColor!.needsUpdate = true;
  }

  // ── 遠景 ─────────────────────────────────────

  /** 全區 100 m 一格的地形；已載入的格子從索引拿掉 */
  private overview(cover: Uint8Array): THREE.BufferGeometry {
    const [x0, z0, x1, z1] = this.city.info.bounds;
    const C = 100;
    const [nx, nz] = [(x1 - x0) / C, (z1 - z0) / C];
    return grid(nx, nz, (i, j) => {
      const [x, z] = [x0 + i * C, z0 + j * C];
      const c = cover[Math.min(nz - 1, j) * nx + Math.min(nx - 1, i)];
      return [x, this.city.terrain(x, z), z, LAND[c], c === 3 || c === 4 || c === 5 || c === 14 ? 1 : 0];
    });
  }

  private refreshCoarse(): void {
    let stamp = '';
    const loaded = new Set<number>();
    for (const t of this.tiles.values()) if (t.base) loaded.add(t.j * this.nx + t.i);
    stamp = [...loaded].join();
    if (stamp === this.coarse.stamp) return;
    this.coarse.stamp = stamp;
    // 每格的三角形在索引裡連續排放：只改寫有變動的那幾格，不必整份重算、重新上傳
    const k = this.city.info.tile / 100;
    const row = this.nx * k + 1;
    const size = k * k * 6;
    let attr = this.coarse.mesh.geometry.index!;
    if (!this.coarse.shown) {
      attr = new THREE.BufferAttribute(new Uint32Array(this.nx * this.nz * size), 1);
      this.coarse.mesh.geometry.setIndex(attr);
      this.coarse.shown = new Uint8Array(this.nx * this.nz).fill(2);
    }
    const idx = attr.array as Uint32Array;
    for (let n = 0; n < this.nx * this.nz; n++) {
      const show = loaded.has(n) ? 0 : 1;
      if (this.coarse.shown[n] === show) continue;
      this.coarse.shown[n] = show;
      const [ti, tj] = [(n % this.nx) * k, Math.floor(n / this.nx) * k];
      let at = n * size;
      attr.addUpdateRange(at, size);
      for (let j = tj; j < tj + k; j++)
        for (let i = ti; i < ti + k; i++) {
          const a = j * row + i;
          for (const v of [a, a + row, a + 1, a + 1, a + row, a + row + 1]) idx[at++] = show ? v : 0;
        }
    }
    attr.needsUpdate = true;
  }

  /** 新竹以外的大地形；海面是平的 */
  private land(far: Uint16Array): THREE.BufferGeometry {
    const f = this.city.info.far;
    const [x0, z0, x1, z1] = this.city.info.bounds;
    const g = grid(f.nx - 1, f.nz - 1, (i, j) => {
      const [x, z] = [f.x + i * f.cell, f.z + j * f.cell];
      const h = far[j * f.nx + i] / 10;
      const color = h < 0.6 ? 0x3d5a66 : h < 60 ? 0x7c8258 : h < 160 ? 0x5a6e3c : 0x3f5a2c;
      return [x, h - this.city.info.base - 0.5, z, color, 0];
    }, (i, j) => {
      const [x, z] = [f.x + (i + 0.5) * f.cell, f.z + (j + 0.5) * f.cell];
      return !(x > x0 && x < x1 && z > z0 && z < z1);
    });
    return g;
  }

  /** 高鐵、台鐵、內灣線：路堤或高架的簡單軌道 */
  private railway(rails: number[][]): THREE.Mesh {
    const parts: THREE.BufferGeometry[] = [];
    const [x0, z0, x1, z1] = this.city.info.bounds;
    const inside = (x: number, z: number) => x > x0 && x < x1 && z > z0 && z < z1;
    for (const line of rails) {
      const pts: [number, number, number][] = [];
      for (let k = 0; k + 3 < line.length; k += 2) {
        const [ax, az, bx, bz] = line.slice(k, k + 4);
        const l = Math.hypot(bx - ax, bz - az);
        const n = Math.max(1, Math.round(l / 25));
        for (let q = 0; q < n; q++) {
          const [x, z] = [ax + ((bx - ax) * q) / n, az + ((bz - az) * q) / n];
          if (inside(x, z)) pts.push([x, 0, z]);
          else if (pts.length) break;
        }
      }
      if (pts.length < 3) continue;
      railHeights(this.city, pts);
      for (let i = 0; i < pts.length - 1; i++) {
        const [a, b] = [pts[i], pts[i + 1]];
        const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
        if (l > 60) continue;
        const yaw = Math.atan2(b[0] - a[0], b[2] - a[2]);
        const [x, y, z] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
        const g = this.city.terrain(x, z);
        const high = y - g > 2.5;
        const seg = [boxAt(4.6, high ? 1 : 1.4, l + 0.4, 0, high ? -0.7 : -0.9, 0, high ? 0xb8b6ae : 0x807a70), ...[-0.72, 0.72].map((k) => boxAt(0.09, 0.14, l + 0.2, k, -0.13, 0, 0x6a5850))];
        const below = high ? this.city.nearest(x, z, null, 12, (e) => e.bridge) : null;
        if (high && i % 2 === 0 && this.city.ground(x, z).road > 1.5 && !(below && below.distance < below.half + 1.6 && below.y < y)) seg.push(boxAt(1.8, y - g, 1.6, 0, (g - y) / 2 - 1.2, 0, 0xaaa89f));
        const m = mergeParts(seg);
        m.rotateX(-Math.atan2(b[1] - a[1], l)).rotateY(yaw).translate(x, y, z);
        parts.push(m);
      }
    }
    const mesh = new THREE.Mesh(parts.length ? mergeParts(parts) : new THREE.BufferGeometry(), this.kit.props);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }

  // ── 碰撞 ─────────────────────────────────────

  /** all：放車子時附近一次建好 */
  private collide(x: number, z: number, all = false): void {
    const p = this.physics;
    if (!p) return;
    const keep = new Set<string>();
    for (let cj = Math.floor((z - PHYSICS) / CHUNK); cj <= Math.floor((z + PHYSICS) / CHUNK); cj++)
      for (let ci = Math.floor((x - PHYSICS) / CHUNK); ci <= Math.floor((x + PHYSICS) / CHUNK); ci++) keep.add(`${ci},${cj}`);
    for (const key of [...this.bodies.keys()]) if (!keep.has(key)) {
      const [ci, cj] = key.split(',').map(Number);
      const d = Math.hypot(Math.max(ci * CHUNK - x, 0, x - (ci + 1) * CHUNK), Math.max(cj * CHUNK - z, 0, z - (cj + 1) * CHUNK));
      if (d > PHYSICS + 40) this.drop(key);
    }
    const away = (key: string) => {
      const [ci, cj] = key.split(',').map(Number);
      return Math.hypot(Math.max(ci * CHUNK - x, 0, x - (ci + 1) * CHUNK), Math.max(cj * CHUNK - z, 0, z - (cj + 1) * CHUNK));
    };
    // 由近到遠，每幀只建一塊；快要開到的（35 m 內）不能等
    let built = 0;
    for (const key of [...keep].filter((k) => !this.bodies.has(k)).sort((a, b) => away(a) - away(b))) {
      if (built && !all && away(key) > 35) break;
      const [ci, cj] = key.split(',').map(Number);
      // 路段跨格：同一個小格的三角形可能來自旁邊的格，周圍都載入才建
      const near = this.around((ci + 0.5) * CHUNK, (cj + 0.5) * CHUNK, 260);
      if (near.some((t) => !t.base)) continue;
      const made: RAPIER.Collider[] = [];
      for (const t of near)
        for (const c of t.chunks) {
          if (c.key !== key) continue;
          const wall = c.kind === 'wall';
          const col = p.world.createCollider(
            RAPIER.ColliderDesc.trimesh(c.verts, c.idx).setFriction(wall ? 0.15 : 0.6).setCollisionGroups(groups(wall ? BARRIER_GROUP : ROAD_GROUP, SOLID)),
          );
          if (wall) p.barriers.add(col.handle);
          made.push(col);
        }
      this.bodies.set(key, made);
      built++;
    }
  }

  private drop(key: string): void {
    const p = this.physics!;
    for (const c of this.bodies.get(key) ?? []) {
      p.barriers.delete(c.handle);
      p.world.removeCollider(c, false);
    }
    this.bodies.delete(key);
  }
}

export function geometry(m: Mesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const n = m.position.length / 3;
  g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3, true));
  if (!m.linear) prepareMesh(m);
  g.setAttribute('color', new THREE.BufferAttribute(m.linear!, m.color.length / n, true));
  if (m.facade) g.setAttribute('facade', new THREE.BufferAttribute(m.facade, 4));
  if (m.uv) g.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2));
  g.setIndex(new THREE.BufferAttribute(m.index, 1));
  const [x, y, z, r] = m.ball!;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, y, z), r);
  return g;
}

function grid(nx: number, nz: number, at: (i: number, j: number) => [number, number, number, number, number], keep: (i: number, j: number) => boolean = () => true): THREE.BufferGeometry {
  const n = (nx + 1) * (nz + 1);
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 4);
  const c = new THREE.Color();
  for (let j = 0, k = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++, k++) {
      const [x, y, z, color, field] = at(i, j);
      pos.set([x, y, z], k * 3);
      c.set(color);
      col.set([c.r, c.g, c.b, field], k * 4);
    }
  const idx: number[] = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      if (!keep(i, j)) continue;
      const a = j * (nx + 1) + i;
      idx.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
