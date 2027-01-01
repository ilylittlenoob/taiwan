import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { bodyBase, type CarSpec } from './cars';

/**
 * Blender 做的車（tools/blender/ → public/models/<車>-<級>.glb）組成和 buildCar 一樣的節點結構。
 * y = 0 是地面、車頭朝 +Z。命名規則除了 buildCar.ts 列的以外，還有：
 *   節點：door_L_hinge door_R_hinge（車門軸心：剪刀門繞本地 x 往上掀，一般車門繞 y 往外開）、wing（主動尾翼）、
 *         unit_anchor（車機螢幕的位置，本地 xz 平面、正面朝 +y）、
 *         needle_rpm needle_speed needle_boost needle_oil needle_volt（類比指針，繞本地 z 轉）
 *   材質：pano_screen（儀表螢幕，u 由左到右）、yoke_screen（方向盤中央的小螢幕）、holo_screen（全息投影）
 */

/** 只有近看或坐進車內才看得到的小零件：外面視角不畫 */
export const GLB_CABIN = /^(cabin|steering|door_in)_(stitch|label)/;
/** 車內的零件：材質會被儀表與氣氛燈照亮（發光的材質除外） */
const INSIDE = /^(cabin|steering|door_in|liner)/;

export type CabinGlow = {
  uDash: { value: THREE.Color };
  uToCar: { value: THREE.Matrix4 };
  uFloor: { value: number };
  uGlowAt: { value: THREE.Vector3[] };
  uRoom: { value: THREE.Vector3 };
};
export const cabinGlow = (car: CarSpec): CabinGlow => ({
  uDash: { value: new THREE.Color(0, 0, 0) },
  uToCar: { value: new THREE.Matrix4() },
  uFloor: { value: bodyBase(car) },
  uGlowAt: { value: (car.cabin?.glow.at ?? [[0, 0, 0], [0, 0, 0], [0, 0, 0]]).map((p) => new THREE.Vector3(...p)) },
  uRoom: { value: new THREE.Vector3(...(car.cabin?.glow.room ?? [0.9, -0.8, 1])) },
});

/**
 * 儀表的光照亮駕駛艙：儀表螢幕當成三個小面光源，加上氣氛燈的底光。
 * 直接算在材質裡，不用真的光源，光源數量不變就不會重新編譯所有材質。
 */
export function glowLit(mat: THREE.MeshStandardMaterial, u: CabinGlow, share = 1): void {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uToCar;\nvarying vec3 vIn;\nvarying vec3 vInN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n vIn = (uToCar * modelMatrix * vec4(transformed, 1.0)).xyz;\n vInN = mat3(uToCar) * mat3(modelMatrix) * objectNormal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uDash;\nuniform float uFloor;\nuniform vec3 uGlowAt[3];\nuniform vec3 uRoom;\nvarying vec3 vIn;\nvarying vec3 vInN;')
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        if (uDash.r + uDash.g + uDash.b > 0.001) {
          vec3 p = vec3(vIn.x, vIn.y - uFloor, vIn.z), n = normalize(vInN);
          // 只有車室裡面：車身外側與輪拱不受影響
          float room = smoothstep(uRoom.x, uRoom.x - 0.15, abs(p.x)) * smoothstep(uRoom.z, uRoom.z - 0.15, p.z) * smoothstep(uRoom.y, uRoom.y + 0.2, p.z) * smoothstep(0.1, 0.2, p.y);
          float sum = 0.0;
          for (int i = 0; i < 3; i++) {
            vec3 l = uGlowAt[i] - p;
            float d2 = dot(l, l) + 0.035;
            vec3 dir = l / sqrt(d2);
            sum += (0.25 + 0.75 * max(dot(n, dir), 0.0)) * smoothstep(-0.1, 0.5, dir.z) * 0.05 / d2;
          }
          sum /= sqrt(1.0 + sum * sum * 16.0); // 離光源很近的零件（排檔頭）不會過曝
          reflectedLight.directDiffuse += uDash * ${share.toFixed(2)} * (sum + 0.035) * room * (diffuseColor.rgb * (1.0 - 0.65 * metalnessFactor) + 0.012);
        }`,
      );
  };
  mat.customProgramCacheKey = () => `cabin-glow-${share}`;
}

/** 加法混色，但不動畫面的 alpha（後製會用到） */
const ADD = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } as const;

/** 底盤燈照在路面上的光：車底外圍最亮的柔邊光暈。亮度由 CarVisual 依明暗調整 */
function underglow(car: CarSpec, color: [number, number, number]): THREE.Mesh {
  const { halfWidth: w, front, rear } = car.shape;
  const size = new THREE.Vector2(w + 0.75, (front - rear) / 2 + 0.7);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(...color) }, uPower: { value: 0 }, uSize: { value: size }, uCar: { value: new THREE.Vector2(w - 0.12, (front - rear) / 2 - 0.35) } },
    vertexShader: 'varying vec2 vAt;\nvoid main() { vAt = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `uniform vec3 uColor; uniform float uPower; uniform vec2 uCar; varying vec2 vAt;
      void main() {
        vec2 q = abs(vAt) - uCar;
        float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
        float glow = exp(-abs(d) * (d > 0.0 ? 5.2 : 3.0)) * smoothstep(0.72, 0.3, d);
        gl_FragColor = vec4(uColor * uPower * glow, 1.0);
      }`,
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, ...ADD,
  });
  mat.name = 'underglow';
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size.x * 2, size.y * 2, 1, 1).rotateX(-Math.PI / 2), mat);
  mesh.name = 'ground_glow';
  mesh.position.set(0, 0.03, (front + rear) / 2);
  return mesh;
}

/** 把載入的場景整理成遊戲用的結構；cabin 是座艙光的 uniform */
export function assembleGlb(scene: THREE.Object3D, car: CarSpec, glow: CabinGlow): THREE.Group {
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.name = 'glb_body';
  body.position.y = bodyBase(car);
  root.add(body);
  for (const o of [...scene.children]) (/^(wheel|caliper)_[FR][LR]$/.test(o.name) ? root : body).add(o);

  const seen = new Set<THREE.Material>();
  const inside = new Set<THREE.Material>();
  root.traverse((o) => {
    if (o instanceof THREE.Mesh && INSIDE.test(o.name)) inside.add(o.material as THREE.Material);
  });
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.MeshPhysicalMaterial;
    const small = /_(stitch|label|label_amber|ambient|drl_\w+|indicator|reverse_light|pixel_off)|glass|_screen/.test(o.name);
    o.castShadow = !small && !/^(cabin|steering|door_in)/.test(o.name);
    o.receiveShadow = !small;
    if (seen.has(m)) return;
    seen.add(m);
    if (m.name === 'glass' || m.name === 'lamp_glass') {
      m.transparent = true;
      m.depthWrite = false;
      m.side = THREE.DoubleSide;
      m.envMapIntensity = 1.5;
    } else if (m.name === 'holo_screen') {
      // 全息投影：只加光，不寫 alpha
      Object.assign(m, { transparent: true, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 0, opacity: 1, roughness: 1, ...ADD });
      m.color.setRGB(0, 0, 0);
      m.emissive.setRGB(0, 0, 0);
    } else if (inside.has(m) && !(m.emissive.r + m.emissive.g + m.emissive.b) && !/_screen$/.test(m.name)) glowLit(m, glow);
  });
  if (car.cabin?.under || car.custom) body.add(underglow(car, car.cabin?.under ?? [0, 0, 0]));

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

export const loader = () => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
/** public/ 下的路徑；{lod} 換成級數 */
export const modelPath = (car: CarSpec, lod: number): string => car.modelUrl!.replace('{lod}', String(lod));

export async function loadGlbCar(car: CarSpec, lod: number, glow: CabinGlow): Promise<THREE.Group> {
  const gltf = await loader().loadAsync(import.meta.env.BASE_URL + modelPath(car, lod));
  return assembleGlb(gltf.scene, car, glow);
}

/** 檢查用（Node）：拿掉貼圖再解析 */
export async function parseBare(data: ArrayBuffer): Promise<THREE.Group> {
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
  return (await loader().parseAsync(out.buffer, '')).scene;
}

/** 穿模檢查用（Node）：不讀貼圖 */
export const parseGlbCar = async (car: CarSpec, data: ArrayBuffer): Promise<THREE.Group> => assembleGlb(await parseBare(data), car, cabinGlow(car));
