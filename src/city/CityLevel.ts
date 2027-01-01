import type RAPIER from '@dimforge/rapier3d-compat';
import { Vector3, type Object3D, type WebGLRenderer } from 'three';
import type { Quality } from '../core/quality';
import { Level, type StreetNet } from '../levels/Level';
import { HOUSE } from './home';
import { planRoute, type CityWorld, type RouteGoal } from '../levels/cities';
import { clearSight } from '../levels/sight';
import { RoadPath, type RoadQuery } from '../levels/RoadPath';
import type { LevelDefinition } from '../levels/types';
import type { Edge } from './CityData';
import type { Breakables } from './Breakables';
import { CityPeople } from './CityPeople';
import { CityStream } from './CityStream';
import type { Environment } from '../env/Environment';
import { HomeModel } from './HomeModel';
import { LandmarkModels } from './LandmarkModels';
import { StreetPaths } from './navMap';
import type { CityKit } from './kit';
import { isRegion } from './landmarks';

/** 離導航路線多遠算偏離、重新規劃最短間隔（秒） */
const OFF_ROUTE = 45;
const REROUTE = 4;
/** 家附近這個範圍內不顯示路名，只顯示「家」 */
const PRIVATE = 160;

/** 開放世界的城市關卡：每條街都能開。road 是導航路線，可以隨時重新規劃。 */
export class CityLevel extends Level {
  readonly world: CityWorld;
  home: HomeModel | null = null;
  /** 導航地圖上的街道 */
  readonly streets: StreetPaths;
  protected sights: LandmarkModels | null = null;
  /** 導航目的地；null 是最近的國道 */
  goal: { name: string; to: RouteGoal } | null = null;
  /** 正在指引；抵達或按了結束導航之後是 false（路線還在，只是不顯示） */
  guiding = true;
  /** 人行道上的路人 */
  protected people: CityPeople | null = null;
  private air: Environment | null = null;
  private night = 0;
  private physicsWorld: RAPIER.World | null = null;
  private wait = 0;

  constructor(def: LevelDefinition, parts?: ConstructorParameters<typeof Level>[1]) {
    super(def, parts);
    this.world = def.city!;
    // 自己下載的區域沒有國道，也就沒有預設的目的地
    this.guiding = !isRegion(this.world.city.info.id);
    this.streets = new StreetPaths(this.world.city);
    this.block = { clear: (a, b) => clearSight(this.physicsWorld, a, b) };
  }

  override *steps(q: Quality, _gl: WebGLRenderer): Generator<void> {
    this.clear();
    const w = this.world;
    const stream = (this.stream = new CityStream(w.city, q, w.seed));
    yield* stream.build(w.base, w.at, w.far);
    yield;
    this.home = new HomeModel(w.home, w.style, q);
    yield;
    this.sights = new LandmarkModels(w.city);
    this.root.add(this.stream.root, this.home.root, this.sights.root);
    this.people = new CityPeople(w.city, q, q.crowd);
    this.root.add(this.people.root);
    this.root.updateMatrixWorld(true);
    yield;
  }

  override physics(world: RAPIER.World): Set<number> {
    this.physicsWorld = world;
    this.people?.attach(world);
    const barriers = this.stream!.attach(world);
    this.home?.attach(world, barriers);
    this.sights!.attach(world, barriers);
    return barriers;
  }

  override clear(): void {
    this.people?.dispose();
    this.people = null;
    this.home?.dispose();
    this.home = null;
    this.sights?.dispose();
    this.sights = null;
    super.clear();
  }

  /** 玩家下車走動中：update 的 car 是人 */
  afoot = false;

  override update(dt: number, camera: Vector3, car: Vector3 | null = null): void {
    const stream = this.stream as CityStream | null;
    if (stream && this.air) stream.hour = this.air.hour;
    stream?.update(camera, car, dt);
    this.home?.update(dt, car);
    if (this.people) {
      this.people.foot = this.afoot;
      this.people.clock = this.clock;
      this.people.hour = this.air?.hour ?? 12;
    }
    this.people?.update(dt, camera, car ?? camera, this.air?.preset.rain ?? 0, this.air?.preset.wind ?? 1, this.night);
    this.wait -= dt;
  }

  override adorn(env: Environment, _others: Object3D[]): void {
    this.air = env;
  }

  /** 正在過馬路的人（車流要讓） */
  get walkers() {
    return this.people?.walkers ?? [];
  }

  /** 路人看得到車流 */
  set cars(list: CityPeople['cars']) {
    if (this.people) this.people.cars = list;
  }

  /** 會動的：低畫質的遠處陰影不可以畫進去 */
  override get movers(): Object3D[] {
    return this.people ? [this.people.root] : [];
  }

  override vacate(on: boolean): void {
    super.vacate(on);
    (this.stream as CityStream | null)?.vacate(on);
  }

  setNight(night: number): void {
    this.night = night;
    (this.stream as CityStream | null)?.setNight(night);
    this.home?.setNight(night);
    this.sights?.setNight(night);
  }

  /** 撞得斷的電線桿、樹、號誌、停著的車 */
  get props(): Breakables | null {
    return (this.stream as CityStream | null)?.props ?? null;
  }

  get kit(): CityKit | null {
    return (this.stream as CityStream | null)?.kit ?? null;
  }

  /** 穿山隧道裡是 1，洞口漸變 */
  private inTunnel(x: number, y: number, z: number): number {
    const q = this.world.city.nearest(x, z, y, 16, (e) => e.tunnel, 9);
    if (!q || q.distance > q.half + 1) return 0;
    const { edge: e, s } = q;
    const out = (n: number) => this.world.city.links[n].some((id) => !this.world.city.edges[id].tunnel);
    return Math.min(1, 0.4 + Math.min(out(e.a) ? s : 99, out(e.b) ? e.length - s : 99) / 12);
  }

  override tunnelAt(s: number): number {
    const { road } = this;
    const p = road.at(Math.max(0, Math.min(road.samples.length - 1, Math.round((s / road.length) * road.segments))));
    return this.inTunnel(p.x, p.y, p.z);
  }

  /** 家裡的車庫。雨是畫在鏡頭四周的，靠近門口時也先收小 */
  override sheltered(_s: number, camera: Vector3): number {
    const { center, yaw, y } = this.world.home;
    const [dx, dz] = [camera.x - center[0], camera.z - center[1]];
    const along = Math.abs(dx * Math.sin(yaw) + dz * Math.cos(yaw));
    const across = Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw));
    return along < HOUSE.depth / 2 && across < HOUSE.width / 2 && camera.y < y + HOUSE.ground ? 1 : this.inTunnel(camera.x, camera.y - 2, camera.z);
  }

  // 路線隨導航改變，建關卡時沿路算好的結冰與回聲都對不上
  override iceAt(): number {
    return 0;
  }

  override echoAt(): number {
    return 0;
  }

  override get net(): StreetNet {
    return { city: this.world.city, kit: this.kit, clock: this.clock };
  }

  /** 號誌的時間 */
  get clock(): number {
    return (this.stream as CityStream | null)?.clock ?? 0;
  }

  /** 路面的碰撞體建好了；還沒建好時物理要等 */
  override ready(x: number, z: number): boolean {
    return (this.stream as CityStream).solid(x, z);
  }

  /** 導航路線上的位置；離開路線一段距離後自動重新規劃 */
  override locate(x: number, y: number, z: number, hint: number): RoadQuery {
    let q = this.road.nearest(x, z, hint);
    const far = (p: RoadQuery) => Math.hypot(x - p.sample.x, z - p.sample.z);
    if (far(q) > OFF_ROUTE && this.wait <= 0) {
      this.wait = REROUTE;
      q = this.road.nearest(x, z);
      if (far(q) > OFF_ROUTE && this.navigate(this.goal, { x, y, z })) q = this.road.nearest(x, z);
    }
    return q;
  }

  /** 車頭方向：重新規劃時盡量不叫人迴轉 */
  heading: number | undefined = undefined;

  /** 重新規劃路線；回傳是否成功 */
  navigate(goal: CityLevel['goal'], from: { x: number; y: number; z: number }): boolean {
    try {
      const plan = planRoute(this.world.city, this.world.home, { yaw: this.heading, ...from }, goal?.to ?? null);
      // 目的地就在旁邊：補點，路線才畫得出來
      while (plan.points.length < 4) {
        const [a, b] = plan.points.slice(-2);
        if (!b || Math.hypot(b[0] - a[0], b[2] - a[2]) < 2) return false;
        plan.points.splice(-1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
      }
      this.goal = goal;
      this.world.turns = plan.turns;
      this.world.gate = plan.gate;
      this.world.pass = plan.pass;
      this.world.steps = plan.steps;
      this.world.finish = plan.finish;
      this.road = new RoadPath(plan.points, false);
      return true;
    } catch {
      return false;
    }
  }

  /** 起點是車庫；其他時候放回最近街道的右側車道，朝比較接近目前車頭的方向 */
  override spawn(_index: number, near: { position: Vector3; yaw: number } | null): { x: number; y: number; z: number; yaw: number } {
    const { home, city } = this.world;
    if (!near || Math.hypot(near.position.x - home.x, near.position.z - home.z) < 16) {
      return { x: home.x, y: home.y, z: home.z, yaw: home.yaw };
    }
    const { x, y, z } = near.position;
    const q = city.nearest(x, z, y, 80) ?? city.nearest(x, z, null, 800);
    if (!q) return { x: home.x, y: home.y, z: home.z, yaw: home.yaw };
    const e = q.edge;
    const along = Math.sin(near.yaw) * q.dx + Math.cos(near.yaw) * q.dz >= 0 || e.oneway ? 1 : -1;
    const d = e.oneway ? 0 : Math.min(e.half * 0.5, 1.8) * along;
    return { x: q.x - q.dz * d, y: q.y, z: q.z + q.dx * d, yaw: Math.atan2(q.dx * along, q.dz * along) };
  }

  /** 到路面邊緣的距離（路上為負），輪胎聲與震動用 */
  override shoulder(x: number, y: number, z: number): number {
    const q = this.world.city.nearest(x, z, y, 30);
    return q ? q.distance - q.half : 30;
  }

  /** 路名；家附近只顯示「家」 */
  street(x: number, y: number, z: number): string {
    const { home, city } = this.world;
    if (!isRegion(city.info.id) && Math.hypot(x - home.x, z - home.z) < PRIVATE) return this.world.label;
    const q = city.nearest(x, z, y, 40);
    if (!q) return '';
    if (q.edge.name) return q.edge.name;
    return ['國道', '快速道路', '省道', '縣道', '市區道路', '巷道', '小巷', '匝道'][q.edge.cls];
  }

  /** 開上國道主線了：回傳交接的路線、目前里程、這裡的方向與路面高度。導航路線借道的路段不算 */
  gateAt(x: number, y: number, z: number, yaw: number): (NonNullable<Edge['gate']> & { dir: number; y: number }) | null {
    const q = this.world.city.nearest(x, z, y, 14, (e) => !!e.gate);
    if (!q || q.distance > q.half || this.world.pass.has(q.edge)) return null;
    if (Math.sin(yaw) * q.dx + Math.cos(yaw) * q.dz < 0.5) return null;
    const gate = q.edge.gate!;
    const p = this.world.city.at(q.edge, q.s);
    const side = (x - q.x) * -q.dz + (z - q.z) * q.dx;
    return { ...gate, s: gate.s + q.s, dir: Math.atan2(q.dx, q.dz), y: q.y + p.bank * side };
  }

  /** 快要開上國道：導航的路線接國道而且剩不到 3.5 km，或附近就有交接的路段。用來提早在背景準備 */
  gateNear(x: number, y: number, z: number, index: number): NonNullable<Edge['gate']> | null {
    const { city, gate, pass } = this.world;
    if (this.guiding && gate && ((this.road.segments - index) / this.road.segments) * this.road.length < 3500) return gate;
    // 導航到這座城市裡：旁邊的國道不是要去的
    if (this.guiding && !gate) return null;
    const here = city.nearest(x, z, y, 25);
    // 在快速道路、匝道上看遠一點；平面道路只看旁邊
    const reach = here && (here.edge.cls <= 1 || here.edge.cls === 7) ? 700 : 260;
    const q = city.nearest(x, z, null, reach, (e) => !!e.gate && !pass.has(e));
    return q ? { ...q.edge.gate!, s: q.edge.gate!.s + q.s } : null;
  }
}
