import RAPIER from '@dimforge/rapier3d-compat';
import { bridgeKit, bridgeSection, type BridgeKit } from './Bridges';
import { lotSurfaces } from './Landmarks';
import * as THREE from 'three';
import { freeMaterial } from './geometry';
import { cheapen } from '../core/cheapen';
import { drain, Gradually, type Step } from '../core/pause';
import type { Quality } from '../core/quality';
import { buildingKit, buildingSection, type BuildingKit } from './Buildings';
import type { Level } from './Level';
import { propSteps } from './Props';
import { buildGroundCollision, buildRoadCollision, buildSiteCollision, pastureSteps } from './RoadCollision';
import { roadKit, roadSteps, type RoadKit } from './RoadMesh';
import type { Span } from './RoadPath';
import { planProps, type RoadProp } from './roadside';
import { coarseTiles, joinTiles, terrainGeometries, terrainMaterials, terrainMesh, vergeGeometries, type TerrainPart, type TilePlan } from './TerrainMesh';
import type { PackedGeometry, WorkerReply, WorkerRequest } from './terrainWorker';
import { vegetationKit, vegetationSection, type VegetationKit } from './Vegetation';
import { houseMesh } from './scenery/houses';
import type { SceneryView } from './scenery/SceneryView';
import type { Mesh } from '../city/tile';
import type { Building } from './types';

/** 物理碰撞體只建在車子附近 */
const PHYSICS_RADIUS = 350;
/** 釋放的距離比載入多一點，來回開不會反覆重建 */
const HYSTERESIS = 300;

interface Section {
  span: Span;
  /** 這段路與它負責的地形網格的範圍 [x0, z0, x1, z1] */
  box: [number, number, number, number];
  props: RoadProp[];
  buildings: Building[];
  group: THREE.Group | null;
  /** 細地形、路緣坡面與植物（worker 算好的）：null 尚未建好 */
  tiles: THREE.Group | null;
  /** 路緣坡面，物理碰撞也用 */
  verge: THREE.BufferGeometry[] | null;
  coarse: THREE.Mesh | null;
  /** 還沒建完的路面、護欄、路牌 */
  steps: Generator<Step> | null;
  /** 地形 worker 的工作編號，釋放後回來的結果丟掉 */
  job: number;
  colliders: RAPIER.Collider[] | null;
}

export interface StreamParts {
  kits: { road: RoadKit; ground: THREE.Material; verge: THREE.Material; plants: VegetationKit; houses: BuildingKit; bridges: BridgeKit };
  props: RoadProp[];
}

/** LevelStream 需要的材質、模型與路邊設施，分步建。cover：國道兩旁地面的土地使用 */
export function* streamParts({ def, road, terrain, edges, ice }: Level, q: Quality, gl: THREE.WebGLRenderer, cover?: (m: THREE.Material) => void): Generator<void, StreamParts> {
  const { ground, verge } = terrainMaterials(q);
  ground.userData.shared = verge.userData.shared = true;
  cover?.(ground);
  cover?.(verge);
  yield;
  const kit = roadKit(q);
  yield;
  const plants = vegetationKit(def, road, terrain!, q, gl);
  yield;
  const kits = { road: kit, ground, verge, plants, houses: buildingKit(), bridges: bridgeKit() };
  yield;
  return { kits, props: planProps(road, def, { edges, ice }) };
}

/**
 * 長路線的分段載入：每 500 m 一段，車子周圍 stream 公尺內的段落建出畫面，更遠的釋放。
 * 細地形交給 Web Worker 算，粗地形一直載入；物理碰撞體只在車子附近。
 */
export class LevelStream {
  readonly root = new THREE.Group();
  private readonly sections: Section[] = [];
  private readonly plan: TilePlan;
  private readonly kits: StreamParts['kits'];
  private readonly swapped = new Map<THREE.Material, THREE.Material>();
  private worker: Worker | null = null;
  private ready = false;
  /** worker 準備好、粗地形也有了（或不用 worker）：可以離開載入畫面 */
  get settled(): boolean {
    return !this.worker || (this.ready && this.sections.some((s) => s.coarse));
  }

  private jobs = 0;
  /** 行駛中載入的工作，每幀做一點 */
  private readonly work = new Gradually();
  private physics: { world: RAPIER.World; barriers: Set<number> } | null = null;
  private readonly radius: number;

  constructor(
    private readonly level: Level,
    private readonly q: Quality,
    /** 新建的 InstancedMesh 要加入距離剔除；釋放時移除 */
    private readonly track: { add(o: THREE.Object3D): void; remove(o: THREE.Object3D): void },
    plan: TilePlan,
    { kits, props }: StreamParts,
    /** 國道兩旁的建築 */
    private readonly view: SceneryView | null = null,
  ) {
    const { def, road } = level;
    this.radius = q.stream;
    this.plan = plan;
    this.kits = kits;
    const step = Math.round(def.stream!.section / (road.length / road.segments));
    for (let from = 0; from < road.segments; from += step) {
      const span = { from, to: Math.min(road.segments, from + step) };
      const box: Section['box'] = [Infinity, Infinity, -Infinity, -Infinity];
      const grow = (x: number, z: number) => {
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], z);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], z);
      };
      for (let i = span.from; i <= span.to; i++) grow(road.samples[i].x, road.samples[i].z);
      // 這段路負責的地形網格只算近的（遠的網格粗，晚一點出現看不出來）
      const pad = 40;
      for (let i = span.from; i <= span.to; i += 10) for (const s of [-1, 1]) grow(road.samples[i].x + s * pad, road.samples[i].z + s * pad);
      const ds = road.length / road.segments;
      this.sections.push({
        span,
        box,
        props: props.filter((p) => p.index >= span.from && p.index < span.to),
        buildings: (def.buildings ?? []).filter((b) => b.s >= span.from * ds && b.s < span.to * ds),
        group: null,
        tiles: null,
        verge: null,
        coarse: null,
        steps: null,
        job: 0,
        colliders: null,
      });
    }
    this.startWorker();
  }

  /** 載入中的段數、全部段數、這些段落的頂點資料大小（位元組） */
  stats(): { loaded: number; total: number; bytes: number; physics: number } {
    let bytes = 0;
    const seen = new Set<THREE.BufferGeometry>();
    for (const s of this.sections)
      for (const g of [s.group, s.tiles, s.coarse])
        g?.traverse((o) => {
          const geo = (o as THREE.Mesh).geometry;
          if (!geo || seen.has(geo) || geo.userData.shared) return;
          seen.add(geo);
          for (const a of Object.values(geo.attributes)) bytes += (a.array as ArrayBufferView).byteLength;
          if (geo.index) bytes += geo.index.array.byteLength;
        });
    return { loaded: this.sections.filter((s) => s.group).length, total: this.sections.length, bytes, physics: this.sections.filter((s) => s.colliders).length };
  }

  /** 開始用物理：之後依車子位置建立、移除路面、護欄與路緣坡面的碰撞體 */
  attach(world: RAPIER.World): Set<number> {
    if (this.physics?.world === world) return this.physics.barriers; // 換段前已預先接上
    this.physics = { world, barriers: new Set() };
    return this.physics.barriers;
  }

  /**
   * 預先建好 (x, z) 附近（國道換段點），每次呼叫只做一件事，分散在很多幀。
   * 細地形交給 worker；全部建好時回傳 true。
   */
  warm(x: number, z: number): boolean {
    if (!this.ready && this.worker) return false;
    let best: Section | null = null;
    let bd = Infinity;
    for (const s of this.sections) {
      const d = this.distance(s, x, z);
      if (d < 600 && !s.group && d < bd) {
        best = s;
        bd = d;
      }
    }
    if (this.work.busy) {
      this.work.run(4);
      return false;
    }
    if (best) {
      this.load(best, false);
      return false;
    }
    for (const s of this.sections) {
      if (this.distance(s, x, z) >= PHYSICS_RADIUS || s.colliders) continue;
      if (!s.tiles) return false; // 等 worker 送回細地形（碰撞用路緣坡面）
      this.collide(s, true);
      return false;
    }
    return true;
  }

  /** 車子放到 (x, z)：附近的段落立刻建好（畫面與物理），不等 worker */
  prepare(x: number, z: number): void {
    for (const s of this.sections) {
      const d = this.distance(s, x, z);
      if (d < 600) this.load(s, true);
      if (d < PHYSICS_RADIUS) this.collide(s, true);
    }
  }

  /** car：車子位置（畫面與物理都跟著它）；null 時（照片模式）畫面跟著鏡頭 */
  update(camera: THREE.Vector3, car: THREE.Vector3 | null): void {
    const at = car ?? camera;
    // 一幀最多新建一段，從最近的開始
    let next: Section | null = null;
    let best = Infinity;
    for (const s of this.sections) {
      const d = this.distance(s, at.x, at.z);
      if (s.group && d > this.radius + HYSTERESIS) this.unload(s);
      else if (!s.group && d < this.radius && d < best) {
        best = d;
        next = s;
      }
      if (car) {
        const dc = this.distance(s, car.x, car.z);
        if (dc < PHYSICS_RADIUS) this.collide(s, true);
        else if (dc > PHYSICS_RADIUS + 150) this.collide(s, false);
      }
    }
    // worker 還在準備時，遠處先用粗地形；在主執行緒算一段要半秒，會整個停住
    if (next && !this.work.busy && (this.ready || !this.worker || best < 40)) this.load(next, best < 40 && !this.ready);
    this.work.run();
  }

  dispose(): void {
    this.work.clear();
    this.worker?.terminate();
    this.worker = null;
    if (this.physics) for (const s of this.sections) this.collide(s, false);
    this.physics = null;
    this.kits.road.dispose();
    this.kits.plants.dispose();
    this.kits.houses.dispose();
    this.kits.bridges.dispose();
    for (const m of [this.kits.ground, this.kits.verge, ...this.swapped.values()]) freeMaterial(m);
    for (const s of this.sections) {
      this.unload(s);
      if (s.coarse) {
        s.coarse.geometry.dispose();
        s.coarse.removeFromParent();
        s.coarse = null;
      }
    }
  }

  private distance(s: Section, x: number, z: number): number {
    const dx = Math.max(s.box[0] - x, 0, x - s.box[2]);
    const dz = Math.max(s.box[1] - z, 0, z - s.box[3]);
    return Math.hypot(dx, dz);
  }

  private load(s: Section, sync: boolean): void {
    if (s.group) {
      if (sync) this.settle(s);
      if (sync && !s.tiles) this.syncTiles(s);
      return;
    }
    const group = new THREE.Group();
    s.group = group;
    this.root.add(group);
    s.steps = this.build(s, group, sync || !this.worker);
    if (sync || !this.worker) this.settle(s);
    else this.work.add(s.steps);
  }

  /** 分步建的還沒做完就要用到：馬上做完 */
  private settle(s: Section): void {
    if (s.steps) drain(s.steps);
    s.steps = null;
  }

  private *build(s: Section, group: THREE.Group, sync: boolean): Generator<Step> {
    const { level, q, kits } = this;
    const { road, edges, ice, def, corridor } = level;
    // 途中被釋放（開太快、傳送）就停下來
    const gone = () => s.group !== group;
    for (const step of roadSteps(road, edges, ice, !!def.highway, q, kits.road, s.span, group)) {
      yield step;
      if (gone()) return;
    }
    yield;
    if (gone()) return;
    if (s.props.length || s.span.from === 0 || s.span.to === road.segments) group.add(yield* propSteps(road, s.props, { edges, corridor, fixes: def.fixes?.props }, s.span));
    yield;
    if (gone()) return;
    const houses = s.buildings.length ? buildingSection(s.buildings, corridor!, kits.houses) : null;
    if (houses) group.add(houses);
    yield;
    if (gone()) return;
    const bridges = corridor ? bridgeSection(corridor, kits.bridges, s.span) : null;
    if (bridges) group.add(bridges);
    this.finish(group);
    group.traverse((o) => o instanceof THREE.InstancedMesh && this.track.add(o));
    s.steps = null;
    if (sync) this.syncTiles(s);
    else {
      s.job = ++this.jobs;
      this.send({ type: 'tiles', job: s.job, from: s.span.from, to: s.span.to });
    }
  }

  private syncTiles(s: Section): void {
    const { def, corridor } = this.level;
    s.job = 0;
    const tiles = joinTiles(terrainGeometries(def, corridor!, this.q, s.span, this.plan).filter((p) => p.tag === 'tile'));
    this.setTiles(s, tiles, vergeGeometries(corridor!, s.span), vegetationSection(this.kits.plants, s.span), this.view && def.scenery ? houseMesh(def.scenery, corridor!, s.span) : undefined);
  }

  private setTiles(...args: Parameters<LevelStream['tileSteps']>): void {
    drain(this.tileSteps(...args));
  }

  /** 先藏起來一塊一塊放進場景（每幀一塊，分散上傳顯示卡的時間），都好了才換掉粗地形 */
  private *tileSteps(s: Section, parts: TerrainPart[], verge: THREE.BufferGeometry[], plants: THREE.Group, houses?: Mesh): Generator<Step> {
    const { job } = s;
    const { def } = this.level;
    const { ground, verge: front } = this.kits;
    const tiles = new THREE.Group();
    for (const p of parts) tiles.add(terrainMesh(p, def, ground, front, this.level.terrain?.sites));
    for (const g of verge) tiles.add(terrainMesh({ geometry: g, cast: true, tag: 'verge' }, def, ground, front, this.level.terrain?.sites));
    yield;
    tiles.add(plants);
    if (houses && this.view) tiles.add(this.view.houses(houses));
    if (!s.group || s.job !== job) return void this.free(tiles); // 等待時已經釋放
    s.verge = verge;
    plants.traverse((o) => o instanceof THREE.InstancedMesh && this.track.add(o));
    this.finish(tiles);
    s.tiles = tiles;
    this.root.add(tiles);
    if (s.coarse) s.coarse.visible = false;
    const wait = tiles.children.flatMap((o) => (o === plants ? [...o.children] : [o]));
    if (job) {
      // 近處（地形、坡面）立刻出現，其餘每幀兩個
      const later = wait.filter((o) => o instanceof THREE.InstancedMesh || o.userData.timer === '建築');
      for (const o of later) o.layers.disable(0);
      for (let i = 0; i < later.length; i += 2) {
        yield true;
        for (const o of later.slice(i, i + 2)) o.layers.enable(0);
      }
    }
  }

  private free(g: THREE.Object3D): void {
    g.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
      if (o instanceof THREE.Mesh && !o.geometry.userData.shared) o.geometry.dispose();
    });
  }

  private unload(s: Section): void {
    s.job = 0;
    s.steps = null;
    for (const key of ['group', 'tiles'] as const) {
      const g = s[key];
      if (!g) continue;
      g.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) {
          this.track.remove(o);
          o.dispose();
        }
        if (!(o instanceof THREE.Mesh)) return;
        if (!o.geometry.userData.shared) o.geometry.dispose();
        for (const m of [o.material].flat() as THREE.Material[]) if (!m.userData.shared) freeMaterial(m);
      });
      g.removeFromParent();
      s[key] = null;
    }
    s.verge = null;
    if (s.coarse) s.coarse.visible = true;
  }

  private collide(s: Section, on: boolean): void {
    const p = this.physics;
    if (!p || on === !!s.colliders) return;
    if (on) {
      const made: RAPIER.Collider[] = [];
      const { road, corridor } = this.level;
      for (const h of buildRoadCollision(p.world, road, s.span, made, this.level.edges)) p.barriers.add(h);
      // 服務區停車場的地面
      const lots = this.level.def.motorway ? lotSurfaces(road, this.level.def.lots ?? [], s.span) : [];
      made.push(...buildGroundCollision(p.world, lots));
      for (const g of lots) g.dispose();
      const { sites } = this.level.terrain!;
      if (sites) made.push(...buildSiteCollision(p.world, sites, (x, z) => corridor!.height(x, z), p.barriers, s.span));
      const ground = s.verge ?? vergeGeometries(corridor!, s.span);
      made.push(...buildGroundCollision(p.world, ground));
      if (ground !== s.verge) for (const g of ground) g.dispose();
      s.colliders = made;
      // 草地很大，接著分很多幀慢慢建
      if (sites?.list.some((x) => x.meadows.length && x.index >= s.span.from && x.index < s.span.to)) this.work.add(this.graze(s, made));
    } else {
      for (const c of s.colliders!) {
        p.barriers.delete(c.handle);
        p.world.removeCollider(c, false);
      }
      s.colliders = null;
    }
  }

  private *graze(s: Section, made: RAPIER.Collider[]): Generator<Step> {
    const { world } = this.physics!;
    const { terrain, corridor } = this.level;
    const steps = pastureSteps(world, terrain!.sites!, (x, z) => corridor!.height(x, z), (c) => made.push(c), s.span);
    // 途中開走了（碰撞體已經收掉）就停
    while (s.colliders === made && this.physics?.world === world && !steps.next().done) yield;
  }

  /** 低畫質換成便宜材質；共用的材質只換一次 */
  private finish(group: THREE.Group): void {
    if (this.q.cheapMaterials) {
      cheapen(group, this.swapped);
      for (const [from, to] of this.swapped) to.userData.shared = from.userData.shared;
    }
    group.updateMatrixWorld(true);
  }

  private unpack(p: PackedGeometry): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(p.attributes)) g.setAttribute(name, new THREE.BufferAttribute(a.array, a.itemSize));
    if (p.index) g.setIndex(new THREE.BufferAttribute(p.index, 1));
    g.computeBoundingSphere();
    return g;
  }

  private send(m: WorkerRequest): void {
    this.worker!.postMessage(m);
  }

  private startWorker(): void {
    const coarse = () => {
      // 沒有 worker（Node 測試）時在主執行緒建
      for (const s of this.sections) {
        const g = coarseTiles(this.level.corridor!, this.plan, s.span);
        if (g) this.addCoarse(s, g);
      }
    };
    if (typeof Worker === 'undefined') return coarse();
    try {
      this.worker = new Worker(new URL('./terrainWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      return coarse();
    }
    this.worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      const m = e.data;
      if (m.type === 'ready') {
        this.ready = true;
        this.send({ type: 'coarse', job: 0, spans: this.sections.map((s) => s.span) });
      } else if (m.type === 'error') {
        console.error('地形 worker：', m.message);
        this.worker?.terminate();
        this.worker = null;
        coarse();
      } else if (m.type === 'coarse') {
        m.parts.forEach((p, k) => p && this.addCoarse(this.sections[k], this.unpack(p)));
      } else {
        const s = this.sections.find((x) => x.job === m.job && m.job > 0);
        if (!s || !s.group) return;
        this.work.add(this.tileSteps(
          s,
          m.parts.map((p) => ({ geometry: this.unpack(p), cast: p.cast, tag: 'tile' as const })),
          m.verge.map((p) => this.unpack(p)),
          vegetationSection(this.kits.plants, s.span, m.plants),
          m.houses,
        ));
      }
    };
    const { viewDistance, terrainCell, shadowFar, grass, props, detailedTrees } = this.q;
    this.send({ type: 'init', id: this.level.def.id, q: { viewDistance, terrainCell, shadowFar, grass, props, detailedTrees } });
  }

  private addCoarse(s: Section, g: THREE.BufferGeometry): void {
    const mesh = terrainMesh({ geometry: g, cast: false, tag: 'far' }, this.level.def, this.kits.ground, this.kits.verge);
    mesh.userData.timer = '遠山';
    this.finish(mesh as unknown as THREE.Group);
    mesh.visible = !s.tiles;
    s.coarse = mesh;
    this.root.add(mesh);
  }
}
