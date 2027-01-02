import { passLight, passOn, type PassColor } from './passLight';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { clamp, rng, smoothstep } from '../core/math';
import type { RoadPath } from '../levels/RoadPath';
import { kmAt, type LevelDefinition } from '../levels/types';
import { Crash, MASS, WRECK_FAR, type Mover } from './Crash';
import type { Plan } from '../ui/TrafficDebug';
import { Fleet, type FleetLook, type Pose } from './Fleet';
import { approachSpeed, avoid, BRAKE_LIMIT, COMFORT, CORNER, cornerSpeed, idm, mobil, TTC } from './drive';
import { MODELS, paintOf, pickModel, type ModelId } from './models';

/**
 * 沿著一條路開的車流：國道（同方向好幾道、對向隔著分隔島）與山路（一來一往）。
 * 跟車用 IDM、換車道用 MOBIL（drive.ts），先打方向燈；大型車只走外側兩線；交流道附近有車下匝道、從匝道併入。
 * 玩家登記成一般的車：預測 5 秒內會不會相撞（TTC），鬆油門、煞車、緊急煞車；玩家停在路中就停下、按喇叭、等安全再繞過去。
 * 平常照路線開；被撞到的車交給物理引擎（Crash.ts），兩邊都會彈開，還能開的會慢慢回到車道。
 */

export { idm } from './drive';

export type VehicleKind = 'car' | 'suv' | 'truck' | 'semi' | 'bus';

interface KindSpec {
  length: number;
  width: number;
  height: number;
  /** 期望速度範圍（km/h） */
  speed: [number, number];
  accel: number;
  /** 出現比例 */
  share: number;
  /** 大型車：不走最內側車道 */
  heavy: boolean;
}

export const KINDS: Record<VehicleKind, KindSpec> = {
  car: { length: 4.6, width: 1.82, height: 1.45, speed: [100, 125], accel: 1.8, share: 0.55, heavy: false },
  suv: { length: 4.8, width: 1.92, height: 1.75, speed: [98, 120], accel: 1.6, share: 0.22, heavy: false },
  truck: { length: 8.5, width: 2.45, height: 3.3, speed: [82, 92], accel: 0.9, share: 0.1, heavy: true },
  semi: { length: 16.5, width: 2.5, height: 4.0, speed: [78, 90], accel: 0.6, share: 0.08, heavy: true },
  bus: { length: 12.2, width: 2.5, height: 3.6, speed: [92, 100], accel: 0.9, share: 0.05, heavy: true },
};
const KIND_LIST = Object.keys(KINDS) as VehicleKind[];

export interface Vehicle {
  id: number;
  kind: VehicleKind;
  /** 車款外型 */
  model: ModelId;
  /** 1：和玩家同方向（+s）；-1：對向 */
  dir: 1 | -1;
  /** 沿路里程（這一段的區域里程） */
  s: number;
  /** 速度（m/s，沿行進方向） */
  v: number;
  /** 期望速度（m/s） */
  v0: number;
  /** 車道編號（0 最內側）與換道中的橫向位置（車道編號的小數） */
  lane: number;
  pos: number;
  /** 換道目標；方向燈 -1 左、1 右、0 不打 */
  target: number;
  signal: -1 | 0 | 1;
  signalTime: number;
  /** 下匝道中：開到這個里程之後離開 */
  exiting: boolean;
  exitAt: number;
  /** 被撞後停下的秒數 */
  stunned: number;
  braking: boolean;
  color: THREE.Color;
  crash: Crash;
  /** 目前位置 */
  at: Pose;
  /** 撞開後滑出路面，後車不用等它 */
  aside: boolean;
  hazard: boolean;
  think: number;
  /** 靠邊讓、繞過障礙：在車道之外再往外側移幾公尺（負的往內側） */
  side: number;
  sideTo: number;
  /** 正在繞過停住的東西，開到這個里程 */
  detour: number | null;
  /** 被停住的玩家或事故擋住多久、上次按喇叭 */
  blocked: number;
  honked: number;
  a: number;
  near: boolean;
  /** F6：目前的決定、目標速度、碰撞時間 */
  why: string;
  aim: number;
  ttc: number;
}

/** 玩家在這條路上的位置。along 是沿 +s 方向的速度（逆向是負的）；drift 是往右橫移的速度 */
export interface RoadPlayer {
  s: number;
  offset: number;
  v: number;
  along?: number;
  drift?: number;
  length?: number;
  width?: number;
  /** 車頭和道路方向的夾角 */
  skew?: number;
  grip?: number;
  y?: number;
}
interface Me {
  s: number;
  off: number;
  /** 沿 +s 的速度、往右的速度 */
  vs: number;
  vo: number;
  /** 沿路與橫向各佔一半多少 */
  hl: number;
  hw: number;
  still: boolean;
}

/** 每公里每個方向的車數：早晚尖峰多、半夜少 */
export function density(hour: number): number {
  const peak = (h: number, w: number) => Math.exp(-(((hour - h) / w) ** 2));
  return 3 + 14 * peak(8, 1.6) + 12 * peak(18, 2) + 6 * peak(13, 3) - 2 * peak(3, 2.5);
}

/** 塞車路段（路線里程 km）：國1 湖口到新竹 */
const JAMS: Record<string, [number, number][]> = { n1s: [[78, 95]] };

/** 有物理剛體的範圍（公尺） */
const FULL = 150;
/** 畫質最高時最多幾台：國道、山路 */
const MOST = { highway: 110, mountain: 34 };
/** 山路的速限與車多車少 */
const HILL = { limit: 50, perKm: 0.42 };
const HONK = 3;
const PATIENCE = 6;

const PAINTS = [0xf2f2f0, 0xe8e8e6, 0x33363b, 0x8c9196, 0xb9bcc0, 0x2b3d5e, 0x7a1c1c, 0x2f4a3a, 0xd8c9a8, 0x5b6068];
const HEAVY_PAINTS = [0xf4f4f2, 0x2a6db5, 0x1f8a4c, 0xd84c2a, 0xe8c42a, 0x9aa0a4];

export class Traffic {
  get root(): THREE.Group {
    return this.fleet.root;
  }
  readonly vehicles: Vehicle[] = [];
  /** 這些碰撞體被玩家撞到時，Game 呼叫 hit() */
  readonly handles = new Map<number, Vehicle>();
  private readonly r = rng(9090);
  private movers: Mover[] = [];
  private dt = 0;
  private next = 1;
  private readonly filled = new Set<number>();
  private time = 0;
  private road: RoadPath;
  private def: LevelDefinition;
  private readonly lanes: number[];
  /** 按喇叭 */
  onHorn?: (at: Pose, scooter: boolean) => void;
  /** 統計：看得到的地方憑空出現或消失 */
  readonly stats = { popped: 0, spawned: 0 };
  private me: Me = { s: -1e9, off: 0, vs: 0, vo: 0, hl: 2.3, hw: 0.95, still: false };
  private grip = 1;
  private view: { x: number; z: number; fx: number; fz: number; cos: number } | null = null;
  private body: { x: number; z: number } = { x: 0, z: 0 };
  private readonly fleet: Fleet;

  constructor(
    road: RoadPath,
    def: LevelDefinition,
    private readonly world: RAPIER.World,
    /** 車數倍率（畫質） */
    public scale = 1,
    look?: FleetLook,
  ) {
    this.fleet = new Fleet(160, look);
    this.road = road;
    this.def = def;
    this.lanes = road.w.lanes ?? [1.75];
  }

  /** 換段（浮動原點）：同一條路線的下一段，里程差 ds（舊里程 + ds = 新里程） */
  rebase(road: RoadPath, def: LevelDefinition, ds: number): void {
    this.road = road;
    this.def = def;
    // 撞開的車留在舊的座標，直接收掉
    for (const v of [...this.vehicles]) if (v.crash.free) this.remove(v);
    for (const v of this.vehicles) {
      v.s += ds;
      v.exitAt += ds;
      this.place(v, true);
    }
  }

  /** 換到另一條路線：全部清掉重新生成 */
  reset(road: RoadPath, def: LevelDefinition): void {
    for (const v of [...this.vehicles]) this.remove(v);
    this.filled.clear();
    this.road = road;
    this.def = def;
  }

  /** 這台車被撞到了。回傳撞擊改變的速度（m/s） */
  hit(handle: number): number {
    const v = this.handles.get(handle);
    if (!v || v.crash.free) return 0;
    v.hazard = true;
    v.signal = 0;
    return v.crash.hit();
  }

  private get hill(): boolean {
    return !this.def.motorway;
  }

  private get most(): number {
    return Math.max(8, Math.round((this.hill ? MOST.mountain : MOST.highway) * Math.min(1, this.scale)));
  }

  private get gapLane(): number {
    const { lanes } = this;
    return lanes.length > 1 ? lanes[1] - lanes[0] : 3.75;
  }

  /** 車子中心離道路中心線幾公尺（右側為正） */
  private offsetOf(v: Pick<Vehicle, 'dir' | 'pos' | 'side' | 's'>): number {
    return v.dir * (this.lanes[0] + v.pos * this.gapLane + v.side + this.room(v.s));
  }

  /** 馬路中間有柱子的地方，往外讓幾公尺 */
  private room(s: number): number {
    const at = this.def.island;
    return at === undefined ? 0 : 0.5 * (1 - smoothstep(8, 34, Math.abs(s - at)));
  }

  /** 鏡頭的位置與水平視角 */
  look(camera: THREE.PerspectiveCamera): void {
    const e = camera.matrixWorld.elements;
    const l = Math.hypot(e[8], e[10]) || 1;
    const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
    this.view = { x: e[12], z: e[14], fx: -e[8] / l, fz: -e[10] / l, cos: Math.cos(Math.min(Math.PI, half + 0.2)) };
  }

  /** 玩家會不會看到這裡憑空多一台、少一台車 */
  private seen(p: { x: number; z: number }): boolean {
    const d = Math.hypot(p.x - this.body.x, p.z - this.body.z);
    if (d < 90) return true;
    if (d > (this.hill ? 420 : 700)) return false;
    const w = this.view;
    if (!w) return d < 300;
    const [dx, dz] = [p.x - w.x, p.z - w.z];
    return dx * w.fx + dz * w.fz > w.cos * Math.hypot(dx, dz);
  }

  /** 自動駕駛：玩家的車登記成一台「影子」，用同一套判斷跟車、過彎、換車道；實際怎麼開由 nav/pilot.ts 照著路徑做 */
  pilot: Vehicle | null = null;
  /** 自動駕駛要靠過去的車道（快要下交流道）；null 依車流自己決定 */
  wish: number | null = null;
  /** 自動駕駛的路徑 [x, y, z, yaw, 距離]… */
  readonly path = new Float32Array(46 * 5);
  /** 沒有車流：只給自動駕駛看路用 */
  vacant = false;

  /** 自動駕駛開始。回傳空字串表示可以 */
  board(p: RoadPlayer): '' | 'off' | 'wrong' {
    this.pilot = null;
    if (Math.abs(p.offset) > this.road.w.rail + 0.5) return 'off';
    // 山路兩個方向都能開，國道只有一個方向
    const w = Math.abs(Math.atan2(Math.sin(p.skew ?? 0), Math.cos(p.skew ?? 0)));
    const dir = this.hill && w > Math.PI - 1.2 ? -1 : 1;
    if (dir > 0 && w > 1.2) return 'wrong';
    const off = p.offset * dir;
    const pos = clamp((off - this.lanes[0]) / this.gapLane, 0, this.lanes.length - 1);
    const lane = this.lanes.length > 1 ? Math.round(pos) : 0;
    this.pilot = {
      id: 0, kind: 'car', model: 'sedan', dir, s: p.s, v: p.v, v0: 20, lane, pos: lane, target: lane, signal: 0, signalTime: 0, exiting: false, exitAt: 0, stunned: 0, braking: false, aside: false, hazard: false,
      at: { x: 0, y: 0, z: 0, yaw: 0 }, color: new THREE.Color(), crash: { free: false } as Crash, think: 1, side: off - this.lanes[0] - lane * this.gapLane, sideTo: 0, detour: null, blocked: 0, honked: Infinity, a: 0, near: true, why: '', aim: 20, ttc: 99,
    };
    return '';
  }

  sizeOf(v: Vehicle): [number, number] {
    return [MODELS[v.model].length, MODELS[v.model].width];
  }

  /** 影子跟著真正的車走，再判斷接下來怎麼開 */
  private guide(v: Vehicle, p: RoadPlayer, dt: number): void {
    const { me, person } = this;
    const { dir } = v;
    const length = this.road.length;
    v.s = p.s;
    v.v = Math.max(0, p.along === undefined ? p.v : p.along * dir);
    // 判斷時不可以把玩家自己當成障礙
    this.me = { s: -1e9, off: 0, vs: 0, vo: 0, hl: 1, hw: 1, still: false };
    this.person = null;
    const list = this.vehicles.filter((o) => o.dir === dir && !o.aside);
    list.push(v);
    list.sort((a, b) => dir * (a.s - b.s));
    const was = v.v;
    this.drive(v, list, list.indexOf(v), dt);
    this.me = me;
    this.person = person;
    // 路的盡頭：停下來
    const rest = (dir > 0 ? length - v.s : v.s) - 24;
    if (!this.road.closed && !this.def.motorway && rest < (was * was) / 4 + 5) {
      const need = -(was * was) / (2 * Math.max(0.5, rest));
      if (need < v.a && need < -1.5) [v.a, v.why] = [Math.max(need, -6), '路的盡頭'];
      if (rest < 1) [v.a, v.why] = [-4, '路的盡頭'];
    }
    v.s = p.s;
    const step = clamp(was * 0.08, 0.8, 3);
    const way = v.target - v.pos;
    for (let i = 0; i < 46; i++) {
      const d = i * step;
      const t = d / Math.max(2, was);
      const pos = way && v.signalTime > 1.5 ? v.pos + Math.sign(way) * Math.min(Math.abs(way), t / 3) : v.pos;
      const shift = Math.min(1.4, Math.max(1, was) * 0.45) * t;
      const s = this.road.closed ? (v.s + dir * d + length) % length : v.s + dir * d;
      const q = this.pose({ s, dir, pos, target: pos, signalTime: 0, side: v.side + clamp(v.sideTo - v.side, -shift, shift) });
      this.path.set([q.x, q.y, q.z, q.yaw, d], i * 5);
    }
  }

  /** 下車走動的人站在路上：車子要停 */
  walker(q: { s: number; off: number; vs: number; vo: number } | null): void {
    this.person = q && { ...q, hl: 0.35, hw: 0.45, still: Math.abs(q.vs) < 0.3 };
  }
  private person: Traffic['me'] | null = null;

  /** player：玩家的里程、橫向位置與速度 */
  step(dt: number, hour: number, player: RoadPlayer, car: Mover | null = null): void {
    this.time += dt;
    this.gateOn = !!this.def.gates && !this.vacant && passOn(density(hour) * Math.min(1, this.scale), this.gateOn);
    this.dt = dt;
    this.grip = clamp(player.grip ?? 1, 0.25, 1);
    const [hl, hw, w] = [(player.length ?? 4.6) / 2, (player.width ?? 1.9) / 2, player.skew ?? 0];
    const [sin, cos] = [Math.abs(Math.sin(w)), Math.abs(Math.cos(w))];
    const vs = player.along ?? player.v * (this.hill || player.offset > 0 ? 1 : -1);
    this.me = { s: player.s, off: player.offset, vs, vo: player.drift ?? 0, hl: hl * cos + hw * sin, hw: hw * cos + hl * sin, still: Math.abs(player.v) < 0.5 };
    const at = this.road.at(Math.round(clamp(player.s / this.road.length, 0, 1) * this.road.segments));
    this.body = { x: at.x + at.rx * player.offset, z: at.z + at.rz * player.offset };
    this.movers = car ? [car] : [];
    for (const v of [...this.vehicles]) if (v.crash.free) this.tumble(v, car);
    if (!this.vacant) this.spawn(hour, player);
    for (const dir of [1, -1] as const) {
      const list = this.vehicles.filter((v) => v.dir === dir && !v.aside).sort((a, b) => dir * (a.s - b.s));
      for (let k = 0; k < list.length; k++) if (!list[k].crash.free) this.drive(list[k], list, k, dt);
    }
    // 太遠的回收；下了匝道的車要玩家看不到才收
    for (const v of [...this.vehicles]) {
      const gone = v.exiting && v.s > v.exitAt && !this.seen(v.at);
      const off = v.s < 20 || v.s > this.road.length - 20;
      if (gone || !Number.isFinite(v.s) || !Number.isFinite(v.v) || Math.abs(v.s - player.s) > this.reach + 400 || off) {
        if (off && this.seen(v.at)) this.stats.popped++;
        this.remove(v);
      }
    }
    for (const v of this.vehicles) if (!v.crash.free) this.place(v);
    if (this.pilot) this.guide(this.pilot, player, dt);
  }

  /** 前後多遠之內有車：車少的畫質範圍小一點，才不會空蕩蕩 */
  private get reach(): number {
    return this.hill ? 900 : 900 + 900 * Math.min(1, this.scale);
  }

  /** 一台車的判斷與移動；list 依行進方向排好 */
  private drive(me: Vehicle, list: Vehicle[], k: number, dt: number): void {
    const spec = KINDS[me.kind];
    const { dir } = me;
    const limit = BRAKE_LIMIT[me.kind] * this.grip;
    const len = MODELS[me.model].length;
    me.why = '巡航';
    // 前車（含換道中佔到的車道）
    let gap = 400;
    let vo = me.v;
    let space = 2.5;
    let fixed: { s: number; off: number; hl: number; hw: number } | null = null;
    for (let j = k + 1; j < list.length && j < k + 14; j++) {
      const o = list[j];
      if (Math.abs(o.pos - me.pos) >= 0.8 && Math.abs(o.pos - me.target) >= 0.8 && !(o.target !== o.pos && Math.abs(o.target - me.pos) < 0.8)) continue;
      if (me.detour !== null && o.crash.free) continue;
      gap = dir * (o.s - me.s) - (MODELS[o.model].length + len) / 2;
      vo = o.v;
      me.why = '跟車';
      if (o.crash.free && o.v < 0.5) {
        me.why = '等事故';
        space = 6;
        fixed = { s: o.s, off: this.offsetOf(o), hl: MODELS[o.model].length / 2, hw: 1.4 };
      }
      break;
    }
    // 對向借道過來繞過障礙的車
    if (this.hill) for (const o of this.vehicles) {
      // 只有真的壓到我這一邊的才要等
      if (o.dir === dir || o.detour === null || o.crash.free || this.lanes[0] + Math.min(o.side, o.sideTo) - MODELS[o.model].width / 2 > 0.1) continue;
      const g = dir * (o.s - me.s) - (MODELS[o.model].length + len) / 2;
      if (g > 0 && g - 6 < gap) [gap, vo, space, me.why] = [Math.max(0.1, g - 6), 0, 3, '讓對向'];
    }
    // 玩家也是一般的車
    const off = this.offsetOf(me);
    const half = MODELS[me.model].width / 2;
    for (const p of this.person ? [this.me, this.person] : [this.me]) {
    const ahead = dir * (p.s - me.s) - len / 2 - p.hl;
    const aside = Math.abs(p.off - off) - half - p.hw;
    const target = dir * (this.lanes[0] + me.target * this.gapLane + me.sideTo + this.room(me.s));
    if (ahead > -(len / 2 + p.hl) && ahead < gap && Math.min(aside, Math.abs(p.off - target) - half - p.hw) < 0.3) {
      gap = Math.max(0.1, ahead);
      vo = Math.max(0, p.vs * dir);
      // 停遠一點，等一下才有空間繞過去
      space = me.detour !== null ? 0.8 : p.still ? 7 : 2.5;
      me.why = p.still ? '等玩家' : '跟著玩家';
      fixed = p.still ? p : null;
    }
    }
    // 目標速度：個人習慣、塞車、彎道
    let v0 = me === this.pilot ? me.v0 : me.v0 * this.jam(me.s);
    if (me.exiting) v0 = Math.min(v0, 60 / 3.6);
    if (me.detour !== null) v0 = Math.min(v0, 4);
    const bend = this.bend(me);
    if (bend < v0) {
      v0 = bend;
      if (me.why === '巡航') me.why = '過彎減速';
    }
    let a = me.stunned > 0 ? -limit : idm(me.v, v0, gap, me.v - vo, spec.accel, COMFORT, space);
    if (me.v > v0) a = Math.min(a, -clamp((me.v - v0) * 1.3, 0.15, 3.5));
    a = Math.min(a, this.passStop(me, v0, len));
    const close = me.v - vo;
    if (close > 0 && gap < 300) {
      const need = (close * close) / (2 * Math.max(0.3, gap - space * 0.7));
      if (need > 2.5) a = Math.min(a, -need);
    }
    a = Math.min(a, this.foresee(me, off, half, len, limit));
    if (this.person) {
      const { ttc } = me;
      a = Math.min(a, this.foresee(me, off, half, len, limit, this.person));
      me.ttc = Math.min(ttc, me.ttc);
    }
    // 任何異常（重疊、外部改值）都不能讓 NaN 傳給後車
    a = Number.isFinite(a) ? clamp(a, -limit, spec.accel) : -limit;
    me.aim = v0;
    me.stunned = Math.max(0, me.stunned - dt);
    me.a = a < me.a ? Math.max(a, me.a - 40 * dt) : Math.min(a, me.a + 8 * dt);
    me.braking = me.a < -0.8 || me.v < 0.1;
    me.v = Math.max(0, me.v + me.a * dt);
    me.s += dir * me.v * dt;
    // 靠邊、繞過去：車子要往前走才能橫移
    const shift = Math.min(1.4, me.v * (me.detour !== null ? 0.65 : 0.45)) * dt;
    me.side += clamp(me.sideTo - me.side, -shift, shift);
    this.evade(me, list, fixed, gap, half, dt);
    if (me.detour === null) this.lanes_(me, list, { gap, vo, v0 }, dt);
  }

  /** 隘口的管制紅綠燈現在有沒有在用 */
  gateOn = false;
  /** 隘口的燈：沒啟用時是 off */
  gateLight(dir: 1 | -1): PassColor {
    const g = this.def.gates;
    return g && this.gateOn ? passLight(this.time, dir, g[1] - g[0]) : 'off';
  }

  /** 紅燈（黃燈而且煞得住）要停在停止線前 */
  private passStop(me: Vehicle, v0: number, len: number): number {
    const g = this.def.gates;
    if (!g || !this.gateOn || me.stunned > 0) return Infinity;
    const gap = me.dir * ((me.dir > 0 ? g[0] : g[1]) - me.s) - len / 2;
    if (gap < -0.5 || gap > 160) return Infinity;
    const light = this.gateLight(me.dir);
    if (light === 'green') return Infinity;
    const need = (me.v * me.v) / (2 * Math.max(0.5, gap - 1));
    if (light === 'yellow' ? need > 2.5 : need > BRAKE_LIMIT[me.kind] * this.grip) return Infinity;
    me.why = '隘口紅燈';
    // 停好了就不再慢慢往前蹭：上坡時自動駕駛會以為前面卡住
    if (me.v < 0.5 && gap < 4) return -2;
    return Math.min(idm(me.v, v0, Math.max(0.1, gap), me.v, KINDS[me.kind].accel, COMFORT, 1.2), need > 2.5 ? -need : Infinity);
  }

  /** 前方彎道（依半徑）現在最多可以開多快 */
  private bend(me: Vehicle): number {
    const { road } = this;
    const per = road.length / road.segments;
    const i = Math.round(me.s / per);
    const far = clamp((me.v * me.v) / 4 + 10, 12, 260);
    const corner = CORNER[me.kind] * Math.min(1, this.grip * 1.15) * (this.hill ? 1 : 1.25);
    let top = Infinity;
    for (let d = 0; d < far; d += this.hill ? 4 : 12) {
      const k = Math.abs(road.at(clamp(i + Math.round((me.dir * d) / per), 0, road.segments)).k);
      if (k > 0.002) top = Math.min(top, approachSpeed(Math.max(3, cornerSpeed(1 / k, corner)), d));
    }
    return top;
  }

  /** 照現在的樣子開下去，5 秒內會不會撞到玩家 */
  private foresee(me: Vehicle, off: number, half: number, len: number, limit: number, p = this.me): number {
    me.ttc = 99;
    if (me.v < 0.3 || Math.abs(p.s - me.s) > 260) return Infinity;
    const { dir } = me;
    // 從後面追上來的：煞車只會更糟
    if (dir * (p.s - me.s) < 0 && p.vs * dir > 0) return Infinity;
    const to = dir * (this.lanes[0] + me.target * this.gapLane + me.sideTo + this.room(me.s));
    for (let t = 0; t <= 5; t += 0.2) {
      const s = me.s + dir * me.v * t;
      const q = p.s + p.vs * t;
      if (Math.abs(q - s) > len / 2 + p.hl + 0.3) {
        if (dir * (q - s) < 0) return Infinity;
        continue;
      }
      // 玩家的橫移只往前推 1.2 秒，不然晃一下方向盤就會被當成要切過來
      const x = p.off + p.vo * Math.min(t, 1.2);
      const mine = off + clamp(to - off, -t, t);
      if (Math.abs(x - mine) > half + p.hw + 0.15) continue;
      me.ttc = t;
      if (t < TTC.ease) me.why = t < TTC.panic ? '緊急煞車' : t < TTC.brake ? '預測碰撞，煞車' : '預測碰撞，鬆油門';
      return avoid(t, me.v, me.v * t, limit);
    }
    return Infinity;
  }

  /** 靠右讓、按喇叭、等安全再繞過停住的東西 */
  private evade(me: Vehicle, list: Vehicle[], fixed: { s: number; off: number; hl: number; hw: number } | null, gap: number, half: number, dt: number): void {
    const { dir } = me;
    if (me.detour !== null) {
      if (dir * (me.s - me.detour) > 0) {
        me.detour = null;
        me.sideTo = 0;
        me.signal = 0;
      }
      return;
    }
    me.blocked = fixed && me.v < 0.6 && gap < 12 ? me.blocked + dt : Math.max(0, me.blocked - dt * 2);
    if (me.blocked > HONK && this.time - me.honked > 5 + (me.id % 5) * 1.7) {
      me.honked = this.time;
      this.onHorn?.(me.at, false);
    }
    const edge = this.road.w.rail - half - 0.2;
    const lane = this.lanes[0] + me.pos * this.gapLane;
    // 對向的玩家壓到我這邊：旁邊還有空間就靠右
    const p = this.me;
    const facing = this.hill && dir * p.vs < -0.5 && dir * (p.s - me.s) > 0 && Math.abs(p.s - me.s) < 90;
    if (me.sideTo >= 0) me.sideTo = facing && me.ttc < TTC.ease ? clamp(edge - lane, 0, 0.8) : 0;
    if (!fixed || me.blocked < PATIENCE || me.target !== me.pos) return;
    const len = MODELS[me.model].length;
    const until = fixed.s + dir * (fixed.hl + len / 2 + 2);
    const need = fixed.hw + half + 0.5;
    const mid = fixed.off * dir;
    const now = lane + me.side;
    const lowest = this.hill ? -edge : this.lanes[0] - 0.6;
    for (const x of [mid - need, mid + need].filter((q) => q >= lowest && q <= edge).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))) {
      const pass = Math.abs(until - me.s) + 6;
      const time = pass / 3.5 + 1.5;
      // 旁邊或後面上來的車、對向來車
      // （就在我後面排隊的不算，它會跟著我）
      if (list.some((o) => o !== me && !(dir * (o.s - me.s) < 0 && Math.abs(o.pos - me.pos) < 0.4 && o.detour === null) && Math.abs(this.lanes[0] + o.pos * this.gapLane + o.side - x) < half + 1.5 && dir * (o.s - me.s) < pass && dir * (o.s - me.s) > -8 - o.v * 4 && (o.v > 1 || dir * (o.s - me.s) > -len))) continue;
      const borrow = this.hill && x - half < 0.1;
      if (borrow && this.vehicles.some((o) => o.dir !== dir && dir * (o.s - me.s) > -10 && dir * (o.s - me.s) < pass + Math.max(4, o.v) * time + 15)) {
        me.why = '等對向';
        continue;
      }
      me.sideTo = x - lane;
      me.detour = until;
      me.signal = me.sideTo < me.side ? -1 : 1;
      me.blocked = 0;
      me.why = '繞過去';
      return;
    }
  }

  /** 換道（MOBIL）：划算而且後車不用急煞才換；大型車不走最內側；沒事靠右；下匝道 */
  private lanes_(me: Vehicle, list: Vehicle[], now: { gap: number; vo: number; v0: number }, dt: number): void {
    const n = this.lanes.length;
    const spec = KINDS[me.kind];
    // 換道中：方向燈先打 1.5 秒，再用 3 秒移過去
    if (me.target !== me.pos) {
      me.signalTime += dt;
      if (me.signalTime > 1.5 && me.v > 1) {
        const step = Math.sign(me.target - me.pos) * dt / 3;
        me.pos = Math.abs(me.target - me.pos) <= Math.abs(step) ? me.target : me.pos + step;
        if (me.pos === me.target) {
          me.lane = Math.round(me.target);
          me.signal = 0;
        }
      }
      return;
    }
    me.think -= dt;
    const danger = me.ttc < TTC.ease;
    if ((me.think > 0 && !danger) || n < 2) return;
    me.think = 0.8 + this.r() * 1.2;
    const minLane = spec.heavy ? Math.min(1, n - 1) : 0;
    // 交流道：外側車道的車有一部分下匝道
    const exit = (this.def.motorway?.exits ?? []).find((e) => me.dir === 1 && e.s - me.s > 0 && e.s - me.s < 350);
    if (exit && me !== this.pilot && !me.exiting && me.lane === n - 1 && this.r() < 0.12) {
      me.exiting = true;
      me.exitAt = exit.s + 200;
      me.target = n - 0.25; // 往路肩方向（匝道）
      me.signal = 1;
      me.signalTime = 0;
      return;
    }
    if (me.exiting) return;
    const len = MODELS[me.model].length;
    const on = (o: Vehicle, lane: number) => Math.abs(o.pos - lane) < 0.8 || Math.abs(o.target - lane) < 0.8;
    const space = (a: Vehicle, b: Vehicle) => me.dir * (b.s - a.s) - (MODELS[a.model].length + MODELS[b.model].length) / 2;
    const pull = (o: Vehicle, lead: Vehicle | null) => idm(o.v, o.v0 * this.jam(o.s), lead ? space(o, lead) : 400, lead ? o.v - lead.v : 0, KINDS[o.kind].accel, COMFORT);
    const beside = (lane: number) => {
      let [front, back]: (Vehicle | null)[] = [null, null];
      for (const o of list) if (o !== me && on(o, lane)) {
        if (me.dir * (o.s - me.s) > 0) front ??= o;
        else back = o;
      }
      return { front, back };
    };
    const old = beside(me.lane);
    const p = this.me;
    for (const to of [me.lane - 1, me.lane + 1]) {
      if (to < minLane || to > n - 1) continue;
      const fresh = beside(to);
      const room = fresh.front ? space(me, fresh.front) : 400;
      const shut = fresh.front ? Math.max(0, me.v - fresh.front.v) : 0;
      if (room < 4 + me.v * 0.4 + (shut * shut) / 5 || (fresh.back && space(fresh.back, me) < 4 + Math.max(0, fresh.back.v - me.v) * 3)) continue;
      // 玩家也是那一道的車
      const gap = me.dir * (p.s - me.s);
      const reach = len / 2 + p.hl;
      if (Math.abs(p.off * me.dir - this.lanes[0] - to * this.gapLane) < 2.4 && gap > -reach - 6 - Math.max(0, p.vs * me.dir - me.v) * 4 && gap < reach + 6 + Math.max(0, me.v - p.vs * me.dir) * 4) continue;
      const change = {
        now: idm(me.v, now.v0, now.gap, me.v - now.vo, spec.accel, COMFORT),
        then: idm(me.v, now.v0, room, fresh.front ? me.v - fresh.front.v : 0, spec.accel, COMFORT),
        followerNow: fresh.back ? pull(fresh.back, fresh.front) : 0,
        followerThen: fresh.back ? pull(fresh.back, me) : 0,
        oldNow: old.back ? pull(old.back, me) : 0,
        oldThen: old.back ? pull(old.back, old.front) : 0,
      };
      // 台灣的國道內側是超車道：沒有比較慢就靠右
      const wish = me === this.pilot ? this.wish : null;
      if (wish !== null && Math.abs(wish - to) > Math.abs(wish - me.lane)) continue;
      if (!mobil(change, danger ? 6 : wish !== null && wish !== me.lane ? 4 : to > me.lane ? 0.32 : -0.1)) continue;
      me.target = to;
      me.signal = to > me.lane ? 1 : -1;
      me.signalTime = danger ? 1.5 : 0;
      return;
    }
  }

  /** 依時段維持玩家前後的車數；新車只出現在看不到的地方或匝道口 */
  private spawn(hour: number, player: { s: number }): void {
    const { hill, reach } = this;
    const per = density(hour) * Math.min(1, Math.max(hill ? 0.5 : 0, this.scale * (1800 / reach))) * (hill ? HILL.perKm : 1);
    for (const dir of [1, -1] as const) {
      const jamK = this.jam(player.s) < 1 ? 2.2 : 1;
      const want = Math.min(this.most / 2, Math.round(per * (reach / 500) * jamK * (dir === 1 ? 1 : 0.9)));
      let have = this.vehicles.filter((v) => v.dir === dir).length;
      // 剛開始（或換路線後）整個範圍一次補滿
      const fill = have === 0 && !this.filled.has(dir);
      if (fill) this.filled.add(dir);
      for (let tries = 0; have < want && tries < (fill ? 200 : 6); tries++) {
        const r = this.r();
        const far = (r < 0.5 ? 1 : -1) * (fill ? 60 + this.r() * (reach - 60) : reach * (hill ? 0.35 : 0.5) + this.r() * reach * (hill ? 0.65 : 0.5));
        let s = player.s + far;
        let lane = Math.floor(this.r() * this.lanes.length);
        let merging = false;
        const on = dir === 1 ? (this.def.motorway?.exits ?? []).find((e) => Math.abs(e.s + 250 - player.s) < 900 && Math.abs(e.s + 250 - player.s) > 250) : undefined;
        if (on && this.r() < 0.25) {
          s = on.s + 250;
          lane = this.lanes.length - 1;
          merging = true;
        }
        if (s < 60 || s > this.road.length - 60) continue;
        const kind = hill ? (['car', 'suv', 'car', 'suv', 'car', 'truck', 'car', 'suv', 'bus', 'car'] as const)[Math.floor(this.r() * 10)] : pick(this.r());
        if (KINDS[kind].heavy) lane = Math.max(lane, Math.min(1, this.lanes.length - 1));
        if (this.vehicles.some((v) => v.dir === dir && Math.abs(v.s - s) < 30 + Math.max(0, dir * (s - v.s) > 0 ? v.v * 2 : 0) && Math.abs(v.pos - lane) < 0.8)) continue;
        if (!fill && this.seen(this.pose({ s, dir, pos: lane, target: lane, signalTime: 0, side: 0 }))) continue;
        this.add(kind, dir, s, lane, merging);
        have++;
      }
    }
  }

  private add(kind: VehicleKind, dir: 1 | -1, s: number, lane: number, merging: boolean): void {
    const spec = KINDS[kind];
    // 國道依車種；山路依速限，每個人差 10%
    const u = this.r();
    const v0 = (this.hill ? HILL.limit * (spec.heavy ? 0.8 : 1) * (0.9 + u * 0.2) : spec.speed[0] + u * (spec.speed[1] - spec.speed[0])) / 3.6;
    const paints = spec.heavy ? HEAVY_PAINTS : PAINTS;
    const model = pickModel(kind, this.r());
    const look = MODELS[model];
    const v: Vehicle = {
      id: this.next++, kind, model, dir, s, v: v0 * this.jam(s) * (merging ? 0.7 : 1), v0, lane, pos: merging ? lane + 0.75 : lane, target: lane,
      signal: merging ? -1 : 0, signalTime: merging ? 1.5 : 0, exiting: false, exitAt: 0, stunned: 0, braking: false, aside: false, hazard: false, at: { x: 0, y: 0, z: 0, yaw: 0 },
      color: new THREE.Color(paintOf(model, this.r(), paints)), crash: new Crash(this.world, { width: look.width, height: look.height, length: look.length, mass: MASS[look.kind] }), think: this.r() * 2,
      side: 0, sideTo: 0, detour: null, blocked: 0, honked: -9, a: 0, near: true, why: '', aim: v0, ttc: 99,
    };
    this.handles.set(v.crash.handle, v);
    v.v = Math.min(v.v, this.bend(v));
    this.vehicles.push(v);
    this.stats.spawned++;
    this.place(v, true);
  }

  private remove(v: Vehicle): void {
    this.handles.delete(v.crash.handle);
    this.world.removeRigidBody(v.crash.body);
    this.vehicles.splice(this.vehicles.indexOf(v), 1);
  }

  /** 塞車路段的速度比例 */
  private jam(s: number): number {
    const m = this.def.motorway;
    if (!m) return 1;
    const km = kmAt(this.def, s);
    return (JAMS[m.leg.route] ?? []).some(([a, b]) => km >= a && km <= b) ? 0.35 : 1;
  }

  /** 世界座標與朝向 */
  private pose(v: Pick<Vehicle, 's' | 'dir' | 'pos' | 'target' | 'signalTime' | 'side'>): Pose {
    const road = this.road;
    const per = road.length / road.segments;
    const f = clamp(v.s / per, 0, road.segments - 1.001);
    const i = Math.floor(f);
    const t = f - i;
    const offset = this.offsetOf(v);
    const a = road.point(i, offset);
    const b = road.point(i + 1, offset);
    const [p, q] = [road.at(i), road.at(i + 1)];
    const lateral = (v.target - v.pos) !== 0 && v.signalTime > 1.5 ? Math.sign(v.target - v.pos) * v.dir * 0.06 : 0;
    return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, z: a[2] + (b[2] - a[2]) * t, yaw: Math.atan2(p.fx + (q.fx - p.fx) * t, p.fz + (q.fz - p.fz) * t) + (v.dir < 0 ? Math.PI : 0) - lateral };
  }

  private place(v: Vehicle, teleport = false): void {
    const p = this.pose(v);
    const near = Math.hypot(p.x - this.body.x, p.z - this.body.z) < FULL + (v.near ? 15 : 0);
    if (near !== v.near) {
      v.near = near;
      v.crash.enable(near);
    }
    v.at = near ? v.crash.follow(p, this.dt, this.movers, teleport) : p;
  }

  /** 被撞開的車：位置由物理決定，換算回里程與車道，後車才會停下來 */
  private tumble(v: Vehicle, car: Mover | null): void {
    const p = (v.at = v.crash.tumble(this.dt));
    const { road, lanes } = this;
    const q = road.at(Math.round(clamp(v.s / road.length, 0, 1) * road.segments));
    const [dx, dz] = [p.x - q.x, p.z - q.z];
    v.s = clamp(q.s + dx * q.fx + dz * q.fz, 21, road.length - 21);
    const offset = dx * q.rx + dz * q.rz;
    v.side = v.sideTo = 0;
    v.detour = null;
    v.pos = v.target = (offset * v.dir - lanes[0]) / this.gapLane;
    v.lane = clamp(Math.round(v.pos), 0, lanes.length - 1);
    v.aside = Math.abs(offset) > road.w.edge || Math.abs(p.y - q.y) > 4;
    const w = v.crash.velocity;
    v.v = Math.max(0, (w.x * q.fx + w.z * q.fz) * v.dir);
    if (Math.hypot(w.x, w.z) > 2) this.movers.push({ position: p, velocity: w });
    const far = car ? Math.hypot(p.x - car.position.x, p.z - car.position.z) : 0;
    // 國道的碰撞體範圍比較大，後面的車要看得到前方的事故
    if (far > WRECK_FAR * 3 || (far > 120 && v.crash.since > 45) || v.crash.fallen(q.y) || !Number.isFinite(p.x)) return this.remove(v);
    if (v.aside) return;
    const lane = { ...v, pos: v.lane, target: v.lane };
    const home = this.pose(lane);
    if (!v.crash.recovers(p, home)) return;
    v.crash.recover(p, home);
    v.pos = v.target = v.lane;
    v.v = 0;
    v.exiting = v.hazard = false;
    v.stunned = 1.5;
  }

  /** F6：附近的車打算怎麼走 */
  plans(x: number, z: number): Plan[] {
    return this.vehicles.filter((v) => !v.crash.free && Math.hypot(v.at.x - x, v.at.z - z) < 300).map((v) => {
      const path: [number, number, number][] = [];
      const ghost = { ...v };
      for (let t = 0; t <= 4; t += 0.25) {
        ghost.s = clamp(v.s + v.dir * Math.max(v.v, 0.5) * t, 1, this.road.length - 1);
        ghost.pos = v.pos + clamp(v.target - v.pos, -t / 3, t / 3);
        ghost.side = v.side + clamp(v.sideTo - v.side, -t, t);
        const p = this.pose(ghost);
        path.push([p.x, p.y, p.z]);
      }
      return { id: v.id, kind: v.kind, x: v.at.x, y: v.at.y, z: v.at.z, path, v: v.v, target: v.aim, ttc: v.ttc, why: v.why };
    });
  }

  render(night: boolean, eye?: THREE.Vector3): void {
    this.fleet.draw(this.vehicles, (v) => v.at, this.time, night, eye);
  }

  dispose(): void {
    for (const v of [...this.vehicles]) this.remove(v);
    this.fleet.dispose();
  }
}

function pick(r: number): VehicleKind {
  let acc = 0;
  for (const k of KIND_LIST) {
    acc += KINDS[k].share;
    if (r < acc) return k;
  }
  return 'car';
}
