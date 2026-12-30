import * as THREE from 'three';
import { clamp } from '../core/math';
import { bakedGeometry, bakedLamps, bakedMaterial, LODS, type Lamp } from './baked';
import { MODEL_LIST, type ModelId } from './models';

/** 一台要畫的車 */
export interface Drawn {
  model: ModelId;
  color: THREE.Color;
  braking: boolean;
  stunned: number;
  signal: -1 | 0 | 1;
  /** 雙黃燈：被撞停在路上 */
  hazard?: boolean;
}
export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** 被撞開時的完整姿態；平常只有 yaw */
  q?: { x: number; y: number; z: number; w: number };
}

/** 車流的畫質：各級精細度用到幾公尺（quality.ts 的 trafficLod）、是否用簡單材質 */
export interface FleetLook {
  lod: readonly [number, number];
  cheap: boolean;
}
export const fleetLook = (q: { trafficLod: [number, number]; cheapMaterials: boolean }): FleetLook => ({ lod: q.trafficLod, cheap: q.cheapMaterials });
const PLAIN: FleetLook = { lod: [30, 110], cheap: false };
/** 夜裡超過這個距離（公尺），車燈另外畫成放大的光點才看得到 */
const FAR_LAMP = 60;

/** 一種模型、一級精細度的一批車 */
class Batch {
  readonly mesh: THREE.InstancedMesh;
  readonly lamp: THREE.InstancedBufferAttribute;
  count = 0;
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, max: number, shadow: boolean) {
    this.lamp = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    geo.setAttribute('aLamp', this.lamp);
    const mesh = (this.mesh = new THREE.InstancedMesh(geo, mat, max));
    mesh.count = 0;
    mesh.visible = false;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.setColorAt(0, new THREE.Color());
  }
  /** 這一幀寫完了：只上傳用到的部分 */
  flush(): void {
    const { mesh, lamp } = this;
    mesh.count = this.count;
    mesh.visible = this.count > 0;
    if (this.count) for (const [a, size] of [[mesh.instanceMatrix, 16], [mesh.instanceColor!, 3], [lamp, 3]] as const) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * size);
      a.needsUpdate = true;
    }
    this.count = 0;
  }
}

/** 車流的畫面：每個車款三級精細度，依距離換；車燈算在材質裡。國道與市區共用。 */
export class Fleet {
  readonly root = new THREE.Group();
  private readonly models: Record<ModelId, { lods: Batch[]; lamps: { head: Lamp; tail: Lamp } }>;
  /** 遠處車燈的光點 */
  private readonly lamps: THREE.InstancedMesh;
  private readonly body: THREE.Material;
  private readonly lampMat = new THREE.MeshBasicMaterial({ toneMapped: false });
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(private readonly max: number, private readonly look: FleetLook = PLAIN) {
    this.body = bakedMaterial(look.cheap);
    this.models = Object.fromEntries(
      MODEL_LIST.map((k) => [k, {
        lamps: bakedLamps(k),
        lods: Array.from({ length: LODS }, (_, lod) => {
          const b = new Batch(bakedGeometry(k, lod), this.body, this.max, lod < 2);
          this.root.add(b.mesh);
          return b;
        }),
      }]),
    ) as Fleet['models'];
    this.lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this.lampMat, this.max * 4);
    this.lamps.count = 0;
    this.lamps.frustumCulled = false;
    this.lamps.setColorAt(0, new THREE.Color());
    this.root.add(this.lamps);
  }

  /** 畫面：車身與車燈（煞車燈、方向燈閃爍、夜間頭燈） */
  draw<T extends Drawn>(list: readonly T[], pose: (v: T) => Pose, time: number, night: boolean, eye?: THREE.Vector3): void {
    let lamps = 0;
    const blink = Math.floor(time * 2.6) % 2 === 0;
    const red = new THREE.Color(0xff2a1a);
    const brake = red.clone().multiplyScalar(3);
    const white = new THREE.Color(0xfff4dc).multiplyScalar(4);
    const one = new THREE.Vector3(1, 1, 1);
    const size = new THREE.Vector3();
    const pos = new THREE.Vector3();
    for (const v of list) {
      const p = pose(v);
      const away = eye ? Math.hypot(p.x - eye.x, p.z - eye.z) : 0;
      const { lods, lamps: mounts } = this.models[v.model];
      const batch = lods[away < this.look.lod[0] ? 0 : away < this.look.lod[1] ? 1 : 2];
      if (batch.count >= this.max) continue;
      const k = batch.count++;
      pos.set(p.x, p.y, p.z);
      if (p.q) this.q.set(p.q.x, p.q.y, p.q.z, p.q.w);
      else this.q.setFromAxisAngle(this.up, p.yaw);
      batch.mesh.setMatrixAt(k, this.m.compose(pos, this.q, one));
      batch.mesh.setColorAt(k, v.color);
      const stop = v.braking || v.stunned > 0;
      // 右轉是 -X 側（車頭朝 +Z）
      batch.lamp.setXYZ(k, stop ? (night ? 3.2 : 1.6) : night ? 0.9 : 0.02, night ? 4 : 0, !blink ? 0 : v.hazard ? 3 : -v.signal);
      if (!night || away < FAR_LAMP) continue;
      // 遠處的車燈放大才看得到
      const grow = 1 + clamp((away - FAR_LAMP) / 200, 0, 1) * 1.2;
      for (const side of [-1, 1])
        for (const [l, c] of [[mounts.tail, stop ? brake : red], [mounts.head, white]] as const) {
          if (lamps >= this.lamps.instanceMatrix.count) continue;
          pos.set(side * l.x, l.y, l.z).applyQuaternion(this.q);
          pos.set(pos.x + p.x, pos.y + p.y, pos.z + p.z);
          this.lamps.setMatrixAt(lamps, this.m.compose(pos, this.q, size.set(Math.min(l.w, 0.3) * grow, Math.min(l.h, 0.14) * grow, l.d)));
          this.lamps.setColorAt(lamps++, c);
        }
    }
    for (const k of MODEL_LIST) for (const b of this.models[k].lods) b.flush();
    this.lamps.count = lamps;
    this.lamps.visible = lamps > 0;
    for (const [a, n] of [[this.lamps.instanceMatrix, 16], [this.lamps.instanceColor!, 3]] as const) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, lamps * n);
      a.needsUpdate = lamps > 0;
    }
  }

  dispose(): void {
    for (const k of MODEL_LIST) for (const b of this.models[k].lods) {
      b.mesh.geometry.dispose();
      b.mesh.dispose();
    }
    this.lamps.geometry.dispose();
    this.lamps.dispose();
    this.body.dispose();
    this.lampMat.dispose();
    this.root.removeFromParent();
  }
}
