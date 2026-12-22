import * as THREE from 'three';
import { FACADE, patch, type Patch } from '../../city/kit';
import { geometry } from '../../city/CityStream';
import { FLOOR, K, SHEETS, WALLS, type Mesh } from '../../city/tile';
import { clamp, rng, smoothstep } from '../../core/math';
import type { Quality } from '../../core/quality';
import { ATMO, weathered } from '../../env/atmosphere';
import type { TerrainField } from '../TerrainField';
import { Land, type Scenery } from './data';

/** 方塊建築：每個實例的開間數、樓層、種類在 vertex shader 換成外牆座標，窗戶和城市的外牆共用同一段 shader */
const BOX: Patch = {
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

const CELL = 1000;
/** 這個樓層以上的算天際線，整段一直畫著 */
const TALL = 9;

interface Cell {
  x: number;
  z: number;
  list: number[];
  mesh: THREE.InstancedMesh | null;
}

/** 國道兩旁 200 m 到 2 km 的建築、天際線與夜裡的燈光 */
export class SceneryView {
  readonly root = new THREE.Group();
  /** 路旁完整建築（LevelStream 分段建）用的材質 */
  readonly walls: THREE.Material;
  private readonly boxes: THREE.Material;
  private readonly unit = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  private cells: Cell[] = [];
  private lights: THREE.Points | null = null;
  private readonly radius: number;
  private readonly cast: boolean;

  constructor(
    private readonly scenery: Scenery,
    private readonly field: TerrainField,
    private readonly q: Quality,
  ) {
    const make = (p: Patch, vertexColors: boolean) =>
      patch(weathered(q.cheapMaterials ? new THREE.MeshLambertMaterial({ vertexColors }) : new THREE.MeshStandardMaterial({ vertexColors, roughness: 0.85 }), 'object'), p);
    this.walls = make(FACADE, true);
    this.walls.userData.shared = true;
    this.boxes = make(BOX, false);
    this.boxes.userData.shared = true;
    this.radius = clamp(q.stream * 1.35, 1300, 3400);
    this.cast = q.shadowFar > 1000;
    this.unit.deleteAttribute('uv');
    this.unit.clearGroups();
  }

  /** 天際線與燈光分成小步建，換段時才不會卡住 */
  *steps(): Generator<void> {
    const { scenery } = this;
    const cells = new Map<string, Cell>();
    const tall = new Map<string, number[]>();
    const b = scenery.boxes;
    for (let k = 0; k < b.count; k++) {
      if (b.levels[k] >= TALL) {
        const key = `${Math.floor(b.x[k] / 4000)},${Math.floor(b.z[k] / 4000)}`;
        (tall.get(key) ?? tall.set(key, []).get(key)!).push(k);
        continue;
      }
      const [i, j] = [Math.floor(b.x[k] / CELL), Math.floor(b.z[k] / CELL)];
      const key = `${i},${j}`;
      let c = cells.get(key);
      if (!c) cells.set(key, (c = { x: (i + 0.5) * CELL, z: (j + 0.5) * CELL, list: [], mesh: null }));
      c.list.push(k);
    }
    this.cells = [...cells.values()];
    yield;
    for (const list of tall.values())
      for (let i = 0; i < list.length; i += 700) {
        this.root.add(this.build(list.slice(i, i + 700)));
        yield;
      }
    yield* this.glitter(this.q);
  }

  /** 天際線與燈光以外，載入中的方塊數（F3 與測試用） */
  get shown(): number {
    return this.cells.reduce((s, c) => s + (c.mesh?.count ?? 0), 0);
  }

  /** 依鏡頭位置載入與釋放，一次最多建 budget 格；全部建好回傳 true */
  update(x: number, z: number, budget = 1): boolean {
    if (this.lights) {
      this.lights.visible = ATMO[18] > 0.1;
      (this.lights.material as THREE.PointsMaterial).opacity = smoothstep(0.1, 0.8, ATMO[18]);
    }
    const wait: { c: Cell; d: number }[] = [];
    for (const c of this.cells) {
      const d = Math.hypot(Math.max(0, Math.abs(c.x - x) - CELL / 2), Math.max(0, Math.abs(c.z - z) - CELL / 2));
      if (c.mesh && d > this.radius + 300) {
        c.mesh.geometry.dispose();
        c.mesh.dispose();
        c.mesh.removeFromParent();
        c.mesh = null;
      } else if (!c.mesh && d < this.radius) wait.push({ c, d });
    }
    wait.sort((a, b) => a.d - b.d);
    for (const { c } of wait.slice(0, budget)) this.root.add((c.mesh = this.build(c.list)));
    return wait.length <= budget;
  }

  /** 路旁完整建築的一段 */
  houses(m: Mesh): THREE.Mesh {
    const o = new THREE.Mesh(geometry(m), this.walls);
    o.castShadow = o.receiveShadow = true;
    o.userData.timer = '建築';
    return o;
  }

  dispose(): void {
    for (const o of this.root.children as THREE.InstancedMesh[]) {
      o.geometry.dispose();
      if (o instanceof THREE.InstancedMesh) o.dispose();
    }
    this.root.clear();
    (this.lights?.material as THREE.Material | undefined)?.dispose();
    this.unit.dispose();
    this.walls.dispose();
    this.boxes.dispose();
  }

  private build(list: number[]): THREE.InstancedMesh {
    const { boxes: b } = this.scenery;
    const g = new THREE.BufferGeometry();
    for (const k of ['position', 'normal']) g.setAttribute(k, this.unit.getAttribute(k).clone());
    g.setIndex(this.unit.index!.clone());
    const bays = new Float32Array(list.length * 4);
    const floors = new Float32Array(list.length * 3);
    const mesh = new THREE.InstancedMesh(g, this.boxes, list.length);
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    list.forEach((k, i) => {
      const kind = b.kind[k];
      const [x, z, w, d, levels] = [b.x[k], b.z[k], b.w[k], b.d[k], b.levels[k]];
      const r = rng(k * 7 + 3);
      const [cos, sin] = [Math.cos(b.angle[k]), Math.sin(b.angle[k])];
      // 坡地上從最低的角落往下埋，房子不會懸空
      let [lo, hi] = [Infinity, -Infinity];
      for (const [u, v] of [[0, 0], [-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
        const y = this.field.sample(x + cos * u * w - sin * v * d, z + sin * u * w + cos * v * d).height;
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
    });
    g.setAttribute('aBays', new THREE.InstancedBufferAttribute(bays, 4));
    g.setAttribute('aFloors', new THREE.InstancedBufferAttribute(floors, 3));
    mesh.castShadow = this.cast;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    mesh.userData.timer = '遠方建築';
    mesh.updateMatrixWorld(true);
    return mesh;
  }

  /** 夜裡遠近的街燈與窗光：街區每隔一段一點，近的在 2 km 內，遠的到 14 km */
  private *glitter(q: Quality): Generator<void> {
    const r = rng(77);
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    const put = (x: number, z: number, y: number, k: number) => {
      pos.push(x, this.field.sample(x, z).height + y, z);
      c.set(r() < 0.62 ? 0xffb566 : r() < 0.7 ? 0xffe9cc : 0xbfd8ff).multiplyScalar(k * (0.5 + r()));
      col.push(c.r, c.g, c.b);
    };
    const each = function* (g: Scenery['land'], step: number, chance: number, y: number, k: number, skip?: (x: number, z: number) => boolean): Generator<void> {
      let made = 0;
      for (let j = 0; j < g.nz; j += step) {
        if (pos.length - made > 6000) {
          made = pos.length;
          yield;
        }
        for (let i = 0; i < g.nx; i += step) {
          const v = g.data[(j * g.nx + i) * 2];
          if ((v !== Land.Town && v !== Land.Industry) || r() > chance) continue;
          const [x, z] = [g.x + (i + r() * step) * g.cell, g.z + (j + r() * step) * g.cell];
          if (!skip?.(x, z)) put(x, z, y + r() * 5, k);
        }
      }
    };
    const density = clamp(q.props, 0.3, 1);
    yield* each(this.scenery.land, 5, 0.8 * density, 7, 1.4);
    const near = this.scenery.land;
    yield* each(this.scenery.far, 1, 0.3 * density, 9, 1.1, (x, z) => x > near.x && z > near.z && x < near.x + near.nx * near.cell && z < near.z + near.nz * near.cell && near.data[(Math.floor((z - near.z) / near.cell) * near.nx + Math.floor((x - near.x) / near.cell)) * 2] !== 255);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const o = new THREE.Points(g, new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, fog: false, toneMapped: false, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    o.frustumCulled = false;
    o.visible = false;
    o.userData.timer = '城市燈光';
    this.lights = o;
    this.root.add(o);
  }
}
