import * as THREE from 'three';
import type { Parkable } from '../traffic/baked';
import { propKey, type PropTag } from './Breakables';
import type { CityKit } from './kit';

/** 這個距離內（公尺）換成最精細的模型，最多幾台 */
const CLOSE = 22;
const MAX = 30;

interface Shown {
  mesh: THREE.InstancedMesh;
  i: number;
  key: string;
  model: Parkable;
  matrix: THREE.Matrix4;
  color: THREE.Color;
}

/**
 * 路邊停的車：每一小塊依距離換精細度，最近的幾台改用最精細的模型畫
 * （從那一塊的實例裡先縮成零，離開再放回去）。
 */
export class Parked {
  readonly root = new THREE.Group();
  private readonly fine = new Map<Parkable, THREE.InstancedMesh>();
  private shown: Shown[] = [];
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private wait = 0;

  constructor(private readonly kit: CityKit, private readonly lod: readonly [number, number]) {}

  /** meshes：附近各塊停著的車；broken：已經被撞走的 */
  update(eye: THREE.Vector3, meshes: () => Iterable<THREE.InstancedMesh>, broken: ReadonlySet<string> | undefined): void {
    const hit = broken && this.shown.some((s) => broken.has(s.key));
    if (!hit && --this.wait > 0 && eye.distanceToSquared(this.last) < 4) return;
    this.wait = 20;
    this.last.copy(eye);
    const near: { mesh: THREE.InstancedMesh; i: number; d: number; key: string; model: Parkable }[] = [];
    for (const mesh of meshes()) {
      const { at, model, kind } = mesh.userData.prop as PropTag;
      const ball = mesh.boundingSphere!;
      const away = Math.hypot(ball.center.x - eye.x, ball.center.z - eye.z) - ball.radius;
      const geo = this.kit.cars[model!][away < this.lod[1] ? 1 : 2];
      if (mesh.geometry !== geo) mesh.geometry = geo;
      if (away > CLOSE) continue;
      for (let i = 0; i < at.length; i += 5) {
        const d = Math.hypot(at[i] - eye.x, at[i + 2] - eye.z);
        if (d > CLOSE) continue;
        const key = propKey(kind, at[i], at[i + 2]);
        if (!broken?.has(key)) near.push({ mesh, i: i / 5, d, key, model: model! });
      }
    }
    near.sort((a, b) => a.d - b.d);
    near.length = Math.min(near.length, MAX);
    const keep = new Set(near.map((n) => n.key));
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    this.shown = this.shown.filter((s) => {
      if (keep.has(s.key)) return true;
      // 那一塊可能已經釋放了
      if (s.mesh.parent && !broken?.has(s.key)) {
        s.mesh.setMatrixAt(s.i, s.matrix);
        s.mesh.instanceMatrix.needsUpdate = true;
      }
      return false;
    });
    const have = new Set(this.shown.map((s) => s.key));
    for (const { mesh, i, key, model } of near) {
      if (have.has(key)) continue;
      const s: Shown = { mesh, i, key, model, matrix: new THREE.Matrix4(), color: new THREE.Color() };
      mesh.getMatrixAt(i, s.matrix);
      mesh.getColorAt(i, s.color);
      mesh.setMatrixAt(i, zero);
      mesh.instanceMatrix.needsUpdate = true;
      this.shown.push(s);
    }
    for (const m of this.fine.values()) m.count = 0;
    for (const s of this.shown) {
      const m = this.batch(s.model);
      m.setMatrixAt(m.count, s.matrix);
      m.setColorAt(m.count++, s.color);
    }
    for (const m of this.fine.values()) {
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor!.needsUpdate = true;
    }
  }

  /** 先把某些模型的批次建好（要另外處理材質的關卡用） */
  ready(models: readonly Parkable[]): void {
    for (const m of models) this.batch(m);
  }

  private batch(model: Parkable): THREE.InstancedMesh {
    let m = this.fine.get(model);
    if (!m) {
      m = new THREE.InstancedMesh(this.kit.cars[model][0], this.kit.car, MAX);
      m.count = 0;
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      m.setColorAt(0, new THREE.Color());
      m.userData.timer = '街景';
      this.fine.set(model, m);
      this.root.add(m);
    }
    return m;
  }

  dispose(): void {
    for (const m of this.fine.values()) m.dispose();
    this.fine.clear();
    this.shown = [];
    this.root.removeFromParent();
  }
}
