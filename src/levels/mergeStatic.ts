import * as THREE from 'three';
import { drain } from '../core/pause';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** 比較材質是不是同一種時要看的欄位；貼圖用 uuid */
const FIELDS = ['type', 'side', 'transparent', 'opacity', 'alphaTest', 'depthWrite', 'vertexColors', 'roughness', 'metalness', 'emissiveIntensity', 'envMapIntensity', 'polygonOffset', 'polygonOffsetFactor', 'flatShading', 'name'] as const;
const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap', 'envMap'] as const;

function sameLook(m: THREE.Material): string {
  // 改寫過 shader 的只和自己合併
  if (m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return m.uuid;
  const o = m as unknown as Record<string, unknown>;
  const hex = (c: unknown) => (c instanceof THREE.Color ? c.toArray().map((v) => v.toFixed(5)).join() : '');
  return [...FIELDS.map((k) => String(o[k])), hex(o.color), hex(o.emissive), ...MAPS.map((k) => (o[k] as THREE.Texture | null | undefined)?.uuid ?? '')].join('|');
}

/**
 * 不會動的小零件（路牌、桿子、螺絲）依材質合併成幾個網格：每個網格都要一次繪製指令，陰影每一級還要再來一次，
 * 幾百根桿子就會讓顯示卡等處理器。依位置分區，鏡頭外的那一區仍然不畫。
 */
export const mergeStatic = (root: THREE.Group, cell = 200): THREE.Group => drain(mergeSteps(root, cell));

export function* mergeSteps(root: THREE.Group, cell = 200): Generator<void, THREE.Group> {
  root.updateMatrixWorld(true);
  const inverse = root.matrixWorld.clone().invert();
  const sets = new Map<string, { list: THREE.Mesh[]; material: THREE.Material }>();
  const at = new THREE.Vector3();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o instanceof THREE.InstancedMesh || o instanceof THREE.SkinnedMesh) return;
    if (Array.isArray(o.material) || o.children.length || !o.visible || o.userData.keep || Object.keys(o.geometry.morphAttributes).length) return;
    at.setFromMatrixPosition(o.matrixWorld);
    const attributes = Object.keys(o.geometry.attributes).sort().join();
    const key = [sameLook(o.material), attributes, o.castShadow, o.receiveShadow, o.renderOrder, o.userData.timer, Math.floor(at.x / cell), Math.floor(at.z / cell)].join('#');
    const set = sets.get(key);
    if (set) set.list.push(o);
    else sets.set(key, { list: [o], material: o.material });
  });
  for (const { list, material } of sets.values()) {
    if (list.length < 2) continue;
    yield;
    const parts = list.map((o) => {
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      const m = o.matrixWorld.clone().premultiply(inverse);
      g.applyMatrix4(m);
      if (m.determinant() < 0) flip(g); // 左右翻轉的零件，面的方向也要翻回來
      return g;
    });
    const merged = mergeGeometries(parts);
    for (const p of parts) p.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, material);
    const { castShadow, receiveShadow, renderOrder, userData } = list[0];
    Object.assign(mesh, { castShadow, receiveShadow, renderOrder, userData: { ...userData } });
    for (const o of list) o.removeFromParent();
    root.add(mesh);
  }
  // 拿掉已經搬空的群組
  const prune = (o: THREE.Object3D): boolean => {
    for (const c of [...o.children]) if (c.type === 'Group' && prune(c)) c.removeFromParent();
    return !o.children.length;
  };
  prune(root);
  root.updateMatrixWorld(true);
  return root;
}

function flip(g: THREE.BufferGeometry): void {
  for (const a of Object.values(g.attributes) as THREE.BufferAttribute[]) {
    const n = a.itemSize;
    for (let i = 0; i < a.count; i += 3)
      for (let k = 0; k < n; k++) {
        const v = a.array[i * n + k];
        a.array[i * n + k] = a.array[(i + 2) * n + k];
        a.array[(i + 2) * n + k] = v;
      }
  }
}
