import { enclosure, streams } from './acoustics';
import { Group, InstancedMesh, Mesh, Vector3, type BufferGeometry, type Material, type Object3D, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three';
import { freeMaterial } from './geometry';
import { CameraBlock } from './CameraBlock';
import { Corridor } from './Corridor';
import { cheapen } from '../core/cheapen';
import type { Quality } from '../core/quality';
import { GrassBlades } from './GrassBlades';
import { buildLandmarks, type Landmarks } from './Landmarks';
import { buildProps } from './Props';
import { buildFlatGround, buildRoadMesh, embankmentGeometries } from './RoadMesh';
import type { RoadPath, RoadQuery } from './RoadPath';
import { planProps, type EdgePlan, type Side } from './roadside';
import { frostAt, type Ice, shadedIce, TerrainField } from './TerrainField';
import { buildTerrain, farGeometry, tileSteps, terrainMaterials, terrainMesh, vergeGeometries } from './TerrainMesh';
import { streamParts, LevelStream } from './Stream';
import { landCover } from './scenery/ground';
import { SceneryView } from './scenery/SceneryView';
import { buildGroundCollision, buildRoadCollision, buildSiteCollision, pastureSteps } from './RoadCollision';
import type { PassColor } from '../traffic/passLight';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { City } from '../city/CityData';
import type { CityKit } from '../city/kit';
import type { Environment } from '../env/Environment';
import { buildTunnels } from './Tunnel';
import type { LevelDefinition } from './types';
import { buildVegetation } from './Vegetation';
import { coreSteps, type LevelCore } from './registry';
import { drain } from '../core/pause';

export { LEVELS, loadLevel, type LevelEntry } from './registry';

/** 水田的季節用今天的日期；開發時可用 ?month=6 指定月份 */
function today(): Date {
  const now = new Date();
  const month = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('month');
  return month ? new Date(now.getFullYear(), Number(month) - 1, 15) : now;
}

/** 分段載入：道路關卡是 LevelStream，城市是 CityStream */
export interface WorldStream {
  /** 背景程式準備好了沒；沒有這個欄位就是不用等 */
  readonly settled?: boolean;
  readonly root: Group;
  attach(world: RAPIER.World): Set<number>;
  prepare(x: number, z: number): void;
  warm(x: number, z: number): boolean;
  update(camera: Vector3, car: Vector3 | null): void;
  stats(): { loaded: number; total: number; bytes: number; physics: number };
  dispose(): void;
}

/** 有市區車流的關卡：路網、機車的模型、號誌的時間 */
export interface StreetNet {
  city: City;
  kit: CityKit | null;
  clock: number;
}

interface LevelParts extends LevelCore {
  block: CameraBlock;
  ice: Ice;
  echo: Float32Array;
  streams: [number, number, number][];
}

/** 建立 Level 需要的計算。開車時在背景準備下一段路，每步之間讓出主執行緒，畫面才不會頓 */
export function* levelParts(def: LevelDefinition): Generator<void, LevelParts> {
  const core = yield* coreSteps(def);
  yield;
  const { road, terrain, edges, corridor } = core;
  const block = new CameraBlock(road, corridor, edges, def.tunnels);
  yield;
  const ice = shadedIce(road, terrain, def.glaze);
  yield;
  const echo = enclosure(road, terrain);
  yield;
  return { ...core, block, ice, echo, streams: streams(road, terrain) };
}

/** 由 LevelDefinition 組出道路與場景。road、terrain、ice 不依賴畫質，scene 可重建。 */
export class Level {
  /** 城市關卡是導航路線，會重新規劃 */
  road: RoadPath;
  readonly terrain: TerrainField | null;
  readonly ice: Ice;
  /** 沿路的山壁包圍程度 0~1（回聲）與溪溝位置，聲音用 */
  protected readonly echo: Float32Array;
  readonly streams: [number, number, number][];
  readonly edges: Record<Side, EdgePlan>;
  /** 道路廊帶的整地高度；沒有地形的關卡為 null */
  readonly corridor: Corridor | null;
  /** 追尾鏡頭的遮擋判斷 */
  block: Pick<CameraBlock, 'clear'>;
  readonly root = new Group();
  private landmarks: Landmarks | null = null;
  private readonly seen = new Vector3(1e6, 0, 0);
  private culled: { mesh: InstancedMesh; center: Vector3; from: number; to: number }[] = [];
  private blades: GrassBlades | null = null;
  private release: (() => void) | null = null;
  /** 國道兩旁的建築與夜燈 */
  private view: SceneryView | null = null;
  /** 長路線的分段載入；一般關卡為 null */
  stream: WorldStream | null = null;

  constructor(readonly def: LevelDefinition, parts = drain(levelParts(def))) {
    ({ road: this.road, terrain: this.terrain, edges: this.edges, corridor: this.corridor } = parts);
    this.block = parts.block;
    this.ice = parts.ice;
    this.echo = parts.echo;
    this.streams = parts.streams;
  }

  /** 可以到處開的關卡：沒有終點，也不會因為離開路線被放回去 */
  get open(): boolean {
    return false;
  }
  get net(): StreetNet | null {
    return null;
  }
  /** 車庫與角色頁：把這個關卡的行人、路邊的車收起來 */
  vacate(on: boolean): void {
    for (const o of this.movers) o.visible = !on;
  }

  /** 關卡裡會動的東西：烘焙陰影時要避開 */
  get movers(): Object3D[] {
    return this.landmarks ? [this.landmarks.life.movers, ...(this.landmarks.sites?.flock ? [this.landmarks.sites.flock] : [])] : [];
  }
  /** 目前的路名；沒有時畫面顯示里程 */
  place(_x: number, _z: number): string | null {
    return null;
  }
  /** 環境建好或重建之後：關卡可以加上自己的光。others 是車子、車流 */
  adorn(_env: Environment, _others: Object3D[]): void {}
  /** 換車、換車流之後 */
  welcome(_o: Object3D): void {}
  /** 畫主畫面之前 */
  reflect(_gl: WebGLRenderer, _scene: Scene, _camera: PerspectiveCamera): void {}

  /** 取樣點的結冰程度與回聲。導航會換路線，索引可能超出原本的長度，不可直接讀陣列（讀到空值，車子的位置會變成 NaN） */
  iceAt(i: number, offset = 0): number {
    return frostAt(this.ice, i, offset && Math.min(1, Math.max(-1, offset / this.road.w.edge)));
  }

  echoAt(i: number): number {
    return this.echo[i] ?? 0;
  }

  /** 路面以外、車子碰得到的地面（路緣坡面或路堤），和畫面上的網格相同 */
  groundGeometries(): BufferGeometry[] {
    return this.corridor ? vergeGeometries(this.corridor) : embankmentGeometries(this.road);
  }

  /** 建立碰撞體，回傳護欄的 handle（分段載入的關卡之後會隨車子位置增減） */
  physics(world: RAPIER.World): Set<number> {
    if (this.stream) return this.stream.attach(world);
    const barriers = buildRoadCollision(world, this.road, this.road.all, [], this.edges);
    const ground = this.groundGeometries();
    buildGroundCollision(world, ground);
    if (this.terrain?.sites) buildSiteCollision(world, this.terrain.sites, (x, z) => this.corridor!.height(x, z), barriers);
    if (this.terrain?.sites) for (const _ of pastureSteps(world, this.terrain.sites, (x, z) => this.corridor!.height(x, z), () => undefined)) void _;
    for (const g of ground) g.dispose();
    return barriers;
  }

  /** 預先建好 (x, z) 附近，每次只做一件事；建好回傳 true */
  warm(x: number, z: number): boolean {
    if (this.stream && !this.stream.warm(x, z)) return false;
    return this.view?.update(x, z) ?? true;
  }

  /** 背景的地形程式準備好了；載入畫面等到這時才收起來 */
  get settled(): boolean {
    return this.stream?.settled ?? true;
  }

  /** 車子下面的路面已經有碰撞體 */
  ready(_x: number, _z: number): boolean {
    return true;
  }

  /** 目前在道路（城市為導航路線）的哪裡 */
  locate(x: number, _y: number, z: number, hint: number): RoadQuery {
    return this.road.nearest(x, z, hint);
  }

  /** 重設車子時的位置與朝向：目前路段的右側車道。near 為目前的車（城市用），從頭開始時為 null */
  spawn(index: number, _near: { position: Vector3; yaw: number } | null): { x: number; y: number; z: number; yaw: number } {
    const p = this.road.at(index);
    const [x, y, z] = this.road.point(index, this.road.w.spawn);
    return { x, y, z, yaw: Math.atan2(p.fx, p.fz) };
  }

  /** 到路面邊緣的距離（路上為負）；null 表示由 road 的橫向位置判斷 */
  shoulder(x: number, _y: number, z: number): number | null {
    // 停車場的鋪面和路面一樣
    return this.terrain?.sites?.at(x, z) ? -2 : null;
  }

  /** 車子要放到 (x, z)：分段載入的關卡先把附近建好 */
  prepare(x: number, z: number): void {
    this.stream?.prepare(x, z);
    this.view?.update(x, z, 6);
  }

  build(q: Quality, gl: WebGLRenderer): void {
    for (const _ of this.steps(q, gl));
  }

  /** 分段載入的關卡分幾步建，每步之間可以讓出主執行緒（國道背景載入下一段用） */
  *steps(q: Quality, gl: WebGLRenderer): Generator<void> {
    this.clear();
    const { road, terrain, corridor, def, ice, root, edges } = this;
    if (def.stream && corridor && terrain) {
      yield* this.buildStreamed(q, gl);
      return;
    }
    root.add(
      buildRoadMesh(road, edges, ice, !!def.highway, q),
      corridor ? buildTerrain(def, corridor, q) : buildFlatGround(road),
      buildProps(road, planProps(road, def, { edges, ice }), { edges, corridor, fixes: def.fixes?.props }),
    );
    if (def.tunnels) root.add(buildTunnels(road, def.tunnels));
    if (terrain) {
      const plants = buildVegetation(def, road, terrain, q, gl);
      this.release = plants.dispose;
      root.add(plants.root);
      if (q.blades) root.add((this.blades = new GrassBlades(road, terrain, corridor!, def.baseAltitude ?? 0, q.blades)).root);
      this.landmarks = buildLandmarks(def, road, q, terrain, corridor);
      root.add(this.landmarks.root);
    }
    if (q.cheapMaterials) cheapen(root);
    if (this.landmarks) root.add(this.landmarks.life.root);
    root.updateMatrixWorld(true);
    // 同一段的近、遠模型要用同一個切換距離
    root.traverse((o) => o instanceof InstancedMesh && this.cull(o));
  }

  /** 長路線：遠景與草、地標一次建好，其餘由 LevelStream 依位置載入 */
  private *buildStreamed(q: Quality, gl: WebGLRenderer): Generator<void> {
    const { road, terrain, corridor, def, root } = this;
    const { ground, verge } = terrainMaterials(q);
    yield;
    const plan = yield* tileSteps(def, corridor!, q);
    yield;
    let cover: ReturnType<typeof landCover> | null = null;
    if (def.scenery) {
      cover = landCover(def.scenery, today());
      cover.apply(ground);
      yield;
      const view = (this.view = new SceneryView(def.scenery, terrain!, q));
      root.add(view.root);
      this.release = () => {
        view.dispose();
        view.root.removeFromParent();
        cover!.dispose();
      };
      yield* view.steps();
      yield;
    }
    const far = terrainMesh(farGeometry(def, corridor!, q, plan, 30), def, ground, verge);
    far.userData.timer = '遠山';
    verge.dispose();
    root.add(far);
    yield;
    const made = yield* streamParts(this, q, gl, cover?.apply);
    yield;
    this.stream = new LevelStream(this, q, {
      add: (o) => this.cull(o as InstancedMesh),
      remove: (o) => (this.culled = this.culled.filter((c) => c.mesh !== o)),
    }, plan, made, cover && this.view!);
    root.add(this.stream.root);
    yield;
    if (def.tunnels?.length) root.add(buildTunnels(road, def.tunnels));
    yield;
    if (q.blades) root.add((this.blades = new GrassBlades(road, terrain!, corridor!, def.baseAltitude ?? 0, q.blades)).root);
    yield;
    this.landmarks = buildLandmarks(def, road, q, terrain, corridor);
    root.add(this.landmarks.root);
    if (q.cheapMaterials) {
      cheapen(far);
      cheapen(this.landmarks.root);
    }
    root.add(this.landmarks.life.root);
    root.updateMatrixWorld(true);
    for (const o of [this.landmarks.root, this.landmarks.life.parked]) o.traverse((o) => o instanceof InstancedMesh && this.cull(o));
  }

  private cull(o: InstancedMesh): void {
    if (!o.userData.range) return;
    o.computeBoundingSphere();
    const { radius } = o.boundingSphere!;
    const { from = 0, range, center = o.boundingSphere!.center } = o.userData;
    this.culled.push({ mesh: o, center, from, to: from || range < 130 ? range + (range < 60 ? radius : 0) : range + radius });
  }

  /** 遠處的草叢與樹不畫；單車騎士沿路前進。car：分段載入的關卡依車子位置建立碰撞體 */
  update(dt: number, camera: Vector3, car: Vector3 | null = null): void {
    this.stream?.update(camera, car);
    this.view?.update(camera.x, camera.z);
    for (const c of this.culled) {
      const d = c.center.distanceTo(camera);
      c.mesh.visible = d >= c.from && d < c.to;
    }
    const jump = this.seen.distanceTo(camera) > 20;
    this.seen.copy(camera);
    this.blades?.update(camera, jump);
    this.landmarks?.life.update(dt, camera);
    this.landmarks?.sites?.move(dt, camera);
  }

  /** 隨天氣與車流變的東西：雪季管制點、隘口的紅綠燈 */
  mood(snow: number, light: (dir: 1 | -1) => PassColor, night: number): void {
    this.landmarks?.sites?.update(snow, light, night);
  }

  /** 在隧道內的程度 0~1，洞口附近漸變 */
  tunnelAt(s: number): number {
    let k = 0;
    for (const [a, b] of this.def.tunnels ?? []) k = Math.max(k, Math.min(1, Math.max(0, Math.min(s - a, b - s) / 6 + 0.4)));
    return k;
  }

  /** 鏡頭在屋簷下的程度 0~1：雨雪不會下進來。s 是道路里程 */
  sheltered(s: number, _camera: Vector3): number {
    return this.tunnelAt(s);
  }

  clear(): void {
    this.stream?.dispose();
    this.stream = null;
    this.culled = [];
    if (this.landmarks?.sites) this.landmarks.sites.root.userData.gone = true; // 還在下載的模型不要再放進來
    this.landmarks?.life.dispose();
    this.landmarks = null;
    this.release?.();
    this.release = null;
    this.view = null;
    this.blades?.dispose();
    this.blades = null;
    this.seen.set(1e6, 0, 0);
    this.root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.geometry.dispose();
      for (const m of [o.material].flat() as Material[]) freeMaterial(m);
      if (o instanceof InstancedMesh) o.dispose();
    });
    this.root.clear();
  }
}
