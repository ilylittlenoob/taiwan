import * as THREE from 'three';
import type { Mesh } from './mesh';
import { pack, type Packed } from './pack';

export function geometryOf(m: Mesh | Packed): THREE.BufferGeometry {
  const a = 'half' in m ? m : pack(m.arrays);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(a.position, 3));
  g.setAttribute('normal', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(a.normal, 4), 3, 0, true));
  g.setAttribute('uv', new THREE.BufferAttribute(a.uv, 2));
  // three 只看這個記號分辨半精度浮點數與整數
  const tint = Object.assign(new THREE.InterleavedBuffer(a.half, 4), { isFloat16BufferAttribute: true });
  g.setAttribute('color', new THREE.InterleavedBufferAttribute(tint, 3, 0));
  g.setAttribute('extra', new THREE.Float16BufferAttribute(a.extra, 4));
  g.setIndex(new THREE.BufferAttribute(a.index, 1));
  if (a.ball) g.boundingSphere = new THREE.Sphere(new THREE.Vector3(a.ball[0], a.ball[1], a.ball[2]), a.ball[3]);
  return g;
}
