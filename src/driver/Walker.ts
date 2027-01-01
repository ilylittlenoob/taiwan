import RAPIER from '@dimforge/rapier3d-compat';
import { clamp } from '../core/math';
import { groups, SOLID, WALKER_GROUP } from '../levels/RoadCollision';

/** 走路與跑步的速度（公尺／秒） */
export const PACE = { walk: 1.5, run: 4.7 };
const RADIUS = 0.24;
/** 一步跨得上多高的台階（人行道的緣石、階梯） */
const CURB = 0.36;

export type Spot = { x: number; y: number; z: number };

/**
 * 下車走動的人（純計算，和畫面無關）：一個膠囊沿著真正的碰撞體走。
 * 擋得住車的東西也擋得住人：房子、護欄、電線桿、停著的車、路上的車。
 */
export class Walker {
  /** 腳底的位置 */
  readonly pos = { x: 0, y: 0, z: 0 };
  /** 實際走動的速度（撞到牆時會變小） */
  readonly velocity = { x: 0, y: 0, z: 0 };
  /** 面向：繞 Y 軸，0 朝 +Z */
  yaw = 0;
  grounded = true;
  private readonly collider: RAPIER.Collider;
  private readonly body: RAPIER.RigidBody;
  private readonly control: RAPIER.KinematicCharacterController;
  private readonly half: number;
  private readonly want = { x: 0, z: 0 };
  private fall = 0;
  /** 最近一次站穩的地方，掉下去時回到這裡 */
  private safe: Spot = { x: 0, y: 0, z: 0 };

  constructor(private readonly world: RAPIER.World, tall: number, at: Spot, yaw: number) {
    this.half = Math.max(0.3, tall / 2 - RADIUS);
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    // 只讓路人查得到，不推動任何東西
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(this.half, RADIUS).setCollisionGroups(groups(WALKER_GROUP, WALKER_GROUP)), this.body);
    this.control = world.createCharacterController(0.02);
    this.control.enableAutostep(CURB, 0.12, false);
    this.control.enableSnapToGround(CURB);
    this.control.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    this.control.setMinSlopeSlideAngle((58 * Math.PI) / 180);
    this.put(at, yaw);
  }

  put(at: Spot, yaw: number): void {
    Object.assign(this.pos, { x: at.x, y: at.y, z: at.z });
    Object.assign(this.safe, this.pos);
    Object.assign(this.velocity, { x: 0, y: 0, z: 0 });
    this.want.x = this.want.z = this.fall = 0;
    this.yaw = yaw;
    this.place();
  }

  private place(): void {
    const t = { x: this.pos.x, y: this.pos.y + this.half + RADIUS + 0.02, z: this.pos.z };
    this.body.setTranslation(t, true);
    this.collider.setTranslation(t);
  }

  get speed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  /** x、z 是想走的方向與速度（世界座標，公尺／秒）；floor 是沒有碰撞體的地方（路廊外的山坡）的地面高度 */
  step(dt: number, x: number, z: number, floor: (x: number, z: number) => number | null = () => null): void {
    const k = 1 - Math.exp(-dt * 11);
    this.want.x += (x - this.want.x) * k;
    this.want.z += (z - this.want.z) * k;
    const push = this.shove();
    this.fall = this.grounded ? 0 : Math.max(-30, this.fall - 9.81 * dt);
    const { pos } = this;
    const move = { x: (this.want.x + push.x) * dt, y: this.fall * dt, z: (this.want.z + push.z) * dt };
    this.control.computeColliderMovement(this.collider, move, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups(SOLID, 0xffff), (c) => c.handle !== this.collider.handle);
    const d = this.control.computedMovement();
    this.grounded = this.control.computedGrounded();
    const before = { ...pos };
    pos.x += d.x;
    pos.y += d.y;
    pos.z += d.z;
    // 護欄外的山坡沒有碰撞體：腳下什麼都沒有時，踩在地形上
    if (!this.grounded) {
      const g = floor(pos.x, pos.z);
      if (g !== null && pos.y <= g + 0.05 && !this.below(pos, 60)) {
        pos.y = g;
        this.grounded = true;
      }
    }
    if (this.grounded) Object.assign(this.safe, pos);
    else if (pos.y < this.safe.y - 25) Object.assign(pos, this.safe, { y: this.safe.y + 0.1 });
    Object.assign(this.velocity, { x: (pos.x - before.x) / dt, y: (pos.y - before.y) / dt, z: (pos.z - before.z) / dt });
    if (Math.hypot(x, z) > 0.1) this.face(Math.atan2(x, z), dt, 10);
    this.place();
  }

  face(yaw: number, dt: number, rate: number): void {
    const d = Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw));
    this.yaw += d * (1 - Math.exp(-rate * dt));
  }

  /** 車子撞過來或擠過來：往旁邊推開 */
  private shove(): { x: number; z: number } {
    const out = { x: 0, z: 0 };
    const t = this.body.translation();
    this.world.intersectionsWithShape(t, { x: 0, y: 0, z: 0, w: 1 }, new RAPIER.Capsule(this.half * 0.8, RADIUS + 0.06), (c) => {
      const b = c.parent();
      if (!b || b.isFixed() || c.handle === this.collider.handle) return true;
      const at = b.translation();
      const v = b.linvel();
      const [dx, dz] = [t.x - at.x, t.z - at.z];
      const l = Math.hypot(dx, dz) || 1;
      const hit = clamp(Math.hypot(v.x, v.z), 1.2, 9);
      out.x += (dx / l) * hit + v.x * 0.5;
      out.z += (dz / l) * hit + v.z * 0.5;
      return true;
    }, undefined, groups(SOLID, 0xffff), this.collider);
    return out;
  }

  /** 腳下 reach 公尺內有沒有碰撞體 */
  private below(p: Spot, reach: number): boolean {
    return groundBelow(this.world, { x: p.x, y: p.y + 0.5, z: p.z }, reach + 0.5) !== null;
  }

  dispose(): void {
    this.world.removeCharacterController(this.control);
    this.world.removeRigidBody(this.body);
  }
}

/** 由 from 往下找地面，回傳高度 */
export function groundBelow(world: RAPIER.World, from: Spot, reach: number): number | null {
  const hit = world.castRay(new RAPIER.Ray(from, { x: 0, y: -1, z: 0 }), reach, true, RAPIER.QueryFilterFlags.ONLY_FIXED, groups(SOLID, 0xffff));
  return hit ? from.y - hit.timeOfImpact : null;
}

/** 站得下一個人：沒有牆、桿子、車子 */
export function roomFor(world: RAPIER.World, at: Spot, tall: number): boolean {
  const half = Math.max(0.3, tall / 2 - RADIUS - 0.1);
  return !world.intersectionWithShape({ x: at.x, y: at.y + 0.22 + RADIUS + half, z: at.z }, { x: 0, y: 0, z: 0, w: 1 }, new RAPIER.Capsule(half, RADIUS), RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups(SOLID, 0xffff));
}
