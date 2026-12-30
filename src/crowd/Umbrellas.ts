import * as THREE from 'three';
import type { Quality } from '../core/quality';
import { weathered } from '../env/atmosphere';
import { geometryOf } from '../neon/geometry';
import { at, Mesh, WORLD, type V3 } from '../neon/mesh';

/** 雨傘：八片傘面、發光的傘柄 */
function umbrella(): [Mesh, Mesh] {
  const [cloth, rod] = [new Mesh(), new Mesh()];
  cloth.paint([1, 1, 1], 'smooth');
  const top = (u: number, v: number): V3 => {
    const a = u * Math.PI * 2;
    const seg = Math.abs((((u * 8) % 1) + 1) % 1 - 0.5) * 2;
    const r = v * 0.58 * (0.94 + 0.06 * seg);
    return [0.16 + Math.cos(a) * r, 2.22 - v * v * 0.24 + (1 - seg) * v * v * 0.035, 0.27 + Math.sin(a) * r];
  };
  cloth.surface(top, 32, 5, [1, 1], true);
  cloth.surface((u, v) => {
    const p = top(u, v);
    return [p[0], p[1] - 0.008, p[2]];
  }, 32, 5);
  rod.paint([1, 1, 1], 'smooth');
  rod.tube([at(WORLD, 0.16, 1.2, 0.27), at(WORLD, 0.16, 2.3, 0.27)], 0.013, 6, true);
  return [cloth, rod];
}
const BROLLY = [0x101318, 0x18222c, 0x4a1420, 0x122c3c, 0x3a3c40, 0x5a3a10, 0x1c1430];
const SHAFT = [0x18e0ff, 0xff2a9d, 0xffa030, 0x8a4dff, 0xdfeaff];


/** 會被淋濕的簡單材質 */
export function clothing(q: Quality, o: THREE.MeshStandardMaterialParameters): THREE.Material {
  const { roughness, ...rest } = o;
  return weathered(q.cheapMaterials ? new THREE.MeshLambertMaterial(rest) : new THREE.MeshStandardMaterial({ roughness, ...rest }), 'object');
}

/** 傘柄在模型裡的位置（手握的高度） */
const GRIP = new THREE.Vector3(0.16, 1.27, 0.27);

/** 雨中行人的傘：跟著左手（Crowd.handle），迎著風傾斜。neon：傘柄會發光 */
export class Umbrellas {
  readonly root = new THREE.Group();
  private readonly cloth: THREE.InstancedMesh;
  private readonly rods: THREE.InstancedMesh;
  private readonly colors: THREE.Color[];
  private readonly shafts: THREE.Color[];
  private count = 0;
  private readonly m = new THREE.Matrix4();
  private readonly tilt = new THREE.Matrix4();

  constructor(private readonly max: number, q: Quality, neon: boolean) {
    const [top, rod] = umbrella().map(geometryOf);
    this.cloth = new THREE.InstancedMesh(top, clothing(q, { vertexColors: true, roughness: 0.35 }), max);
    this.rods = new THREE.InstancedMesh(rod, neon ? new THREE.MeshBasicMaterial({ vertexColors: true }) : clothing(q, { vertexColors: true, roughness: 0.4 }), max);
    this.colors = (neon ? BROLLY : DAILY).map((c) => new THREE.Color(c).multiplyScalar(1.3));
    this.shafts = neon ? SHAFT.map((c) => new THREE.Color(c).multiplyScalar(3)) : [new THREE.Color(0x2a2c30)];
    this.cloth.castShadow = this.cloth.receiveShadow = true;
    for (const o of [this.cloth, this.rods]) {
      o.frustumCulled = o.visible = false;
      o.count = 0;
      o.setColorAt(0, this.colors[0]);
      this.root.add(o);
    }
  }

  /** at：人的矩陣；hand：左手握傘的位置；size：人的大小；seed 決定顏色與晃動的節奏 */
  add(at4: THREE.Matrix4, hand: THREE.Vector3, size: number, seed: number, time: number, wind: number): void {
    if (this.count >= this.max) return;
    const gust = (0.05 + 0.04 * Math.sin(time * 2.3 + seed * 1.7)) * Math.min(wind, 3);
    this.m.copy(at4).multiply(this.tilt.makeRotationX(gust)).multiply(this.tilt.makeTranslation(hand.x * size - GRIP.x, hand.y * size - GRIP.y, hand.z * size - GRIP.z));
    const i = this.count++;
    this.cloth.setMatrixAt(i, this.m);
    this.rods.setMatrixAt(i, this.m);
    this.cloth.setColorAt(i, this.colors[seed % this.colors.length]);
    this.rods.setColorAt(i, this.shafts[seed % this.shafts.length]);
  }

  end(): void {
    for (const o of [this.cloth, this.rods]) {
      o.count = this.count;
      o.visible = this.count > 0;
      o.instanceMatrix.needsUpdate = o.instanceColor!.needsUpdate = this.count > 0;
    }
    this.count = 0;
  }

  dispose(): void {
    for (const o of [this.cloth, this.rods]) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
      o.dispose();
    }
    this.root.removeFromParent();
  }
}
const DAILY = [0x20242c, 0x2c3f66, 0x7c2430, 0x4a5a48, 0xc8ccd2, 0x8a6a9c, 0xd0b060];
