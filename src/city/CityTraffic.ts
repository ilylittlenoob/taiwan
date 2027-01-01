import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { approach, clamp, lerp, rng } from '../core/math';
import { Crowd, someone, type CrowdLook, type Extra } from '../crowd/Crowd';
import { Scooters } from '../crowd/Scooters';
import { BARRIER_GROUP, groups } from '../levels/RoadCollision';
import type { Plan } from '../ui/TrafficDebug';
import type { Bike } from '../traffic/baked';
import { Crash, MASS, poseOf, SCOOTER_MASS, throwRider, WRECK_FAR, type Mover } from '../traffic/Crash';
import { approachSpeed, avoid, BRAKE_LIMIT, COMFORT, CORNER, cornerSpeed, idm, mobil, overlaps, TTC, type Box } from '../traffic/drive';
import { Fleet, type FleetLook, type Pose } from '../traffic/Fleet';
import { MODELS, paintOf, pickModel, type ModelId } from '../traffic/models';
import { density, type VehicleKind } from '../traffic/Traffic';
import { dirAt, type City, type Edge } from './CityData';
import { SCOOTER_PAINT } from './CityStream';
import { lightOf, turnOf } from './junctions';
import { bend, conflict, exits, halfAt, laneAt, laneOffset, lanesForTurn, onCurve, onLeg, planCurve, usable, type Curve, type Leg, type Spot } from './lanePath';
import { parkable } from './tile';

/**
 * 市區車流：汽車與機車沿著車道層級的路網開。
 *
 * - 跟車用 IDM、換車道用 MOBIL；速限加上個人差異；彎道速度依半徑算。
 * - 每個路口（junctions.ts 的 Zone）要先「預約」通過的曲線：看號誌、讓路順序、和已經在路口裡的車會不會相撞、
 *   出口有沒有空位，都可以才進去。沒有拿到就停在停止線。
 * - 前方的路用「車身掃過的範圍」檢查，任何東西擋在上面都當成前車：別的車、撞壞的車、玩家、行人。
 * - 玩家另外預測 5 秒內的軌跡，依碰撞時間（TTC）鬆油門、煞車、緊急煞車；煞車不超過輪胎的極限，來不及就會撞上。
 * - 玩家 150 m 內用有質量的剛體、每一步都算；更遠的只沿路線移動，少算幾次。
 */
export interface CityVehicle {
  id: number;
  scooter: boolean;
  kind: VehicleKind | 'scooter';
  model: ModelId;
  length: number;
  width: number;
  color: THREE.Color;
  /** 目前的路與沿行進方向的里程（在路口的曲線上時是即將開出去的路） */
  leg: Leg;
  s: number;
  /** 正在通過的路口曲線與里程 */
  curve: Curve | null;
  u: number;
  /** 接下來要走的曲線，由近到遠 */
  plan: Curve[];
  /** 已經拿到通行權、還沒離開的曲線 */
  holds: Curve[];
  /** 車道（0 最靠中央；換車道途中是小數）與目標 */
  lane: number;
  laneTo: number;
  /** 離車道中央多遠：閃避、繞過障礙、鑽車縫 */
  side: number;
  sideTo: number;
  v: number;
  a: number;
  /** 橫移時車頭斜多少 */
  slant: number;
  /** 在路口中間停了多久；倒車讓開也算 */
  mire: number;
  /** 決定好的加速度，a 會在短時間內追上它 */
  want: number;
  /** 里程與實際移動距離的比例 */
  rate: number;
  /** 速限的幾倍 */
  nerve: number;
  /** 停著多久 */
  wait: number;
  /** 被同一個停著的東西擋住多久 */
  blocked: number;
  honked: number;
  /** 正在繞過障礙：開到這個里程為止 */
  detour: { until: number; x: number; back: boolean } | null;
  braking: boolean;
  stunned: number;
  hazard: boolean;
  /** 撞開之後離中心線多遠；null 表示已經不在路上 */
  off: number | null;
  signal: -1 | 0 | 1;
  signalTime: number;
  think: number;
  lanesAt: number;
  /** 閃紅燈：這條曲線已經停過一次 */
  paused: Curve | null;
  near: boolean;
  skip: number;
  crash: Crash;
  rides: { bike: Bike; driver: Extra; friend: Extra | null } | null;
  rider: RAPIER.RigidBody | null;
  pose: Pose;
  grade: number;
  /** 前方的路 [x, y, z, yaw, 距離]…（F6 也畫這個） */
  path: Float32Array;
  points: number;
  /** F6：目前的決定、目標速度、碰撞時間 */
  why: string;
  target: number;
  ttc: number;
  /** 左、右緊貼著別的車，不可以往那邊移（1 左、2 右） */
  pinned: number;
  blocker: CityVehicle | null;
  /** 差一點擦到、害我不能動的車 */
  jam: CityVehicle | null;
  /** 卡在一起，還要倒車多遠 */
  reverse: number;
  /** 什麼時候拿到通行權 */
  granted: number;
  /** 讓給誰 */
  yields: number;
}

/** 玩家的車：登記成一般車輛，大家都看得到 */
export interface PlayerCar {
  x: number;
  y: number;
  z: number;
  v: number;
  yaw?: number;
  vx?: number;
  vz?: number;
  yawRate?: number;
  length?: number;
  width?: number;
  /** 路面抓地力（雨、雪） */
  grip?: number;
}
/** 正在過馬路的行人 */
export interface Walker {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
}

/** 各等級出現的比重；國道主線不生成（接上國道後是另一個關卡） */
const SHARE = [0, 1.2, 1.7, 1.5, 1.1, 0.28, 0.05, 0.7];
const PAINT = [0xf2f2f0, 0xe8e8e6, 0x24262a, 0x8c9196, 0xb9bcc0, 0x2b3d5e, 0x7a1c1c, 0xd8c9a8, 0x5b6068];
/** 有物理剛體的範圍 */
export const FULL = 150;
/** 最多幾台（畫質倍率 1） */
const MOST = 90;
/** 路徑取樣點 */
const POINTS = 46;
/** 停這麼久（秒，比最長的紅燈還久）又不是在等燈號，就是卡死了 */
const STUCK = 150;
/** 車道太窄，公車、貨車會車時過不去 */
const slim = (e: Edge) => e.cls > 4 || (e.half - (e.oneway ? 0.5 + e.left : parkable(e) ? 2.5 : 0.4)) / usable(e) < 3;
/** 機車側身可以擠過去的程度 */
const SQUEEZE = -0.35;
/** 兩台車貼得多近（公尺，負的是重疊） */
const TOUCH = [0.03, 0, -0.03, -0.06, -0.12, -0.2, -0.3, -0.45];
const STRIDE = 5;
/** 各車種的加速度 */
const ACCEL = { car: 1.9, suv: 1.7, truck: 1, semi: 0.8, bus: 1.1, scooter: 2.5 } as const;
/** 等多久按喇叭、開始找路繞過去（秒） */
const HONK = 3;
const PATIENCE = 6;

const UP = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Vector3();
const turn = new THREE.Quaternion();
/** 位置與姿態 → 矩陣 */
function at(m: THREE.Matrix4, p: Pose): THREE.Matrix4 {
  if (p.q) turn.set(p.q.x, p.q.y, p.q.z, p.q.w);
  else turn.setFromAxisAngle(UP, p.yaw);
  return m.makeRotationFromQuaternion(turn).setPosition(p.x, p.y, p.z);
}
const key = (l: Leg) => l.edge.id * 2 + (l.forward ? 1 : 0);
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const tilt = new THREE.Quaternion();

export class CityTraffic {
  readonly root = new THREE.Group();
  readonly vehicles: CityVehicle[] = [];
  readonly handles = new Map<number, CityVehicle>();
  /** 正在過馬路的行人（關卡提供） */
  walkers: () => readonly Walker[] = () => [];
  /** 按喇叭 */
  onHorn?: (at: Pose, scooter: boolean) => void;
  /** 有車闖紅燈（模擬用） */
  onRed?: (v: CityVehicle) => void;
  /** 統計：闖紅燈、收掉的卡死車 */
  readonly stats = { red: 0, stuck: 0, spawned: 0, removed: 0, popped: 0 };
  private readonly fleet: Fleet;
  private readonly crowd: Crowd;
  private readonly bikes: Scooters;
  private readonly looks = rng(5151);
  private readonly glow: THREE.InstancedMesh;
  private readonly glowMat = new THREE.MeshBasicMaterial({ toneMapped: false });
  private movers: Mover[] = [];
  private readonly r = rng(4242);
  private time = 0;
  private clock = 0;
  private hour = 12;
  private grip = 1;
  private scanned = -9;
  private sorted = -9;
  private next = 1;
  private local: { edge: Edge; weight: number }[] = [];
  private total = 0;
  private readonly ends = new Map<number, boolean>();
  private lines = new Map<number, CityVehicle[]>();
  private player: PlayerCar = { x: 0, y: -999, z: 0, v: 0 };
  /** 鏡頭：在看得到的地方不生成、不收掉 */
  private view: { x: number; y: number; z: number; fx: number; fz: number; cos: number } | null = null;
  /** 生成與收掉的距離；畫質低時車少，範圍也小 */
  private readonly far: number;

  /** 自動駕駛：玩家的車登記成一台「影子」，和其他車用同一套判斷，實際怎麼開由 nav/pilot.ts 照著它的路徑做 */
  pilot: CityVehicle | null = null;
  /** 影子和車子分開太遠（被撞開、玩家自己開走），要重新上車 */
  adrift = false;
  private way: { steps: Leg[]; at: number; finish: { edge: Edge; s: number } | null } | null = null;

  constructor(
    private readonly city: City,
    private readonly world: RAPIER.World,
    /** 車數倍率（畫質） */
    private readonly scale = 1,
    look?: FleetLook,
    people?: CrowdLook,
  ) {
    this.far = 250 + 170 * Math.min(1, scale);
    this.fleet = new Fleet(80, look);
    this.crowd = new Crowd(90, { lod: [16, 48], cheap: false, ...look, ...people });
    this.bikes = new Scooters(90, { lod: [16, 48], cheap: false, ...look, ...people });
    this.glow = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.08, 0.05), this.glowMat, 180);
    this.glow.count = 0;
    this.glow.frustumCulled = false;
    this.glow.setColorAt(0, new THREE.Color());
    this.root.add(this.fleet.root, this.crowd.root, this.bikes.root, this.glow);
  }

  /** 自動駕駛開始：車子要在路上、方向要對。steps 是導航路線（null 就沿著路一直開），finish 是停下來的地方 */
  board(p: PlayerCar, steps: Leg[] | null, finish: { edge: Edge; s: number } | null): '' | 'off' | 'wrong' {
    const old = this.pilot;
    this.pilot = null;
    const { city } = this;
    const yaw = p.yaw ?? 0;
    const facing = (q: { dx: number; dz: number }) => Math.sin(yaw) * q.dx + Math.cos(yaw) * q.dz;
    // 路口中間好幾條路重疊：先找導航會走的、方向相同的
    const on = new Set(steps?.map((l) => l.edge));
    const fits = (e: Edge, q: { dx: number; dz: number }) => (steps?.some((l) => l.edge === e && facing(q) * (l.forward ? 1 : -1) > 0.3) ?? false);
    let q = on.size ? city.nearest(p.x, p.z, p.y, 14, (e) => on.has(e)) : null;
    if (!q || q.distance > q.half + 1.5 || !fits(q.edge, q)) q = city.nearest(p.x, p.z, p.y, 14);
    if (!q || q.distance > q.half + 1.5) return 'off';
    const { edge } = q;
    const forward = facing(q) >= 0;
    if (!forward && edge.oneway) return 'wrong';
    const leg = { edge, forward };
    const s = forward ? q.s : edge.length - q.s;
    const off = ((p.x - q.x) * -q.dz + (p.z - q.z) * q.dx) * (forward ? 1 : -1);
    let lane = 0;
    for (let k = 1; k < usable(edge); k++) if (Math.abs(laneAt(city, leg, s, k, false) - off) < Math.abs(laneAt(city, leg, s, lane, false) - off)) lane = k;
    this.way = steps && { steps, at: 0, finish };
    this.adrift = false;
    this.pilot = {
      id: 0, scooter: false, kind: 'car', model: 'sedan', length: p.length ?? 4.5, width: p.width ?? 1.85, color: new THREE.Color(),
      leg, s, curve: null, u: 0, plan: [], holds: [], lane, laneTo: lane, side: off - laneAt(city, leg, s, lane, false), sideTo: 0, v: p.v, a: old?.a ?? 0, slant: 0, mire: 0, want: 0,
      rate: 1, nerve: old?.nerve ?? 1, wait: 0, blocked: 0, honked: Infinity, detour: null, braking: false, stunned: 0, hazard: false, off: null, signal: 0, signalTime: 0, think: 0, lanesAt: 1, paused: null, near: false, skip: 0,
      crash: { free: false } as Crash, rider: null, rides: null,
      pose: { x: p.x, y: p.y, z: p.z, yaw }, grade: 0, path: new Float32Array(POINTS * STRIDE), points: 0, why: '', target: 0, ttc: 99, pinned: 0, blocker: null, jam: null, reverse: 0, granted: 0, yields: 0,
    };
    return '';
  }

  /** 影子跟著真正的車走，再用它的位置判斷接下來怎麼開 */
  private guide(v: CityVehicle, h: number): void {
    const p = this.player;
    // 判斷時不可以把玩家自己當成障礙
    this.player = { x: 1e7, y: -999, z: 1e7, v: 0, yaw: 0 };
    try {
      if (v.think <= 0) {
        v.think += 0.1;
        this.decide(v, 0.1);
        v.reverse = 0;
      }
      v.think -= h;
      const { a } = v;
      // 急彎轉不過來、偏離路徑了：慢下來，轉回去再加速
      const wide = Math.abs((p.z - v.pose.z) * Math.sin(v.pose.yaw) - (p.x - v.pose.x) * Math.cos(v.pose.yaw));
      const want = wide > 0.6 ? Math.min(v.want, (lerp(6, 2.2, clamp((wide - 0.6) / 1.2, 0, 1)) - p.v) * 1.5) : v.want;
      const keep = v.want;
      v.v = p.v;
      v.a = v.want = 0;
      this.move(v, h);
      // 煞車要快、放開要慢，乘客才不會點頭
      v.a = approach(a, want, h * (want < a ? 30 : 6));
      v.want = keep;
      v.v = p.v;
    } finally {
      this.player = p;
    }
    const { pose } = v;
    const [s, c] = [Math.sin(pose.yaw), Math.cos(pose.yaw)];
    const [dx, dz] = [p.x - pose.x, p.z - pose.z];
    const along = dx * s + dz * c;
    if (Math.abs(along) > 9 || Math.abs(dz * s - dx * c) > 4 || Math.abs(p.y - pose.y) > 4) {
      this.adrift = true;
      return;
    }
    if (v.curve) v.u = Math.max(0, v.u + along);
    else v.s = Math.max(0, v.s + along * v.rate);
  }

  /** 自動駕駛：導航的下一條路 */
  private follow(from: Leg, v: CityVehicle): ReturnType<typeof exits>[number] | null {
    const { way, city } = this;
    const list = exits(city, from);
    const node = from.forward ? from.edge.b : from.edge.a;
    const straight = (to: Leg) => ({ to, kind: 'straight' as const, zone: null });
    if (way) {
      const k = way.steps.findIndex((l, i) => i >= way.at && l.edge === from.edge && l.forward === from.forward);
      if (k >= 0) {
        if (from === v.leg) way.at = k;
        if (k === way.steps.length - 1 && way.finish) return null;
        for (let j = k + 1; j < way.steps.length && j < k + 7; j++) {
          const to = way.steps[j];
          const pick = list.find((x) => x.to.edge === to.edge && x.to.forward === to.forward);
          if (pick) return pick;
          if (j === k + 1 && (to.edge.cls === 0 || from.edge.cls === 0)) return straight(to);
        }
        const to = way.steps[k + 1];
        if (to) return { to, kind: turnOf(dirAt(from.edge, from.forward, true), dirAt(to.edge, to.forward, false)), zone: city.zones.get(node) ?? null };
      }
    }
    return (from.edge.cls === 0 ? this.onward(from) : null) ?? this.choose(from, v.laneTo, v, false) ?? this.onward(from);
  }

  /** 接上國道、沿著國道主線往前；沒有就回傳 null */
  private onward(from: Leg): ReturnType<typeof exits>[number] | null {
    const { city } = this;
    const node = from.forward ? from.edge.b : from.edge.a;
    const next = city.links[node].map((id) => city.edges[id]).find((e) => e !== from.edge && e.cls === 0 && e.a === node);
    return next ? { to: { edge: next, forward: true }, kind: 'straight', zone: null } : null;
  }

  /** 自動駕駛：要先換到哪些車道。匝道分出去的地方要先靠過去 */
  private berth(from: Leg, c: Curve, n: number): [number, number] {
    if (c.kind !== 'straight' || usable(c.to.edge) >= n) return lanesForTurn(from, c.kind, n);
    const q = onLeg(this.city, c.to, c.b0, laneAt(this.city, c.to, c.b0, 0, false));
    let [best, near] = [0, Infinity];
    for (let k = 0; k < n; k++) {
      const p = onLeg(this.city, from, c.a0, laneAt(this.city, from, c.a0, k, false));
      const d = Math.abs((q.z - p.z) * Math.sin(p.yaw) - (q.x - p.x) * Math.cos(p.yaw));
      if (d < near) [best, near] = [k, d];
    }
    return [best, best];
  }

  /** 這台車被撞到了。回傳撞擊改變的速度（m/s） */
  hit(handle: number): number {
    const v = this.handles.get(handle);
    if (!v || v.crash.free) return 0;
    const push = v.crash.hit();
    v.hazard = !v.scooter;
    v.signal = 0;
    v.holds = [];
    if (v.scooter && push > 2.5) v.rider = throwRider(this.world, v.crash.body, push);
    return push;
  }

  /** 車子被移到別的地方：全部重新分布 */
  reset(_road?: unknown, _def?: unknown): void {
    for (const v of [...this.vehicles]) this.remove(v);
    this.scanned = -9;
  }

  /** 鏡頭的位置與水平視角 */
  look(camera: THREE.PerspectiveCamera): void {
    const e = camera.matrixWorld.elements;
    const l = Math.hypot(e[8], e[10]) || 1;
    const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
    this.view = { x: e[12], y: e[13], z: e[14], fx: -e[8] / l, fz: -e[10] / l, cos: Math.cos(Math.min(Math.PI, half + 0.2)) };
  }

  /** 玩家會不會看到這裡憑空多一台、少一台車 */
  private seen(x: number, y: number, z: number): boolean {
    const near = Math.hypot(x - this.player.x, z - this.player.z);
    if (near < 75) return true;
    const w = this.view;
    if (!w) return near < this.far * 0.45;
    const [dx, dz] = [x - w.x, z - w.z];
    const d = Math.hypot(dx, dz);
    // 遠到只剩幾個像素
    if (d > this.far * 1.25) return false;
    if ((dx * w.fx + dz * w.fz) / (d || 1) < w.cos) return false;
    // 房子擋住
    const to = { x: dx, y: y + 1.2 - w.y, z: dz };
    return !this.world.castRay(new RAPIER.Ray(w, to), 0.97, true, RAPIER.QueryFilterFlags.ONLY_FIXED, groups(0xffff, BARRIER_GROUP));
  }

  /** clock：號誌的時間（和畫面上的燈號相同） */
  step(dt: number, hour: number, clock: number, player: PlayerCar, car: Mover | null = null): void {
    this.time += dt;
    this.clock = clock;
    this.hour = hour;
    this.player = player;
    this.grip = clamp(player.grip ?? 1, 0.25, 1);
    // 會撞到車流的：玩家，和已經被撞飛的車
    this.movers = car ? [car] : [];
    for (const v of [...this.vehicles]) if (v.crash.free) this.tumble(v, dt);
    this.spawn(hour);
    if (this.time - this.sorted > 0.1) this.sort();
    for (const v of [...this.vehicles]) {
      if (v.crash.free) continue;
      const d = Math.hypot(v.pose.x - player.x, v.pose.z - player.z);
      if (v.near !== d < FULL + (v.near ? 15 : 0)) {
        v.near = !v.near;
        v.crash.enable(v.near);
      }
      // 遠處的車四步才動一次
      v.skip += dt;
      if (!v.near && v.skip < dt * 3.5) continue;
      const h = v.skip;
      v.skip = 0;
      v.think -= h;
      if (v.think <= 0) {
        v.think += v.near ? 0.1 : 0.3;
        if (v.think < 0) v.think = 0;
        this.decide(v, v.near ? 0.1 : 0.3);
      }
      if (!this.move(v, h)) continue;
      // 看不到的地方，在路口中間卡太久的先收掉，不要拖住整個路口
      v.mire = v.curve?.zone && v.v < 0.5 ? v.mire + h : 0;
      const mired = v.mire > 45;
      // 開到死巷底：當作到家了
      const home = v.why === '路的盡頭' && v.wait > 15;
      if ((d > this.far + 90 || mired || home || (v.wait > STUCK && !this.waiting(v))) && !this.seen(v.pose.x, v.pose.y, v.pose.z)) {
        if (mired || (v.wait > STUCK && !home)) this.stats.stuck++;
        this.remove(v);
      }
    }
    if (this.pilot && !this.adrift && dt > 0) this.guide(this.pilot, dt);
  }

  /** o 一路擋回 v：大家互相等 */
  private circle(v: CityVehicle, o: CityVehicle): boolean {
    for (let q: CityVehicle | null = o, n = 0; q && n < 8; q = q.blocker, n++) if (q.blocker === v) return true;
    return false;
  }

  /** 正常的等待：紅燈、被玩家或事故擋住 */
  private waiting(v: CityVehicle): boolean {
    for (let o: CityVehicle | null = v, n = 0; o && n < 30; o = o.blocker, n++) if (o.why === '紅燈' || o.why === '等玩家' || o.why === '等事故' || o.crash.free) return true;
    return false;
  }

  private sort(): void {
    this.sorted = this.time;
    this.lines.clear();
    for (const v of this.vehicles) {
      if ((v.crash.free && v.off === null) || v.curve) continue;
      const k = key(v.leg);
      const l = this.lines.get(k);
      if (l) l.push(v);
      else this.lines.set(k, [v]);
    }
    for (const l of this.lines.values()) l.sort((a, b) => a.s - b.s);
  }

  // ── 位置 ─────────────────────────────────────

  /** 再開 d 公尺之後，換車道換到哪裡 */
  private laneIn(v: CityVehicle, d: number): number {
    return v.laneTo !== v.lane && v.signalTime > 1.2 && !v.curve ? approach(v.lane, v.laneTo, d * Math.min(v.scooter ? 0.2 : 0.07, 0.36 / Math.max(0.1, v.v))) : v.lane;
  }

  /** 沿行進方向 s 處的橫向位置；d 公尺之後車道與閃避的進度 */
  private offset(v: CityVehicle, s: number, d = 0): number {
    const half = halfAt(this.city, v.leg, s);
    const lane = d ? this.laneIn(v, d) : v.lane;
    const goal = v.detour && v.s + d > v.detour.until ? 0 : v.sideTo;
    const first = v.detour && d ? approach(v.side, v.sideTo, Math.min(d, Math.max(0, v.detour.until - v.s)) * 0.8) : v.side;
    const side = d ? approach(first, goal, (v.detour && goal === 0 ? Math.max(0, v.s + d - v.detour.until) : d) * (v.detour ? 0.8 : Math.min(0.3, 1.1 / Math.max(0.1, v.v)))) : v.side;
    return clamp(laneAt(this.city, v.leg, s, lane, v.scooter) + side, -half + v.width / 2, half - Math.min(half, v.width / 2));
  }

  /** 直走經過接點時，換到一半的車道、鑽車縫的偏移會原封不動帶過去；回傳和規劃的車道差多少 */
  private carry(v: CityVehicle, c: Curve, now = v.lane): number {
    if (c.kind !== 'straight' || c.after || (!v.scooter && (now === v.laneTo || usable(c.to.edge) !== usable(c.from.edge)))) return 0;
    const e = c.to.edge;
    const half = halfAt(this.city, c.to, c.b0);
    const [lane, side] = v.scooter ? [c.laneOut, v.side] : [now, 0];
    const x = clamp(laneAt(this.city, c.to, c.b0, lane, v.scooter) + side, (e.oneway ? -half : 0) + v.width / 2 + 0.1, half - v.width / 2 - 0.2);
    return x - laneAt(this.city, c.to, c.b0, c.laneOut, v.scooter);
  }

  /** 前方 d 公尺處的位置 */
  private ahead(v: CityVehicle, d: number): Spot {
    let c: Curve | null = v.curve;
    let { leg, s } = v;
    if (c) {
      let u = v.u + d;
      for (; c; c = c.after) {
        if (u <= c.length) return onCurve(c, u);
        u -= c.length;
      }
      d = u;
    } else {
      const end = v.plan[0]?.a0 ?? leg.edge.length;
      if (s + d <= end || !v.plan.length) return onLeg(this.city, leg, Math.min(s + d, leg.edge.length), this.offset(v, Math.min(s + d, leg.edge.length), d));
      d -= end - s;
      s = end;
    }
    const shift = (p: Spot, by: number): Spot => (by ? { ...p, x: p.x - Math.cos(p.yaw) * by, z: p.z + Math.sin(p.yaw) * by } : p);
    let by = 0;
    for (let k = 0; ; k++) {
      // 由 leg 的 s 往前；第一條曲線已經在上面扣掉了
      const next: Curve | undefined = v.plan[k];
      if (v.curve || k) {
        const end = next?.a0 ?? leg.edge.length;
        const lane = v.curve && !k ? v.lane : v.plan[k - 1].laneOut;
        if (s + d <= end || !next) {
          const at = Math.min(s + d, leg.edge.length);
          return onLeg(this.city, leg, at, laneAt(this.city, leg, at, lane, v.scooter) + by);
        }
        d -= Math.max(0, end - s);
      }
      if (!next) return onLeg(this.city, leg, leg.edge.length, this.offset(v, leg.edge.length));
      by = !v.curve && (!k || by) ? this.carry(v, next, this.laneIn(v, next.a0 - v.s)) : 0;
      for (let q: Curve | null = next; q; q = q.after) {
        if (d <= q.length) return shift(onCurve(q, d), by * Math.min(1, (d + 2) / q.length));
        d -= q.length;
      }
      leg = next.to;
      s = next.b0;
    }
  }

  /** 前方的路取樣到 path */
  private trace(v: CityVehicle, reach: number): void {
    const step = clamp(reach / (POINTS - 2), 0.8, 3);
    const n = Math.min(POINTS, Math.ceil(reach / step) + 1);
    for (let i = 0; i < n; i++) {
      const p = this.ahead(v, i * step);
      v.path.set([p.x, p.y, p.z, p.yaw, i * step], i * STRIDE);
    }
    v.points = n;
  }

  /** 我開過去會掃到它嗎？回傳車頭到它的距離；它的中心在我後面就不管 */
  private meets(v: CityVehicle, o: Box, y: number, pad: number): number | null {
    const { path, points } = v;
    const half = v.width / 2 + pad;
    const step = path[STRIDE + 4];
    for (let i = 0; i < points; i++) {
      const k = i * STRIDE;
      const [dx, dz] = [o.x - path[k], o.z - path[k + 2]];
      const [s, c] = [Math.sin(path[k + 3]), Math.cos(path[k + 3])];
      const lon = dx * s + dz * c;
      if (!i && lon <= 0) return null;
      const [ds, dc] = [Math.abs(Math.sin(o.yaw - path[k + 3])), Math.abs(Math.cos(o.yaw - path[k + 3]))];
      const reach = o.hl * dc + o.hw * ds;
      if (Math.abs(lon) > reach + step * 0.6 || Math.abs(dx * c - dz * s) > half + o.hl * ds + o.hw * dc || Math.abs(y - path[k + 1]) > 3) continue;
      return Math.max(0.05, path[k + 4] + lon - reach - v.length / 2);
    }
    return null;
  }

  private locate(v: CityVehicle): Spot {
    return v.curve ? onCurve(v.curve, v.u) : onLeg(this.city, v.leg, Math.min(v.s, v.leg.edge.length), this.offset(v, v.s));
  }

  private box(v: CityVehicle): Box {
    return { x: v.pose.x, z: v.pose.z, yaw: v.pose.yaw, hl: v.length / 2, hw: v.width / 2 };
  }

  private playerBox(): Box {
    const p = this.player;
    return { x: p.x, z: p.z, yaw: p.yaw ?? 0, hl: (p.length ?? 4.5) / 2, hw: (p.width ?? 1.85) / 2 };
  }

  // ── 判斷 ─────────────────────────────────────

  private decide(v: CityVehicle, h: number): void {
    const { player } = this;
    this.extend(v);
    const limit = BRAKE_LIMIT[v.kind] * this.grip;
    const pilot = v === this.pilot;
    const accel = ACCEL[v.kind] * (pilot ? 1.25 * Math.max(1, v.nerve) : 1);
    const edge = v.leg.edge;
    this.trace(v, clamp((v.v * v.v) / 5.5 + v.v * 1.3 + 14, 18, 110));
    const { path, points } = v;
    v.grade = (path[STRIDE + 1] - path[1]) / (path[STRIDE + 4] || 1);

    // 速限、彎道、下一條路的速限
    let top = (edge.limit / 3.6) * v.nerve;
    v.why = '巡航';
    const corner = CORNER[v.kind] * Math.min(1, this.grip * 1.15) * (pilot ? Math.max(1, v.nerve) : 1);
    // 自動駕駛看前後各 4 m 的平均：路段相接的小轉折不用每次都減速
    const wide = pilot ? Math.max(1, Math.ceil(4 / path[STRIDE + 4])) : 1;
    for (let i = 1; i < points - 1; i++) {
      const k = i * STRIDE;
      const [p, q] = [Math.max(0, i - wide) * STRIDE, Math.min(points - 1, i + wide) * STRIDE];
      const w = Math.abs(Math.atan2(Math.sin(path[q + 3] - path[p + 3]), Math.cos(path[q + 3] - path[p + 3])));
      if (w < 0.03) continue;
      const c = approachSpeed(Math.max(2.2, cornerSpeed((path[q + 4] - path[p + 4]) / w, corner)), path[k + 4] - 1);
      if (c < top) [top, v.why] = [c, '過彎減速'];
    }
    let base = v.curve ? v.curve.length - v.u + (v.curve.after?.length ?? 0) - v.curve.b0 : -v.s;
    const first = v.plan[0];
    if (first) top = Math.min(top, approachSpeed((first.to.edge.limit / 3.6) * v.nerve, base + first.a0, 1.2));
    if (v.detour) top = Math.min(top, 3.6);

    // ── 前方擋著的東西 ──
    let gap = 300;
    let vo = v.v;
    let space = v.scooter ? 1.2 : 2;
    let lead: CityVehicle | null = null;
    let fixed: Box | null = null;
    let meeting = false;
    const reach = path[(points - 1) * STRIDE + 4] + 12;
    for (const o of this.vehicles) {
      if (o === v) continue;
      const [dx, dz] = [o.pose.x - v.pose.x, o.pose.z - v.pose.z];
      if (dx * dx + dz * dz > reach * reach) continue;
      const along = Math.cos(o.pose.yaw - v.pose.yaw);
      // 幾台互相擋住：不再多留空隙，貼著慢慢過
      const tight = v.v < 0.8 && !o.crash.free && ((v.wait > 2 && this.circle(v, o)) || (v.mire > 8 && o.v < 0.2));
      const g = this.meets(v, this.box(o), o.pose.y, tight ? (v.mire > 12 && (v.scooter || o.scooter) ? SQUEEZE : -0.04) : along < -0.5 ? 0.08 : v.scooter || o.scooter ? 0.15 : v.laneTo !== v.lane ? 0.5 : 0.25);
      // 斜斜開過來的車：照現在的速度會在同一個時間到同一個地方，後來的先讓
      if (g === null && Math.abs(Math.sin(o.pose.yaw - v.pose.yaw)) > 0.35 && o.v > 1.5 && v.v > 1.5 && v.id > o.id && !o.crash.free) {
        for (const t of [0.5, 1, 1.5]) {
          const far = o.v * t;
          const d = this.meets(v, { ...this.box(o), x: o.pose.x + Math.sin(o.pose.yaw) * far, z: o.pose.z + Math.cos(o.pose.yaw) * far }, o.pose.y, 0.1);
          if (d !== null && Math.abs(d / v.v - t) < 0.5 && d < gap) {
            [gap, vo, lead, fixed, space, v.why] = [d, 0, null, null, 1, '讓橫向的車'];
            break;
          }
        }
      }
      if (along < -0.7 && !v.scooter && dx * Math.sin(v.pose.yaw) + dz * Math.cos(v.pose.yaw) > 0) meeting = true;
      if ((g === null || g >= gap) && o.laneTo !== o.lane && !v.scooter && !v.curve && !o.curve && o.leg.edge === edge && o.leg.forward === v.leg.forward && Math.abs(o.laneTo - v.lane) < 0.6 && o.s > v.s) {
        // 打著方向燈要切進來的車：先留出空間
        const g2 = o.s - v.s - (o.length + v.length) / 2;
        if (g2 > 0 && g2 < gap) [gap, vo, lead, fixed, v.why] = [Math.max(g2, 1.5), o.v, o, null, '讓切入的車'];
        continue;
      }
      if (g === null || g >= gap) continue;
      [gap, vo, lead, fixed] = [g, Math.max(0, o.v * along), o, null];
      space = o.crash.free ? 4.5 : o.detour?.back && along < 0 ? 9 : v.scooter ? 1.2 : 2;
      if (o.crash.free) fixed = this.box(o);
      v.why = o.crash.free ? '等事故' : '跟車';
    }
    if (v.v > 0.5 || (v.jam && Math.hypot(v.jam.pose.x - v.pose.x, v.jam.pose.z - v.pose.z) > (v.length + v.jam.length) / 2 + 1)) v.jam = null;
    v.blocker = v.jam ?? lead;
    v.pinned = this.beside(v);
    // 玩家也是一般的車
    const mine = this.playerBox();
    const pg = this.meets(v, mine, player.y, v.detour ? 0.06 : 0.4);
    if (pg !== null && pg < gap) {
      const along = Math.cos(mine.yaw - v.pose.yaw);
      [gap, vo, lead, v.why] = [pg, player.yaw === undefined ? Math.max(0, player.v) : Math.max(0, player.v * along), null, '跟著玩家'];
      const still = Math.abs(player.v) < 0.4;
      // 正在繞過去：可以貼近一點，不然起不了步
      space = v.detour ? 0.4 : still ? 4.5 : 2.4;
      if (still) [fixed, v.why] = [mine, '等玩家'];
      v.blocker = null;
    }
    // 自動駕駛：前車不是等紅燈卻一直不動，就當成障礙物，看能不能繞過去
    if (pilot && lead && v.wait > 40 && lead.wait > 40 && lead.why !== '紅燈') fixed = this.box(lead);
    let a = idm(v.v, Math.max(top, 0.5), gap, v.v - vo, accel, COMFORT, space, v.scooter ? 0.9 : 1.1);
    if (v.v > top) a = Math.min(a, -clamp((v.v - top) * 1.3, 0.15, 3.2));
    const close = v.v - vo;
    if (close > 0) {
      const need = (close * close) / (2 * Math.max(0.3, gap - Math.min(1, space)));
      if (need > 2) a = Math.min(a, -need);
    }

    // ── 路口：要拿到通行權才進去 ──
    const halt = (to: number, why: string) => {
      // 真正的車煞車有一點延遲，多留一些
      const d = pilot ? Math.max(0.05, to - 0.7) : to;
      const need = (v.v * v.v) / (2 * Math.max(0.15, d - 0.25));
      // 已經停在線前了：不用一點一點往前挪
      const b = pilot && v.v < 0.3 && to < 2.5 ? -1 : Math.min(idm(v.v, Math.max(top, 0.5), d, v.v, accel, COMFORT, 0.35, 0.5), need > 1.9 ? -need : Infinity);
      if (b >= a) return;
      a = b;
      v.why = why;
    };
    const far = (v.v * v.v) / 4.4 + 11;
    if (v.curve?.after && !v.holds.includes(v.curve.after)) {
      const d = v.curve.length - v.u;
      const no = this.request(v, v.curve.after, d);
      if (no) halt(Math.max(0.02, d), no);
      else v.holds.push(v.curve.after);
    }
    for (const [i, c] of v.plan.entries()) {
      const start = base + c.a0;
      const line = base + c.line - v.length / 2;
      if (c.zone) {
        if (line > far) break;
        const d = Math.max(0.05, Math.min(line, start - 0.3));
        const held = v.holds.indexOf(c);
        // 前面還有車沒拿到通行權：跟著它等就好，先佔著路口會把別人卡死
        if (held < 0 && gap < d + 0.5 && !(lead?.holds.some((q) => q.zone === c.zone) ?? false)) break;
        if (held < 0) {
          const no = this.request(v, c, d) || (v.wait > 45 ? '' : this.chain(v, i, d));
          if (no) {
            halt(d, no);
            break;
          }
          v.holds.push(c);
          v.granted = this.time;
        } else if (line > -0.2) {
          // 拿到之後燈號變了，還停得住就停
          const light = this.light(c);
          if (light === 'red' || (light === 'yellow' && line > (v.v * v.v) / (this.light(c, line / Math.max(1, v.v) + 0.2) === 'red' ? 10 : 6.4)) || (this.time - v.granted > 4 && v.v < 0.25)) {
            v.holds.splice(held, 1);
            halt(d, light === 'red' || light === 'yellow' ? '紅燈' : '讓路口的車');
            break;
          }
        }
      }
      base = start + c.length + (c.after?.length ?? 0) - c.b0;
    }
    const finish = pilot ? this.way?.finish : null;
    if (finish && (v.plan.at(-1)?.to ?? v.leg).edge === finish.edge) {
      const from = v.curve ? v.curve.length - v.u + (v.curve.after?.length ?? 0) - v.curve.b0 : -v.s;
      halt(Math.max(0.05, v.plan.reduce((d, c) => d + c.a0 + c.length + (c.after?.length ?? 0) - c.b0, from) + finish.s - 1), '抵達目的地');
    } else if (!v.plan.length && !v.curve) halt(Math.max(0.05, edge.length - v.s - v.length / 2 - 1), '路的盡頭');

    // ── 預測玩家與行人 ──
    v.ttc = 99;
    if (v.near || pilot) {
      if (!pilot) a = Math.min(a, this.foresee(v, mine, limit));
      for (const w of this.walkers()) {
        if (Math.abs(w.x - v.pose.x) + Math.abs(w.z - v.pose.z) > reach * 1.4) continue;
        for (const t of [0, 0.8, 1.7, 2.6]) {
          const d = this.meets(v, { x: w.x + w.vx * t, z: w.z + w.vz * t, yaw: 0, hl: 0.35, hw: 0.35 }, w.y, 0.5);
          if (d !== null && d < far + 6) halt(Math.max(0.05, d - 1.2), '讓行人');
        }
      }
    }

    // ── 橫向：換車道、繞過、鑽車縫、會車 ──
    this.steer(v, h, { gap, vo, lead, fixed, meeting, top });

    // 在路口中間被停著等燈號的車擋住：請它退一點
    const o = v.blocker;
    if (v.curve?.zone && v.wait > 6 && v.wait % 5 < h && o && !o.curve && !o.crash.free && o.reverse <= 0 && o.v < 0.2 && o.plan[0]?.zone === v.curve.zone) o.reverse = 2.2;
    if (v.wait > 9 && v.v < 0.2 && v.blocker && !v.blocker.crash.free && !v.reverse && v.blocker.reverse <= 0 && this.circle(v, v.blocker) && this.r() < 0.1) {
      v.reverse = 2.5;
      v.holds = v.holds.filter((q) => q === v.curve || !v.plan.includes(q));
    }
    v.target = top;
    v.want = v.stunned > 0 ? -limit : Number.isFinite(a) ? clamp(a, -limit, accel) : -limit;
    v.braking = v.want < -0.7 || v.v < 0.2;
    // 方向燈
    const turning = v.curve ?? (first && base > -1e9 && first.a0 - v.s < 38 ? first : null);
    const way = turning ? (turning.after || turning.kind === 'left' ? -1 : turning.kind === 'right' ? 1 : 0) : 0;
    v.signal = way || (v.laneTo !== v.lane ? (v.laneTo > v.lane ? 1 : -1) : v.detour ? (v.sideTo < v.side ? -1 : 1) : 0);
    if (v.scooter && v.laneTo !== v.lane) v.signal = way as -1 | 0 | 1;
  }

  private light(c: Curve, later = 0) {
    return c.junction && c.approach ? lightOf(c.junction, c.approach, c.after ? 'straight' : c.kind, this.clock + later, this.hour) : null;
  }

  /** 讓路的順序，小的先走 */
  private rank(c: Curve, light: ReturnType<CityTraffic['light']>): number {
    const way = c.kind === 'left' && !c.after ? 0.4 : c.kind === 'right' ? 0.2 : 0;
    if (light) return (light === 'flash-red' ? 3 : 0) + way;
    const { cls } = c.from.edge;
    return (cls === 7 ? 3.5 : cls) + way;
  }

  /** 要求通過路口；可以就回傳空字串，不行就回傳原因。d：車頭到停止線 */
  private request(v: CityVehicle, c: Curve, d: number): string {
    const light = this.light(c);
    if (light === 'red') return '紅燈';
    if (light === 'yellow' && d > (v.v * v.v) / 6.4) return '紅燈';
    if (light === 'flash-red' && v.paused !== c && c === v.plan[0]) {
      if (v.v < 0.4 && d < 2.5) v.paused = c;
      return '閃紅燈停車';
    }
    // 出口沒有空位就不進去
    if (!c.after) {
      const room = c.b0 + v.length + 1.5;
      const mine = laneOffset(c.to.edge, c.to.edge.half, c.laneOut, v.scooter);
      for (const o of this.lines.get(key(c.to)) ?? []) {
        if (o === v || o.s - o.length / 2 > room) continue;
        const side = o.off ?? this.offset(o, o.s);
        if (o.v < 1.2 && Math.abs(side - mine) < (o.width + v.width) / 2 + 0.2) return '出口塞住';
      }
      const b = this.playerBox();
      const end = onCurve(c, c.length);
      if (this.player.v < 1 && Math.abs(this.player.y - end.y) < 3 && Math.hypot(b.x - end.x - Math.sin(end.yaw) * v.length * 0.5, b.z - end.z - Math.cos(end.yaw) * v.length * 0.5) < v.length / 2 + 2.4) return '出口塞住';
    }
    const rank = this.rank(c, light);
    const arrive = (Math.max(0, d) + c.length + v.length) / Math.max(4.5, v.v) + (v.wait > 12 ? 0.2 : 1);
    for (const o of this.pilot && !this.adrift ? [...this.vehicles, this.pilot] : this.vehicles) {
      if (o === v || o.crash.free) continue;
      for (const q of o.holds) {
        if (q.zone !== c.zone) continue;
        const from = o.curve === q ? o.u - o.length / 2 : o.plan.includes(q) || o.curve?.after === q ? -99 : q.length - 2;
        // 它停著等我讓開：我先走（前方有沒有東西另外會看）
        if (o.wait > 4 && v.wait > 4 && this.circle(v, o)) continue;
        if (conflict(c, v.width, q, o.width, from)) {
          v.yields = o.id;
          return '讓路口的車';
        }
      }
      // 比我優先、而且在我通過之前會到的車
      const q = o.plan[0];
      if (!q || o.curve || q.zone !== c.zone || o.holds.includes(q) || (o.v < 0.3 && o.wait > 2.5)) continue;
      const other = this.light(q);
      if (other === 'red' || other === 'yellow') continue;
      if (this.rank(q, other) > rank - 0.05) continue;
      if ((q.a0 - o.s) / Math.max(3, o.v) < arrive && conflict(c, v.width, q, o.width)) return q.kind === 'straight' ? '讓直行車' : '讓幹道';
    }
    return '';
  }

  /** 過了這個路口之後馬上又是一個路口、中間停不下一台車：兩個都要能過才進去 */
  private chain(v: CityVehicle, i: number, d: number): string {
    const got: Curve[] = [];
    let far = d;
    for (let k = i; k < v.plan.length - 1 && k < i + 4; k++) {
      const [c, n] = [v.plan[k], v.plan[k + 1]];
      if (!n.zone || n.line - c.b0 >= v.length + 0.8) break;
      far += c.length + Math.max(0, n.line - c.b0);
      if (!v.holds.includes(n)) {
        const no = this.request(v, n, far);
        if (no) return no === '紅燈' ? '紅燈' : '出口塞住';
        got.push(n);
      }
    }
    v.holds.push(...got);
    return '';
  }

  /** 依碰撞時間決定要不要煞車 */
  private foresee(v: CityVehicle, mine: Box, limit: number): number {
    const p = this.player;
    const [dx, dz] = [p.x - v.pose.x, p.z - v.pose.z];
    if (Math.hypot(dx, dz) > 90 || Math.abs(p.y - v.pose.y) > 4) return Infinity;
    const [s, c] = [Math.sin(v.pose.yaw), Math.cos(v.pose.yaw)];
    // 從後面追上來的，煞車沒有用
    if (dx * s + dz * c < 0 && Math.cos(mine.yaw - v.pose.yaw) > 0.3) return Infinity;
    const [vx, vz] = [p.vx ?? Math.sin(mine.yaw) * p.v, p.vz ?? Math.cos(mine.yaw) * p.v];
    const spin = -(p.yawRate ?? 0);
    const speed = Math.max(v.v, v.want > 0 ? 2 : 0);
    const far = v.path[(v.points - 1) * STRIDE + 4];
    const step = v.path[STRIDE + 4];
    if (speed < 0.2) return Infinity;
    for (let t = 0; t <= 5; t += 0.25) {
      const d = speed * t;
      if (d > far) break;
      const i = Math.min(v.points - 2, Math.floor(d / step));
      const f = d / step - i;
      const k = i * STRIDE;
      const at = (n: number) => v.path[k + n] + (v.path[k + STRIDE + n] - v.path[k + n]) * f;
      const turn = clamp(spin, -0.8, 0.8) * Math.min(t, 2);
      const [cs, sn] = [Math.cos(turn / 2), Math.sin(turn / 2)];
      const o: Box = { ...mine, x: p.x + (vx * cs + vz * sn) * t, z: p.z + (vz * cs - vx * sn) * t, yaw: mine.yaw + turn };
      const me: Box = { x: at(0), z: at(2), yaw: v.path[k + 3], hl: v.length / 2, hw: v.width / 2 };
      if (!overlaps(me, o, 0.15)) continue;
      // 它撞到的是我的車尾：減速只會更糟
      if ((o.x - me.x) * Math.sin(me.yaw) + (o.z - me.z) * Math.cos(me.yaw) < -me.hl * 0.3) return Infinity;
      v.ttc = t;
      const a = avoid(t, v.v, d, limit);
      if (t < TTC.ease) v.why = t < TTC.panic ? '緊急煞車' : t < TTC.brake ? '預測碰撞，煞車' : '預測碰撞，鬆油門';
      return a;
    }
    return Infinity;
  }

  /** 同一條路、同一個車道上最近的前車與後車 */
  private neighbours(v: CityVehicle, lane: number): { front: CityVehicle | null; back: CityVehicle | null } {
    let [front, back]: (CityVehicle | null)[] = [null, null];
    // 已經開進路口、車尾還在這條路上的車
    for (const o of this.vehicles) {
      const c = o.curve;
      if (c && c.from.edge === v.leg.edge && c.from.forward === v.leg.forward && Math.abs(c.laneIn - lane) < 0.7 && (!front || o.u < front.u)) front = o;
    }
    const inside = front;
    front = null;
    for (const o of this.lines.get(key(v.leg)) ?? []) {
      if (o === v || (Math.abs(o.lane - lane) > 0.6 && Math.abs(o.laneTo - lane) > 0.6) || (o.scooter && !v.scooter && o.v > 3 && lane < usable(v.leg.edge) - 1)) continue;
      if (o.s > v.s) front ??= o;
      else back = o;
    }
    return { front: front ?? inside, back };
  }

  private steer(v: CityVehicle, h: number, now: { gap: number; vo: number; lead: CityVehicle | null; fixed: Box | null; meeting: boolean; top: number }): void {
    const { edge: e } = v.leg;
    // 一直被停著的東西擋住：按喇叭、等一下、找安全的空間繞過去
    v.blocked = now.fixed && v.v < 0.5 && now.gap < 9 ? v.blocked + h : Math.max(0, v.blocked - h * 2);
    if (v.blocked > HONK && this.time - v.honked > 5 + (v.id % 5) * 1.7) {
      v.honked = this.time;
      this.onHorn?.(v.pose, v.scooter);
    }
    if (v.curve) return;
    if (v.detour) {
      if (v.s >= v.detour.until || v.wait > 14) {
        v.detour = null;
        v.sideTo = 0;
      } else v.sideTo = v.detour.x - laneAt(this.city, v.leg, v.s, v.lane, v.scooter); // 路寬會變，橫向位置要一直對準
      return;
    }
    if (now.fixed && v.blocked > PATIENCE) return this.around(v, now.fixed);
    const ahead = v.plan[0];
    const room = (ahead?.line ?? e.length) - v.s - v.length / 2;
    // 鑽車縫：前面的汽車停著，往旁邊找放得下一台機車的空隙
    if (v.scooter) {
      const lead = now.lead;
      const q = e.half;
      // 右轉先靠右邊，直接左轉先靠左邊
      if (ahead && !v.holds.includes(ahead) && !ahead.after && ahead.kind !== 'straight' && room < 70 && v.laneTo === v.lane) {
        const to = ahead.kind === 'right' ? 0 : 1;
        if (to !== v.lane) {
          v.laneTo = to;
          this.replan(v);
        }
      }
      if (lead && !lead.crash.free && now.gap < 13 && lead.v < 2.5 && room > 2 && !lead.scooter) {
        const base = laneAt(this.city, v.leg, v.s, v.lane, true);
        const list = (this.lines.get(key(v.leg)) ?? []).filter((o) => o !== v && o.s + o.length / 2 > v.s - 1.6 && o.s < v.s + 16);
        const sides = new Map(list.map((o) => [o, o.off ?? this.offset(o, o.s)]));
        let best: number | null = null;
        for (let x = e.oneway ? -q + 0.7 : 0.75; x <= q - 0.55; x += 0.25) {
          if (list.some((o) => Math.abs(sides.get(o)! - x) < (o.width + v.width) / 2 + 0.17)) continue;
          // 橫過去的路上不可有車
          if (list.some((o) => {
            const y = sides.get(o)!;
            const pad = (o.width + v.width) / 2 + 0.17;
            return y > Math.min(x, base + v.side) - pad && y < Math.max(x, base + v.side) + pad && o.s - o.length / 2 - v.s - v.length / 2 < Math.abs(x - base - v.side) * 3.4 + Math.max(0, v.v - o.v) * 0.8;
          })) continue;
          if (best === null || Math.abs(x - base - v.side) < Math.abs(best - v.side)) best = x - base;
        }
        if (best !== null) v.sideTo = best;
      } else if (v.sideTo && now.gap > 15 && v.v > 4) {
        // 旁邊還有車就先不靠回去
        const base = laneAt(this.city, v.leg, v.s, v.lane, true);
        const free = (this.lines.get(key(v.leg)) ?? []).every((o) => o === v || o.s + o.length / 2 < v.s - 3 || o.s > v.s + 14 || Math.abs((o.off ?? this.offset(o, o.s)) - base) > (o.width + v.width) / 2 + 0.2);
        if (free) v.sideTo = 0;
      }
      return;
    }
    // 窄路會車，或玩家迎面開過來：靠右讓
    const spare = halfAt(this.city, v.leg, v.s) - v.width / 2 - 0.15 - laneAt(this.city, v.leg, v.s, v.lane, false);
    const meet = now.meeting && e.half < 3.6;
    v.sideTo = (meet || (v.ttc < TTC.ease && v.v > 1)) && !e.oneway && spare > 0.1 ? Math.min(spare, 0.9) : 0;

    // 換車道
    if ((v.lanesAt -= h) > 0 || v.laneTo !== v.lane || v.v < 1.5) return;
    v.lanesAt = 0.6 + this.r() * 0.7;
    const n = usable(e);
    if (n < 2 || room < 10 + v.v * 3 || !ahead || v.holds.includes(ahead)) return;
    const pilot = v === this.pilot;
    const [lo, hi] = pilot ? this.berth(v.leg, ahead, n) : lanesForTurn(v.leg, ahead.kind, n);
    const near = ahead.a0 - v.s < (pilot ? 140 + v.v * 12 : 140);
    const must = near && (v.lane < lo || v.lane > hi);
    for (const to of must ? [v.lane + Math.sign(v.lane < lo ? 1 : -1)] : [v.lane - 1, v.lane + 1]) {
      if (to < 0 || to > n - 1 || (near && !must && (to < lo || to > hi))) continue;
      if (this.worth(v, to, now, must ? 2 + 3 * (1 - (ahead.a0 - v.s) / 140) : v.ttc < TTC.brake ? 2 : to > v.lane ? 0.1 : -0.1)) {
        v.laneTo = to;
        this.replan(v);
        v.signalTime = v.ttc < TTC.brake ? 1.2 : 0;
        return;
      }
    }
    // 換不過去：改走這個車道可以走的方向
    if (must && !pilot && ahead.a0 - v.s < 30) this.reroute(v);
  }

  private worth(v: CityVehicle, to: number, now: { gap: number; vo: number; top: number }, bias: number): boolean {
    const old = this.neighbours(v, v.lane);
    const fresh = this.neighbours(v, to);
    const along = (o: CityVehicle) => (o.curve && o !== v ? o.curve.a0 + o.u : o.s);
    const pull = (o: CityVehicle, lead: CityVehicle | null) => {
      const g = lead ? along(lead) - along(o) - (lead.length + o.length) / 2 : 200;
      return g < 0.8 ? -99 : idm(o.v, Math.max(1, (o.leg.edge.limit / 3.6) * o.nerve), g, lead ? o.v - lead.v : 0, ACCEL[o.kind]);
    };
    const mine = ACCEL[v.kind];
    const g = fresh.front ? along(fresh.front) - v.s - (fresh.front.length + v.length) / 2 : 200;
    if (g < 1.5 || (fresh.back && v.s - fresh.back.s - (fresh.back.length + v.length) / 2 < 1.5)) return false;
    // 旁邊、或從後面快速上來的車，不管它在哪一段路上
    const [sin, cos] = [Math.sin(v.pose.yaw), Math.cos(v.pose.yaw)];
    for (const o of this.vehicles) {
      const [x, z] = [o.pose.x - v.pose.x, o.pose.z - v.pose.z];
      if (o === v || Math.abs(x) + Math.abs(z) > 60 || Math.abs(o.pose.y - v.pose.y) > 3 || Math.cos(o.pose.yaw - v.pose.yaw) < 0.7) continue;
      const side = (z * sin - x * cos) * Math.sign(to - v.lane);
      const lon = x * sin + z * cos;
      const reach = (v.length + o.length) / 2 + 1.5;
      if (side > 0.3 && side < 4.6 && lon < reach && lon > -reach - Math.max(0, o.v - v.v) * 3) return false;
    }
    // 玩家在旁邊或從後面上來
    const p = this.playerBox();
    const [dx, dz] = [p.x - v.pose.x, p.z - v.pose.z];
    const lon = dx * Math.sin(v.pose.yaw) + dz * Math.cos(v.pose.yaw);
    const right = dz * Math.sin(v.pose.yaw) - dx * Math.cos(v.pose.yaw);
    if (Math.abs(right) < 5.5 && Math.sign(right) === Math.sign(to - v.lane) && lon < 9 && lon > -9 - Math.max(0, this.player.v - v.v) * 3) return false;
    return mobil({
      now: idm(v.v, now.top, now.gap, v.v - now.vo, mine),
      then: idm(v.v, now.top, g, fresh.front ? v.v - fresh.front.v : 0, mine),
      followerNow: fresh.back ? pull(fresh.back, fresh.front) : 0,
      followerThen: fresh.back ? pull(fresh.back, v) : 0,
      oldNow: old.back ? pull(old.back, v) : 0,
      oldThen: old.back ? pull(old.back, old.front) : 0,
    }, bias);
  }

  /** 繞過停在路中的東西：自己這一側有空間就走，要借對向車道時對向必須夠遠都沒有車 */
  private around(v: CityVehicle, o: Box): void {
    const { edge: e, forward } = v.leg;
    const q = this.city.nearest(o.x, o.z, null, 20, (g) => g === e);
    if (!q) return;
    const k = forward ? 1 : -1;
    const s = forward ? q.s : e.length - q.s;
    const mid = ((o.x - q.x) * -q.dz + (o.z - q.z) * q.dx) * k;
    const w = o.yaw - Math.atan2(q.dx * k, q.dz * k);
    const [ds, dc] = [Math.abs(Math.sin(w)), Math.abs(Math.cos(w))];
    const [wide, long] = [o.hl * ds + o.hw * dc, o.hl * dc + o.hw * ds];
    const until = s + long + v.length / 2 + 1.2;
    const half = halfAt(this.city, v.leg, v.s);
    const now = this.offset(v, v.s);
    const need = wide + v.width / 2 + (v.scooter ? 0.35 : 0.55);
    const lowest = -half + v.width / 2 + 0.2;
    const highest = half - v.width / 2 - (!e.oneway && parkable(e) ? 2.5 : 0.15);
    const pass = until - v.s + 4;
    // 有空間就離遠一點（彎道上才不會擦到），沒有再貼近
    const list = [0.35, 0].flatMap((m) => [mid - need - m, mid + need + m]).filter((x) => x >= lowest && x <= highest).sort((a, b) => Math.sign(a - mid) * Math.sign(b - mid) > 0 ? 0 : Math.abs(a - now) - Math.abs(b - now));
    for (const x of list) {
      const borrow = !e.oneway && x - v.width / 2 < 0.1;
      // 等越久，能接受的空檔越小（對向的車看到也會慢下來）
      const t = (pass / (v.scooter ? 4.5 : 3.6) + 1) * (v.wait > 40 ? 0.45 : v.wait > 20 ? 0.7 : 1);
      // 同方向後面上來的車
      if ((this.lines.get(key(v.leg)) ?? []).some((c) => c !== v && c.s < v.s + pass && c.s > v.s - 4 - c.v * 2.5 && Math.abs((c.off ?? this.offset(c, c.s)) - x) < (c.width + v.width) / 2 + 0.2 && (c.s > v.s - v.length || c.v > 1))) continue;
      if (borrow) {
        const back = key({ edge: e, forward: !forward });
        const reach = pass + 12 * t;
        const coming = this.vehicles.some((c) => {
          if (c === v || c.crash.free) return false;
          if (key(c.leg) === back) {
            const at = c.curve ? e.length + c.curve.length - c.u : e.length - c.s;
            return at > v.s - 4 && at - v.s < pass + Math.max(3, c.v) * t + 6;
          }
          return c.holds.some((g) => key(g.to) === back) && e.length - v.s < reach;
        });
        if (coming) {
          v.why = '等對向';
          continue;
        }
      }
      v.sideTo = x - laneAt(this.city, v.leg, v.s, v.lane, v.scooter);
      v.detour = { until: Math.min(until, (v.plan[0]?.a0 ?? e.length) - 0.5), x, back: borrow };
      // 等了多久重新算，不然等太久的一繞就放棄
      v.blocked = v.wait = 0;
      v.why = '繞過去';
      return;
    }
    // 繞不過去：看有沒有別的路可以走
    if (v !== this.pilot && v.blocked > 20 && v.plan[0] && v.plan[0].line - v.s < 14) {
      v.blocked = PATIENCE;
      this.reroute(v);
    }
  }

  // ── 移動 ─────────────────────────────────────

  /** 左右兩側有沒有緊貼的車 */
  private beside(v: CityVehicle): number {
    const [s, c] = [Math.sin(v.pose.yaw), Math.cos(v.pose.yaw)];
    let out = 0;
    const look = (o: Box) => {
      const [dx, dz] = [o.x - v.pose.x, o.z - v.pose.z];
      if (Math.abs(dx) + Math.abs(dz) > 14) return;
      const right = dz * s - dx * c;
      const [ds, dc] = [Math.abs(Math.sin(o.yaw - v.pose.yaw)), Math.abs(Math.cos(o.yaw - v.pose.yaw))];
      if (Math.abs(dx * s + dz * c) < v.length / 2 + o.hl * dc + o.hw * ds + 0.5 && Math.abs(right) < v.width / 2 + o.hl * ds + o.hw * dc + 0.4) out |= right > 0 ? 2 : 1;
    };
    for (const o of this.vehicles) if (o !== v && Math.abs(o.pose.y - v.pose.y) < 3) look(this.box(o));
    if (Math.abs(this.player.y - v.pose.y) < 3) look(this.playerBox());
    return out;
  }

  /** 依決定的加速度往前開；回傳 false 表示已經離開地圖、收掉了 */
  private move(v: CityVehicle, h: number): boolean {
    v.stunned = Math.max(0, v.stunned - h);
    if (v.reverse > 0) return this.backUp(v, h);
    v.a = approach(v.a, v.want, h * (v.want < v.a ? 30 : 7));
    v.v = Math.max(0, v.v + v.a * h);
    if (v.v === 0 && v.a < 0) v.a = 0;
    v.wait = v.v < 0.25 ? v.wait + h : Math.min(v.wait, 0);
    // 橫向：車子要往前走才能橫移
    const was = { curve: v.curve, edge: v.leg.edge, s: v.s, u: v.u, side: v.side, lane: v.lane, slant: v.slant };
    let drift = 0;
    if (!v.curve) {
      if (v.laneTo !== v.lane) {
        v.signalTime += h;
        // 換到一半旁邊有車：還沒過線就退回來
        const way = v.laneTo > v.lane ? 1 : -1;
        if (!v.scooter && v.pinned & (way > 0 ? 2 : 1) && Math.abs(v.laneTo - v.lane) > 0.5 && !v.holds.length) {
          v.laneTo = way > 0 ? Math.floor(v.lane) : Math.ceil(v.lane);
          this.replan(v);
        }
        if (v.signalTime > 1.2 && v.v > 0.8 && !(v.pinned & (v.laneTo > v.lane ? 2 : 1))) {
          const e = v.leg.edge;
          const from = laneOffset(e, e.half, v.lane, v.scooter);
          v.lane = approach(v.lane, v.laneTo, h * Math.min(0.36, v.v * (v.scooter ? 0.2 : 0.07)));
          drift += laneOffset(e, e.half, v.lane, v.scooter) - from;
        }
      }
      if (v.side !== v.sideTo && !(v.pinned & (v.sideTo > v.side ? 2 : 1))) {
        const from = v.side;
        v.side = approach(v.side, v.sideTo, h * Math.min(v.detour ? 2.4 : 1.1, v.v * (v.detour ? 0.8 : 0.3)));
        drift += v.side - from;
      }
    }
    let left = v.v * h;
    for (let n = 0; n < 6 && left > 0; n++) {
      if (v.curve) {
        const c: Curve = v.curve;
        v.u += left;
        if (v.u < c.length) break;
        left = v.u - c.length;
        if (c.after) {
          if (!v.holds.includes(c.after)) {
            [v.u, v.v, v.a] = [c.length, 0, 0];
            break;
          }
          v.holds = v.holds.filter((q) => q !== c);
          v.curve = c.after;
          v.u = 0;
          continue;
        }
        v.curve = null;
        v.s = c.b0;
        continue;
      }
      const c = v.plan[0];
      const end = c?.a0 ?? v.leg.edge.length;
      const line = v !== this.pilot && c?.zone && c.approach && v.s + v.length / 2 <= c.line;
      v.s += left * v.rate;
      if (line && v.s + v.length / 2 > c.line && this.light(c) === 'red') {
        // 慢慢往前挪的車停在線上就好
        if (v.v < 1.5) {
          v.s = c.line - v.length / 2;
          v.v = v.a = 0;
          v.holds = v.holds.filter((q) => q !== c);
          break;
        }
        this.stats.red++;
        this.onRed?.(v);
      }
      if (v.s < end) break;
      left = (v.s - end) / v.rate;
      if (!c) {
        v.s = end;
        v.v = v.a = 0;
        break;
      }
      if (c.zone && !v.holds.includes(c) && v !== this.pilot) {
        [v.s, v.v, v.a] = [end, 0, 0];
        break;
      }
      // 由車子現在的位置重畫曲線，接縫才不會跳
      v.s = end;
      const here = onLeg(this.city, v.leg, end, this.offset(v, end));
      // 換車道換到一半：過了這個接點再繼續換
      const by = this.carry(v, c);
      const real = by ? bend(c, here, onLeg(this.city, c.to, c.b0, laneAt(this.city, c.to, c.b0, c.laneOut, v.scooter) + by)) : bend(c, here, onCurve(c, c.length));
      v.holds = v.holds.map((q) => (q === c ? real : q));
      v.plan.shift();
      v.curve = real;
      v.u = 0;
      v.detour = null;
      v.leg = c.to;
      v.s = c.b0;
      if (!by || v.scooter) v.lane = v.laneTo = c.laneOut;
      v.side = by && v.scooter ? by : 0;
      v.sideTo = v.side;
      if (v.paused === c) v.paused = null;
    }
    // 車尾離開路口就交還通行權
    if (v.holds.length) v.holds = v.holds.filter((q) => v.curve === q || v.curve?.after === q || v.plan.includes(q) || (q.to.edge === v.leg.edge && v.s - q.b0 < v.length / 2 + 0.6));
    v.slant = approach(v.slant, Math.atan2(drift / h, Math.max(1.5, v.v)) * 0.9, h * 0.7);
    this.squeeze(v, was);
    this.place(v, h);
    return true;
  }

  /** 幾台車互相卡住：後面有空間的那一台慢慢倒車讓開 */
  private backUp(v: CityVehicle, h: number): boolean {
    const step = Math.min(0.9 * h, v.reverse);
    const was = { s: v.s, u: v.u };
    if (v.curve) v.u -= step;
    else v.s -= step / v.rate;
    const p = this.locate(v);
    const [s, c] = [Math.sin(p.yaw), Math.cos(p.yaw)];
    const tail: Box = { x: p.x - s * (v.length / 2 + 0.2), z: p.z - c * (v.length / 2 + 0.2), yaw: p.yaw, hl: 0.25, hw: v.width / 2 + 0.05 };
    const walker = this.walkers().some((w) => Math.hypot(w.x - tail.x, w.z - tail.z) < 1.6);
    if (v.s < 0.3 || (v.curve && v.u < 0.05) || walker || overlaps(tail, this.playerBox(), 0.3) || this.vehicles.some((o) => o !== v && Math.abs(o.pose.x - p.x) + Math.abs(o.pose.z - p.z) < 18 && Math.abs(o.pose.y - p.y) < 2.5 && overlaps(tail, this.box(o)))) {
      Object.assign(v, was, { reverse: 0 });
      return true;
    }
    v.reverse -= step;
    v.v = v.a = 0;
    v.why = '倒車讓開';
    if (v.reverse <= 0) v.wait = -4;
    this.place(v, h);
    return true;
  }

  /** 低速時最後一道：這一步會擦到旁邊的車就不移動。速度快的時候煞不住是真的會撞上 */
  private squeeze(v: CityVehicle, was: { curve: Curve | null; edge: Edge; s: number; u: number; side: number; lane: number; slant: number }): void {
    if (v === this.pilot || v.v > 5 || v.v === 0 || was.curve !== v.curve || was.edge !== v.leg.edge) return;
    const old = this.box(v);
    const near = this.vehicles.filter((o) => o !== v && Math.abs(o.pose.x - old.x) + Math.abs(o.pose.z - old.z) < 18 && Math.abs(o.pose.y - v.pose.y) < 2.5);
    if (!near.length) return;
    // 容許的距離：卡久了只差幾公分就貼著過；已經貼到的只能離開，不能再靠近
    const room = near.map((o) => {
      const b = this.box(o);
      const now = TOUCH.find((m) => !overlaps(old, b, m)) ?? -1;
      // 在路口中間卡久了，機車側身擠過去
      if (v.mire > 12 && (v.scooter || o.scooter) && o.v < 0.3) return Math.min(now, SQUEEZE - 0.02);
      return v.wait > 5 ? Math.min(now, -0.06) : now;
    });
    const touch = () => {
      const p = this.locate(v);
      const b: Box = { ...old, x: p.x, z: p.z, yaw: p.yaw - v.slant };
      const hit = near.find((o, i) => overlaps(b, this.box(o), room[i]));
      if (hit) v.jam = hit;
      return !!hit;
    };
    if (!touch()) return;
    [v.side, v.lane, v.slant] = [was.side, was.lane, was.slant];
    if (!touch()) return;
    [v.s, v.u] = [was.s, was.u];
    v.v = v.a = 0;
  }

  private place(v: CityVehicle, h: number, teleport = false): void {
    const p = this.locate(v);
    if (!v.curve) {
      const s = Math.min(v.s + 0.5, v.leg.edge.length);
      const q = onLeg(this.city, v.leg, s, this.offset(v, s));
      v.rate = s - v.s > 0.2 ? clamp((s - v.s) / Math.max(0.05, Math.hypot(q.x - p.x, q.z - p.z)), 0.4, 2.2) : 1;
    }
    // 車頭朝向：換車道時斜一點；坡度、煞車點頭、機車過彎傾斜
    if (teleport) v.slant = 0;
    const yaw = p.yaw - v.slant;
    const spin = h > 0 && !teleport ? Math.atan2(Math.sin(yaw - v.pose.yaw), Math.cos(yaw - v.pose.yaw)) / h : 0;
    const lean = clamp((spin * v.v) / 9.81, -0.5, 0.5);
    const pose: Pose = { ...p, yaw };
    if (v.near) {
      euler.set(-Math.atan(v.grade) - clamp(v.a, -6, 3) * (v.scooter ? 0.004 : 0.006), yaw, v.scooter ? -lean * 0.9 : lean * 0.06);
      tilt.setFromEuler(euler);
      const was = v.pose.q;
      if (was && !teleport) tilt.slerp(turn.set(was.x, was.y, was.z, was.w), Math.exp(-h * 14));
      pose.q = { x: tilt.x, y: tilt.y, z: tilt.z, w: tilt.w };
    }
    v.pose = v.near ? v.crash.follow(pose, h, this.movers, teleport) : pose;
  }

  /** 被撞開的車：位置由物理決定，換算回路段上的里程，後車才會停下來；站得好好的就開回車道 */
  private tumble(v: CityVehicle, dt: number): void {
    const { player } = this;
    const p = (v.pose = v.crash.tumble(dt));
    const far = Math.hypot(p.x - player.x, p.z - player.z);
    v.curve = null;
    v.detour = null;
    const { edge: e, forward } = v.leg;
    const k = forward ? 1 : -1;
    const c = this.city.at(e, forward ? v.s : e.length - v.s);
    const [dx, dz] = [p.x - c.x, p.z - c.z];
    v.s = clamp(v.s + (dx * c.dx + dz * c.dz) * k, 0, e.length - 0.5);
    const side = (dz * c.dx - dx * c.dz) * k;
    v.off = Math.abs(side) < c.half + 0.6 && Math.abs(p.y - c.y) < 4 ? side : null;
    const w = v.crash.velocity;
    v.v = Math.max(0, (w.x * c.dx + w.z * c.dz) * k);
    if (Math.hypot(w.x, w.z) > 2) this.movers.push({ position: p, velocity: w });
    if (far > WRECK_FAR || (far > 40 && v.crash.since > 45) || v.crash.fallen(c.y) || !Number.isFinite(p.x)) return this.remove(v);
    const lane = this.locate(v);
    if (v.rider || !v.crash.recovers(p, lane)) return;
    v.crash.recover(p, lane);
    v.v = v.a = 0;
    v.off = null;
    v.stunned = 1.5;
    v.hazard = false;
    v.plan = [];
  }

  // ── 路線、生成與回收 ───────────────────────────

  /** 開進去就出不來（死巷、地圖邊緣）；往前看四段路 */
  private dead(leg: Leg, depth = 4): boolean {
    const k = key(leg) * 8 + depth;
    let out = this.ends.get(k);
    if (out === undefined) {
      this.ends.set(k, false);
      const list = exits(this.city, leg);
      out = !list.length || (depth > 1 && list.every((x) => this.dead(x.to, depth - 1)));
      this.ends.set(k, out);
    }
    return out;
  }

  /** 挑下一條路：大多直走、留在大路 */
  private choose(from: Leg, lane: number, v: Pick<CityVehicle, 'scooter' | 'kind'>, strict: boolean): ReturnType<typeof exits>[number] | null {
    const n = usable(from.edge);
    const heavy = v.kind === 'bus' || v.kind === 'truck';
    const list = exits(this.city, from).map((x) => {
      const e = x.to.edge;
      const [lo, hi] = lanesForTurn(from, x.kind, n);
      let w = (SHARE[e.cls] + 0.02) * (x.kind === 'straight' ? 3 : 1);
      if (strict && !v.scooter && (lane < lo || lane > hi)) w *= 0.001;
      if (this.dead(x.to)) w *= 1e-4;
      if (e.half < 2.1 || (heavy && slim(e))) w *= 0.01;
      return { x, w };
    });
    let r = this.r() * list.reduce((a, b) => a + b.w, 0);
    for (const o of list) if ((r -= o.w) <= 0) return o.x;
    return list[0]?.x ?? null;
  }

  /** 把接下來的路排到看得夠遠 */
  private extend(v: CityVehicle): void {
    const need = 45 + v.v * 4;
    let far = -v.s;
    for (const c of v.plan) far += c.a0 + c.length - c.b0;
    while (v.plan.length < 5) {
      const last = v.plan.at(-1);
      const from = last?.to ?? v.leg;
      if (v.plan.length && far + from.edge.length > need) break;
      const lane = last ? last.laneOut : v.laneTo;
      let pick = v === this.pilot ? this.follow(from, v) : this.choose(from, lane, v, from.edge.length - (last ? last.b0 : v.s) < 60);
      // 匝道只接國道主線：開上去，不要停在匝道尾端擋住後面的車
      pick ??= this.onward(from);
      if (!pick) break;
      const c = planCurve(this.city, from, pick, lane, v.scooter, v.id % 3);
      v.plan.push(c);
      far += c.a0 + c.length - c.b0;
    }
  }

  /** 換好車道：第一個路口的曲線由新的車道出發 */
  private replan(v: CityVehicle): void {
    const c = v.plan[0];
    if (!c || v.holds.includes(c)) return;
    v.plan = [planCurve(this.city, v.leg, { to: c.to, kind: c.after ? 'left' : c.kind, zone: c.zone }, v.laneTo, v.scooter, v.id % 3)];
  }

  /** 改走別的方向 */
  private reroute(v: CityVehicle): void {
    const c = v.plan[0];
    if (!c || v.holds.includes(c)) return;
    const pick = this.choose(v.leg, Math.round(v.lane), v, true);
    if (pick && pick.to.edge !== c.to.edge) v.plan = [planCurve(this.city, v.leg, pick, v.lane, v.scooter, v.id % 3)];
  }

  private spawn(hour: number): void {
    if (this.time - this.scanned < 0.8) return;
    const { player, city } = this;
    const first = this.scanned < 0;
    this.scanned = this.time;
    this.total = 0;
    this.local = [];
    for (const e of city.edges) {
      const k = ((e.s.length - 1) >> 1) * 3;
      const d = Math.hypot(e.p[k] - player.x, e.p[k + 1] - player.z);
      if (d > this.far || e.length < 30 || !SHARE[e.cls] || e.half < 2.1) continue;
      this.total += SHARE[e.cls] * e.length;
      this.local.push({ edge: e, weight: this.total });
    }
    // 每公里（加權後）的車數隨時段變化
    const want = Math.min(MOST * this.scale, (this.total / 1000) * (2 + density(hour) * 0.75) * clamp(this.scale * 1.6, 0.6, 1));
    for (let tries = 0; this.vehicles.length < want && tries < (first ? 260 : 12); tries++) {
      const r = this.r() * this.total;
      const edge = this.local.find((l) => l.weight >= r)?.edge;
      if (!edge) break;
      const leg = { edge, forward: edge.oneway || this.r() < 0.5 };
      const s = 6 + this.r() * (edge.length - 22);
      if (this.dead(leg)) continue;
      const p = onLeg(city, leg, s, 0);
      const d = Math.hypot(p.x - player.x, p.z - player.z);
      if (d > this.far || d < (first ? 28 : 90) || (!first && this.seen(p.x, p.y, p.z))) continue;
      const scooter = this.r() < (edge.cls <= 1 ? 0 : 0.55);
      if (this.vehicles.filter((v) => v.scooter === scooter).length > (scooter ? 80 : 70)) continue;
      this.add(leg, s, scooter);
    }
  }

  private add(leg: Leg, s: number, scooter: boolean): void {
    const { edge } = leg;
    const q = this.r();
    const main = edge.cls <= 4 && edge.half > 4.2;
    const group: VehicleKind = q < 0.7 || (q < 0.93 && scooter) ? 'car' : q < 0.93 ? 'suv' : main ? (q < 0.965 ? 'truck' : 'bus') : 'suv';
    const model: ModelId = scooter ? 'hatch' : pickModel(group, this.r());
    const look = MODELS[model];
    const [w, h, l] = scooter ? [0.6, 1.7, 1.8] : [look.width, look.height, look.length];
    const lane = scooter ? Math.floor(this.r() * 2) : Math.floor(this.r() * usable(edge));
    const spot = onLeg(this.city, leg, s, laneAt(this.city, leg, s, lane, scooter));
    const nerve = 0.9 + this.r() * 0.2;
    const paint = this.r();
    const room: Box = { x: spot.x, z: spot.z, yaw: spot.yaw, hl: l / 2 + 4, hw: w / 2 + 0.2 };
    if (this.vehicles.some((v) => Math.abs(v.pose.y - spot.y) < 4 && overlaps(room, this.box(v)))) return;
    // 不可以突然出現在別人車頭前
    if (this.vehicles.some((v) => !v.curve && v.leg.edge === edge && v.leg.forward === leg.forward && v.s < s && s - v.s < 12 + v.v * 3)) return;
    const crash = new Crash(this.world, { width: w, height: h, length: l, mass: scooter ? SCOOTER_MASS : MASS[look.kind], light: scooter });
    const near = Math.hypot(spot.x - this.player.x, spot.z - this.player.z) < FULL;
    const paints = scooter ? SCOOTER_PAINT : PAINT;
    const v: CityVehicle = {
      id: this.next++, scooter, kind: scooter ? 'scooter' : look.kind, model, length: l, width: w, color: new THREE.Color(scooter ? paints[Math.floor(paint * paints.length)] : paintOf(model, paint, paints)),
      leg, s, curve: null, u: 0, plan: [], holds: [], lane, laneTo: lane, side: 0, sideTo: 0, v: Math.min((edge.limit / 3.6) * 0.7, Math.sqrt(3 * Math.max(0, edge.length - s - 17))), a: 0, slant: 0, mire: 0, want: 0,
      rate: 1, nerve, wait: 0, blocked: 0, honked: 0, detour: null, braking: false, stunned: 0, hazard: false, off: null, signal: 0, signalTime: 0, think: 0, lanesAt: this.r(), paused: null, near, skip: 0,
      crash, rider: null, rides: scooter ? { bike: this.looks() < 0.27 ? 'escooter' : 'scooter', driver: someone(this.looks, true), friend: this.looks() < 0.14 ? someone(this.looks, true) : null } : null,
      pose: { ...spot }, grade: 0, path: new Float32Array(POINTS * STRIDE), points: 0, why: '', target: 0, ttc: 99, pinned: 0, blocker: null, jam: null, reverse: 0, granted: 0, yields: 0,
    };
    if (!near) crash.enable(false);
    this.handles.set(crash.handle, v);
    this.vehicles.push(v);
    this.stats.spawned++;
    this.place(v, 0, true);
  }

  private remove(v: CityVehicle): void {
    this.handles.delete(v.crash.handle);
    this.world.removeRigidBody(v.crash.body);
    if (v.rider) this.world.removeRigidBody(v.rider);
    this.vehicles.splice(this.vehicles.indexOf(v), 1);
    for (const o of this.vehicles) if (o.blocker === v) o.blocker = null;
    this.stats.removed++;
  }

  render(night: boolean, eye?: THREE.Vector3): void {
    this.fleet.draw(this.vehicles.filter((v) => !v.scooter), (v) => v.pose, this.time, night, eye);
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    const seat = new THREE.Matrix4();
    const blink = Math.floor(this.time * 2.6) % 2 === 0;
    this.crowd.begin(eye ?? ZERO);
    this.bikes.begin(eye ?? ZERO);
    let g = 0;
    const put = (v: CityVehicle, x: number, y: number, z: number, color: THREE.Color) => {
      if (g >= 180) return;
      at(m, v.pose);
      m.multiply(new THREE.Matrix4().makeTranslation(x, y, z));
      this.glow.setMatrixAt(g, m);
      this.glow.setColorAt(g++, color);
    };
    for (const v of this.vehicles) {
      if (!v.rides) continue;
      at(m, v.pose);
      this.bikes.add(v.rides.bike, m, v.color, { brake: v.braking, night, signal: blink ? v.signal : 0 });
      if (v.rider) at(m, poseOf(v.rider));
      this.crowd.add(v.rides.driver, m, v.rider ? 'fall' : 'ride');
      if (v.rides.friend) this.crowd.add(v.rides.friend, v.rider ? m.multiply(seat.makeTranslation(0.3, 0.1, -0.5)) : m, v.rider ? 'fall' : 'pillion');
      // 遠處的車燈放大才看得到
      if (eye && Math.hypot(v.pose.x - eye.x, v.pose.z - eye.z) < 45) continue;
      // 台灣的機車白天也開頭燈
      put(v, 0, 1, 0.54, c.set(0xfff0d0).multiplyScalar(night ? 4 : 1.4));
      put(v, 0, 0.7, -0.82, c.set(0xff2a1a).multiplyScalar(v.braking ? (night ? 3 : 1.5) : night ? 1 : 0.5));
    }
    this.crowd.end();
    this.bikes.end();
    this.glow.count = g;
    this.glow.visible = g > 0;
    this.glow.instanceMatrix.needsUpdate = this.glow.instanceColor!.needsUpdate = g > 0;
  }

  /** F6：附近的車打算怎麼走 */
  plans(x: number, z: number): Plan[] {
    return this.vehicles.filter((v) => !v.crash.free && v.points && Math.hypot(v.pose.x - x, v.pose.z - z) < 180).map((v) => ({
      id: v.id, kind: v.kind, x: v.pose.x, y: v.pose.y, z: v.pose.z, v: v.v, target: v.target, ttc: v.ttc, why: v.why,
      path: Array.from({ length: v.points }, (_, i) => [v.path[i * STRIDE], v.path[i * STRIDE + 1], v.path[i * STRIDE + 2]] as [number, number, number]),
    }));
  }

  dispose(): void {
    for (const v of [...this.vehicles]) this.remove(v);
    this.fleet.dispose();
    this.crowd.dispose();
    this.bikes.dispose();
    this.glow.geometry.dispose();
    this.glow.dispose();
    this.glowMat.dispose();
    this.root.removeFromParent();
  }

}
