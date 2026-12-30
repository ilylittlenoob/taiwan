import * as THREE from 'three';
import { drain } from '../core/pause';
import { fbm, lerp, rng, smoothstep } from '../core/math';
import { weathered } from '../env/atmosphere';
import type { Vec3 } from './geometry';
import type { RoadPath } from './RoadPath';
import type { Corridor } from './Corridor';
import type { Side } from './roadside';
import type { TerrainField } from './TerrainField';
import { forestAt } from './TerrainMesh';

/** 每格沿路 8 個取樣點（16 m） */
const CELL = 8;
/** 草叢取高度的斷面位置（離中心線） */
const OFFSETS = [5.58, 7.6, 10.5, 13.8, 16];
const RANGE = 48;
/** 每平方公尺的草葉數 */
const DENSITY = 135;
const FROM = 5.75;
const TO = 15.4;

interface Cell {
  start: number;
  side: Side;
  center: THREE.Vector3;
  mesh: THREE.Mesh | null;
}

/**
 * 鏡頭附近的 3D 草葉。整條路全部存起來太大，所以只產生附近的格子，離開後釋放。
 * 草葉長在路緣坡面的網格上，高度直接由同一份斷面內插，不會懸空。
 */
export class GrassBlades {
  readonly root = new THREE.Group();
  readonly material: THREE.Material;
  private readonly cells: Cell[] = [];
  private making: { c: Cell; steps: Generator<void, THREE.Mesh> } | null = null;
  private readonly blade: THREE.BufferGeometry;

  constructor(
    road: RoadPath,
    private readonly field: TerrainField,
    private readonly corridor: Corridor,
    private readonly base: number,
    private readonly density: number,
  ) {
    const g = (this.blade = new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -0.8, 0.5, 0, 0.8, 0.5, 0, 0, 1, 0], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
    this.material = weathered(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.85 }), 'blade', { range: RANGE });
    for (let start = 0; start + CELL <= road.segments; start += CELL)
      for (const side of [-1, 1] as Side[]) this.cells.push({ start, side, center: new THREE.Vector3(...road.point(start + CELL / 2, side * 10)), mesh: null });
  }

  /** all：一次補齊附近的格子（剛載入或傳送時），否則每幀最多一格 */
  update(camera: THREE.Vector3, all = false): void {
    let budget = all ? 99 : 1;
    for (const c of this.cells) {
      const d = c.center.distanceTo(camera);
      if (d > RANGE + 45 && c.mesh) {
        c.mesh.geometry.dispose();
        c.mesh.removeFromParent();
        c.mesh = null;
      } else if (d < RANGE + 14 && !c.mesh && budget > 0) {
        if (all) this.root.add((c.mesh = drain(this.grow(c))));
        else if (!this.making) this.making = { c, steps: this.grow(c) };
        budget--;
      }
      if (c.mesh) c.mesh.visible = d < RANGE + 14;
    }
    // 一格分成幾幀長
    const job = this.making;
    if (!job) return;
    for (const until = performance.now() + 1; performance.now() < until; ) {
      const r = job.steps.next();
      if (!r.done) continue;
      this.making = null;
      if (job.c.mesh) r.value.geometry.dispose();
      else this.root.add((job.c.mesh = r.value));
      break;
    }
  }

  dispose(): void {
    this.blade.dispose();
  }

  private *grow(c: Cell): Generator<void, THREE.Mesh> {
    const { field } = this;
    const r = rng(c.start * 2 + (c.side > 0 ? 1 : 0) + 77);
    const rows: { section: Vec3[]; cover: number[] }[] = [];
    for (let i = 0; i <= CELL; i++) {
      if (i % 2) yield;
      const section = OFFSETS.map((o) => this.corridor.at(c.side, c.start + i, o));
      // 每個頂點的草叢疏密
      const cover = section.map(([x, y, z], k) => {
        const [a, b] = [section[Math.max(0, k - 1)], section[Math.min(section.length - 1, k + 1)]];
        const steep = Math.abs(b[1] - a[1]) / Math.max(0.1, Math.hypot(b[0] - a[0], b[2] - a[2]));
        const patchy = smoothstep(0.3, 0.5, fbm(x * 0.09 + 2, z * 0.09, 3));
        return smoothstep(1.3, 0.8, steep) * patchy * (1 - forestAt(y + this.base, x, z) * 0.8) * (field.sample(x, z).flat > 0.02 ? 0 : 1);
      });
      rows.push({ section, cover });
    }
    yield;
    const offsets = OFFSETS;
    const want = Math.round((TO - FROM) * CELL * 2 * DENSITY * this.density);
    const base = new Float32Array(want * 4);
    const shape = new Float32Array(want * 4);
    let n = 0;
    for (let i = 0; i < want; i++) {
      if (i % 500 === 499) yield;
      const along = r() * CELL;
      const off = FROM + r() * (TO - FROM);
      const [roll, turn, size, tone] = [r(), r(), r(), r()];
      const a = Math.min(CELL - 1, Math.floor(along));
      const t = along - a;
      let k = 0;
      while (off > offsets[k + 1]) k++;
      const u = (off - offsets[k]) / (offsets[k + 1] - offsets[k]);
      const mix = (f: (row: (typeof rows)[0], j: number) => number) => lerp(lerp(f(rows[a], k), f(rows[a], k + 1), u), lerp(f(rows[a + 1], k), f(rows[a + 1], k + 1), u), t);
      const cover = mix((row, j) => row.cover[j]);
      if (roll > cover) continue;
      const at = [0, 1, 2].map((axis) => mix((row, j) => row.section[j][axis])) as Vec3;
      base.set([at[0] - c.center.x, at[1] - c.center.y, at[2] - c.center.z, turn * 6.28], n * 4);
      // 路邊有人踩踏與除草，較矮
      const tall = (0.2 + size ** 1.6 * 0.5) * (0.45 + 0.55 * cover) * smoothstep(5.2, 8.6, off);
      shape.set([tall, 0.006 + tone * 0.006, 0.15 + turn * 0.5, tone], n * 4);
      n++;
    }
    const g = new THREE.InstancedBufferGeometry();
    g.index = this.blade.index;
    g.setAttribute('position', this.blade.attributes.position);
    g.setAttribute('normal', this.blade.attributes.normal);
    g.setAttribute('aBase', new THREE.InstancedBufferAttribute(base.slice(0, n * 4), 4));
    g.setAttribute('aBlade', new THREE.InstancedBufferAttribute(shape.slice(0, n * 4), 4));
    g.instanceCount = n;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 13);
    const mesh = new THREE.Mesh(g, this.material);
    mesh.position.copy(c.center);
    mesh.updateMatrixWorld();
    mesh.receiveShadow = true;
    mesh.userData.timer = '草葉';
    return mesh;
  }
}
