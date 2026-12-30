import * as THREE from 'three';
import { bakedGeometry, bakedMaterial, BIKES, type Bike } from '../traffic/baked';
import type { CrowdLook } from './Crowd';

interface Lamps {
  brake: boolean;
  night: boolean;
  /** 1 右轉、-1 左轉（燈正亮著時才給） */
  signal: number;
}

/** 路上的機車：兩種車、各三級精細度；車燈算在材質裡 */
export class Scooters {
  readonly root = new THREE.Group();
  private readonly mat: THREE.Material;
  private readonly sets: Record<Bike, { mesh: THREE.InstancedMesh; lamp: THREE.InstancedBufferAttribute; count: number }[]>;
  private readonly eye = new THREE.Vector3();

  constructor(private readonly max: number, private readonly look: CrowdLook) {
    this.mat = bakedMaterial(look.cheap);
    this.sets = Object.fromEntries(BIKES.map((id) => [id, [0, 1, 2].map((lod) => {
      const geo = bakedGeometry(id, lod);
      const lamp = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
      geo.setAttribute('aLamp', lamp);
      const mesh = new THREE.InstancedMesh(geo, this.mat, max);
      mesh.setColorAt(0, new THREE.Color());
      mesh.count = 0;
      mesh.visible = mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      this.root.add(mesh);
      return { mesh, lamp, count: 0 };
    })])) as Scooters['sets'];
  }

  begin(eye: THREE.Vector3): void {
    this.eye.copy(eye);
  }

  add(id: Bike, at: THREE.Matrix4, color: THREE.Color, o: Lamps): void {
    const e = at.elements;
    const away = Math.hypot(e[12] - this.eye.x, e[14] - this.eye.z);
    const b = this.sets[id][away < this.look.lod[0] * 1.3 ? 0 : away < this.look.lod[1] * 1.3 ? 1 : 2];
    if (b.count >= this.max) return;
    b.mesh.setMatrixAt(b.count, at);
    b.mesh.setColorAt(b.count, color);
    // 台灣的機車白天也開頭燈
    b.lamp.setXYZ(b.count++, o.brake ? (o.night ? 3.2 : 1.8) : o.night ? 0.9 : 0.3, o.night ? 4 : 1.3, -o.signal);
  }

  end(): void {
    for (const id of BIKES) for (const b of this.sets[id]) {
      b.mesh.count = b.count;
      b.mesh.visible = b.count > 0;
      if (b.count) for (const a of [b.mesh.instanceMatrix, b.mesh.instanceColor!, b.lamp]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, b.count * a.itemSize);
        a.needsUpdate = true;
      }
      b.count = 0;
    }
  }

  dispose(): void {
    for (const id of BIKES) for (const b of this.sets[id]) {
      b.mesh.geometry.dispose();
      b.mesh.dispose();
    }
    this.mat.dispose();
    this.root.removeFromParent();
  }
}
