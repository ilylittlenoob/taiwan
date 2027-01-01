import RAPIER from '@dimforge/rapier3d-compat';
import { lerp } from '../core/math';
import { BARRIER_GROUP, CAR_GROUP, DEBRIS_GROUP, groups, ROAD_GROUP } from '../levels/RoadCollision';
import type { Pose } from './Fleet';

/**
 * 撞擊物理。車流平常照路線開（運動學，不算力），快被撞上時換成有質量的剛體，
 * 這樣碰撞由物理引擎依兩邊的質量與速度計算，兩台車都會彈開；撞到之後完全交給物理，
 * 停下來、還站得好好的車會慢慢開回車道。
 */

type V3 = { x: number; y: number; z: number };
/** 會去撞別人的東西：玩家的車、已經被撞飛的車 */
export interface Mover {
  position: V3;
  velocity: V3;
}

/** 平常只和玩家、碎片碰撞；撞飛之後還要碰到地面與牆 */
export const HELD = groups(DEBRIS_GROUP, CAR_GROUP | DEBRIS_GROUP);
export const LOOSE = groups(DEBRIS_GROUP, CAR_GROUP | DEBRIS_GROUP | ROAD_GROUP | BARRIER_GROUP);

export interface Shell {
  width: number;
  height: number;
  length: number;
  mass: number;
  /** 機車：會翻倒飛出去 */
  light?: boolean;
}

/** 各種車的質量（公斤） */
export const MASS = { car: 1350, suv: 1750, truck: 8500, semi: 24000, bus: 12500 } as const;
export const SCOOTER_MASS = 125;
const RIDER_MASS = 65;
/** 撞開的車離玩家這麼遠就收掉：再遠就沒有路面的碰撞體了 */
export const WRECK_FAR = 85;

/** 掉出世界（底下的路面已經卸載）的判斷：離地超過這麼多就回收 */
const FALL = 25;

export class Crash {
  /** drive 照路線、armed 快撞上（有質量但還照路線）、loose 被撞開、back 開回車道 */
  mode: 'drive' | 'armed' | 'loose' | 'back' = 'drive';
  readonly body: RAPIER.RigidBody;
  readonly handle: number;
  /** 被撞之後過了幾秒、靜止幾秒 */
  since = 0;
  still = 0;
  private readonly collider: RAPIER.Collider;
  private last: V3 | null = null;
  /** 剛啟用：直接放到現在的位置 */
  private fresh = false;
  private from: Pose | null = null;
  private span = 1;
  private t = 0;

  constructor(
    world: RAPIER.World,
    private readonly shell: Shell,
  ) {
    const { width, height, length, mass } = shell;
    const r = 0.08;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setLinearDamping(0.12).setAngularDamping(0.7));
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(width / 2 - r, height / 2 - r - 0.03, length / 2 - r, r).setTranslation(0, height / 2 + 0.04, 0)
        .setMass(mass).setFriction(0.5).setRestitution(shell.light ? 0.2 : 0.35).setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
        .setCollisionGroups(HELD).setContactForceEventThreshold(1500),
      this.body,
    );
    this.handle = this.collider.handle;
  }

  get free(): boolean {
    return this.mode === 'loose';
  }

  /** 離玩家很遠的車不需要剛體 */
  enable(on: boolean): void {
    this.last = null;
    this.fresh = on;
    if (this.mode === 'armed') this.arm(false);
    this.body.setEnabled(on);
  }

  /** 放到路線上的位置，回傳實際的位置（開回車道途中還沒到）。teleport：瞬間移動，不產生速度 */
  follow(p: Pose, dt: number, movers: readonly Mover[], teleport = false): Pose {
    if (this.mode === 'loose') return p;
    teleport ||= this.fresh;
    this.fresh = false;
    if (this.mode === 'back') p = this.blend(p, dt);
    const { body } = this;
    const rot = rotation(p);
    const v = !teleport && this.last && dt > 0 ? { x: (p.x - this.last.x) / dt, y: (p.y - this.last.y) / dt, z: (p.z - this.last.z) / dt } : { x: 0, y: 0, z: 0 };
    this.last = { x: p.x, y: p.y, z: p.z };
    this.cruise = v;
    if (this.mode !== 'back' || this.t >= 1) this.arm(!teleport && movers.some((m) => this.near(m, p, v)));
    if (this.mode === 'back' && this.t >= 1) this.mode = 'drive';
    if (teleport || this.mode === 'armed') {
      body.setTranslation(p, false);
      body.setRotation(rot, false);
      if (this.mode === 'armed') {
        body.setLinvel(v, true);
        body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }
    } else {
      body.setNextKinematicTranslation(p);
      body.setNextKinematicRotation(rot);
    }
    return p;
  }

  /** 被撞到了：從這一刻起交給物理引擎。回傳撞擊改變的速度（m/s）；已經撞開的回傳 0 */
  hit(): number {
    if (this.mode === 'loose') return 0;
    const { body } = this;
    this.mode = 'loose';
    this.since = this.still = 0;
    this.dynamic(true);
    body.setGravityScale(1, true);
    body.enableCcd(true);
    this.collider.setCollisionGroups(LOOSE);
    this.collider.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
    const v = body.linvel();
    const push = Math.hypot(v.x - this.cruise.x, v.z - this.cruise.z);
    if (this.shell.light && push > 1.5) {
      // 機車從低處被撞：往上翻、打轉
      const [dx, dz] = [(v.x - this.cruise.x) / push, (v.z - this.cruise.z) / push];
      const w = Math.min(9, 0.5 * push);
      body.setLinvel({ x: v.x, y: v.y + Math.min(6.5, 0.8 + 0.28 * push), z: v.z }, true);
      body.setAngvel({ x: dz * w, y: (Math.round(this.handle * 7) % 2 ? 1 : -1) * w * 0.6, z: -dx * w }, true);
    }
    return push;
  }

  /** 撞上之前的速度 */
  private cruise: V3 = { x: 0, y: 0, z: 0 };

  /** 撞開之後每一步呼叫；回傳目前的位置 */
  tumble(dt: number): Pose {
    const { body } = this;
    this.since += dt;
    const v = body.linvel();
    const w = body.angvel();
    const slow = Math.hypot(v.x, v.y, v.z) < 0.35 && Math.hypot(w.x, w.y, w.z) < 0.4;
    this.still = slow ? this.still + dt : 0;
    return poseOf(body);
  }

  get velocity(): V3 {
    return this.body.linvel();
  }

  /** 停好了、沒翻、離路線上的位置 p 不遠：可以自己開回去 */
  recovers(now: Pose, p: Pose): boolean {
    const q = now.q!;
    const up = 1 - 2 * (q.x * q.x + q.z * q.z);
    const turn = Math.abs(Math.atan2(Math.sin(now.yaw - p.yaw), Math.cos(now.yaw - p.yaw)));
    return this.still > 2 && up > 0.97 && turn < 0.8 && Math.hypot(now.x - p.x, now.z - p.z) < 4.5 && Math.abs(now.y - p.y) < 1;
  }

  /** 開始開回路線 */
  recover(now: Pose, p: Pose): void {
    this.mode = 'back';
    this.dynamic(false);
    this.body.enableCcd(false);
    this.collider.setCollisionGroups(HELD);
    this.collider.setActiveEvents(RAPIER.ActiveEvents.NONE);
    this.from = now;
    this.t = 0;
    this.span = 1.2 + Math.hypot(now.x - p.x, now.z - p.z) / 1.4;
    this.last = null;
  }

  /** 掉到路面以下很多：底下的碰撞體已經不在了 */
  fallen(y: number): boolean {
    return this.body.translation().y < y - FALL;
  }

  private blend(p: Pose, dt: number): Pose {
    const a = this.from!;
    this.t = Math.min(1, this.t + dt / this.span);
    const k = this.t * this.t * (3 - 2 * this.t);
    const turn = Math.atan2(Math.sin(p.yaw - a.yaw), Math.cos(p.yaw - a.yaw));
    return { x: lerp(a.x, p.x, k), y: lerp(a.y, p.y, k), z: lerp(a.z, p.z, k), yaw: a.yaw + turn * k };
  }

  private near(m: Mover, p: Pose, v: V3): boolean {
    const rel = Math.hypot(m.velocity.x - v.x, m.velocity.z - v.z);
    return Math.hypot(m.position.x - p.x, m.position.z - p.z) < this.shell.length / 2 + 3.2 + rel * 0.12 && Math.abs(m.position.y - p.y) < 5;
  }

  private arm(on: boolean): void {
    if (on === (this.mode === 'armed') || this.mode === 'back') return;
    this.mode = on ? 'armed' : 'drive';
    this.dynamic(on);
    if (on) this.body.setGravityScale(0, true);
  }

  private dynamic(on: boolean): void {
    this.body.setBodyType(on ? RAPIER.RigidBodyType.Dynamic : RAPIER.RigidBodyType.KinematicPositionBased, true);
  }
}

/** 騎士和機車分開飛出去。原點和機車相同，碰撞體在上半身 */
export function throwRider(world: RAPIER.World, scooter: RAPIER.RigidBody, push: number): RAPIER.RigidBody {
  const v = scooter.linvel();
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setLinearDamping(0.1).setAngularDamping(1.2).setCcdEnabled(true));
  body.setTranslation(scooter.translation(), false);
  body.setRotation(scooter.rotation(), false);
  world.createCollider(RAPIER.ColliderDesc.roundCuboid(0.16, 0.42, 0.18, 0.06).setTranslation(0, 1.2, -0.2).setMass(RIDER_MASS).setFriction(0.8).setCollisionGroups(LOOSE), body);
  body.setLinvel({ x: v.x * 0.85, y: Math.min(7, 1.5 + push * 0.25), z: v.z * 0.85 }, true);
  const w = Math.min(4, push * 0.2);
  body.setAngvel({ x: v.z * 0.06 * w, y: w * 0.3, z: -v.x * 0.06 * w }, true);
  return body;
}

export function poseOf(body: RAPIER.RigidBody): Pose {
  const p = body.translation();
  const q = body.rotation();
  return { x: p.x, y: p.y, z: p.z, yaw: Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)), q: { x: q.x, y: q.y, z: q.z, w: q.w } };
}

export function rotation(p: Pose): { x: number; y: number; z: number; w: number } {
  return p.q ?? { x: 0, y: Math.sin(p.yaw / 2), z: 0, w: Math.cos(p.yaw / 2) };
}
