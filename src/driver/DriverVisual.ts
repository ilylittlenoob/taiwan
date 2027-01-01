import * as THREE from 'three';
import type { CabinGlow } from '../vehicle/glbCar';
import { assemble, type Body } from './assemble';
import { Driver, HANDBRAKE_PULL, PEDAL, type DriverInput } from './Driver';
import { FACES, lookOf, type Look } from './look';
import { bonesOf, measure } from './measure';
import { Rig } from './rig';
import type { DriverMounts } from './types';
import { dress, loadHelmet, wearHelmet } from './wear';

/** 各級畫質用哪一級的人（quality.carLod → 零件的級） */
export const HUMAN_LOD = [0, 1, 1, 2];

/** 坐在車裡的人：模型、骨架，以及跟著他動的踏板、排檔桿、手煞車、座椅 */
export class DriverVisual {
  readonly root = new THREE.Group();
  readonly driver: Driver;
  private readonly rig: Rig;
  private readonly heads: THREE.Mesh[];
  private readonly lids: THREE.Mesh[];
  /** 全罩安全帽（車子附的，或角色自己戴的），原點在兩眼中點 */
  private readonly helmet: THREE.Object3D | null = null;
  private readonly parts: Record<string, THREE.Object3D | undefined> = {};
  private readonly rest = new Map<THREE.Object3D, THREE.Vector3>();

  constructor(
    person: Body,
    look: Look,
    /** 車身節點（座標原點在地面） */
    body: THREE.Object3D,
    mounts: DriverMounts,
    glow: CabinGlow | null = null,
    /** 描邊 */
    lines = false,
    helmet: THREE.Object3D | null = null,
    /** 身高（公尺） */
    height = person.height,
  ) {
    this.root.name = 'driver';
    const model = person.root;
    const k = height / person.tall;
    model.updateMatrixWorld(true);
    this.rig = new Rig(bonesOf(model), model, k, person.tall);
    this.driver = new Driver(this.rig, mounts, measure(model, this.rig));
    model.scale.setScalar(k);
    this.root.add(model);
    const dressed = dress(person, look, glow, lines);
    ({ heads: this.heads, lids: this.lids } = dressed);
    for (const m of dressed.stow) m.removeFromParent();
    body.add(this.root);
    const fitted = (mounts.helmet && body.getObjectByName('helmet')) || null;
    if (!fitted && helmet) {
      helmet.scale.setScalar(k);
      this.root.add(helmet);
    }
    this.helmet = fitted ?? helmet;
    if (this.helmet) for (const m of this.heads) m.visible = false;
    for (const n of ['shift_lever', 'handbrake_lever', 'pedal_clutch', 'pedal_brake', 'pedal_throttle', 'seat_driver', 'steering_wheel']) {
      const o = (this.parts[n] = body.getObjectByName(n));
      if (o) this.rest.set(o, o.position.clone());
    }
    this.apply();
  }

  /** who 是角色的編碼（look.ts）；height 只給檢視與檢查用 */
  static async load(body: THREE.Object3D, mounts: DriverMounts, carLod: number, glow: CabinGlow | null = null, who = '', height?: number): Promise<DriverVisual> {
    const look = lookOf(who);
    const lod = HUMAN_LOD[carLod] ?? 1;
    const [person, helmet] = await Promise.all([assemble(look, lod), mounts.helmet ? null : loadHelmet(look, lod)]);
    return new DriverVisual(person, person.foreign ? look : { ...look, base: FACES[look.base].id === 'own' ? 0 : look.base }, body, mounts, glow, carLod < 2, helmet, height);
  }

  /** 車內視角藏起自己的頭；其他視角與倒影看得到 */
  set headless(on: boolean) {
    if (this.helmet) this.helmet.visible = !on;
    else for (const m of this.heads) m.visible = !on;
  }

  /** 下車了：座位上不畫人（安全帽一起帶走） */
  set away(on: boolean) {
    this.root.visible = !on;
    if (on && this.helmet) this.helmet.visible = false;
  }

  /** 坐著的姿勢：每根骨頭的旋轉與骨盆位置（車身座標），上下車的動作由這裡開始 */
  get seated(): { turns: Map<string, THREE.Quaternion>; hip: THREE.Vector3 } {
    return { turns: new Map(this.rig.names.map((n) => [n, this.rig.turn(n).clone()])), hip: this.rig.pos('root').clone() };
  }

  update(dt: number, input: DriverInput): void {
    this.driver.update(dt, input);
    this.apply();
  }

  private apply(): void {
    this.rig.apply();
    for (const m of this.lids) m.morphTargetInfluences![0] = this.driver.lid;
    if (this.helmet) wearHelmet(this.helmet, this.rig);
    const c = this.driver.controls;
    const p = this.parts;
    if (p.shift_lever) p.shift_lever.rotation.set(c.lever.z, 0, c.lever.x);
    if (p.handbrake_lever) p.handbrake_lever.rotation.x = -c.handbrake * HANDBRAKE_PULL;
    for (const k of ['clutch', 'brake', 'throttle'] as const) if (p[`pedal_${k}`]) p[`pedal_${k}`]!.rotation.x = -c[k] * PEDAL[k];
    if (p.steering_wheel) p.steering_wheel.position.y = this.rest.get(p.steering_wheel)!.y + c.column;
    const seat = p.seat_driver;
    if (seat) seat.position.copy(this.rest.get(seat)!).add(new THREE.Vector3(0, c.lift, c.seat));
  }
}
