import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cheapen } from '../core/cheapen';
import type { Quality } from '../core/quality';
import { weathered } from '../env/atmosphere';
import { loader } from '../vehicle/glbCar';
import type { Run, Vec } from './sites';

/**
 * 武嶺亭與觀景平台整修後的樣子（tools/blender/wuling.py 建模）：石牌亭、亂石矮牆與壓頂、灰藍色立柱的欄杆、大面混凝土地坪。
 * 形狀跟著輪廓走的部分在這裡產生，材質與貼圖由 wuling.glb 的樣片（swatch_*）套上去。
 */
export type Skin = 'rubble' | 'concrete' | 'paving' | 'steel';
/** 一張貼圖涵蓋幾公尺（和 wuling.py 的 material(scale) 一致） */
export const SKIN: Record<Skin, { size: number; color: number; roughness: number }> = {
  rubble: { size: 3, color: 0x8b867b, roughness: 0.92 },
  concrete: { size: 3, color: 0x99968e, roughness: 0.88 },
  paving: { size: 3, color: 0x928f87, roughness: 0.8 },
  steel: { size: 0.6, color: 0x34383d, roughness: 0.5 },
};
/** 矮牆：總高 1.13 m，和碰撞體（sites.ts 的 wall 1.15）一致 */
const WALL = { half: 0.15, top: 0.58, cap: 0.68, capHalf: 0.2 };
/** 亭子各級從幾公尺開始換 */
const SWITCH = [0, 9, 45, 160];

/** 貼圖依公尺展開：水平面用 x、z（可以轉向），垂直面沿著牆 */
export function metric(g: THREE.BufferGeometry, size: number, yaw = 0, at: [number, number] = [0, 0]): THREE.BufferGeometry {
  const o = g.index ? g.toNonIndexed() : g;
  if (!o.attributes.normal || g.index) o.computeVertexNormals();
  const [p, n] = [o.attributes.position, o.attributes.normal];
  const uv = new Float32Array(p.count * 2);
  const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
  for (let i = 0; i < p.count; i += 3) {
    const [nx, ny, nz] = [0, 1, 2].map((k) => n.getComponent(i, k));
    const l = Math.hypot(nx, nz) || 1;
    for (let k = i; k < i + 3; k++) {
      const [x, y, z] = [p.getX(k) - at[0], p.getY(k), p.getZ(k) - at[1]];
      if (Math.abs(ny) > 0.7) uv.set([(x * s + z * c) / size, (x * c - z * s) / size], k * 2);
      else uv.set([(x * nz - z * nx) / l / size, y / size], k * 2);
    }
  }
  o.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return o;
}

/** 首尾相連的欄杆段接成一條線 */
function chains(runs: Run[]): Vec[][] {
  const out: Vec[][] = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    const e = last?.[last.length - 1];
    if (e && Math.hypot(e[0] - r.a[0], e[2] - r.a[2]) < 0.05) last.push(r.b);
    else out.push([r.a, r.b]);
  }
  return out;
}

/** 斷面（橫向、高度）沿著線掃過去，轉角斜接，兩端封起來 */
function sweep(line: Vec[], section: [number, number][], smooth = false): THREE.BufferGeometry {
  const dir = (i: number) => {
    const [a, b] = [line[i], line[i + 1]];
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
    return [(b[0] - a[0]) / l, (b[2] - a[2]) / l];
  };
  const rings = line.map((p, i) => {
    const a = dir(Math.max(0, i - 1));
    const b = dir(Math.min(line.length - 2, i));
    const m = [a[0] + b[0], a[1] + b[1]];
    const l = Math.hypot(m[0], m[1]);
    const t = [m[0] / l, m[1] / l];
    const k = 1 / Math.max(0.5, t[0] * b[0] + t[1] * b[1]);
    return section.map(([u, h]) => new THREE.Vector3(p[0] + t[1] * u * k, p[1] + h, p[2] - t[0] * u * k));
  });
  const pos: number[] = [];
  const nor: number[] = [];
  const n = section.length;
  const [cu, ch] = [section.reduce((s, v) => s + v[0], 0) / n, section.reduce((s, v) => s + v[1], 0) / n];
  const [A, B, N] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, soft?: THREE.Vector3[]) => {
    N.crossVectors(A.subVectors(b, a), B.subVectors(c, a)).normalize();
    [a, b, c].forEach((v, i) => {
      pos.push(v.x, v.y, v.z);
      const w = soft ? soft[i] : N;
      nor.push(w.x, w.y, w.z);
    });
  };
  for (let i = 0; i + 1 < rings.length; i++) {
    const [fx, fz] = dir(i);
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      const round = (q: number) => {
        const [u, h] = [section[q][0] - cu, section[q][1] - ch];
        const l = Math.hypot(u, h);
        return new THREE.Vector3((fz * u) / l, h / l, (-fx * u) / l);
      };
      const [a, b, c, d] = [rings[i][k], rings[i + 1][k], rings[i + 1][j], rings[i][j]];
      const [p, q] = smooth ? [round(k), round(j)] : [];
      tri(a, b, c, smooth ? [p!, p!, q!] : undefined);
      tri(a, c, d, smooth ? [p!, q!, q!] : undefined);
    }
  }
  for (const [ring, back] of [[rings[0], false], [rings[rings.length - 1], true]] as const)
    for (let k = 1; k + 1 < n; k++) tri(ring[0], ring[back ? k + 1 : k], ring[back ? k : k + 1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}
// 斷面的順序要讓法線朝外（u 正是行進方向的右手邊）
const rect = (half: number, y0: number, y1: number): [number, number][] => [[-half, y0], [-half, y1], [half, y1], [half, y0]];
const pipe = (r: number, y: number, n = 10): [number, number][] => Array.from({ length: n }, (_, i) => [-Math.cos((i / n) * 2 * Math.PI) * r, y + Math.sin((i / n) * 2 * Math.PI) * r]);

/** 觀景平台的矮牆、壓頂、兩根橫管與立柱的位置 */
export function stoneRail(runs: Run[]): { rubble: THREE.BufferGeometry; concrete: THREE.BufferGeometry; steel: THREE.BufferGeometry; posts: THREE.Matrix4[] } {
  const [rubble, concrete, steel]: THREE.BufferGeometry[][] = [[], [], []];
  const posts: THREE.Matrix4[] = [];
  for (const line of chains(runs)) {
    rubble.push(metric(sweep(line, rect(WALL.half, -0.05, WALL.top)), SKIN.rubble.size));
    concrete.push(metric(sweep(line, rect(WALL.capHalf, WALL.top, WALL.cap)), SKIN.concrete.size));
    // 橫管兩端比矮牆短一點
    const tube = line.map((p) => [...p] as Vec);
    for (const [i, j] of [[0, 1], [tube.length - 1, tube.length - 2]]) {
      const l = Math.hypot(tube[j][0] - tube[i][0], tube[j][2] - tube[i][2]);
      for (const k of [0, 2]) tube[i][k] += ((tube[j][k] - tube[i][k]) / l) * 0.12;
    }
    for (const [r, h] of [[0.045, 1.085], [0.024, 0.88]] as const) steel.push(metric(sweep(tube, pipe(r, h), true), SKIN.steel.size));
    tube.forEach((p, i) => {
      const [a, b] = [tube[Math.max(0, i - 1)], tube[Math.min(tube.length - 1, i + 1)]];
      posts.push(new THREE.Matrix4().makeRotationY(Math.atan2(b[0] - a[0], b[2] - a[2]) + Math.PI / 2).setPosition(p[0], p[1] + WALL.cap, p[2]));
    });
  }
  return { rubble: mergeGeometries(rubble)!, concrete: mergeGeometries(concrete)!, steel: mergeGeometries(steel)!, posts };
}

/** 下載模型，放到掛載點、換上貼圖。關卡已經釋放就丟掉 */
export async function dressWuling(root: THREE.Group, mount: THREE.Group, posts: THREE.Matrix4[], q: Quality): Promise<void> {
  const url = `${import.meta.env.BASE_URL}models/wuling`;
  const fine = q.carLod < 2;
  const [main, near] = await Promise.all([loader().loadAsync(`${url}.glb`), fine ? loader().loadAsync(`${url}-fine.glb`) : null]);
  if (root.userData.gone) return;
  const mats = new Map<string, THREE.MeshStandardMaterial>();
  const use = (o: THREE.Object3D): THREE.Object3D => {
    o.traverse((m) => {
      if (!(m instanceof THREE.Mesh)) return;
      const own = m.material as THREE.MeshStandardMaterial;
      let mat = mats.get(own.name);
      if (!mat) {
        mat = weathered(own, 'object');
        for (const t of [mat.map, mat.normalMap]) if (t) t.anisotropy = q.anisotropy;
        mats.set(own.name, mat);
      }
      m.material = mat;
      m.castShadow = m.receiveShadow = true;
    });
    return o;
  };
  const get = (name: string) => main.scene.getObjectByName(name)!;
  // 先認主檔的材質（有貼圖），精細的那一級沿用
  const levels = [1, 2, 3].map((k) => use(get(`pavilion_${k}`)));
  const lod = new THREE.LOD();
  if (near) lod.addLevel(use(near.scene.getObjectByName('pavilion_0')!), SWITCH[0]);
  levels.forEach((o, k) => lod.addLevel(o, near || k ? SWITCH[k + 1] : 0));
  mount.clear();
  mount.add(lod);

  const post = use(get('post')) as THREE.Mesh;
  const stand = new THREE.InstancedMesh(post.geometry, post.material, posts.length);
  const scale = new THREE.Matrix4().compose(new THREE.Vector3().copy(post.position), post.quaternion, post.scale);
  posts.forEach((m, i) => stand.setMatrixAt(i, m.clone().multiply(scale)));
  stand.castShadow = stand.receiveShadow = true;
  root.add(stand);

  if (q.cheapMaterials) {
    const done = new Map<THREE.Material, THREE.Material>();
    cheapen(mount, done);
    cheapen(stand, done);
  }
  root.traverse((o) => {
    const skin = o.userData.skin as Skin | undefined;
    if (!skin || !(o instanceof THREE.Mesh)) return;
    const from = (get(`swatch_${skin}`) as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const to = o.material as THREE.MeshStandardMaterial;
    for (const t of [from.map, from.normalMap]) if (t) t.anisotropy = q.anisotropy;
    to.map = from.map;
    if ('normalMap' in to) to.normalMap = from.normalMap;
    to.color.setHex(skin === 'steel' ? 0x3c4147 : 0xffffff);
    to.needsUpdate = true;
  });
}
