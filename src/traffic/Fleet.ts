import * as THREE from 'three';
import { clamp } from '../core/math';
import { MODEL_LIST, modelGeometry, type Lamp, type LampMounts, type ModelId } from './models';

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

/** 車流的畫面：每個車款兩個 InstancedMesh（車身色、固定色），加上共用的車燈。國道與市區共用。 */
export class Fleet {
  readonly root = new THREE.Group();
  /** 每個車款：車身（有車色）與零件（固定顏色），共用同一份矩陣 */
  private readonly meshes: Record<ModelId, { paint: THREE.InstancedMesh; trim: THREE.InstancedMesh; lamps: LampMounts }>;
  private readonly lamps: THREE.InstancedMesh;
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(private readonly max: number) {
    const body = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.3, vertexColors: true });
    const lampMat = new THREE.MeshBasicMaterial({ toneMapped: false });
    this.materials.push(body, lampMat);
    this.meshes = Object.fromEntries(
      MODEL_LIST.map((k) => {
        const geo = modelGeometry(k);
        this.geometries.push(geo.paint, geo.trim);
        const make = (g: THREE.BufferGeometry) => {
          const mesh = new THREE.InstancedMesh(g, body, this.max);
          mesh.count = 0;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          this.root.add(mesh);
          return mesh;
        };
        const paint = make(geo.paint);
        const trim = make(geo.trim);
        trim.instanceMatrix = paint.instanceMatrix;
        paint.setColorAt(0, new THREE.Color());
        return [k, { paint, trim, lamps: geo.lamps }];
      }),
    ) as unknown as Fleet['meshes'];
    const lampGeo = new THREE.BoxGeometry(1, 1, 1);
    this.geometries.push(lampGeo);
    this.lamps = new THREE.InstancedMesh(lampGeo, lampMat, this.max * 6);
    this.lamps.count = 0;
    this.lamps.frustumCulled = false;
    this.lamps.setColorAt(0, new THREE.Color());
    this.root.add(this.lamps);
  }

  /** 畫面：車身與車燈（煞車燈、方向燈閃爍、夜間頭燈） */
  draw<T extends Drawn>(list: readonly T[], pose: (v: T) => Pose, time: number, night: boolean, eye?: THREE.Vector3): void {
    const counts = Object.fromEntries(MODEL_LIST.map((k) => [k, 0])) as Record<ModelId, number>;
    let lamps = 0;
    const blink = Math.floor(time * 2.6) % 2 === 0;
    const red = new THREE.Color(0xff2a1a);
    const brake = red.clone().multiplyScalar(1.5);
    const brakeNight = red.clone().multiplyScalar(3);
    const dim = new THREE.Color(0x6a0c08);
    const amber = new THREE.Color(0xffa020);
    const white = new THREE.Color(0xfff4dc).multiplyScalar(4);
    const scale = new THREE.Vector3(1, 1, 1);
    const size = new THREE.Vector3();
    const pos = new THREE.Vector3();
    for (const v of list) {
      const { paint, lamps: mounts } = this.meshes[v.model];
      if (counts[v.model] >= this.max) continue;
      const p = pose(v);
      const k = counts[v.model]++;
      pos.set(p.x, p.y, p.z);
      if (p.q) this.q.set(p.q.x, p.q.y, p.q.z, p.q.w);
      else this.q.setFromAxisAngle(this.up, p.yaw);
      this.m.compose(pos, this.q, scale);
      paint.setMatrixAt(k, this.m);
      paint.setColorAt(k, v.color);
      // 夜間遠處的車燈放大才看得到；近處維持實際大小，貼在車身上
      const grow = night && eye ? 1 + clamp((Math.hypot(p.x - eye.x, p.z - eye.z) - 60) / 200, 0, 1) * 0.8 : 1;
      /** 在燈座上放一個燈：side 是哪一側；outer 只亮外側三分之一（方向燈，再凸出 1 cm） */
      const lamp = (l: Lamp, side: number, c: THREE.Color, outer = false) => {
        if (lamps >= this.lamps.instanceMatrix.count) return;
        const x = side * (outer ? l.x + l.w / 3 : l.x);
        const z = l.z + (outer ? Math.sign(l.z) * 0.01 : 0);
        pos.set(x, l.y, z).applyQuaternion(this.q);
        pos.set(pos.x + p.x, pos.y + p.y, pos.z + p.z);
        this.m.compose(pos, this.q, size.set((outer ? l.w / 3 : l.w) * grow, l.h * grow, l.d));
        this.lamps.setMatrixAt(lamps, this.m);
        this.lamps.setColorAt(lamps++, c);
      };
      const tail = v.braking || v.stunned > 0 ? (night ? brakeNight : brake) : night ? red : dim;
      for (const side of [-1, 1]) {
        lamp(mounts.tail, side, tail);
        if (night) lamp(mounts.head, side, white);
      }
      // 方向燈：前後各一，右轉是 -X 側（車頭朝 +Z）
      if (blink) for (const side of v.hazard ? [-1, 1] : v.signal ? [-v.signal] : []) {
        lamp(mounts.tail, side, amber, true);
        lamp(mounts.head, side, amber, true);
      }
    }
    for (const k of MODEL_LIST) {
      const { paint, trim } = this.meshes[k];
      paint.count = trim.count = counts[k];
      paint.instanceMatrix.needsUpdate = true;
      if (paint.instanceColor) paint.instanceColor.needsUpdate = true;
    }
    this.lamps.count = lamps;
    this.lamps.instanceMatrix.needsUpdate = true;
    if (this.lamps.instanceColor) this.lamps.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    for (const m of this.materials) m.dispose();
    for (const g of this.geometries) g.dispose();
    this.root.removeFromParent();
  }
}
