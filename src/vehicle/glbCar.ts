import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { groundOf, type CarSpec } from './cars';

/**
 * Blender 做的車（tools/blender/ → public/models/<車>-<級>.glb）組成和 buildCar 一樣的節點結構。
 * y = 0 是地面、車頭朝 +Z。命名規則除了 buildCar.ts 列的以外，還有：
 *   節點：door_L_hinge door_R_hinge（剪刀門軸心，繞本地 x 往上掀）、wing（主動尾翼）、
 *         unit_anchor（車機螢幕的位置，本地 xz 平面、正面朝 +y）
 *   材質：pano_screen（弧形全景螢幕，u 由左到右）、yoke_screen（方向盤中央的小螢幕）
 */

/** 只有近看或坐進車內才看得到的小零件：外面視角不畫 */
export const GLB_CABIN = /^(cabin|steering|door_in)_(stitch|label)/;
/** 車內的材質：會被儀表與氣氛燈照亮 */
const LIT = /^(leather|leather_grey|suede|interior|stitch|strap|knob|carbon|brushed|gunmetal|trim|liner)$/;

export type CabinGlow = { uDash: { value: THREE.Color }; uToCar: { value: THREE.Matrix4 }; uFloor: { value: number } };
export const cabinGlow = (): CabinGlow => ({ uDash: { value: new THREE.Color(0, 0, 0) }, uToCar: { value: new THREE.Matrix4() }, uFloor: { value: 0 } });

/**
 * 儀表的光照亮駕駛艙：弧形螢幕當成三個小面光源，加上氣氛燈的底光。
 * 直接算在材質裡，不用真的光源，光源數量不變就不會重新編譯所有材質。
 */
function glowLit(mat: THREE.MeshStandardMaterial, u: CabinGlow): void {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uToCar;\nvarying vec3 vIn;\nvarying vec3 vInN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n vIn = (uToCar * modelMatrix * vec4(transformed, 1.0)).xyz;\n vInN = mat3(uToCar) * mat3(modelMatrix) * objectNormal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uDash;\nuniform float uFloor;\nvarying vec3 vIn;\nvarying vec3 vInN;')
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        if (uDash.r + uDash.g + uDash.b > 0.001) {
          vec3 p = vec3(vIn.x, vIn.y - uFloor, vIn.z), n = normalize(vInN);
          // 只有車室裡面：車身外側與輪拱不受影響
          float room = smoothstep(0.95, 0.80, abs(p.x)) * smoothstep(1.05, 0.9, p.z) * smoothstep(-0.8, -0.6, p.z) * smoothstep(0.1, 0.2, p.y);
          float sum = 0.0;
          for (int i = 0; i < 3; i++) {
            float x = float(i - 1) * 0.4;
            vec3 l = vec3(x, 0.76, 0.38 - 0.46 * x * x) - p;
            float d2 = dot(l, l) + 0.02;
            vec3 dir = l / sqrt(d2);
            sum += (0.25 + 0.75 * max(dot(n, dir), 0.0)) * smoothstep(-0.1, 0.5, dir.z) * 0.05 / d2;
          }
          reflectedLight.directDiffuse += uDash * (sum + 0.035) * room * (diffuseColor.rgb + 0.012);
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'cabin-glow';
}

/** 把載入的場景整理成遊戲用的結構；cabin 是座艙光的 uniform */
export function assembleGlb(scene: THREE.Object3D, car: CarSpec, glow: CabinGlow): THREE.Group {
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.name = 'glb_body';
  body.position.y = groundOf(car);
  root.add(body);
  for (const o of [...scene.children]) (/^(wheel|caliper)_[FR][LR]$/.test(o.name) ? root : body).add(o);

  const seen = new Set<THREE.Material>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.MeshPhysicalMaterial;
    const small = /_(stitch|label|label_amber|ambient|drl_cyan|indicator|reverse_light)|glass|pano_screen|yoke_screen/.test(o.name);
    o.castShadow = !small && !/^(cabin|steering|door_in)/.test(o.name);
    o.receiveShadow = !small;
    if (seen.has(m)) return;
    seen.add(m);
    if (m.name === 'glass' || m.name === 'lamp_glass') {
      m.transparent = true;
      m.depthWrite = false;
      m.side = THREE.DoubleSide;
      m.envMapIntensity = 1.5;
    } else if (LIT.test(m.name)) glowLit(m, glow);
  });

  // 車機螢幕：和車身產生器同樣大小的平面，網址影片用 dashQuad 貼上去
  const anchor = root.getObjectByName('unit_anchor');
  if (anchor) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x050607, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.25 });
    mat.name = 'unit_screen';
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 0.1465), mat);
    mesh.name = 'unit_screen';
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.0006;
    anchor.add(mesh);
  }
  return root;
}

const loader = () => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
/** public/ 下的路徑；{lod} 換成級數 */
export const modelPath = (car: CarSpec, lod: number): string => car.modelUrl!.replace('{lod}', String(lod));

export async function loadGlbCar(car: CarSpec, lod: number, glow: CabinGlow): Promise<THREE.Group> {
  const gltf = await loader().loadAsync(import.meta.env.BASE_URL + modelPath(car, lod));
  return assembleGlb(gltf.scene, car, glow);
}

/** 穿模檢查用（Node）：不讀貼圖 */
export async function parseGlbCar(car: CarSpec, data: ArrayBuffer): Promise<THREE.Group> {
  const view = new DataView(data);
  const size = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, size)));
  for (const m of json.materials ?? []) {
    for (const k of ['normalTexture', 'occlusionTexture', 'emissiveTexture']) delete m[k];
    for (const k of ['baseColorTexture', 'metallicRoughnessTexture']) delete m.pbrMetallicRoughness?.[k];
    delete m.extensions;
  }
  delete json.textures;
  delete json.images;
  const drop = (l?: string[]) => l?.filter((e) => e !== 'EXT_texture_webp');
  json.extensionsUsed = drop(json.extensionsUsed);
  json.extensionsRequired = drop(json.extensionsRequired);
  const text = new TextEncoder().encode(JSON.stringify(json));
  const pad = (4 - (text.length % 4)) % 4;
  const rest = new Uint8Array(data, 20 + size);
  const out = new Uint8Array(20 + text.length + pad + rest.length);
  const head = new DataView(out.buffer);
  head.setUint32(0, 0x46546c67, true);
  head.setUint32(4, 2, true);
  head.setUint32(8, out.length, true);
  head.setUint32(12, text.length + pad, true);
  head.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  out.fill(0x20, 20 + text.length, 20 + text.length + pad);
  out.set(rest, 20 + text.length + pad);
  const gltf = await loader().parseAsync(out.buffer, '');
  return assembleGlb(gltf.scene, car, cabinGlow());
}
