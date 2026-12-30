import * as THREE from 'three';
import { glowLit, type CabinGlow } from '../vehicle/glbCar';

/**
 * 動漫風的著色：和場景用同一套燈光、陰影、霧（白天、晚上、隧道都會跟著變），
 * 只把受光面和背光面的交界收成俐落的一條線。
 */
export function toon(mat: THREE.MeshStandardMaterial, glow: CabinGlow | null = null): THREE.MeshStandardMaterial {
  mat.roughness = 1;
  mat.metalness = 0;
  if (mat.name === 'skin_head') mat.color.setRGB(0.92, 0.83, 0.78);
  if (mat.name === 'skin') mat.color.setRGB(0.86, 0.73, 0.66); // 手臂常直接曬到太陽
  // 皮膚和白衣服比內裝亮得多，座艙光只留一部分，不然會過曝
  if (glow) glowLit(mat, glow, 0.35);
  const base = mat.onBeforeCompile;
  // 臉的明暗交界往後推：鼻子旁邊才不會有奇怪的影子
  const face = /^(skin_head|eye|lash)$/.test(mat.name);
  const lit = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
    'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
    `float dotNL = smoothstep( ${face ? '-0.45, -0.25' : '0.0, 0.12'}, dot( geometryNormal, directLight.direction ) ) * 0.66;`,
    // 反光照真正的角度算，掠角時才不會爆亮
  ).replace('directSpecular += irradiance *', 'directSpecular += saturate( dot( geometryNormal, directLight.direction ) ) * directLight.color *');
  mat.onBeforeCompile = (s, r) => {
    base.call(mat, s, r);
    s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_pars_fragment>', lit);
  };
  mat.customProgramCacheKey = () => `toon-${face}-${!!glow}`;
  return mat;
}

/** 描邊：同一個網格往外脹一點、只畫背面。眼睛和睫毛不描 */
export function inkOf(m: THREE.SkinnedMesh, glow: CabinGlow | null): THREE.SkinnedMesh | null {
  const from = m.material as THREE.MeshStandardMaterial;
  if (/^(eye|lash)$/.test(from.name)) return null;
  const mat = new THREE.MeshStandardMaterial({ map: from.map, alphaTest: from.alphaTest, side: THREE.BackSide });
  mat.name = `${from.name}_ink`;
  mat.color.setRGB(0.3, 0.2, 0.2);
  toon(mat, glow);
  const base = mat.onBeforeCompile;
  mat.onBeforeCompile = (s, r) => {
    base.call(mat, s, r);
    // 線的粗細隨距離變：近看不會太粗，遠看不會消失
    s.vertexShader = s.vertexShader.replace(
      '#include <project_vertex>',
      'transformed += normalize( objectNormal ) * clamp( length( ( modelViewMatrix * vec4( transformed, 1.0 ) ).xyz ) * 0.0011, 0.0004, 0.0022 );\n#include <project_vertex>',
    );
  };
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => `${key}-ink`;
  const ink = new THREE.SkinnedMesh(m.geometry, mat);
  ink.name = `${m.name}_ink`;
  ink.bind(m.skeleton, m.bindMatrix);
  ink.position.copy(m.position);
  ink.quaternion.copy(m.quaternion);
  ink.scale.copy(m.scale);
  ink.frustumCulled = false;
  ink.receiveShadow = true;
  return ink;
}
