import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from '../core/math';
import type { Quality } from '../core/quality';
import { weathered, type Surface } from '../env/atmosphere';
import { tint } from '../levels/geometry';
import { MODEL_LIST, MODELS, modelGeometry, type ModelId } from '../traffic/models';
import { SIGNS } from './tile';

/** 城市共用的材質、招牌貼圖與街景小物的模型。夜間亮度讀 uAtmo[4].z（Environment 每幀更新）。 */

export interface Patch {
  key: string;
  uniforms?: Record<string, { value: unknown }>;
  vertex?: string;
  vertexMain?: string;
  fragment?: string;
  color?: string;
  rough?: string;
  emissive?: string;
}
/** 在 weathered 之上再加一段 shader；低畫質（Lambert）沒有粗糙度，會自動略過 */
export function patch<T extends THREE.Material>(mat: T, p: Patch): T {
  const [compile, key] = [mat.onBeforeCompile, mat.customProgramCacheKey];
  mat.onBeforeCompile = (s, gl) => {
    compile.call(mat, s, gl);
    Object.assign(s.uniforms, p.uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${p.vertex ?? ''}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${p.vertexMain ?? ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${p.fragment ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${p.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${p.rough ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${p.emissive ?? ''}`);
  };
  mat.customProgramCacheKey = () => `${key.call(mat)}-${p.key}`;
  return mat;
}

/** 外牆：依開間與樓層畫窗戶、鐵捲門、店面、浪板；夜裡部分窗戶亮燈 */
export const FACADE: Patch = {
  key: 'facade',
  vertex: 'attribute vec4 facade;\nvarying vec4 vFacade;',
  vertexMain: 'vFacade = facade;',
  fragment: /* glsl */ `varying vec4 vFacade;
float facGlass = 0.0, facLit = 0.0, facMetal = 0.0;
vec3 facGlow = vec3(0.0);
float facBox(vec2 p, vec2 a, vec2 b, vec2 w) { vec2 q = smoothstep(a - w, a + w, p) * (1.0 - smoothstep(b - w, b + w, p)); return q.x * q.y; }`,
  color: /* glsl */ `
  {
    int kind = int(floor(vFacade.z + 0.5));
    vec2 uv = vFacade.xy;
    vec2 fw = max(fwidth(uv), vec2(0.0005));
    float near = 1.0 - smoothstep(0.25, 0.9, max(fw.x, fw.y));
    vec2 cell = floor(uv), f = fract(uv);
    vec2 w = min(fw * 0.7, vec2(0.25));
    float h = atmoHash(cell * vec2(1.7, 2.3) + vFacade.w * 7.31);
    float h2 = atmoHash(cell * vec2(3.1, 1.3) + vFacade.w * 3.77 + 5.0);
    bool wall = kind >= 0 && uv.y >= 0.0;
    vec3 wallCol = diffuseColor.rgb * 0.72;
    // 雨水的污痕：往下拖長，越靠近屋頂越明顯
    if (kind >= 0) wallCol *= 0.86 + 0.2 * atmoNoise(vec2(uv.x * 5.0 + vFacade.w * 9.0, uv.y * 0.6)) - 0.08 * atmoNoise(uv * 3.0);
    float glass = 0.0, frame = 0.0, dark = 0.0;
    vec3 door = vec3(0.0);
    float doorK = 0.0;
    if (wall && (kind == 0 || kind == 6)) {
      // 二丁掛磁磚縫
      float dist = length(vViewPosition);
      vec2 tile = vec2(uv.x * 15.0, uv.y * 48.0);
      vec2 g = abs(fract(tile) - 0.5);
      wallCol *= 1.0 - 0.16 * step(0.43, max(g.x * 0.95, g.y)) * (1.0 - smoothstep(9.0, 26.0, dist));
      if (cell.y < 1.0) {
        // 一樓：鐵捲門、玻璃門或店面
        float open = facBox(f, vec2(0.07, -0.2), vec2(0.93, 0.8), w);
        if (h < 0.55) {
          float slat = 0.86 + 0.14 * sin(uv.y * 170.0) * (1.0 - smoothstep(10.0, 30.0, dist));
          door = mix(vec3(0.42, 0.45, 0.46), h2 < 0.5 ? vec3(0.52, 0.5, 0.45) : vec3(0.3, 0.42, 0.45), 0.6) * slat;
        } else {
          float bar = facBox(vec2(fract(f.x * 3.0), f.y), vec2(0.06, 0.02), vec2(0.94, 0.77), vec2(w.x * 3.0, w.y));
          door = mix(vec3(0.5), vec3(0.07, 0.08, 0.09), bar);
          facGlass = open * bar;
          facLit = open * bar * step(0.35, h2);
          facGlow = vec3(1.0, 0.93, 0.8) * 1.3;
        }
        doorK = open;
      } else {
        glass = facBox(f, vec2(0.16, 0.3), vec2(0.84, 0.8), w);
        float mull = 1.0 - facBox(vec2(fract((f.x - 0.16) / 0.34), 0.5), vec2(0.05, 0.0), vec2(0.95, 1.0), vec2(w.x * 3.0, 0.01));
        frame = facBox(f, vec2(0.13, 0.27), vec2(0.87, 0.83), w) - glass + glass * mull * near;
        // 鐵窗的格子
        if (h2 < 0.45) { vec2 b = abs(fract(vec2(f.x * 9.0, f.y * 11.0)) - 0.5); frame = max(frame, glass * step(0.42, max(b.x, b.y)) * near * 0.85); }
      }
    } else if (wall && kind == 1) {
      glass = facBox(f, vec2(0.1, 0.32), vec2(0.9, 0.84), w);
      frame = facBox(f, vec2(0.0, 0.0), vec2(1.0, 0.1), w) * 0.8;
      if (cell.y < 1.0) { glass = facBox(f, vec2(0.05, 0.05), vec2(0.95, 0.85), w); }
      if (h2 < 0.35) wallCol *= 0.86; // 陽台內側較暗
    } else if (wall && kind == 3) {
      glass = facBox(f, vec2(0.02, 0.28), vec2(0.98, 0.86), w);
      frame = 0.0;
    } else if (wall && kind == 5) {
      glass = facBox(f, vec2(0.06, 0.34), vec2(0.94, 0.82), w);
      frame = facBox(f, vec2(0.0, 0.88), vec2(1.0, 1.0), w) * 0.7;
    } else if (kind == 2 || kind == 7) {
      float ribs = 0.9 + 0.1 * sin(uv.x * 100.0) * (1.0 - smoothstep(0.02, 0.08, fw.x));
      wallCol *= ribs;
      facMetal = 1.0;
      if (wall && kind == 2) {
        glass = facBox(f, vec2(0.12, 0.72), vec2(0.88, 0.88), w) * step(0.4, h);
        if (cell.y < 1.0 && h > 0.7) { doorK = facBox(f, vec2(0.15, -0.2), vec2(0.85, 0.75), w); door = vec3(0.3, 0.36, 0.4); }
      }
    } else if (wall && kind == 4) {
      glass = facBox(f, vec2(0.3, 0.05), vec2(0.7, 0.6), w) * 0.8;
      frame = facBox(f, vec2(0.0, 0.0), vec2(0.08, 1.0), w);
      wallCol = mix(wallCol, vec3(0.45, 0.3, 0.08), frame * 0.7);
      frame = 0.0;
    }
    vec3 pane = mix(vec3(0.05, 0.065, 0.075), vec3(0.16, 0.17, 0.165), h * 0.6);
    if (h2 > 0.7) pane = mix(pane, vec3(0.42, 0.38, 0.32), 0.5); // 窗簾
    diffuseColor.rgb = mix(wallCol, pane, glass);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.62, 0.6), clamp(frame, 0.0, 1.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, door, doorK);
    float seen = glass * (1.0 - clamp(frame, 0.0, 1.0));
    if (seen > 0.0) {
      facGlass = max(facGlass, seen);
      float p = kind == 3 ? 0.55 : kind == 2 || kind == 5 ? 0.12 : 0.42;
      facLit = seen * step(1.0 - p, h);
      facGlow = mix(vec3(1.0, 0.72, 0.4), vec3(0.85, 0.95, 1.0), step(0.6, h2) * 0.85 + (kind == 3 ? 0.15 : 0.0)) * (0.35 + 0.65 * h2);
    }
  }`,
  rough: 'roughnessFactor = mix(mix(roughnessFactor, 0.5, facMetal), 0.12, facGlass);',
  emissive: 'totalEmissiveRadiance += facGlow * facLit * smoothstep(0.15, 0.9, uAtmo[4].z) * 0.9;',
};

/** 方塊建築：每個實例的開間數、樓層、種類在 vertex shader 換成外牆座標，窗戶和城市的外牆共用同一段 shader */
export const BOX: Patch = {
  ...FACADE,
  key: 'facade-box',
  vertex: 'attribute vec4 aBays;\nattribute vec3 aFloors;\nvarying vec4 vFacade;\nvarying vec3 vRoof;',
  vertexMain: /* glsl */ `
  {
    // aBays：寬、深的開間數、種類、亂數；aFloors：地面以下的樓層（負）、樓層數、屋頂顏色
    float up = position.y;
    float along = abs(normal.x) > 0.5 ? (position.z + 0.5) * aBays.y : (position.x + 0.5) * aBays.x;
    vFacade = normal.y > 0.5 ? vec4(0.0, 0.0, -1.0, aBays.w) : vec4(along, mix(aFloors.x, aFloors.y, up), aBays.z, aBays.w);
    float sheet = fract(aFloors.z / 256.0) * 256.0;
    vRoof = vec3(floor(aFloors.z / 65536.0), floor(fract(aFloors.z / 65536.0) * 256.0), sheet) / 255.0;
  }`,
  fragment: `varying vec3 vRoof;\n${FACADE.fragment}`,
  color: `if (vFacade.z < -0.5) diffuseColor.rgb = vRoof * vRoof * 1.2;\n${FACADE.color}`,
};

/** 地面：水田的田埂與每塊田的顏色、草地雜訊。顏色的第 4 個分量是水田的比例 */
const LAND: Patch = {
  key: 'land',
  fragment: 'float landWet = 0.0;',
  color: /* glsl */ `
  {
    vec2 p = vWPos.xz;
    float dist = length(vViewPosition);
    float close = 1.0 - smoothstep(25.0, 90.0, dist);
    float n = atmoNoise(p * 0.9) * 0.5 + atmoNoise(p * 4.3) * 0.5;
    diffuseColor.rgb *= 0.88 + 0.24 * mix(0.5, n, close) + 0.1 * (atmoNoise(p * 0.11) - 0.5);
    // 街區的空地：水泥與柏油一塊一塊拼起來，縫隙較深
    float grey = 1.0 - smoothstep(0.03, 0.12, max(vColor.r, max(vColor.g, vColor.b)) - min(vColor.r, min(vColor.g, vColor.b)));
    if (grey > 0.0) {
      vec2 q = mat2(0.86, -0.51, 0.51, 0.86) * p;
      vec2 cell = floor(q / vec2(11.0, 8.0));
      float k = atmoHash(cell + 4.0);
      vec2 e = min(fract(q / vec2(11.0, 8.0)), 1.0 - fract(q / vec2(11.0, 8.0))) * vec2(11.0, 8.0);
      float fw = max(fwidth(q.x) + fwidth(q.y), 0.02);
      float seam = (1.0 - smoothstep(0.03, 0.03 + fw, min(e.x, e.y))) * min(1.0, 0.08 / fw);
      vec3 pav = mix(vec3(0.19, 0.187, 0.178), vec3(0.135, 0.135, 0.137), smoothstep(0.2, 0.9, k)) * (0.82 + 0.3 * n) * (0.85 + 0.3 * atmoNoise(p * 0.3));
      if (k > 0.9) pav = mix(vec3(0.1, 0.14, 0.05), vec3(0.2, 0.17, 0.11), atmoNoise(p * 0.5)) * (0.7 + 0.6 * n);
      diffuseColor.rgb = mix(diffuseColor.rgb, pav * (1.0 - 0.5 * seam), grey);
    }
    float paddy = smoothstep(0.45, 0.8, vColor.a);
    if (paddy > 0.0) {
      // 每區的田朝向略有不同；一塊田約 25×55 m，四周是 0.5 m 的田埂
      vec2 zone = floor(p / 420.0);
      float a = 0.62 + (atmoHash(zone) - 0.5) * 0.5;
      vec2 q = mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
      vec2 size = vec2(25.0, 55.0);
      q.y += atmoHash(vec2(floor(q.x / size.x), 3.0)) * 40.0;
      vec2 c = floor(q / size);
      vec2 edge = min(fract(q / size), 1.0 - fract(q / size)) * size;
      float e = min(edge.x, edge.y);
      float fw = max(fwidth(q.x) + fwidth(q.y), 0.05);
      float ridge = (1.0 - smoothstep(0.35, 0.35 + fw, e)) * min(1.0, 0.7 / fw);
      float canal = step(0.86, atmoHash(vec2(c.x, 9.0))) * (1.0 - smoothstep(0.5, 0.5 + fw, abs(edge.x - 1.2)));
      float k = atmoHash(c + 1.3);
      // 秧苗、抽穗、成熟、收割後、灌水中
      vec3 crop = k < 0.42 ? vec3(0.13, 0.24, 0.045) : k < 0.66 ? vec3(0.2, 0.29, 0.06) : k < 0.8 ? vec3(0.4, 0.34, 0.1) : k < 0.88 ? vec3(0.3, 0.25, 0.14) : vec3(0.11, 0.13, 0.11);
      float rows = 0.5 + 0.5 * sin(q.x * 25.1);
      crop *= mix(1.0, 0.72 + 0.5 * rows, close * step(k, 0.88) * (1.0 - smoothstep(0.06, 0.16, fwidth(q.x))));
      crop *= 0.9 + 0.2 * n;
      landWet = paddy * step(0.88, k) * (1.0 - ridge);
      crop = mix(crop, vec3(0.2, 0.2, 0.08) * (0.8 + 0.5 * n), ridge);
      crop = mix(crop, vec3(0.05, 0.06, 0.055), canal * (1.0 - ridge));
      diffuseColor.rgb = mix(diffuseColor.rgb, crop, paddy);
    }
  }`,
  rough: 'roughnessFactor = mix(roughnessFactor, 0.08, landWet);',
};

/** 柏油：碎石顆粒、修補與輪跡；橋的混凝土側面不受影響 */
const ASPHALT: Patch = {
  key: 'street',
  color: /* glsl */ `
  {
    vec2 p = vWPos.xz;
    float dist = length(vViewPosition);
    float close = 1.0 - smoothstep(6.0, 35.0, dist);
    float up = step(0.7, vUp);
    float n = atmoNoise(p * 38.0) * 0.6 + atmoNoise(p * 90.0) * 0.4;
    float patched = step(0.8, atmoNoise(floor(p * vec2(0.23, 0.31)) * 7.7)) * step(0.35, atmoNoise(p * 0.05));
    diffuseColor.rgb *= mix(1.0, (0.78 + 0.44 * mix(0.5, n, close)) * (0.9 + 0.2 * atmoNoise(p * 0.23)) * (1.0 - 0.16 * patched), up);
  }`,
};

export interface PropMesh {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** 有的話，每個實例的顏色 */
  tints?: number[];
}

export class CityKit {
  ground: THREE.Material;
  road: THREE.Material;
  marks: THREE.Material;
  walls: THREE.Material;
  readonly detail: THREE.Material;
  /** 沒有加工過的外牆材質（遠方的方塊建築自己加 shader） */
  readonly plain: () => THREE.Material;
  readonly signs: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  readonly wires = new THREE.LineBasicMaterial({ color: 0x1b1d1f });
  readonly plants: THREE.Material;
  readonly props: THREE.Material;
  /** 路燈與號誌的燈面：顏色由 instanceColor 或頂點色決定，不受光 */
  readonly bulbs = new THREE.MeshBasicMaterial({ vertexColors: true });
  readonly lampGlow = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
  /** 路燈照在地面的光暈：不算真的光源，貼著地面加亮 */
  readonly pool = new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -60 });
  readonly geo: Record<'tree' | 'far' | 'palm' | 'bamboo' | 'pole' | 'lamp' | 'lampHead' | 'lampPool' | 'poleLamp' | 'polePool' | 'scooter' | 'scooterTrim' | 'rider' | 'signal' | 'bulb', THREE.BufferGeometry>;
  readonly cars: Partial<Record<ModelId, ReturnType<typeof modelGeometry>>> = {};
  private readonly atlas: THREE.CanvasTexture | null;

  constructor(q: Quality) {
    const make = (kind: Surface, o: THREE.MeshStandardMaterialParameters): THREE.Material => {
      const { roughness, metalness = 0, ...rest } = o;
      return weathered(q.cheapMaterials ? new THREE.MeshLambertMaterial(rest) : new THREE.MeshStandardMaterial({ roughness, metalness, ...rest }), kind);
    };
    this.ground = patch(make('ground', { vertexColors: true, roughness: 1 }), LAND);
    this.road = patch(make('road', { vertexColors: true, roughness: 0.92 }), ASPHALT);
    this.marks = make('paint', { vertexColors: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.walls = patch(make('object', { vertexColors: true, roughness: 0.85 }), FACADE);
    this.plain = () => make('object', { roughness: 0.85 });
    this.detail = make('object', { vertexColors: true, roughness: 0.7, side: THREE.DoubleSide });
    this.plants = make('tree', { vertexColors: true, roughness: 1, side: THREE.DoubleSide });
    this.props = make('object', { vertexColors: true, roughness: 0.55, metalness: 0.2 });
    this.atlas = typeof document === 'undefined' ? null : signAtlas(q.anisotropy);
    this.signs = make('object', { map: this.atlas, roughness: 0.6, emissive: 0xffffff, emissiveMap: this.atlas, emissiveIntensity: 0 }) as CityKit['signs'];
    this.geo = {
      tree: tree(), far: farTree(), palm: palm(), bamboo: bamboo(), pole: pole(), lamp: lamp(), lampHead: lampHead(), lampPool: pool(13, 3.2), poleLamp: boxAt(0.22, 0.06, 0.4, 0, 6.6, 0.35, 0xffffff), polePool: pool(9, 0), scooter: scooter(true), scooterTrim: scooter(false), rider: rider(), signal: signalPole(), bulb: new THREE.SphereGeometry(0.13, 10, 8),
    };
    for (const id of MODEL_LIST) if (MODELS[id].kind === 'car' || MODELS[id].kind === 'suv') this.cars[id] = modelGeometry(id);
  }

  /** 遠方高樓的方塊 */
  boxes(): THREE.Material {
    return patch(this.plain(), BOX);
  }

  setNight(night: number): void {
    const on = THREE.MathUtils.smoothstep(night, 0.1, 0.8);
    this.signs.emissiveIntensity = on * 0.95;
    this.pool.visible = on > 0.02;
    this.pool.color.setRGB(0.34 * on, 0.25 * on, 0.14 * on);
    this.lampGlow.color.setRGB(0.45 + on * 3.2, 0.44 + on * 2.4, 0.42 + on * 1.3);
  }

  dispose(): void {
    for (const m of [this.ground, this.road, this.marks, this.walls, this.detail, this.signs, this.wires, this.plants, this.props, this.bulbs, this.lampGlow, this.pool]) m.dispose();
    this.atlas?.dispose();
    for (const g of Object.values(this.geo)) g.dispose();
    for (const c of Object.values(this.cars)) {
      c.paint.dispose();
      c.trim.dispose();
    }
  }
}

// ── 招牌 ─────────────────────────────────────

/** 虛構的店名與一般行業名稱，不使用真實品牌 */
const SHOPS: [string, string, string, string][] = [
  ['阿美早餐店', '早餐', '#d8352a', '#fff6d8'], ['牛肉麵', '牛肉麵', '#f4c21c', '#b01c12'], ['欣安藥局', '藥局', '#ffffff', '#16834a'], ['機車行', '機車修理', '#1c4fa0', '#ffffff'],
  ['家庭理髮', '理髮', '#e9e4f4', '#7a2a8a'], ['五金百貨', '五金百貨', '#f6e04a', '#1a1a1a'], ['水電行', '水電', '#ffffff', '#1f5fb8'], ['手搖飲料', '茶', '#1d7a55', '#fdf3d0'],
  ['便當快餐', '便當', '#f08a1c', '#ffffff'], ['眼鏡行', '眼鏡', '#12366e', '#ffffff'], ['小吃部', '小吃', '#c8281e', '#ffe9a8'], ['水果行', '水果', '#3a9a38', '#fff27a'],
  ['文具書局', '書局', '#ffffff', '#c03030'], ['通訊行', '手機', '#e02a6a', '#ffffff'], ['鹽酥雞', '鹽酥雞', '#1a1a1a', '#ffcc2a'], ['汽車保養', '保養廠', '#2a2f38', '#ffb52e'],
  ['佛具香舖', '香舖', '#8a1a14', '#f2cf6a'], ['診所', '診所', '#eef7f8', '#0f7a86'], ['麵包坊', '麵包', '#f3e3c8', '#7a4418'], ['洗衣店', '洗衣', '#3aa0d8', '#ffffff'],
  ['米粉貢丸', '貢丸', '#ffffff', '#b8281e'], ['客家小館', '客家菜', '#2c4a86', '#ffffff'], ['電器行', '電器', '#f0f0ee', '#c01818'], ['花店', '花店', '#f7d8e4', '#a01e5a'],
  ['火鍋', '火鍋', '#a81c1c', '#fff0c0'], ['輪胎行', '輪胎', '#f4d022', '#1a1a1a'], ['才藝教室', '補習班', '#1f8a5a', '#ffffff'], ['房屋仲介', '房屋', '#ef6c1a', '#ffffff'],
  ['便利商店 24H', '24H', '#14508c', '#ffffff'], ['便利商店', '便利店', '#0f7f86', '#ffffff'], ['檳榔', '檳榔', '#0f7a30', '#fff24a'], ['檳榔 香菸', '檳榔', '#c0186a', '#fff24a'],
];
const FONT = '"Noto Sans TC","Microsoft JhengHei","PingFang TC","Noto Sans CJK TC",sans-serif';

function signAtlas(anisotropy: number): THREE.CanvasTexture {
  const S = 2048;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const [w, h] = [S / SIGNS.cols, S / 2 / SIGNS.rows];
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  SHOPS.forEach(([name, short, bg, ink], k) => {
    const x = (k % SIGNS.cols) * w;
    const y = Math.floor(k / SIGNS.cols) * h;
    // 橫招約 4.4×1 m：在 4.4:1 的畫布上畫好再壓進格子
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.translate(x, y);
    g.scale(w / 440, h / 100);
    g.fillStyle = bg;
    g.fillRect(0, 0, 440, 100);
    if (k >= SIGNS.store && k < SIGNS.betel) {
      g.fillStyle = '#f5b82a';
      g.fillRect(0, 78, 440, 9);
    } else {
      g.strokeStyle = ink;
      g.lineWidth = 3;
      g.strokeRect(5, 5, 430, 90);
    }
    g.fillStyle = ink;
    g.font = `900 62px ${FONT}`;
    g.fillText(name, 220, 50, 400);
    if (k < SIGNS.store) {
      g.font = `700 13px ${FONT}`;
      g.fillText('TEL 03-000-0000', 220, 88, 200);
    }
    g.restore();
    // 直招約 1×3 m
    g.save();
    g.beginPath();
    g.rect(x, y + S / 2, w, h);
    g.clip();
    g.translate(x, y + S / 2);
    g.scale(w / 100, h / 300);
    g.fillStyle = bg;
    g.fillRect(0, 0, 100, 300);
    g.strokeStyle = ink;
    g.lineWidth = 4;
    g.strokeRect(5, 5, 90, 290);
    g.fillStyle = ink;
    const step = 270 / short.length;
    g.font = `900 ${Math.min(76, step * 0.92)}px ${FONT}`;
    [...short].forEach((ch, q) => g.fillText(ch, 50, 18 + step * (q + 0.5)));
    g.restore();
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

// ── 模型 ─────────────────────────────────────

const merge = (list: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  const flat = list.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'color'].includes(k)) n.deleteAttribute(k);
    return n;
  });
  const out = mergeGeometries(flat)!;
  for (const g of [...list, ...flat]) g.dispose();
  return out;
};
export const boxAt = (w: number, h: number, d: number, x: number, y: number, z: number, c: THREE.ColorRepresentation, rx = 0, rz = 0): THREE.BufferGeometry => {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  if (rz) g.rotateZ(rz);
  return tint(g.translate(x, y, z), c);
};
export const rod = (r0: number, r1: number, h: number, x: number, y: number, z: number, c: THREE.ColorRepresentation, seg = 6): THREE.BufferGeometry => tint(new THREE.CylinderGeometry(r1, r0, h, seg, 1, true).translate(x, y + h / 2, z), c);
export { merge as mergeParts };

/** 一團葉子：球的頂點稍微打亂，底部較暗 */
function blob(r: number, x: number, y: number, z: number, c: number, seed: number, sy = 0.8): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const base = new THREE.Color(c);
  const jitter = new Map<string, number>();
  const rand = rng(seed);
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(2)).join();
    if (!jitter.has(key)) jitter.set(key, 0.82 + rand() * 0.36);
    const k = jitter.get(key)!;
    const v = p.getY(i) / r;
    p.setXYZ(i, x + p.getX(i) * k, y + p.getY(i) * k * sy, z + p.getZ(i) * k);
    const s = (0.62 + 0.38 * (v * 0.5 + 0.5)) * (0.9 + (k - 0.82) * 0.6);
    col.set([base.r * s, base.g * s, base.b * s], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
const tree = () => merge([rod(0.17, 0.1, 2.6, 0, 0, 0, 0x6a5a48, 5), blob(1.7, 0.3, 3.7, 0.1, 0x4d6b2c, 1), blob(1.35, -0.9, 3.2, 0.5, 0x587834, 2), blob(1.2, 0.2, 4.7, -0.6, 0x5f7f38, 3)]);
const farTree = () => {
  const g = new THREE.IcosahedronGeometry(2.4, 0).translate(0, 3, 0);
  const p = g.attributes.position;
  const c = new Float32Array(p.count * 3);
  const base = new THREE.Color(0x4a682c);
  for (let i = 0; i < p.count; i++) base.clone().multiplyScalar(0.6 + (0.45 * p.getY(i)) / 5.4).toArray(c, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return merge([g]);
};
/** 檳榔、大王椰子一類：細長樹幹與垂下的羽狀葉 */
function palm(): THREE.BufferGeometry {
  const list = [rod(0.13, 0.09, 7.5, 0, 0, 0, 0x8a8474, 6), rod(0.1, 0.07, 0.8, 0, 7.4, 0, 0x6f8a3c, 6)];
  const pos: number[] = [];
  const nor: number[] = [];
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * Math.PI * 2 + (k % 2) * 0.2;
    const lift = k % 2 ? 0.5 : 0.95;
    const pt = (t: number, side: number) => {
      const r = 2.3 * t;
      const w = side * 0.34 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.1));
      return [Math.cos(a) * r - Math.sin(a) * w, 8.1 + lift * t * 1.4 - t * t * 2.1 - Math.abs(w) * 0.35, Math.sin(a) * r + Math.cos(a) * w];
    };
    for (let s = 0; s < 3; s++)
      for (const side of [-1, 1]) {
        const [p, q] = [s / 3, (s + 1) / 3];
        pos.push(...pt(p, 0), ...pt(q, 0), ...pt(q, side), ...pt(p, 0), ...pt(q, side), ...pt(p, side));
        for (let i = 0; i < 6; i++) nor.push(0, 1, 0);
      }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return merge([...list, tint(g, 0x5c7a30)]);
}
/** 竹叢 */
function bamboo(): THREE.BufferGeometry {
  const r = rng(12);
  const list: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 6; k++) {
    const [x, z] = [(r() - 0.5) * 2, (r() - 0.5) * 2];
    list.push(rod(0.05, 0.04, 5, x, 0, z, 0x8a9a4a, 4), blob(1.05, x * 1.7, 4.4 + r() * 2.4, z * 1.7, 0x6d8a38, 20 + k, 1.5));
  }
  return merge(list);
}
/** 水泥電線桿：高 9.6 m，橫擔與礙子、部分有變壓器 */
const pole = () => merge([rod(0.17, 0.11, 10.1, 0, 0, 0, 0xa8a49a, 8), boxAt(2.1, 0.09, 0.09, 0, 9.62, 0, 0x8a8f92), ...[-0.9, 0, 0.9].map((x) => rod(0.05, 0.04, 0.16, x, 9.66, 0, 0x7a4a3a, 6)), rod(0.2, 0.2, 0.62, 0.34, 7.9, 0, 0x9aa0a4, 10), boxAt(0.34, 0.5, 0.2, 0, 1.6, 0.2, 0xb8bcb8), boxAt(0.36, 1.2, 0.36, 0, 0.9, 0, 0xd8b82a)]);
/** 路燈：燈臂朝本地 +Z */
const lamp = () => merge([rod(0.1, 0.06, 8.2, 0, 0, 0, 0x9aa2a4, 8), boxAt(0.07, 0.07, 2.2, 0, 8.25, 1.05, 0x9aa2a4), boxAt(0.26, 0.1, 0.7, 0, 8.24, 2.2, 0x8a9294)]);
/** 平貼地面的光暈：中心亮、邊緣漸暗；z 是往道路那一側偏多少 */
function pool(radius: number, z: number): THREE.BufferGeometry {
  const ring = new THREE.RingGeometry(0.01, radius, 20, 5);
  ring.rotateX(-Math.PI / 2).translate(0, 0.32, z);
  const p = ring.attributes.position;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const k = Math.max(0, 1 - Math.hypot(p.getX(i), p.getZ(i) - z) / radius);
    c.fill(k * k, i * 3, i * 3 + 3);
  }
  ring.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return ring;
}
const lampHead = () => merge([boxAt(0.2, 0.03, 0.56, 0, 8.18, 2.2, 0xffffff)]);
/** 號誌：桿子在路邊，橫臂伸向路中（本地 −X），燈面朝 +Z，由左到右是紅、黃、綠 */
export const SIGNAL_LAMPS = { red: [-3.42, 5.6, 0.2], yellow: [-3.0, 5.6, 0.2], green: [-2.58, 5.6, 0.2] } as const;
const signalPole = () => merge([
  rod(0.11, 0.08, 5.8, 0, 0, 0, 0x7d8a86, 8), boxAt(3.7, 0.09, 0.09, -1.8, 5.75, 0, 0x7d8a86), boxAt(1.36, 0.44, 0.26, -3, 5.6, 0.02, 0x1c2422),
  ...Object.values(SIGNAL_LAMPS).map(([x, y]) => boxAt(0.3, 0.05, 0.22, x, y + 0.18, 0.24, 0x1c2422)),
  ...Object.values(SIGNAL_LAMPS).map(([x, y]) => tint(new THREE.CircleGeometry(0.14, 12).translate(x, y, 0.152), 0x0c100f)),
  boxAt(0.34, 0.6, 0.2, 0, 2.6, 0.16, 0x1c2422),
]);
/** 速克達：body 是車身色（實例顏色），其餘固定色。車頭朝 +Z */
function scooter(body: boolean): THREE.BufferGeometry {
  const wheel = (z: number) => tint(new THREE.TorusGeometry(0.19, 0.055, 6, 12).rotateY(Math.PI / 2).translate(0, 0.245, z), 0x1a1b1d);
  return body
    ? merge([boxAt(0.3, 0.34, 0.72, 0, 0.6, -0.42, 0xffffff), boxAt(0.34, 0.62, 0.1, 0, 0.66, 0.42, 0xffffff, -0.28), boxAt(0.2, 0.16, 0.34, 0, 0.5, 0.6, 0xffffff), boxAt(0.3, 0.2, 0.2, 0, 1, 0.4, 0xffffff)])
    : merge([wheel(0.62), wheel(-0.6), boxAt(0.32, 0.08, 0.6, 0, 0.32, 0.08, 0x2a2c2f), boxAt(0.28, 0.12, 0.72, 0, 0.82, -0.38, 0x1d1e20), boxAt(0.62, 0.04, 0.05, 0, 1.06, 0.36, 0x1d1e20), ...[-1, 1].flatMap((k) => [boxAt(0.02, 0.2, 0.02, k * 0.26, 1.16, 0.34, 0x1d1e20), boxAt(0.13, 0.09, 0.02, k * 0.3, 1.28, 0.33, 0x2f3437)]), boxAt(0.18, 0.1, 0.03, 0, 1.0, 0.51, 0xe8eef0), boxAt(0.2, 0.08, 0.03, 0, 0.7, -0.79, 0xa01812), boxAt(0.22, 0.13, 0.02, 0, 0.5, -0.8, 0xf2f2ee), boxAt(0.07, 0.09, 0.42, -0.2, 0.34, -0.62, 0x55585c)]);
}
/** 騎士與安全帽（安全帽、上衣用實例顏色會太單調，直接固定幾種） */
function rider(): THREE.BufferGeometry {
  const skin = 0xc89a78;
  return merge([
    boxAt(0.4, 0.56, 0.24, 0, 1.18, -0.3, 0xffffff, 0.12), ...[-1, 1].flatMap((k) => [boxAt(0.15, 0.15, 0.46, k * 0.12, 0.92, -0.1, 0x2c3442), boxAt(0.13, 0.46, 0.14, k * 0.13, 0.62, 0.14, 0x2c3442), boxAt(0.1, 0.1, 0.56, k * 0.25, 1.22, 0.02, 0xffffff, 0.3), boxAt(0.1, 0.1, 0.12, k * 0.28, 1.1, 0.33, skin)]),
    tint(new THREE.SphereGeometry(0.16, 10, 8).translate(0, 1.62, -0.24), 0xe4e4e0), boxAt(0.2, 0.14, 0.05, 0, 1.6, -0.1, 0x202428),
  ]);
}
