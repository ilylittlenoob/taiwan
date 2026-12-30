import * as THREE from 'three';
import { weathered } from '../env/atmosphere';
import type { ModelId } from './models';

/**
 * 路上的車與機車：public/models/traffic.bin.gz（tools/build-traffic.mjs 產生）。
 * 每個模型三級精細度，一個網格一種材質，一台車只要一次繪製指令。車色、粗糙度、金屬、車燈、遮蔽都在頂點上：
 * - aColor：顏色（開根號存）與「換成車色」的比例
 * - aMat：粗糙度、金屬、燈的種類 × 40、環境遮蔽
 * 每台車再給 aLamp：尾燈亮度、頭燈亮度、方向燈（1 左、-1 右、3 兩側）。沒有這個屬性時（路邊停的車）就是不亮。
 */
/** 機車：一般的、電動的 */
export type Bike = 'scooter' | 'escooter';
export const BIKES: readonly Bike[] = ['scooter', 'escooter'];
export type BakedId = ModelId | Bike | 'helmet' | 'cap';
/** 會停在路邊的 */
export type Parkable = ModelId | Bike;
export const LODS = 3;

/** 燈的種類，和 tools/blender/traffic_bake.py 相同 */
export const enum LampKind { None, Head, Tail, Turn, Board, Taxi }

/** 一側車燈的方塊（x 為正的那一側，另一側鏡射），車身座標 */
export interface Lamp { x: number; y: number; z: number; w: number; h: number; d: number }

interface Entry {
  reach: number;
  lods: { v: number; i: number; at: number[] }[];
  head: number[];
  tail: number[];
}

let pack: { head: Record<string, Entry>; bin: ArrayBuffer; base: number } | null = null;

/** 解開後的內容；測試與掃描直接從磁碟給 */
export function setTraffic(bin: ArrayBuffer): void {
  const n = new DataView(bin).getUint32(0, true);
  pack = { head: JSON.parse(new TextDecoder().decode(new Uint8Array(bin, 4, n))), bin, base: 4 + n };
}

export async function loadTraffic(url = './models/traffic.bin.gz'): Promise<void> {
  if (pack) return;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`讀不到車流模型（${res.status}）`);
  const raw = await res.arrayBuffer();
  const [a, b] = new Uint8Array(raw, 0, 2);
  // 伺服器可能已經解開了（Content-Encoding）
  setTraffic(a === 0x1f && b === 0x8b ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : raw);
}

const entry = (id: BakedId): Entry => {
  if (!pack) throw new Error('車流模型還沒載入（loadTraffic）');
  return pack.head[id];
};

/** 模型的網格（底部在 y = 0，車頭朝 +Z）。每次都是新的，用完要自己 dispose */
export function bakedGeometry(id: BakedId, lod: number): THREE.BufferGeometry {
  const { reach, lods } = entry(id);
  const { v, i, at } = lods[Math.min(lod, lods.length - 1)];
  const { bin, base } = pack!;
  const packed = new Int16Array(bin, base + at[0], v * 4);
  const pos = new Float32Array(v * 3);
  for (let k = 0; k < v; k++) for (let j = 0; j < 3; j++) pos[k * 3 + j] = (packed[k * 4 + j] / 32767) * reach;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bin, base + at[1], v * 4), 4, true));
  g.setAttribute('aColor', new THREE.BufferAttribute(new Uint8Array(bin, base + at[2], v * 4), 4, true));
  g.setAttribute('aMat', new THREE.BufferAttribute(new Uint8Array(bin, base + at[3], v * 4), 4, true));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, base + at[4], i), 1));
  return g;
}

export function bakedLamps(id: BakedId): { head: Lamp; tail: Lamp } {
  const { head, tail } = entry(id);
  const box = ([x0, y0, z0, x1, y1, z1]: number[], dir: 1 | -1): Lamp => ({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: dir > 0 ? z1 : z0, w: x1 - x0, h: y1 - y0, d: 0.06 });
  return { head: box(head, 1), tail: box(tail, -1) };
}

/** 材質：全部模型共用一個。cheap 用沒有反射的版本（低畫質） */
export function bakedMaterial(cheap = false): THREE.MeshStandardMaterial | THREE.MeshLambertMaterial {
  const mat = cheap ? new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1, side: THREE.DoubleSide });
  weathered(mat, 'object');
  patch(mat);
  mat.userData.patch = patch;
  return mat;
}

function patch(mat: THREE.Material): void {
  const before = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (s, r) => {
    before.call(mat, s, r);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aColor;
        attribute vec4 aMat;
        attribute vec3 aLamp;
        varying vec3 vPaint;
        varying vec3 vSurf;
        varying vec3 vGlow;`)
      .replace('#include <color_vertex>', /* glsl */ `#include <color_vertex>
        vPaint = aColor.rgb * aColor.rgb;
        #ifdef USE_INSTANCING_COLOR
          vPaint = mix(vPaint, instanceColor.rgb, aColor.a);
        #endif
        vSurf = aMat.xyw;
        {
          float kind = floor(aMat.z * 255.0 / 40.0 + 0.5);
          float night = step(0.01, aLamp.y);
          vGlow = vec3(0.0);
          if (kind == 1.0) vGlow = vec3(1.0, 0.93, 0.8) * aLamp.y;
          else if (kind == 2.0) vGlow = vec3(1.0, 0.03, 0.015) * aLamp.x;
          else if (kind == 3.0 && aLamp.z != 0.0 && (aLamp.z > 2.0 || aLamp.z * position.x > 0.0)) vGlow = vec3(1.0, 0.36, 0.02) * mix(2.2, 3.4, night);
          else if (kind == 4.0) vGlow = vec3(1.0, 0.42, 0.06) * mix(0.35, 1.3, night);
          else if (kind == 5.0) vGlow = vec3(1.0, 0.72, 0.3) * 1.1 * night;
        }`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vPaint;
        varying vec3 vSurf;
        varying vec3 vGlow;`)
      // 減面會讓少數三角形翻面：兩面都畫，亮暗一律用原本的法線
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0').replace('#ifdef DOUBLE_SIDED', '#ifdef NO_FLIP'))
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vPaint * mix(0.55, 1.0, vSurf.z);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vGlow;')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n reflectedLight.indirectDiffuse *= vSurf.z;\n reflectedLight.indirectSpecular *= vSurf.z;');
  };
  mat.customProgramCacheKey = () => `${key()}-baked`;
}
