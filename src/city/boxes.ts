import * as THREE from 'three';
import { drain } from '../core/pause';
import { rng } from '../core/math';
import { FACADE, type Patch } from './kit';
import { FLOOR, K, SHEETS, WALLS } from './tile';

/** 方塊建築：每個實例的開間數、樓層、種類在 vertex shader 換成外牆座標，窗戶和城市的外牆共用同一段 shader */
export const BOX: Patch = {
  ...FACADE,
  key: 'facade-box',
  vertex: 'attribute vec4 aBays;\nattribute vec3 aFloors;\nvarying vec4 vFacade;\nvarying vec3 vRoof;',
  vertexMain: /* glsl */ `
  {
    // aBays：寬、深的開間數、種類、亂數；aFloors：地面以下的樓層（負）、樓層數、屋頂顏色
    float up = position.y;
    float along = abs(normal.x) > 0.5 ? (position.z + 0.5) * aBays.y : (position.x + 0.5) * aBays.x;
    vFacade = normal.y > 0.5 ? vec4(0.0, 0.0, -1.0, aBays.w) : vec4(along, mix(aFloors.x, aFloors.y, up), aBays.z, aBays.w);
    float sheet = fract(aFloors.z / 256.0) * 256.0;
    vRoof = vec3(floor(aFloors.z / 65536.0), floor(fract(aFloors.z / 65536.0) * 256.0), sheet) / 255.0;
  }`,
  fragment: `varying vec3 vRoof;\n${FACADE.fragment}`,
  color: `if (vFacade.z < -0.5) diffuseColor.rgb = vRoof * vRoof * 1.2;\n${FACADE.color}`,
};

/** 方塊建築的資料：中心、寬深、方向（弧度）、樓層、種類 */
export interface Boxes {
  count: number;
  x: ArrayLike<number>;
  z: ArrayLike<number>;
  w: ArrayLike<number>;
  d: ArrayLike<number>;
  angle: ArrayLike<number>;
  levels: ArrayLike<number>;
  kind: ArrayLike<number>;
}

export function unitBox(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  g.deleteAttribute('uv');
  g.clearGroups();
  return g;
}

/** list 裡的建築合成一個 InstancedMesh（國道兩旁與新竹的遠方建築共用） */
export const boxMesh = (...args: Parameters<typeof boxSteps>): THREE.InstancedMesh => drain(boxSteps(...args));

export function* boxSteps(unit: THREE.BufferGeometry, material: THREE.Material, b: Boxes, list: number[], heightAt: (x: number, z: number) => number): Generator<void, THREE.InstancedMesh> {
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal']) g.setAttribute(k, unit.getAttribute(k).clone());
  g.setIndex(unit.index!.clone());
  const bays = new Float32Array(list.length * 4);
  const floors = new Float32Array(list.length * 3);
  const mesh = new THREE.InstancedMesh(g, material, list.length);
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  for (const [i, k] of list.entries()) {
    if (i % 100 === 99) yield;
    const kind = b.kind[k];
    const [x, z, w, d, levels] = [b.x[k], b.z[k], b.w[k], b.d[k], b.levels[k]];
    const r = rng(k * 7 + 3);
    const [cos, sin] = [Math.cos(b.angle[k]), Math.sin(b.angle[k])];
    // 坡地上從最低的角落往下埋，房子不會懸空
    let [lo, hi] = [Infinity, -Infinity];
    for (const [u, v] of [[0, 0], [-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
      const y = heightAt(x + cos * u * w - sin * v * d, z + sin * u * w + cos * v * d);
      [lo, hi] = [Math.min(lo, y), Math.max(hi, y)];
    }
    const f = FLOOR[kind];
    const ground = Math.min(hi, lo + 4);
    const below = ground - lo + 1.5;
    const height = below + levels * f;
    m.makeRotationY(-b.angle[k]).scale(new THREE.Vector3(w, height, d)).setPosition(x, ground - below, z);
    mesh.setMatrixAt(i, m);
    const bay = kind === K.Tin || kind === K.Shed ? 6 : kind === K.Office ? 3.6 : 3.4;
    bays.set([Math.max(1, Math.round(w / bay)), Math.max(1, Math.round(d / bay)), kind, Math.floor(r() * 97) + 0.5], i * 4);
    const sheet = kind === K.Tin || kind === K.Shed || (kind === K.House && r() < 0.3);
    floors.set([-below / f, levels, sheet ? SHEETS[Math.floor(r() * SHEETS.length)] : kind === K.Temple ? 0xb05c26 : 0x96938c], i * 3);
    const pal = WALLS[kind];
    mesh.setColorAt(i, c.set(pal[Math.floor(r() * pal.length)]).multiplyScalar(0.9 + r() * 0.15));
  }
  g.setAttribute('aBays', new THREE.InstancedBufferAttribute(bays, 4));
  g.setAttribute('aFloors', new THREE.InstancedBufferAttribute(floors, 3));
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  mesh.userData.timer = '遠方建築';
  mesh.updateMatrixWorld(true);
  return mesh;
}

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const CELL = 2000;

/** 新竹的天際線：還沒載入的格子裡，高樓先用方塊代替；該格載入後換成完整建築 */
export class Skyline {
  readonly root = new THREE.Group();
  /** 每一格（i_j）的高樓：第幾個網格、第幾個實例、原本的位置 */
  private readonly byTile = new Map<string, { mesh: THREE.InstancedMesh; index: number; matrix: THREE.Matrix4 }[]>();

  /** data：每棟 8 個 int16：x、z（0.5 m）、寬、深（0.1 m）、方向（萬分之一弧度）、樓層、種類、格（i × 64 + j） */
  constructor(data: Int16Array, private readonly material: THREE.Material, heightAt: (x: number, z: number) => number) {
    const n = data.length / 8;
    const col = (k: number, f: number) => Float32Array.from({ length: n }, (_, i) => data[i * 8 + k] * f);
    const b: Boxes = { count: n, x: col(0, 0.5), z: col(1, 0.5), w: col(2, 0.1), d: col(3, 0.1), angle: col(4, 1e-4), levels: col(5, 1), kind: col(6, 1) };
    const cells = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const key = `${Math.floor(b.x[i] / CELL)},${Math.floor(b.z[i] / CELL)}`;
      (cells.get(key) ?? cells.set(key, []).get(key)!).push(i);
    }
    const unit = unitBox();
    for (const list of cells.values()) {
      const mesh = boxMesh(unit, material, b, list, heightAt);
      list.forEach((k, index) => {
        const matrix = new THREE.Matrix4();
        mesh.getMatrixAt(index, matrix);
        const tile = `${data[k * 8 + 7] >> 6}_${data[k * 8 + 7] & 63}`;
        (this.byTile.get(tile) ?? this.byTile.set(tile, []).get(tile)!).push({ mesh, index, matrix });
      });
      this.root.add(mesh);
    }
    unit.dispose();
  }

  /** 該格的完整建築出現（loaded）或釋放 */
  swap(tile: string, loaded: boolean): void {
    for (const { mesh, index, matrix } of this.byTile.get(tile) ?? []) {
      mesh.setMatrixAt(index, loaded ? HIDDEN : matrix);
      mesh.instanceMatrix.addUpdateRange(index * 16, 16);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const o of this.root.children as THREE.InstancedMesh[]) {
      o.geometry.dispose();
      o.dispose();
    }
    this.root.clear();
    this.material.dispose();
  }
}
