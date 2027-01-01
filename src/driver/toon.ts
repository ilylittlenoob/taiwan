import * as THREE from 'three';
import { glowLit, type CabinGlow } from '../vehicle/glbCar';
import { WEAVE, WEAVE_GLOW, WEAVE_HEAD, WEAVE_VERTEX } from './wardrobe/weave';
import { CLOTHS, EYES, FACES, GLOVES, HAIRS, OUTFITS, SKINS, SUITS, type Look } from './look';

/** 換顏色用的資料：角色設定，加上建模姿勢的手腕位置與下巴高度 */
export interface Dye {
  look: Look;
  wrist: number;
  chin: number;
  bare?: [number, number, number] | null;
}

/** 貼圖原本的膚色（sRGB）：臉三張、身體兩副 */
const SKIN_WAS: Record<string, number> = { a: 0xfcd9bd, b: 0xcd9f88, c: 0xfcdcc6, body_a: 0xf9cbab, body_c: 0xeeb898 };
const linear = (hex: number) => new THREE.Color(hex);
const ratio = (to: THREE.Color, from: THREE.Color) => new THREE.Color(to.r / from.r, to.g / from.g, to.b / from.b);

/** 各材質要加的 shader：在 map 之後改 diffuseColor */
interface Patch { uniforms: Record<string, THREE.IUniform>; code: string; key: string; vertex?: { head: string; body: string }; head?: string }
function dyeing(name: string, d: Dye, ink: boolean): Patch | null {
  if (name.startsWith('weave')) return { uniforms: {}, code: WEAVE + (ink ? '' : WEAVE_GLOW), key: `weave${+ink}`, vertex: WEAVE_VERTEX, head: WEAVE_HEAD };
  const { look } = d;
  const hair = linear(HAIRS[look.hair].color!);
  const tips = look.tips ? linear(HAIRS[look.tips - 1].color!) : hair;
  const face = FACES[look.base].id!;
  const LUM = 'vec3(0.2126, 0.7152, 0.0722)';
  if (name === 'skin' || name === 'skin_head') {
    const was = SKIN_WAS[name === 'skin' ? `body_${face === 'c' ? 'c' : 'a'}` : face];
    const glove = name === 'skin' && look.glove ? linear(GLOVES[look.glove].color!) : null;
    const bare = name === 'skin' ? d.bare : null;
    return {
      uniforms: { ...(bare ? { uBare: { value: new THREE.Vector3(...bare) }, uFlesh: { value: linear(was) } } : {}), uTone: { value: ratio(linear(SKINS[look.skin].color!), linear(was)) }, uHair: { value: hair }, uGlove: { value: glove ?? new THREE.Color() }, uWrist: { value: d.wrist - 0.012 } },
      // 畫在皮膚上的深色衣物不跟著膚色變；透明度記著哪裡是頭髮
      code: `${bare ? 'float limb = max(smoothstep(uBare.x - 0.01, uBare.x - 0.03, vBind.y), max(smoothstep(uBare.y + 0.02, uBare.y + 0.04, vBind.y), smoothstep(0.13, 0.15, abs(vBind.x)))) * smoothstep(uBare.z + 0.0, uBare.z - 0.03, vBind.y) * smoothstep(uWrist - 0.02, uWrist - 0.06, abs(vBind.x));\n diffuseColor.rgb = mix(diffuseColor.rgb, uFlesh * (INKED), limb);'.replace('INKED', ink ? 'vec3(0.3, 0.2, 0.2)' : 'vec3(0.86, 0.73, 0.66)') : ''}
        float l = dot(diffuseColor.rgb, ${LUM});
        vec3 flesh = diffuseColor.rgb * mix(vec3(1.0), uTone, smoothstep(0.07, 0.2, l));
        float scalp = clamp((1.0 - diffuseColor.a) / 0.5, 0.0, 1.0);
        diffuseColor = vec4(mix(flesh, strand(uHair, 0.16), scalp), 1.0);
        ${glove ? 'float g = abs(vBind.x) - uWrist; if (g > 0.0) diffuseColor.rgb = uGlove * (0.72 + 0.28 * smoothstep(0.0, 0.5, l)) * (g < 0.011 ? 1.35 : 1.0) * (g > 0.011 && g < 0.0135 ? 0.5 : 1.0);' : ''}`,
      key: `skin${+!!glove}${+!!bare}${+ink}`,
    };
  }
  if (name === 'hair')
    return {
      uniforms: { uHair: { value: hair }, uTips: { value: tips }, uChin: { value: d.chin } },
      code: `diffuseColor.rgb = strand(mix(uHair, uTips, smoothstep(uChin + 0.06, uChin - 0.2, vBind.y)), dot(diffuseColor.rgb, ${LUM}));`,
      key: 'hair',
    };
  if (name === 'lash')
    return { uniforms: { uHair: { value: hair } }, code: `if (vMapUv.y > 0.5) diffuseColor.rgb = uHair * mix(0.5, 0.9, smoothstep(0.0, 0.4, dot(diffuseColor.rgb, ${LUM})));`, key: 'lash' };
  if (name === 'eye' && look.iris)
    return {
      uniforms: { uIris: { value: linear(EYES[look.iris].color!) } },
      // 虹膜的深淺留著，只換色相；最亮的反光不動
      code: `if (vMapUv.x > 0.5 && vMapUv.y < 0.5) { float l = dot(diffuseColor.rgb, ${LUM}); diffuseColor.rgb = mix(uIris * (0.12 + 2.1 * pow(l, 0.62)), vec3(1.0), smoothstep(0.75, 0.95, l)); }`,
      key: 'iris',
    };
  if (name === 'suit') {
    const [a, b, c, e] = SUITS[look.suit].set.map(linear);
    return {
      uniforms: { uA: { value: a }, uB: { value: b }, uC: { value: c }, uD: { value: e } },
      code: 'vec3 z = clamp(diffuseColor.rgb, 0.0, 1.0); diffuseColor = vec4(mix(mix(mix(uA, uB, z.r), uC, z.g), uD, z.b) * pow(diffuseColor.a / 0.88, 2.2), 1.0);',
      key: 'suit',
    };
  }
  // 衣服：原本的布紋深淺乘上新的顏色
  const outfit = OUTFITS[look.outfit].id;
  const dyed = (k: string) => (look[k] ? linear(CLOTHS[look[k]].color!) : null);
  const was: Record<string, [number, number]> = { tank: [0.045, 0], jeans: [0, 0.5], cloth: face === 'c' ? [0.035, 0.02] : [0.85, 0.035] };
  if (!was[name] || outfit === 'pilot') return null;
  const [top, bottom] = [name === 'jeans' ? null : dyed('top'), name === 'tank' ? null : dyed('bottom')];
  if (!top && !bottom) return null;
  const paint = (c: string, mid: number) => `diffuseColor.rgb = min(${c} * clamp(pow(dot(diffuseColor.rgb, ${LUM}) / ${mid.toFixed(3)}, 0.55), 0.3, 1.5), vec3(0.95));`;
  return {
    uniforms: { uTop: { value: top ?? new THREE.Color() }, uBottom: { value: bottom ?? new THREE.Color() } },
    code: name === 'cloth' ? `if (vMapUv.x < 0.5) { ${top ? paint('uTop', was.cloth[0]) : ''} } else { ${bottom ? paint('uBottom', was.cloth[1]) : ''} }` : name === 'tank' ? paint('uTop', was.tank[0]) : paint('uBottom', was.jeans[1]),
    key: `${name}${+!!top}${+!!bottom}${face === 'c'}`,
  };
}

/** 頭髮貼圖只有深淺，中間值是 0.214（sRGB 0.5）；亮的地方往白色靠，才有光澤 */
const STRAND = `vec3 strand(vec3 c, float l) { float k = pow(l / 0.214, 0.8); return k < 1.0 ? c * mix(0.35, 1.0, k) : min(mix(c, vec3(1.0), 0.16 * (k - 1.0)) * (1.0 + 0.45 * (k - 1.0)), vec3(0.95)); }`;

/** 換顏色：在貼圖之後改。低畫質換成 Lambert 材質時由 cheapen 再套一次（userData.patch） */
export function dye(mat: THREE.Material, d: Dye): void {
  const x = dyeing(mat.name.replace(/_ink$/, ''), d, mat.name.endsWith('_ink'));
  if (mat.name.startsWith('suit') && (mat as THREE.MeshStandardMaterial).map) {
    // 分區的比例不是顏色
    const m = mat as THREE.MeshStandardMaterial;
    m.map = m.map!.clone();
    m.map.colorSpace = THREE.NoColorSpace;
    m.map.needsUpdate = true;
  }
  if (!x) return;
  const patch = (to: THREE.Material) => {
    const base = to.onBeforeCompile;
    const key = to.customProgramCacheKey.bind(to);
    to.onBeforeCompile = (s, r) => {
      base.call(to, s, r);
      Object.assign(s.uniforms, x.uniforms);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 bind;\nvarying vec3 vBind;\n' + (x.vertex?.head ?? '')).replace('#include <begin_vertex>', `#include <begin_vertex>\n vBind = bind; ${x.vertex?.body ?? ''}`);
      const types = Object.entries(x.uniforms).map(([k, u]) => `uniform ${typeof u.value === 'number' ? 'float' : 'vec3'} ${k};`).join('\n');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vBind;\n${types}\n${STRAND}\n${x.head ?? ''}`)
        .replace('#include <map_fragment>', `#include <map_fragment>\n { ${x.code} }`);
    };
    const was = key();
    to.customProgramCacheKey = () => `${was}-${x.key}`;
  };
  patch(mat);
  mat.userData.patch = patch;
}

/**
 * 動漫風的著色：和場景用同一套燈光、陰影、霧（白天、晚上、隧道都會跟著變），
 * 只把受光面和背光面的交界收成俐落的一條線。
 */
export function toon(mat: THREE.MeshStandardMaterial, glow: CabinGlow | null = null, d: Dye | null = null): THREE.MeshStandardMaterial {
  mat.roughness = 1;
  mat.metalness = 0;
  if (mat.name === 'skin_head') mat.color.setRGB(0.92, 0.83, 0.78);
  if (mat.name === 'skin') mat.color.setRGB(0.86, 0.73, 0.66); // 手臂常直接曬到太陽
  // 皮膚和白衣服比內裝亮得多，座艙光只留一部分，不然會過曝
  if (glow) glowLit(mat, glow, 0.35);
  const base = mat.onBeforeCompile;
  // 臉的明暗交界往後推：鼻子旁邊才不會有奇怪的影子
  const face = /^(skin_head|eye|lash|own_head)$/.test(mat.name);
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
  if (d) dye(mat, d);
  return mat;
}

/** 描邊：同一個網格往外脹一點、只畫背面。眼睛和睫毛不描 */
export function inkOf(m: THREE.SkinnedMesh, glow: CabinGlow | null, d: Dye | null = null): THREE.SkinnedMesh | null {
  const from = m.material as THREE.MeshStandardMaterial;
  if (/^(eye|lash)$/.test(from.name)) return null;
  const mat = new THREE.MeshStandardMaterial({ map: from.map, alphaTest: from.alphaTest, side: THREE.BackSide });
  mat.name = `${from.name}_ink`;
  mat.color.setRGB(0.3, 0.2, 0.2);
  toon(mat, glow, d);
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
