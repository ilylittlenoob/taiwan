import * as THREE from 'three';
import { loader, type CabinGlow } from '../vehicle/glbCar';
import { inkOf, toon } from './toon';
import { Driver, HANDBRAKE_PULL, PEDAL, type DriverInput } from './Driver';
import { bonesOf, measure, skinned } from './measure';
import { Rig } from './rig';
import { personById, type Person } from './people';
import type { DriverMounts } from './types';

/** 自己的頭：車內視角不畫，免得擋住鏡頭 */
const HEAD = /^(skin_head|eye|lash|hair)(_ink)?$/;
/** 各級畫質用哪一級的人（quality.carLod → human 的級） */
const LOD = [0, 1, 1, 2];

export const humanPath = (lod: number, who = 'ren'): string => `models/human-${who}-${lod}.glb`;

/** 坐在車裡的人：模型、骨架，以及跟著他動的踏板、排檔桿、手煞車、座椅 */
export class DriverVisual {
  readonly root = new THREE.Group();
  readonly driver: Driver;
  private readonly rig: Rig;
  private readonly heads: THREE.Mesh[] = [];
  private readonly lids: THREE.Mesh[] = [];
  /** 全罩安全帽（車子附的），原點在兩眼中點 */
  private readonly helmet: THREE.Object3D | null = null;
  private readonly parts: Record<string, THREE.Object3D | undefined> = {};
  private readonly rest = new Map<THREE.Object3D, THREE.Vector3>();

  constructor(
    model: THREE.Object3D,
    /** 車身節點（座標原點在地面） */
    body: THREE.Object3D,
    mounts: DriverMounts,
    who: Person = personById('ren'),
    /** 身高（公尺） */
    height = who.tall,
    glow: CabinGlow | null = null,
    /** 描邊 */
    lines = false,
  ) {
    this.root.name = 'driver';
    const k = height / who.tall;
    model.updateMatrixWorld(true);
    this.rig = new Rig(bonesOf(model), model, k, who.tall);
    this.driver = new Driver(this.rig, mounts, measure(model, this.rig));
    model.scale.setScalar(k);
    this.root.add(model);
    for (const m of skinned(model)) {
      m.frustumCulled = false; // 骨頭動了以後外框不準
      m.castShadow = m.receiveShadow = true;
      const mat = m.material as THREE.MeshStandardMaterial;
      toon(mat, glow); // 晚上儀表的光也照在身上
      if (m.morphTargetInfluences?.length) this.lids.push(m);
      if (mat.name === 'lash') {
        mat.depthWrite = m.castShadow = false;
        m.renderOrder = -1; // 比車窗先畫
      }
      const ink = lines ? inkOf(m, glow) : null;
      if (ink) m.parent!.add(ink);
      for (const o of [m, ink]) if (o && HEAD.test((o.material as THREE.Material).name)) this.heads.push(o);
      if (ink?.morphTargetInfluences) this.lids.push(ink);
    }
    body.add(this.root);
    this.helmet = (mounts.helmet && body.getObjectByName('helmet')) || null;
    if (this.helmet) for (const m of this.heads) m.visible = false;
    for (const n of ['shift_lever', 'handbrake_lever', 'pedal_clutch', 'pedal_brake', 'pedal_throttle', 'seat_driver', 'steering_wheel']) {
      const o = (this.parts[n] = body.getObjectByName(n));
      if (o) this.rest.set(o, o.position.clone());
    }
    this.apply();
  }

  static async load(body: THREE.Object3D, mounts: DriverMounts, carLod: number, glow: CabinGlow | null = null, id = 'ren', height?: number): Promise<DriverVisual> {
    const who = personById(id);
    const gltf = await loader().loadAsync(import.meta.env.BASE_URL + humanPath(LOD[carLod] ?? 1, who.id));
    return new DriverVisual(gltf.scene, body, mounts, who, height, glow, carLod < 2);
  }

  /** 車內視角藏起自己的頭；其他視角與倒影看得到 */
  set headless(on: boolean) {
    if (this.helmet) this.helmet.visible = !on;
    else for (const m of this.heads) m.visible = !on;
  }

  update(dt: number, input: DriverInput): void {
    this.driver.update(dt, input);
    this.apply();
  }

  private apply(): void {
    this.rig.apply();
    for (const m of this.lids) m.morphTargetInfluences![0] = this.driver.lid;
    if (this.helmet) {
      this.helmet.position.copy(this.rig.pos('eyeL')).add(this.rig.pos('eyeR')).multiplyScalar(0.5);
      this.helmet.quaternion.copy(this.rig.turn('head'));
    }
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
