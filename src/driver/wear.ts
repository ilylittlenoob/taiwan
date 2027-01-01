import * as THREE from 'three';
import type { CabinGlow } from '../vehicle/glbCar';
import { fetchPart, type Body } from './assemble';
import { HELMETS, type Look } from './look';
import { skinned } from './measure';
import type { Rig } from './rig';
import { inkOf, toon, type Dye } from './toon';

/** 頭部的材質：車內視角不畫自己的頭，戴上全罩安全帽時也收起來 */
const HEAD = /^(skin_head|eye|lash|hair|deco|own_head|weave_head)(_ink)?$/;
/** 坐進車裡時收起來的配件：包包、披風、高帽子 */
const STOW = /^weave_stow/;

export interface Dressed {
  heads: THREE.Mesh[];
  lids: THREE.Mesh[];
  stow: THREE.Mesh[];
}

/** 著色、換顏色、描邊、陰影 */
export function dress(body: Body, look: Look, glow: CabinGlow | null, lines: boolean): Dressed {
  const out: Dressed = { heads: [], lids: [], stow: [] };
  const dye: Dye | null = body.foreign ? null : { look, wrist: body.wrist, chin: body.chin, bare: body.bare };
  for (const m of skinned(body.root)) {
    m.frustumCulled = false; // 骨頭動了以後外框不準
    m.castShadow = m.receiveShadow = true;
    const mat = m.material as THREE.MeshStandardMaterial;
    toon(mat, glow, dye); // 晚上儀表的光也照在身上
    if (m.morphTargetInfluences?.length) out.lids.push(m);
    if (mat.name === 'lash') {
      mat.depthWrite = m.castShadow = false;
      m.renderOrder = -1; // 比車窗先畫
    }
    const ink = lines ? inkOf(m, glow, dye) : null;
    if (ink) m.parent!.add(ink);
    for (const o of [m, ink]) if (o && STOW.test((o.material as THREE.Material).name)) out.stow.push(o);
      else if (o && HEAD.test((o.material as THREE.Material).name)) out.heads.push(o);
    if (ink?.morphTargetInfluences?.length) out.lids.push(ink);
  }
  return out;
}

/** 可以穿脫的安全帽（tools/build-helmet.mjs）；原點在兩眼中點 */
export async function loadHelmet(look: Look, lod: number): Promise<THREE.Object3D | null> {
  const color = HELMETS[look.helmet].color;
  if (color === undefined) return null;
  const helmet = (await fetchPart(`models/human/helmet-${lod}.glb`)).clone(true);
  helmet.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = (m.material = (m.material as THREE.MeshStandardMaterial).clone());
    if (mat.name === 'paint_upper') mat.color.setHex(color);
    m.castShadow = true;
  });
  return helmet;
}

const between = new THREE.Vector3();
export function wearHelmet(helmet: THREE.Object3D, rig: Rig): void {
  helmet.position.copy(between.copy(rig.pos('eyeL')).add(rig.pos('eyeR')).multiplyScalar(0.5));
  helmet.quaternion.copy(rig.turn('head'));
}

/** 釋放這個人專用的網格與材質；貼圖是共用的，留著 */
export function undress(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if ((m as THREE.SkinnedMesh).isSkinnedMesh) m.geometry.dispose();
    (m.material as THREE.Material).dispose();
  });
}
