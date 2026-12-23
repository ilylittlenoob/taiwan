import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { clamp, rng } from '../core/math';
import { BARRIER_GROUP, CAR_GROUP, groups } from '../levels/RoadCollision';
import type { RoadPath } from '../levels/RoadPath';
import { kmAt, type LevelDefinition } from '../levels/types';
import { Fleet } from './Fleet';
import { MODELS, pickModel, type ModelId } from './models';

/**
 * 國道車流：小客車、休旅車、貨車、聯結車、客運。跟車用 IDM（智慧駕駛模型），
 * 換車道先打方向燈；大型車只走外側兩線；交流道附近有車下匝道、從匝道併入。
 * 車子沒有物理，只是運動學的碰撞體，玩家撞上會讓那台車停下來。
 */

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
  body: RAPIER.RigidBody | null;
  think: number;
}

/** IDM 加速度：v 本身速度、v0 期望速度、gap 到前車的淨距離、dv 和前車的速度差（正為接近中） */
export function idm(v: number, v0: number, gap: number, dv: number, a: number, b = 2.5, s0 = 2.5, T = 1.4): number {
  const star = s0 + Math.max(0, v * T + (v * dv) / (2 * Math.sqrt(a * b)));
  return a * (1 - (v / Math.max(v0, 0.1)) ** 4 - (star / Math.max(gap, 0.1)) ** 2);
}

/** 每公里每個方向的車數：早晚尖峰多、半夜少 */
export function density(hour: number): number {
  const peak = (h: number, w: number) => Math.exp(-(((hour - h) / w) ** 2));
  return 3 + 14 * peak(8, 1.6) + 12 * peak(18, 2) + 6 * peak(13, 3) - 2 * peak(3, 2.5);
}

/** 塞車路段（路線里程 km）：國1 湖口到新竹 */
const JAMS: Record<string, [number, number][]> = { n1s: [[78, 95]] };

const PAINTS = [0xf2f2f0, 0xe8e8e6, 0x1c1d20, 0x8c9196, 0xb9bcc0, 0x2b3d5e, 0x7a1c1c, 0x2f4a3a, 0xd8c9a8, 0x5b6068];
const HEAVY_PAINTS = [0xf4f4f2, 0x2a6db5, 0x1f8a4c, 0xd84c2a, 0xe8c42a, 0x9aa0a4];

export class Traffic {
  get root(): THREE.Group {
    return this.fleet.root;
  }
  readonly vehicles: Vehicle[] = [];
  /** 這些碰撞體被玩家撞到時，Game 呼叫 hit() */
  readonly handles = new Map<number, Vehicle>();
  private readonly r = rng(9090);
  private next = 1;
  private time = 0;
  private road: RoadPath;
  private def: LevelDefinition;
  private readonly lanes: number[];
  private readonly max = 160;
  private readonly fleet = new Fleet(160);

  constructor(
    road: RoadPath,
    def: LevelDefinition,
    private readonly world: RAPIER.World,
    /** 車數倍率（畫質） */
    public scale = 1,
  ) {
    this.road = road;
    this.def = def;
    this.lanes = road.w.lanes ?? [1.75];
  }

  /** 換段（浮動原點）：同一條路線的下一段，里程差 ds（舊里程 + ds = 新里程） */
  rebase(road: RoadPath, def: LevelDefinition, ds: number): void {
    this.road = road;
    this.def = def;
    for (const v of this.vehicles) {
      v.s += ds;
      v.exitAt += ds;
      this.place(v, true);
    }
  }

  /** 換到另一條路線：全部清掉重新生成 */
  reset(road: RoadPath, def: LevelDefinition): void {
    for (const v of [...this.vehicles]) this.remove(v);
    this.road = road;
    this.def = def;
  }

  /** 玩家撞到這台車 */
  hit(handle: number): void {
    const v = this.handles.get(handle);
    if (v) v.stunned = 6;
  }

  /** player：玩家的里程、橫向位置與速度（同方向） */
  step(dt: number, hour: number, player: { s: number; offset: number; v: number }): void {
    this.time += dt;
    this.spawn(hour, player);
    const lanes = this.lanes;
    const LANE = lanes.length > 1 ? lanes[1] - lanes[0] : 3.75;
    const laneOf = (offset: number) => (Math.abs(offset) - lanes[0]) / LANE;
    const playerLane = laneOf(player.offset);
    const playerDir = player.offset > 0 ? 1 : -1;
    // 依方向與里程排序，找前車
    for (const dir of [1, -1] as const) {
      const list = this.vehicles.filter((v) => v.dir === dir).sort((a, b) => dir * (a.s - b.s));
      for (let k = 0; k < list.length; k++) {
        const me = list[k];
        const spec = KINDS[me.kind];
        // 同車道（含換道中佔到的車道）最近的前車
        let gap = 400;
        let dv = 0;
        const occupies = (o: Vehicle) => Math.abs(o.pos - me.pos) < 0.8 || Math.abs(o.pos - me.target) < 0.8;
        for (let j = k + 1; j < list.length && j < k + 12; j++) {
          const o = list[j];
          if (!occupies(o)) continue;
          gap = dir * (o.s - me.s) - (KINDS[o.kind].length + spec.length) / 2;
          dv = me.v - o.v;
          break;
        }
        // 玩家也是前車
        if (playerDir === dir && Math.abs(playerLane - me.pos) < 0.8) {
          const pg = dir * (player.s - me.s) - spec.length / 2 - 2.3;
          if (pg > -3 && pg < gap) {
            gap = Math.max(0.1, pg);
            dv = me.v - player.v;
          }
        }
        let v0 = me.v0 * this.jam(me.s);
        if (me.exiting) v0 = Math.min(v0, 60 / 3.6);
        let a = me.stunned > 0 ? -8 : idm(me.v, v0, gap, dv, spec.accel);
        // 任何異常（重疊、外部改值）都不能讓 NaN 傳給後車
        a = Number.isFinite(a) ? clamp(a, -8, spec.accel) : -8;
        me.braking = a < -1;
        me.stunned = Math.max(0, me.stunned - dt);
        me.v = Math.max(0, me.v + a * dt);
        me.s += dir * me.v * dt;
        this.lanes_(me, list, k, gap, dt);
      }
    }
    // 太遠的回收
    for (const v of [...this.vehicles]) {
      const gone = v.exiting && v.s > v.exitAt && Math.abs(v.s - player.s) > 150;
      if (gone || !Number.isFinite(v.s) || !Number.isFinite(v.v) || Math.abs(v.s - player.s) > 2200 || v.s < 20 || v.s > this.road.length - 20) this.remove(v);
    }
    this.bodies();
  }

  /** 換道：前車慢就往內側超車，超完回外側；大型車不走最內側；下匝道 */
  private lanes_(me: Vehicle, list: Vehicle[], k: number, gap: number, dt: number): void {
    const n = this.lanes.length;
    const spec = KINDS[me.kind];
    // 換道中：方向燈先打 1.5 秒，再用 3 秒移過去
    if (me.target !== me.pos) {
      me.signalTime += dt;
      if (me.signalTime > 1.5) {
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
    if (me.think > 0) return;
    me.think = 1 + this.r() * 1.5;
    const free = (lane: number, ahead: number, behind: number) =>
      list.every((o) => o === me || Math.abs(o.pos - lane) > 0.8 && Math.abs(o.target - lane) > 0.8 || (me.dir * (o.s - me.s) > ahead || me.dir * (o.s - me.s) < -behind));
    const minLane = spec.heavy ? Math.min(1, n - 1) : 0;
    // 交流道：外側車道的車有一部分下匝道
    const exit = (this.def.motorway?.exits ?? []).find((e) => me.dir === 1 && e.s - me.s > 0 && e.s - me.s < 350);
    if (exit && !me.exiting && me.lane === n - 1 && this.r() < 0.12) {
      me.exiting = true;
      me.exitAt = exit.s + 200;
      me.target = n - 0.25; // 往路肩方向（匝道）
      me.signal = 1;
      me.signalTime = 0;
      return;
    }
    if (me.exiting) return;
    // 超車：前車近而且慢
    const leader = list.slice(k + 1, k + 8).find((o) => Math.abs(o.pos - me.pos) < 0.8);
    const slow = gap < 60 && leader && leader.v < me.v0 - 12 / 3.6;
    if (slow && me.lane - 1 >= minLane && free(me.lane - 1, 45, 30)) {
      me.target = me.lane - 1;
      me.signal = -1;
      me.signalTime = 0;
      return;
    }
    // 靠右：右邊車道前方 100 m 空的就回去
    if (me.lane + 1 < n && free(me.lane + 1, 100, 35) && this.r() < 0.6) {
      me.target = me.lane + 1;
      me.signal = 1;
      me.signalTime = 0;
    }
  }

  /** 依時段維持玩家前後 1.8 km 內的車數；新車出現在看不清楚的遠處或匝道口 */
  private spawn(hour: number, player: { s: number }): void {
    const per = density(hour) * this.scale;
    for (const dir of [1, -1] as const) {
      const jamK = this.jam(player.s) < 1 ? 2.2 : 1;
      const want = Math.min(this.max / 2 - 4, Math.round(per * 3.6 * jamK * (dir === 1 ? 1 : 0.9)));
      let have = this.vehicles.filter((v) => v.dir === dir).length;
      // 剛開始（或換路線後）車太少：整個範圍一次補滿，否則只在看不清楚的遠處出現
      const fill = have < want * 0.6;
      for (let tries = 0; have < want && tries < (fill ? 200 : 6); tries++) {
        const r = this.r();
        // 遠處（前後 1.2～1.8 km），或玩家附近的匝道併入
        const far = (r < 0.5 ? 1 : -1) * (fill ? 60 + this.r() * 1740 : 1200 + this.r() * 600);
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
        const kind = pick(this.r());
        if (KINDS[kind].heavy) lane = Math.max(lane, Math.min(1, this.lanes.length - 1));
        if (this.vehicles.some((v) => v.dir === dir && Math.abs(v.s - s) < 30 && Math.abs(v.pos - lane) < 0.8)) continue;
        this.add(kind, dir, s, lane, merging);
        have++;
      }
    }
  }

  private add(kind: VehicleKind, dir: 1 | -1, s: number, lane: number, merging: boolean): void {
    const spec = KINDS[kind];
    const v0 = (spec.speed[0] + this.r() * (spec.speed[1] - spec.speed[0])) / 3.6;
    const paints = spec.heavy ? HEAVY_PAINTS : PAINTS;
    const model = pickModel(kind, this.r());
    const look = MODELS[model];
    const v: Vehicle = {
      id: this.next++, kind, model, dir, s, v: v0 * this.jam(s) * (merging ? 0.7 : 1), v0, lane, pos: merging ? lane + 0.75 : lane, target: lane,
      signal: merging ? -1 : 0, signalTime: merging ? 1.5 : 0, exiting: false, exitAt: 0, stunned: 0, braking: false,
      color: new THREE.Color(look.paint ?? paints[Math.floor(this.r() * paints.length)]), body: null, think: this.r() * 2,
    };
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    const c = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(look.width / 2, look.height / 2, look.length / 2).setTranslation(0, look.height / 2 + 0.25, 0).setCollisionGroups(groups(BARRIER_GROUP, CAR_GROUP)),
      body,
    );
    v.body = body;
    this.handles.set(c.handle, v);
    this.vehicles.push(v);
    this.place(v, true);
  }

  private remove(v: Vehicle): void {
    if (v.body) {
      for (let i = 0; i < v.body.numColliders(); i++) this.handles.delete(v.body.collider(i).handle);
      this.world.removeRigidBody(v.body);
    }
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
  private pose(v: Vehicle): { x: number; y: number; z: number; yaw: number } {
    const road = this.road;
    const per = road.length / road.segments;
    const f = clamp(v.s / per, 0, road.segments - 1.001);
    const i = Math.floor(f);
    const t = f - i;
    const lanes = this.lanes;
    const LANE = lanes.length > 1 ? lanes[1] - lanes[0] : 3.75;
    const offset = v.dir * (lanes[0] + v.pos * LANE);
    const a = road.point(i, offset);
    const b = road.point(i + 1, offset);
    const p = road.at(i);
    const lateral = (v.target - v.pos) !== 0 && v.signalTime > 1.5 ? Math.sign(v.target - v.pos) * v.dir * 0.06 : 0;
    return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, z: a[2] + (b[2] - a[2]) * t, yaw: Math.atan2(p.fx, p.fz) + (v.dir < 0 ? Math.PI : 0) - lateral };
  }

  private place(v: Vehicle, teleport = false): void {
    const p = this.pose(v);
    const rot = { x: 0, y: Math.sin(p.yaw / 2), z: 0, w: Math.cos(p.yaw / 2) };
    if (teleport) {
      v.body!.setTranslation({ x: p.x, y: p.y, z: p.z }, false);
      v.body!.setRotation(rot, false);
    } else {
      v.body!.setNextKinematicTranslation({ x: p.x, y: p.y, z: p.z });
      v.body!.setNextKinematicRotation(rot);
    }
  }

  private bodies(): void {
    for (const v of this.vehicles) this.place(v);
  }

  render(night: boolean, eye?: THREE.Vector3): void {
    this.fleet.draw(this.vehicles, (v) => this.pose(v), this.time, night, eye);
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
