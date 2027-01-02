import * as THREE from 'three';
import { rng } from '../core/math';
import type { Quality } from '../core/quality';
import { weathered } from '../env/atmosphere';
import { inside, type Meadow, type Site } from './sites';

/** 一隻羊：一群一群散開，站著、吃草、趴著，偶爾走幾步 */
export interface Sheep {
  x: number;
  z: number;
  yaw: number;
  size: number;
  /** 趴著 */
  rest: boolean;
  phase: number;
  /** 走動的範圍中心 */
  home: [number, number];
}

/** 羊的位置（純計算）：在草地裡面、不擋步道、彼此不重疊 */
export function planFlock(site: Site, m: Meadow, slope: (x: number, z: number) => number, seed = 9): Sheep[] {
  const r = rng(seed + Math.round(Math.abs(m.box[0])));
  const out: Sheep[] = [];
  const free = (x: number, z: number, gap: number) =>
    inside(m.poly, x, z) &&
    m.poly.every((a, i) => {
      const b = m.poly[(i + 1) % m.poly.length];
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
      const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
      return Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) > 7;
    }) &&
    !site.paths.some((p) => p.line.some((v) => Math.hypot(v[0] - x, v[2] - z) < p.width / 2 + gap)) &&
    slope(x, z) < 0.5;
  for (let tries = 0; out.length < m.sheep && tries < 400; tries++) {
    const [cx, cz] = [m.box[0] + r() * (m.box[2] - m.box[0]), m.box[1] + r() * (m.box[3] - m.box[1])];
    if (!free(cx, cz, 6)) continue;
    const n = Math.min(m.sheep - out.length, 5 + Math.floor(r() * 9));
    const way = r() * 6.28;
    for (let k = 0; k < n * 4 && out.length < m.sheep; k++) {
      const [a, d] = [r() * 6.28, 1 + Math.sqrt(r()) * 9];
      const [x, z] = [cx + Math.cos(a) * d * 1.5, cz + Math.sin(a) * d];
      if (!free(x, z, 3.4) || out.some((o) => Math.hypot(o.x - x, o.z - z) < 1.5)) continue;
      out.push({ x, z, yaw: way + (r() - 0.5) * 2.6, size: 0.86 + r() * 0.26, rest: r() < 0.2, phase: r(), home: [x, z] });
      if (out.length % n === 0) break;
    }
  }
  return out;
}

const FAR = 700;
const LOD = [0, 14, 60, FAR];
/** 一輪的長度（秒）：大部分時間吃草，中間抬頭看，最後走幾步 */
const CYCLE = 46;

/** 草地上的羊群：三級精細度的實例網格，吃草、走路、趴下由 shader 擺（UV 的 u 是身體的哪一部分） */
export class Flock {
  readonly root = new THREE.Group();
  private readonly meshes: (THREE.InstancedMesh | null)[] = [];
  private readonly mood: THREE.InstancedBufferAttribute[] = [];
  private time = 0;
  private readonly list: Sheep[];
  private readonly cheap: boolean;

  constructor(list: Sheep[], private readonly ground: (x: number, z: number) => number, q: Quality) {
    this.cheap = q.cheapMaterials;
    this.list = list.slice(0, Math.ceil(list.length * Math.min(1, q.props)));
  }

  /** 模型下載好了 */
  dress(models: (THREE.Mesh | null)[], material: THREE.MeshStandardMaterial): void {
    const patch = limber(material);
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    patch(depth);
    const shown = this.cheap ? new THREE.MeshLambertMaterial({ vertexColors: true }) : material;
    if (this.cheap) patch(weathered(shown, 'object'));
    models.forEach((m, k) => {
      if (!m) return void this.meshes.push(null);
      const g = m.geometry.clone();
      m.updateMatrix();
      // 量化過的座標先換成小數，再乘回節點的縮放
      for (const name of ['position', 'normal', 'uv']) {
        const a = g.attributes[name];
        const f = new Float32Array(a.count * a.itemSize);
        for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a.getComponent(i, c);
        g.setAttribute(name, new THREE.BufferAttribute(f, a.itemSize));
      }
      g.applyMatrix4(m.matrix);
      const mood = new THREE.InstancedBufferAttribute(new Float32Array(this.list.length * 4), 4);
      g.setAttribute('aMood', mood);
      const o = new THREE.InstancedMesh(g, shown, this.list.length);
      o.count = 0;
      o.frustumCulled = false;
      // 捲毛比陰影貼圖的格子還小，自己照自己會出現網紋
      o.castShadow = k < 2;
      o.customDepthMaterial = depth;
      this.mood[k] = mood;
      this.meshes.push(o);
      this.root.add(o);
    });
  }

  update(dt: number, eye: THREE.Vector3): void {
    this.time += dt;
    const { meshes } = this;
    if (!meshes.length) return;
    const near = this.list.some((s) => Math.hypot(s.x - eye.x, s.z - eye.z) < FAR);
    for (const m of meshes) if (m) m.visible = near;
    if (!near) return;
    const count = [0, 0, 0];
    for (const s of this.list) {
      const d = Math.hypot(s.x - eye.x, s.z - eye.z);
      if (d > FAR) continue;
      const t = (this.time / CYCLE + s.phase) % 1;
      // 走幾步：繞著自己的位置轉一小圈，走走停停
      const walk = s.rest ? 0 : smooth(t, 0.8, 0.84) * (1 - smooth(t, 0.96, 1));
      const graze = s.rest ? 0 : smooth(t, 0.04, 0.09) * (1 - smooth(t, 0.55, 0.6)) + smooth(t, 0.66, 0.7) * (1 - smooth(t, 0.76, 0.8));
      if (walk > 0) {
        const v = 0.45 * walk * dt;
        // 離家太遠就往回轉
        const back = Math.atan2(s.home[0] - s.x, s.home[1] - s.z);
        const away = Math.hypot(s.home[0] - s.x, s.home[1] - s.z);
        const turn = Math.atan2(Math.sin(back - s.yaw), Math.cos(back - s.yaw));
        s.yaw += (away > 1.2 ? turn * 0.9 : Math.sin(s.phase * 40) * 0.25) * dt * walk;
        if (away < 2.6 || Math.abs(turn) < 1.2) [s.x, s.z] = [s.x + Math.sin(s.yaw) * v, s.z + Math.cos(s.yaw) * v];
      }
      let k = d < LOD[1] ? 0 : d < LOD[2] ? 1 : 2;
      if (!meshes[k]) k = 1;
      const [fx, fz] = [Math.sin(s.yaw), Math.cos(s.yaw)];
      const g = this.ground;
      const [f, b] = [g(s.x + fx * 0.3, s.z + fz * 0.3), g(s.x - fx * 0.35, s.z - fz * 0.35)];
      const [l, r] = [g(s.x + fz * 0.15, s.z - fx * 0.15), g(s.x - fz * 0.15, s.z + fx * 0.15)];
      Z.set(fx * 0.65, f - b, fz * 0.65).normalize();
      // 左右只跟一半的坡度，腳才不會看起來歪掉
      X.set(fz * 0.3, (l - r) * 0.5, -fx * 0.3).normalize();
      Y.crossVectors(Z, X).normalize();
      X.crossVectors(Y, Z);
      M.makeBasis(X, Y, Z).scale(S.setScalar(s.size)).setPosition(s.x, (f + b) / 2 - 0.015, s.z);
      const i = count[k]++;
      meshes[k]!.setMatrixAt(i, M);
      this.mood[k].setXYZW(i, graze, walk, s.rest ? 1 : 0, this.time + s.phase * 60);
    }
    meshes.forEach((m, k) => {
      if (!m) return;
      m.count = count[k];
      m.visible = count[k] > 0;
      m.instanceMatrix.needsUpdate = this.mood[k].needsUpdate = true;
    });
  }
}

const smooth = (t: number, a: number, b: number) => {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
const [X, Y, Z, S, M] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Matrix4()];

/** 關節：部位 1 是頭與頸，2～5 是四條腿 */
const LIMBS = /* glsl */ `
attribute vec4 aMood;
vec3 limbTurn(vec3 p, vec3 o, float a) { float c = cos(a), s = sin(a); vec3 d = p - o; return o + vec3(d.x, d.y * c - d.z * s, d.y * s + d.z * c); }
`;
const POSE = (v: string, origin: boolean) => /* glsl */ `{
  float part = floor(uv.x * 8.0);
  vec3 O = vec3(0.0);
  if (part == 1.0) {
    O = vec3(0.0, 0.79, 0.34);
    float nod = aMood.x * (1.32 + 0.07 * sin(aMood.w * 2.3)) + (1.0 - aMood.x) * 0.07 * sin(aMood.w * 0.6);
    ${v} = ${origin ? `limbTurn(${v}, O, nod)` : `limbTurn(${v}, vec3(0.0), nod)`};
    ${origin ? `${v}.y -= aMood.x * 0.16;` : ''}
  } else if (part > 1.0) {
    float front = part < 4.0 ? 1.0 : 0.0;
    float pair = (part == 2.0 || part == 5.0) ? 0.0 : 3.14159;
    O = vec3(0.0, 0.56, front > 0.5 ? 0.22 : -0.33);
    float swing = aMood.y * 0.42 * sin(aMood.w * 5.2 + pair);
    ${v} = ${origin ? `limbTurn(${v}, O, swing)` : `limbTurn(${v}, vec3(0.0), swing)`};
    ${origin ? `if (aMood.z > 0.5) ${v}.y = 0.05 + ${v}.y * 0.5;` : ''}
  }
  ${origin ? `${v}.y -= aMood.z * (part > 1.0 ? 0.06 : 0.36);` : ''}
}`;

function limber(mat: THREE.Material): (to: THREE.Material) => void {
  const patch = (to: THREE.Material) => {
    const before = to.onBeforeCompile;
    to.onBeforeCompile = (s, r) => {
      before.call(to, s, r);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${LIMBS}`)
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${POSE('objectNormal', false)}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${POSE('transformed', true)}`);
    };
    const key = to.customProgramCacheKey.bind(to);
    to.customProgramCacheKey = () => `${key()}-sheep`;
  };
  patch(mat);
  mat.userData.patch = patch;
  return patch;
}
