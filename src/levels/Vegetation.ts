import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, fbm, rng } from '../core/math';
import type { Quality } from '../core/quality';
import { ATMO, weathered } from '../env/atmosphere';
import { buildFirs, type FirModels } from './firs';
import { tint } from './geometry';
import type { RoadPath } from './RoadPath';
import { rockDetail } from './surfaceTextures';
import { forestAt } from './TerrainMesh';
import type { TerrainField } from './TerrainField';
import type { LevelDefinition } from './types';

/** 每段 100 m 一組，鏡頭外或太遠的整組略過 */
const CHUNK = 50;

interface Kind {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** 陰影專用的材質（impostor） */
  depth?: THREE.Material;
  /** 近距離改用的高精度模型 */
  near?: { geometry: THREE.BufferGeometry; material: THREE.Material; within: number };
  /** F3 面板的計時名稱 */
  timer: string;
  /** 每段嘗試的數量 */
  tries: number;
  /** 離中心線的範圍；power 越大越集中在路邊 */
  from: number;
  to: number;
  power: number;
  size: [number, number];
  /** 顯示距離 */
  range: number;
  cast: boolean;
  accept(x: number, z: number, altitude: number, slope: number, roll: number): boolean;
}

/** 冷杉、箭竹、杜鵑與岩石，依海拔、坡度與雜訊散布。 */
export function buildVegetation(def: LevelDefinition, road: RoadPath, field: TerrainField, q: Quality, gl: THREE.WebGLRenderer): { root: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  const base = def.baseAltitude ?? 0;
  const mat = (kind: 'grass' | 'tree' | 'object', side: THREE.Side = THREE.FrontSide, range = 0) =>
    weathered(new THREE.MeshStandardMaterial({ vertexColors: true, side, roughness: 1, flatShading: kind === 'object' }), kind, { range });
  const firs: FirModels | null = q.detailedTrees ? buildFirs(gl) : null;
  let boulder: Kind['near'];
  if (q.terrainDetail) {
    const rockMap = rockDetail();
    const material = weathered(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), 'object', { rock: rockMap });
    material.userData.textures = [rockMap];
    boulder = { geometry: boulderGeometry(), material, within: 90 };
  }
  const flowers = ATMO[16] > 0.5;

  const kinds: Kind[] = [
    {
      geometry: bambooGrass(), material: mat('grass', THREE.DoubleSide, 230), timer: '草叢', tries: Math.round(1500 * q.grass),
      from: 7, to: 34, power: 1.7, size: [0.75, 1.5], range: 230, cast: false,
      accept: (x, z, alt, slope, roll) => slope > 0.72 && fbm(x * 0.05, z * 0.05) > 0.36 && roll > forestAt(alt, x, z) * 0.75,
    },
    {
      geometry: firs?.far.geometry ?? fir(), material: firs?.far.material ?? mat('tree'), depth: firs?.far.depth, near: firs ? { ...firs.near, within: 120 } : undefined, timer: '冷杉',
      tries: Math.round(190 * q.props),
      from: 11, to: 210, power: 1.15, size: [0.7, 1.5], range: firs ? 5000 : 1400 * q.props + 200, cast: true,
      // 森林線以上仍有零星幾棵
      accept: (x, z, alt, slope, roll) => slope > 0.5 && roll < forestAt(alt, x, z) * 0.95 + 0.006,
    },
    {
      geometry: rhododendron(flowers), material: mat('tree'), timer: '杜鵑', tries: Math.round(60 * q.props),
      from: 8.5, to: 70, power: 1.4, size: [0.6, 1.5], range: 420, cast: true,
      accept: (x, z, alt, slope, roll) => slope > 0.62 && fbm(x * 0.03 + 31, z * 0.03) > 0.55 && roll > forestAt(alt, x, z) * 0.8,
    },
    {
      geometry: rock(), material: mat('object'), near: boulder, timer: '岩石', tries: Math.round(70 * q.props),
      from: 7.5, to: 90, power: 1.3, size: [0.25, 1.9], range: 500, cast: true,
      // 陡坡上的碎石較密，草坡上只有零星露頭
      accept: (_x, _z, _alt, slope, roll) => roll < (slope < 0.75 ? 0.75 : 0.1),
    },
  ];

  // impostor 很便宜，遠處山坡也種上樹
  if (firs)
    kinds.push({
      geometry: firs.far.geometry, material: firs.far.material, timer: '遠方冷杉', tries: 420,
      from: 210, to: 900, power: 1.2, size: [0.8, 1.5], range: 5000, cast: false,
      accept: (x, z, alt, slope, roll) => slope > 0.45 && roll < forestAt(alt, x, z) * 0.95 + 0.004,
    });

  const r = rng(1234);
  const up = new THREE.Vector3(0, 1, 0);
  const m = new THREE.Matrix4();
  for (const k of kinds) {
    if (!k.tries) continue;
    for (let start = 0; start < road.segments; start += CHUNK) {
      const list: THREE.Matrix4[] = [];
      for (let t = 0; t < k.tries; t++) {
        const side = r() < 0.5 ? -1 : 1;
        const off = k.from + r() ** k.power * (k.to - k.from);
        const roll = r();
        const spin = r() * 6.28;
        const size = k.size[0] + r() ** 2 * (k.size[1] - k.size[0]);
        const [x, , z] = road.point(Math.floor(start + r() * CHUNK), side * off);
        const g = field.sample(x, z);
        // 內側急彎會把點推到另一段路上；停車場也不種
        if (g.distance < k.from - 0.5 || g.flat > 0.02) continue;
        const slope = 2 / Math.hypot(field.sample(x + 2, z).height - g.height, field.sample(x, z + 2).height - g.height, 2);
        if (!k.accept(x, z, g.height + base, slope, roll)) continue;
        // 10.5 m 以內的坡面是內插的，略微埋深避免懸空
        const sink = g.distance < 10.5 ? 0.25 : k.from > 100 ? 0.8 : 0.05;
        m.compose(new THREE.Vector3(x, g.height - sink, z), new THREE.Quaternion().setFromAxisAngle(up, spin), new THREE.Vector3(size, size * (0.85 + roll * 0.3), size));
        list.push(m.clone());
      }
      if (!list.length) continue;
      const center = list.reduce((c, x) => c.add(new THREE.Vector3().setFromMatrixPosition(x)), new THREE.Vector3()).divideScalar(list.length);
      const make = (geometry: THREE.BufferGeometry, material: THREE.Material, from: number, range: number) => {
        const mesh = new THREE.InstancedMesh(geometry, material, list.length);
        list.forEach((x, i) => mesh.setMatrixAt(i, x));
        mesh.receiveShadow = true;
        mesh.castShadow = k.cast;
        Object.assign(mesh.userData, { from, range, center, timer: k.timer });
        group.add(mesh);
        return mesh;
      };
      const mesh = make(k.geometry, k.material, k.near?.within ?? 0, k.range);
      if (k.depth) mesh.customDepthMaterial = k.depth;
      if (k.near) make(k.near.geometry, k.near.material, 0, k.near.within);
    }
  }
  return { root: group, dispose: () => firs?.dispose() };
}

/** 玉山箭竹：一叢細葉，根部暗、葉尖亮 */
function bambooGrass(): THREE.BufferGeometry {
  const r = rng(8);
  const pos: number[] = [];
  const normal: number[] = [];
  const col: number[] = [];
  for (let i = 0; i < 16; i++) {
    const a = r() * Math.PI * 2;
    const lean = 0.12 + r() * 0.38;
    const h = 0.4 + r() * 0.4;
    const [dx, dz] = [Math.cos(a), Math.sin(a)];
    const root = r() * 0.32;
    const [bx, bz] = [dx * root, dz * root];
    const w = 0.028 + r() * 0.02;
    pos.push(bx - dz * w, -0.2, bz + dx * w, bx + dz * w, -0.2, bz - dx * w, bx + dx * lean, h, bz + dz * lean);
    for (let k = 0; k < 3; k++) normal.push(0, 1, 0); // 法線朝上，受光與地面一致
    const t = r();
    col.push(0.075, 0.125, 0.032, 0.075, 0.125, 0.032, 0.22 + t * 0.12, 0.34 + t * 0.05, 0.09);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** 台灣冷杉：尖塔形，枝葉一層層往上縮 */
function fir(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [tint(new THREE.CylinderGeometry(0.1, 0.2, 2.4, 5, 1, true).translate(0, 1, 0), 0x3b2c20)];
  const tiers = 6;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const cone = new THREE.ConeGeometry(1.75 * (1 - t * 0.78), 2.5 - t * 0.7, 7, 1, true).rotateY(i * 0.7);
    parts.push(tint(cone.translate(0, 1.9 + t * 6.6, 0), new THREE.Color(0.018, 0.045, 0.026).lerp(new THREE.Color(0.05, 0.1, 0.05), t)));
  }
  return mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
}

/** 高山杜鵑：半球形灌叢，花期時開滿粉白色的花 */
function rhododendron(bloom: boolean): THREE.BufferGeometry {
  const r = rng(19);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const s = 0.4 + r() * 0.35;
    const blob = new THREE.IcosahedronGeometry(s, 1).scale(1, 0.72, 1);
    parts.push(tint(blob.translate((r() - 0.5) * 0.9, 0.25 + r() * 0.15, (r() - 0.5) * 0.9), new THREE.Color(0.04, 0.085 + r() * 0.03, 0.03)));
  }
  if (bloom)
    for (let i = 0; i < 34; i++) {
      const a = r() * Math.PI * 2;
      const e = 0.25 + r() * 1.2;
      const d = 0.72;
      const f = new THREE.OctahedronGeometry(0.075, 0).translate(Math.cos(a) * Math.cos(e) * d, 0.28 + Math.sin(e) * 0.48, Math.sin(a) * Math.cos(e) * d);
      parts.push(tint(f, new THREE.Color(0.85, 0.36 + r() * 0.35, 0.55 + r() * 0.2)));
    }
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
}

/** 高精度岩塊：用隨機平面切出稜角，再加上細碎起伏 */
function boulderGeometry(): THREE.BufferGeometry {
  const r = rng(88);
  const soft = new THREE.IcosahedronGeometry(0.72, 9);
  soft.deleteAttribute('uv');
  soft.deleteAttribute('normal');
  const g = mergeVertices(soft);
  const cuts = Array.from({ length: 15 }, () => ({ n: new THREE.Vector3(r() - 0.5, r() - 0.35, r() - 0.5).normalize(), d: 0.4 + r() * 0.22 }));
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    for (const c of cuts) {
      const over = v.dot(c.n) - c.d;
      if (over > 0) v.addScaledVector(c.n, -over * 0.94);
    }
    const rough = 1 + (fbm(v.x * 7 + 9, v.y * 7 + v.z * 5 + 3, 4) - 0.5) * 0.16;
    p.setXYZ(i, v.x * rough * 1.45, clamp(v.y * rough * 1.05, -0.25, 1), v.z * rough * 1.25);
  }
  g.computeVertexNormals();
  return tint(g, new THREE.Color(0.34, 0.33, 0.3));
}

/** 灰色岩塊 */
function rock(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(0.7, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = 0.7 + 0.6 * fbm(p.getX(i) * 1.9 + 7, p.getY(i) * 1.9 + p.getZ(i) * 2.3 + 3, 2);
    p.setXYZ(i, p.getX(i) * k * 1.2, clamp(p.getY(i) * k * 0.8, -0.25, 1), p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return tint(g, new THREE.Color(0.24, 0.235, 0.22));
}
