import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { BARRIER_GROUP, DEBRIS_GROUP, groups, ROAD_GROUP } from '../levels/RoadCollision';
import { HELD, LOOSE, MASS, poseOf, SCOOTER_MASS, type Mover } from '../traffic/Crash';
import type { Parkable } from '../traffic/baked';
import { MODELS, type ModelId } from '../traffic/models';
import type { Spots } from './tile';

/**
 * 街上撞得斷的東西：電線桿、路燈、號誌、樹、路邊停的車。平常只是畫面上的一批實例；
 * 車子靠近才換上碰撞體，撞斷後從那一批拿掉，換成一個會飛的剛體。
 */
export type BreakKind = 'pole' | 'lamp' | 'signal' | 'tree' | 'far' | 'palm' | 'bamboo' | 'scooter' | 'car';

/** 實例網格的 userData.prop：哪一種東西、位置表（每 5 個數一個） */
export interface PropTag {
  kind: BreakKind;
  at: Spots;
  model?: Parkable;
}

/** 質量（公斤）、碰撞方塊的半邊長與中心高度；樹冠是一顆球 [半徑, 高度] */
const BODY: Record<Exclude<BreakKind, 'car'>, { mass: number; half: [number, number, number]; y: number; crown?: [number, number] }> = {
  pole: { mass: 420, half: [0.18, 5, 0.18], y: 5.05 },
  lamp: { mass: 130, half: [0.12, 4.1, 0.12], y: 4.15 },
  signal: { mass: 150, half: [0.12, 2.9, 0.12], y: 2.95 },
  tree: { mass: 260, half: [0.17, 1.4, 0.17], y: 1.45, crown: [1.4, 3.9] },
  far: { mass: 260, half: [0.17, 1.4, 0.17], y: 1.45, crown: [1.8, 3.4] },
  palm: { mass: 170, half: [0.13, 3.9, 0.13], y: 3.95 },
  bamboo: { mass: 90, half: [0.4, 2.2, 0.4], y: 2.25 },
  scooter: { mass: SCOOTER_MASS, half: [0.28, 0.5, 0.86], y: 0.56 },
};
/** 車速低於這個值（m/s）撞不斷，會被擋下來 */
const HOLD = 4;
/** 桿子、樹幹剛斷時不擋玩家的車，不然車子會被壓在底下停死 */
const PASSING = groups(DEBRIS_GROUP, ROAD_GROUP | BARRIER_GROUP | DEBRIS_GROUP);
/** 斷的那一刻根部還插在地裡，先什麼都不碰，等它離地 */
const FREE = groups(DEBRIS_GROUP, 0);
/** 同時最多幾個碎片；離車子多遠就收掉 */
const MAX = 26;
const FAR = 95;

interface Item {
  key: string;
  kind: BreakKind;
  model?: Parkable;
  x: number;
  y: number;
  z: number;
  yaw: number;
  size: number;
  body: RAPIER.RigidBody;
  handle: number;
  fixed: boolean;
}
interface Piece {
  body: RAPIER.RigidBody;
  handle: number;
  size: number;
  /** 還有幾步才會再和玩家的車碰撞 */
  wait: number;
  light: boolean;
  meshes: THREE.InstancedMesh[];
}

export const propKey = (kind: string, x: number, z: number) => `${kind}:${x.toFixed(2)},${z.toFixed(2)}`;

export class Breakables {
  readonly root = new THREE.Group();
  /** 已經撞斷的：之後重新載入這一格也不再出現 */
  readonly broken = new Set<string>();
  /** 目前有碰撞體的（還站著的與已經飛出去的） */
  readonly handles = new Set<number>();
  private readonly items = new Map<string, Item>();
  private readonly pieces: Piece[] = [];
  private tick = 0;

  constructor(
    private readonly world: RAPIER.World,
    /** 附近的實例網格 */
    private readonly around: (x: number, z: number) => Iterable<THREE.InstancedMesh>,
    /** 電線桿倒了：接在上面的電線也拿掉 */
    private readonly cut: (x: number, z: number) => void,
    /** 車子被撞開後用最精細的模型 */
    private readonly fine?: (model: ModelId) => THREE.BufferGeometry,
  ) {}

  /** 每個物理步呼叫一次（world.step 之後） */
  step(car: Mover): void {
    const { x, y, z } = car.position;
    const speed = Math.hypot(car.velocity.x, car.velocity.z);
    if (this.tick++ % 6 === 0) this.scout(x, y, z, 4.5 + speed * 0.22);
    for (const o of this.items.values()) {
      if (o.fixed !== speed < HOLD) {
        o.fixed = speed < HOLD;
        o.body.setBodyType(o.fixed ? RAPIER.RigidBodyType.Fixed : RAPIER.RigidBodyType.Dynamic, true);
      }
      // 還沒被撞到之前固定在原地
      if (!o.fixed) {
        o.body.setTranslation(o, false);
        o.body.setRotation({ x: 0, y: Math.sin(o.yaw / 2), z: 0, w: Math.cos(o.yaw / 2) }, false);
        o.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        o.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }
    }
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const { body } = this.pieces[i];
      const wait = --this.pieces[i].wait;
      if (wait === 0 || (wait === 120 && !this.pieces[i].light)) for (let k = 0; k < body.numColliders(); k++) body.collider(k).setCollisionGroups(wait ? PASSING : LOOSE);
      const p = body.translation();
      if (this.pieces.length - i > MAX || Math.hypot(p.x - x, p.z - z) > FAR || p.y < y - 60) this.drop(i);
    }
  }

  /** 撞到了。回傳撞擊的強度（m/s）；撞不斷或已經斷了回傳 0 */
  hit(handle: number, car: Mover): number {
    const o = [...this.items.values()].find((v) => v.handle === handle);
    if (!o || o.fixed) return 0;
    this.items.delete(o.key);
    this.broken.add(o.key);
    const { body } = o;
    const speed = Math.hypot(car.velocity.x, car.velocity.z);
    const [dx, dz] = [car.velocity.x / (speed || 1), car.velocity.z / (speed || 1)];
    body.setGravityScale(1, true);
    body.setLinearDamping(0.1);
    body.setAngularDamping(0.5);
    body.enableCcd(true);
    for (let i = 0; i < body.numColliders(); i++) body.collider(i).setCollisionGroups(o.kind === 'car' || o.kind === 'scooter' ? LOOSE : FREE);
    if (o.kind !== 'car') {
      // 從根部折斷往前飛：桿子越長轉得越慢
      const light = o.kind === 'scooter';
      const go = speed * 1.1;
      const spin = light ? Math.min(8, speed * 0.4) : Math.min(2.6, 0.5 + speed * 0.07);
      body.setLinvel({ x: dx * go, y: Math.min(9, 1.5 + speed * 0.25), z: dz * go }, true);
      // 桿頂往車子這邊倒：車子從底下鑽過去
      body.setAngvel({ x: -dz * spin, y: spin * 0.35 * (Math.round(o.x) % 2 ? 1 : -1), z: dx * spin }, true);
    }
    const piece: Piece = { body, handle, size: o.kind === 'scooter' || o.kind === 'car' ? 1 : o.size, wait: 150, light: o.kind === 'car' || o.kind === 'scooter', meshes: [] };
    const m = new THREE.Matrix4();
    const color = new THREE.Color();
    for (const mesh of this.around(o.x, o.z)) {
      const tag = mesh.userData.prop as PropTag;
      const k = index(tag, o);
      if (k < 0) continue;
      const one = new THREE.InstancedMesh((tag.model && this.fine?.(tag.model as ModelId)) || mesh.geometry, mesh.material, 1);
      if (mesh.instanceColor) {
        mesh.getColorAt(k, color);
        one.setColorAt(0, color);
      }
      one.castShadow = mesh.castShadow;
      one.receiveShadow = true;
      one.frustumCulled = false;
      // 地上的光暈不跟著飛
      if (!mesh.userData.flat) {
        piece.meshes.push(one);
        this.root.add(one);
      }
      mesh.setMatrixAt(k, m.makeScale(0, 0, 0));
      mesh.instanceMatrix.needsUpdate = true;
    }
    this.pieces.push(piece);
    if (o.kind === 'pole') this.cut(o.x, o.z);
    return speed;
  }

  render(): void {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const at = new THREE.Vector3();
    for (const p of this.pieces) {
      const pose = poseOf(p.body);
      m.compose(at.set(pose.x, pose.y, pose.z), q.set(pose.q!.x, pose.q!.y, pose.q!.z, pose.q!.w), s.setScalar(p.size));
      for (const o of p.meshes) {
        o.setMatrixAt(0, m);
        o.instanceMatrix.needsUpdate = true;
      }
    }
  }

  dispose(): void {
    for (const o of this.items.values()) this.world.removeRigidBody(o.body);
    this.items.clear();
    while (this.pieces.length) this.drop(this.pieces.length - 1);
    this.handles.clear();
    this.root.removeFromParent();
  }

  private drop(i: number): void {
    const [p] = this.pieces.splice(i, 1);
    this.handles.delete(p.handle);
    this.world.removeRigidBody(p.body);
    for (const o of p.meshes) {
      o.removeFromParent();
      o.dispose();
    }
  }

  /** 車子附近還站著的東西換上碰撞體，離開了就拿掉 */
  private scout(x: number, y: number, z: number, reach: number): void {
    const seen = new Set<string>();
    for (const mesh of this.around(x, z)) {
      const { kind, at, model } = mesh.userData.prop as PropTag;
      for (let i = 0; i < at.length; i += 5) {
        const d = Math.hypot(at[i] - x, at[i + 2] - z);
        if (d > reach + (kind === 'car' ? 2.5 : 0) || Math.abs(at[i + 1] - y) > 6) continue;
        const key = propKey(kind, at[i], at[i + 2]);
        if (seen.has(key) || this.broken.has(key)) continue;
        seen.add(key);
        if (!this.items.has(key)) this.stand({ key, kind, model, x: at[i], y: at[i + 1], z: at[i + 2], yaw: at[i + 3], size: at[i + 4] });
      }
    }
    for (const [key, o] of this.items) if (!seen.has(key)) {
      this.items.delete(key);
      this.handles.delete(o.handle);
      this.world.removeRigidBody(o.body);
    }
  }

  private stand(o: Omit<Item, 'body' | 'handle' | 'fixed'>): void {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(o.x, o.y, o.z).setRotation({ x: 0, y: Math.sin(o.yaw / 2), z: 0, w: Math.cos(o.yaw / 2) }).setGravityScale(0));
    const add = (d: RAPIER.ColliderDesc, mass: number) => this.world.createCollider(d.setMass(mass).setFriction(0.6).setRestitution(0.2).setCollisionGroups(HELD).setContactForceEventThreshold(1500), body);
    let main: RAPIER.Collider;
    if (o.kind === 'car') {
      const m = MODELS[o.model as ModelId];
      main = add(RAPIER.ColliderDesc.roundCuboid(m.width / 2 - 0.08, m.height / 2 - 0.11, m.length / 2 - 0.08, 0.08).setTranslation(0, m.height / 2 + 0.04, 0), MASS[m.kind]);
    } else {
      const { mass, half, y, crown } = BODY[o.kind];
      const k = o.kind === 'scooter' ? 1 : o.size;
      main = add(RAPIER.ColliderDesc.cuboid(half[0] * k, half[1] * k, half[2] * k).setTranslation(0, y * k, 0), mass * k);
      if (crown) add(RAPIER.ColliderDesc.ball(crown[0] * k).setTranslation(0, crown[1] * k, 0), 40 * k);
    }
    this.handles.add(main.handle);
    this.items.set(o.key, { ...o, body, handle: main.handle, fixed: true });
  }
}

/** 這個東西在這一批實例的第幾個；不在這裡回傳 -1 */
function index({ kind, at, model }: PropTag, o: Pick<Item, 'kind' | 'model' | 'x' | 'z'>): number {
  if (kind !== o.kind || model !== o.model) return -1;
  for (let i = 0; i < at.length; i += 5) if (at[i] === o.x && at[i + 2] === o.z) return i / 5;
  return -1;
}
