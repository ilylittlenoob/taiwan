import * as THREE from 'three';
import { rng } from '../core/math';
import type { RoadPath } from './RoadPath';

export type Vec3 = [number, number, number];

/** 釋放材質，連同它用到的貼圖（three 的 material.dispose 不會釋放貼圖） */
export function freeMaterial(m: THREE.Material): void {
  for (const v of Object.values(m)) if (v && typeof v === 'object' && 'isTexture' in v) (v as THREE.Texture).dispose();
  for (const t of (m.userData.textures as THREE.Texture[] | undefined) ?? []) t.dispose();
  m.dispose();
}

/** 沿道路掃出的帶狀模型。crossSection 的點要由左到右，面才會朝上。 */
export function ribbon(
  road: RoadPath,
  crossSection: (i: number) => Vec3[],
  from = 0,
  to = road.segments,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let m = 0;
  for (let i = from; i <= to; i++) {
    const pts = crossSection(road.wrap(i));
    m = pts.length;
    let u = 0;
    pts.forEach((p, j) => {
      if (j > 0) u += Math.hypot(p[0] - pts[j - 1][0], p[1] - pts[j - 1][1], p[2] - pts[j - 1][2]);
      pos.push(...p);
      uv.push(u, (i / road.segments) * road.length);
    });
  }
  for (let i = 0; i < to - from; i++)
    for (let j = 0; j < m - 1; j++) {
      const a = i * m + j;
      idx.push(a, a + 1, a + m, a + 1, a + m + 1, a + m);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 可重複的顆粒貼圖：粗顆粒（cells 格）上再疊細顆粒，貼近看也清楚 */
export function grain(base: number, spread: number, seed: number, cells = 256, size = 1024): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const r = rng(seed);
  const coarse = Float32Array.from({ length: cells * cells }, () => (r() - 0.5) * spread + (r() > 0.97 ? spread * 0.6 : 0));
  const step = cells / size;
  for (let y = 0; y < size; y++) {
    const [v, ty] = [Math.floor(y * step), (y * step) % 1];
    const [a, b] = [v * cells, ((v + 1) % cells) * cells];
    for (let x = 0; x < size; x++) {
      const [u, tx] = [Math.floor(x * step), (x * step) % 1];
      const n = (u + 1) % cells;
      const c = (coarse[a + u] * (1 - tx) + coarse[a + n] * tx) * (1 - ty) + (coarse[b + u] * (1 - tx) + coarse[b + n] * tx) * ty;
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = base + c + (r() - 0.5) * spread * 0.55;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** 整個模型塗上同一個頂點色，方便合併成單一 mesh */
export function tint(g: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const a = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < a.length; i += 3) c.toArray(a, i);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

export function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, list.length);
  list.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
