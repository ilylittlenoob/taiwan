import * as THREE from 'three';
import type { Quality } from '../core/quality';
import { weathered } from '../env/atmosphere';
import { bakedGeometry, bakedMaterial } from '../traffic/baked';
import { bakeClips, type Clip, CLIPS, ROWS, START, strideOf } from './clips';

/**
 * 路人與機車騎士：public/models/crowd.bin.gz、crowd.webp（tools/build-crowd.mjs 產生）。
 * 一種人、一級精細度是一個實例網格；骨架的動作事先算好放在貼圖裡，由顯示卡查表，所以幾百個人也只有十幾次繪製指令。
 */
interface Entry {
  id: string;
  /** 各部位的平均亮度 */
  tone: number[];
  joints: number[][];
  lods: { v: number; i: number; at: number[] }[];
}
let pack: { bones: string[]; people: Entry[]; bin: ArrayBuffer; base: number } | null = null;
let sheet: ImageBitmap | null = null;

export function setCrowd(bin: ArrayBuffer): void {
  const n = new DataView(bin).getUint32(0, true);
  pack = { ...JSON.parse(new TextDecoder().decode(new Uint8Array(bin, 4, n))), bin, base: 4 + n };
}

export async function loadCrowd(base = './models/'): Promise<void> {
  if (pack) return;
  const [a, b] = await Promise.all([fetch(`${base}crowd.bin.gz`), fetch(`${base}crowd.webp`)]);
  if (!a.ok || !b.ok) throw new Error('讀不到人物模型');
  const raw = await a.arrayBuffer();
  const [x, y] = new Uint8Array(raw, 0, 2);
  sheet = await createImageBitmap(await b.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  setCrowd(x === 0x1f && y === 0x8b ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : raw);
}

export const crowdPack = () => {
  if (!pack) throw new Error('人物模型還沒載入（loadCrowd）');
  return pack;
};
/** 有幾種人 */
export const kinds = (): number => crowdPack().people.length;

export function crowdGeometry(kind: number, lod: number): THREE.BufferGeometry {
  const { people, bin, base } = crowdPack();
  const { v, i, at } = people[kind].lods[lod];
  const short = new Int16Array(bin, base + at[0], v * 4);
  const pos = new Float32Array(v * 3);
  for (let k = 0; k < v; k++) for (let j = 0; j < 3; j++) pos[k * 3 + j] = (short[k * 4 + j] / 32767) * 2;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bin, base + at[1], v * 4), 4, true));
  // 法線的第四個數字是部位
  g.setAttribute('aPart', new THREE.BufferAttribute(new Uint8Array(v).map((_, k) => new Int8Array(bin, base + at[1], v * 4)[k * 4 + 3]), 1));
  g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(bin, base + at[2], v * 2), 2, true));
  g.setAttribute('aBone', new THREE.BufferAttribute(new Uint8Array(bin, base + at[3], v * 4), 4));
  g.setAttribute('aWeight', new THREE.BufferAttribute(new Uint8Array(bin, base + at[4], v * 4), 4, true));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, base + at[5], i), 1));
  return g;
}

/** 全部人的動作貼圖：人物依序往下排 */
export function clipData(): { data: Float32Array<ArrayBuffer>; width: number; height: number } {
  const { bones, people } = crowdPack();
  const row = bones.length * 12;
  const data = new Float32Array(people.length * ROWS * row);
  people.forEach((p, k) => data.set(bakeClips(bones, p.joints), k * ROWS * row));
  return { data, width: bones.length * 3, height: people.length * ROWS };
}

/** 一個人這一幀的樣子 */
export interface Extra {
  kind: number;
  /** 上衣、褲裙、頭髮的顏色；null 用原本的 */
  top: THREE.Color | null;
  bottom: THREE.Color | null;
  hair: THREE.Color | null;
  size: number;
  /** 安全帽：0 沒戴、1 四分之三罩、2 半罩 */
  helmet: 0 | 1 | 2;
  lid?: THREE.Color;
}

const SKIN = /* glsl */ `
  attribute vec4 aBone;
  attribute vec4 aWeight;
  attribute float aPart;
  attribute vec4 aPose; // 第一列、第二列、混合、有沒有戴安全帽
  uniform highp sampler2D uClips;
  uniform vec4 uHead; // 頭的關節
  mat4 bonesAt(float row) {
    mat4 m = mat4(0.0);
    for (int i = 0; i < 4; i++) {
      if (aWeight[i] == 0.0) continue;
      ivec2 p = ivec2(int(aBone[i]) * 3, int(row));
      vec4 a = texelFetch(uClips, p, 0), b = texelFetch(uClips, p + ivec2(1, 0), 0), c = texelFetch(uClips, p + ivec2(2, 0), 0);
      m += aWeight[i] * mat4(a.x, b.x, c.x, 0.0, a.y, b.y, c.y, 0.0, a.z, b.z, c.z, 0.0, a.w, b.w, c.w, 1.0);
    }
    return m;
  }
  mat4 crowdBones() {
    mat4 m = bonesAt(aPose.x);
    if (aPose.z > 0.001) { mat4 n = bonesAt(aPose.y); m = m * (1.0 - aPose.z) + n * aPose.z; }
    return m;
  }
  /** 戴安全帽時頭髮壓進帽子裡 */
  vec3 underHelmet(vec3 p, float part) {
    if (aPose.w < 0.5 || part < 2.5 || part > 3.5) return p;
    vec3 c = uHead.xyz + vec3(0.0, 0.098, -0.004);
    vec3 d = (p - c) / vec3(0.110, 0.118, 0.134);
    d.y = max(d.y, 0.0);
    float l = length(d);
    return l > 1.0 ? vec3(c.x + (p.x - c.x) / l, d.y > 0.0 ? c.y + (p.y - c.y) / l : p.y, c.z + (p.z - c.z) / l) : p;
  }`;

function patch(uniforms: Record<string, { value: unknown }>, soft: boolean) {
  return (mat: THREE.Material): void => {
    const before = mat.onBeforeCompile;
    const key = mat.customProgramCacheKey.bind(mat);
    mat.onBeforeCompile = (s, r) => {
      before.call(mat, s, r);
      Object.assign(s.uniforms, uniforms);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${SKIN}\nattribute vec3 aTop;\nattribute vec3 aBottom;\nattribute vec3 aHair;\nvarying vec4 vTint;\nvarying float vFace;\nuniform vec4 uTone;`)
        .replace('#include <beginnormal_vertex>', /* glsl */ `
          mat4 crowd = crowdBones();
          float part = aPart;
          vec3 objectNormal = mat3(crowd) * normal;
          objectNormal /= max(length(objectNormal), 0.001);
          vTint = part == 1.0 ? vec4(aTop, uTone.x) : part == 2.0 ? vec4(aBottom, uTone.y) : part == 3.0 ? vec4(aHair, uTone.z) : vec4(-1.0);
          if (part > 0.5 && part < 3.5 && vTint.r < 0.0) vTint.r = -0.5;
          vFace = part == 4.0 ? 1.0 : 0.0;`)
        .replace('#include <begin_vertex>', 'vec3 transformed = (crowd * vec4(underHelmet(position, part), 1.0)).xyz;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vTint;\nvarying float vFace;')
        .replace('#include <map_fragment>', /* glsl */ `#include <map_fragment>
          // 膚色和駕駛（driver/toon.ts）一樣壓低一點，不然太陽下會死白
          if (vFace > 0.5) diffuseColor.rgb *= vec3(0.92, 0.83, 0.78);
          else if (vTint.r < -0.75) diffuseColor.rgb *= vec3(0.86, 0.73, 0.66);
          if (vTint.r >= 0.0) {
            // 保留布料的深淺，換掉顏色
            float tone = dot(diffuseColor.rgb, vec3(0.21, 0.72, 0.07)) / max(vTint.w, 0.004);
            diffuseColor.rgb = min(vTint.rgb * mix(1.0, min(tone, 2.4), 0.72), vec3(0.9));
          }`);
      if (soft) s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment.replace(
        'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
        'float dotNL = mix( smoothstep( 0.0, 0.12, dot( geometryNormal, directLight.direction ) ), smoothstep( -0.45, -0.25, dot( geometryNormal, directLight.direction ) ), vFace ) * 0.66;',
        // 反光照真正的角度算：用上面的寬鬆角度，掠角時會除以接近零的數，臉上出現一團亮點
      ).replace('directSpecular += irradiance *', 'directSpecular += saturate( dot( geometryNormal, directLight.direction ) ) * directLight.color *'));
      // 雙面：法線不翻
      s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0')
        // 兩邊的法線相反時中間會抵消成零，算出來是無效數值，經過泛光會變成一團亮點
        .replace('normalize( vNormal )', 'normalize( vNormal + vec3( 0.0, 0.0, 0.01 ) * step( dot( vNormal, vNormal ), 0.0004 ) )'));
    };
    mat.customProgramCacheKey = () => `${key()}-crowd${soft}`;
  };
}

class Batch {
  readonly mesh: THREE.InstancedMesh;
  readonly extra: THREE.InstancedBufferAttribute[];
  count = 0;
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, depth: THREE.Material | null, max: number) {
    this.extra = [4, 3, 3, 3].map((n) => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n));
    ['aPose', 'aTop', 'aBottom', 'aHair'].forEach((n, i) => geo.setAttribute(n, this.extra[i]));
    const mesh = (this.mesh = new THREE.InstancedMesh(geo, mat, max));
    mesh.count = 0;
    mesh.visible = mesh.frustumCulled = false;
    mesh.castShadow = !!depth;
    mesh.receiveShadow = true;
    if (depth) mesh.customDepthMaterial = depth;
  }
  flush(): void {
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count) for (const a of [this.mesh.instanceMatrix, ...this.extra]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
    this.count = 0;
  }
}

export interface CrowdLook {
  lod: readonly [number, number];
  cheap: boolean;
}
export const crowdLook = (q: Quality): CrowdLook => ({ lod: q.crowdLod, cheap: q.cheapMaterials });

export class Crowd {
  readonly root = new THREE.Group();
  /** 每種人走一個循環前進幾公尺 */
  readonly stride: number[];
  /** 每種人撐傘時左手握在哪裡（角色座標） */
  readonly handles: THREE.Vector3[];
  private readonly batches: Batch[][] = [];
  private readonly lids: { mesh: THREE.InstancedMesh; count: number }[] = [];
  private readonly phones: { mesh: THREE.InstancedMesh; count: number };
  private readonly mats: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly heads: { data: Float32Array; row: number; bone: number };
  private readonly m = new THREE.Matrix4();
  private readonly bone = new THREE.Matrix4();
  private readonly hand: number;
  private readonly eye = new THREE.Vector3();

  constructor(private readonly max: number, private readonly look: CrowdLook) {
    const { bones, people } = crowdPack();
    const { data, width, height } = clipData();
    this.heads = { data, row: bones.length * 12, bone: bones.indexOf('head') };
    this.hand = bones.indexOf('wrist.R');
    const clips = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
    clips.needsUpdate = true;
    const map = new THREE.Texture(sheet as unknown as HTMLImageElement);
    map.flipY = false;
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = look.cheap ? 1 : 4;
    map.needsUpdate = !!sheet;
    this.textures.push(clips, map);
    this.stride = people.map((p) => strideOf(p.joints, bones));
    this.handles = people.map((_, k) => handleOf(data, bones, k));
    people.forEach((p, k) => {
      const h = p.joints[bones.indexOf('head')];
      const uniforms = { uClips: { value: clips }, uHead: { value: new THREE.Vector4(h[0], h[1], h[2], 0) }, uTone: { value: new THREE.Vector4(p.tone[1], p.tone[2], p.tone[3], 0) } };
      const o = { map, alphaTest: 0.5, side: THREE.DoubleSide };
      const mat = look.cheap ? new THREE.MeshLambertMaterial(o) : new THREE.MeshStandardMaterial({ ...o, roughness: 1 });
      weathered(mat, 'object');
      const own = patch(uniforms, !look.cheap);
      own(mat);
      mat.userData.patch = own;
      const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
      depth.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, uniforms);
        s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${SKIN}`).replace('#include <begin_vertex>', 'vec3 transformed = (crowdBones() * vec4(underHelmet(position, aPart), 1.0)).xyz;');
      };
      depth.customProgramCacheKey = () => 'crowd-depth';
      this.mats.push(mat, depth);
      this.batches.push([0, 1, 2].map((lod) => {
        const b = new Batch(crowdGeometry(k, lod), mat, depth, max);
        this.root.add(b.mesh);
        return b;
      }));
    });
    const lid = bakedMaterial(look.cheap);
    this.mats.push(lid);
    const slab = new THREE.BoxGeometry(0.072, 0.15, 0.009).toNonIndexed();
    const tint = new Float32Array(slab.attributes.position.count * 3).fill(0.02);
    // 朝向臉的那一面是亮著的螢幕
    for (let i = 24; i < 30; i++) tint.set([0.62, 0.72, 0.85], i * 3);
    slab.setAttribute('color', new THREE.BufferAttribute(tint, 3));
    const glass = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.mats.push(glass);
    this.phones = { mesh: new THREE.InstancedMesh(slab, glass, max), count: 0 };
    this.phones.mesh.count = 0;
    this.phones.mesh.visible = this.phones.mesh.frustumCulled = false;
    this.root.add(this.phones.mesh);
    for (const id of ['helmet', 'cap'] as const) {
      for (const lod of [0, 2]) {
        const mesh = new THREE.InstancedMesh(bakedGeometry(id, lod), lid, max);
        mesh.setColorAt(0, new THREE.Color());
        mesh.count = 0;
        mesh.visible = mesh.frustumCulled = false;
        mesh.castShadow = mesh.receiveShadow = true;
        this.root.add(mesh);
        this.lids.push({ mesh, count: 0 });
      }
    }
  }

  /** 走路的人：walked 是走過的距離（公尺）、halt 是停下來的程度 */
  walk(o: Extra, at: THREE.Matrix4, umbrella: boolean, walked: number, halt = 0): void {
    // 撐著傘停下來時手不放開
    this.add(o, at, umbrella ? 'umbrella' : 'walk', walked / (this.stride[o.kind] * o.size), umbrella ? 0 : halt);
  }

  begin(eye: THREE.Vector3): void {
    this.eye.copy(eye);
  }

  /** at：角色座標 → 世界；t：動作進度（0～1 一個循環）；halt：和站著的姿勢混合多少 */
  add(o: Extra, at: THREE.Matrix4, clip: Clip, t = 0, halt = 0): void {
    const e = at.elements;
    const away = Math.hypot(e[12] - this.eye.x, e[13] - this.eye.y, e[14] - this.eye.z);
    const lod = away < this.look.lod[0] ? 0 : away < this.look.lod[1] ? 1 : 2;
    const b = this.batches[o.kind][lod];
    if (b.count >= this.max) return;
    const i = b.count++;
    const n = CLIPS[clip];
    const f = (((t % 1) + 1) % 1) * n;
    const [a, z] = [Math.floor(f) % n, (Math.floor(f) + 1) % n];
    const base = o.kind * ROWS + START[clip];
    b.mesh.setMatrixAt(i, this.m.makeScale(o.size, o.size, o.size).premultiply(at));
    if (halt > 0) b.extra[0].setXYZW(i, base + a, o.kind * ROWS + START.stand, halt, 0);
    else b.extra[0].setXYZW(i, base + a, base + z, n > 1 && lod < 2 ? f - Math.floor(f) : 0, o.helmet ? 1 : 0);
    [o.top, o.bottom, o.hair].forEach((c, k) => (c ? b.extra[k + 1].setXYZ(i, c.r, c.g, c.b) : b.extra[k + 1].setXYZ(i, -1, 0, 0)));
    if (clip === 'phone' && lod < 2) {
      // 手機夾在右手掌心
      this.follow(o.kind, base + a, this.hand, GRIP);
      this.phones.mesh.setMatrixAt(this.phones.count++, this.bone);
    }
    if (!o.helmet) return;
    const lid = this.lids[(o.helmet - 1) * 2 + (away < this.look.lod[1] * 0.6 ? 0 : 1)];
    // 帽子跟著頭的骨頭
    this.follow(o.kind, base + a, this.heads.bone, NONE);
    lid.mesh.setMatrixAt(lid.count, this.bone);
    lid.mesh.setColorAt(lid.count++, o.lid ?? WHITE);
  }

  /** 掛在某根骨頭上的東西：矩陣算到 this.bone（this.m 要先是那個人的位置） */
  private follow(kind: number, line: number, bone: number, local: THREE.Matrix4): void {
    const { data, row } = this.heads;
    const d = data.subarray(line * row + bone * 12);
    const [x, y, z] = crowdPack().people[kind].joints[bone];
    this.bone.set(d[0], d[1], d[2], d[3], d[4], d[5], d[6], d[7], d[8], d[9], d[10], d[11], 0, 0, 0, 1).premultiply(this.m).multiply(LIFT.makeTranslation(x, y, z)).multiply(local);
  }

  end(): void {
    const p = this.phones;
    p.mesh.count = p.count;
    p.mesh.visible = p.count > 0;
    p.mesh.instanceMatrix.needsUpdate = p.count > 0;
    p.count = 0;
    for (const k of this.batches) for (const b of k) b.flush();
    for (const l of this.lids) {
      l.mesh.count = l.count;
      l.mesh.visible = l.count > 0;
      l.mesh.instanceMatrix.needsUpdate = l.mesh.instanceColor!.needsUpdate = l.count > 0;
      l.count = 0;
    }
  }

  dispose(): void {
    for (const o of this.root.children as THREE.InstancedMesh[]) {
      o.geometry.dispose();
      o.dispose();
    }
    for (const m of [...this.mats, ...this.textures]) m.dispose();
    this.root.removeFromParent();
  }
}
/** 撐傘走路時左手掌心的平均位置 */
function handleOf(data: Float32Array, bones: string[], kind: number): THREE.Vector3 {
  const i = bones.indexOf('fingers.L');
  const [x, y, z] = crowdPack().people[kind].joints[i];
  const d = data.subarray((kind * ROWS + START.umbrella) * bones.length * 12 + i * 12);
  const p = [x, y - 0.03, z];
  return new THREE.Vector3(...([0, 4, 8].map((r) => d[r] * p[0] + d[r + 1] * p[1] + d[r + 2] * p[2] + d[r + 3]) as [number, number, number]));
}

const LIFT = new THREE.Matrix4();
const NONE = new THREE.Matrix4();
/** 手機相對於右手腕（建模姿勢：手指朝 -x、手心朝下） */
const GRIP = new THREE.Matrix4().makeRotationZ(Math.PI / 2).premultiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)).setPosition(-0.105, -0.034, 0.01);
const WHITE = new THREE.Color(0xffffff);

const pick = <T>(r: () => number, a: readonly T[]): T => a[Math.floor(r() * a.length)];
const TOPS = [0xf2efe8, 0x1c1e22, 0x3a4a66, 0x8c2f38, 0xd8c8a8, 0x5c6b58, 0xc7d3df, 0xe7b7b0, 0x6e5a4c, 0xe2c04a, 0x4d7f8e, 0x9a8fb8].map((c) => new THREE.Color(c));
const BOTTOMS = [0x1d2026, 0x2f3d57, 0x6d7f98, 0x3f3a36, 0xb9ab92, 0x5a5f55, 0x7d7f86].map((c) => new THREE.Color(c));
const HAIRS = [0x17120f, 0x241a15, 0x3a2820, 0x5b3d29, 0x0e0e12, 0x6d5138].map((c) => new THREE.Color(c));
const LIDS = [0xf0f0ec, 0x17181b, 0xb3b7bc, 0x8c1f25, 0x24406e, 0xe8c9cd, 0x9fc3c4, 0xd9a62a].map((c) => new THREE.Color(c));

/** 隨機一個人。r 是固定種子的亂數；helmet 給騎機車的人 */
export function someone(r: () => number, helmet = false): Extra {
  const kind = Math.floor(r() * kinds());
  const own = r() < 0.3;
  const o: Extra = {
    kind,
    top: own ? null : pick(r, TOPS),
    bottom: own || r() < 0.3 ? null : pick(r, BOTTOMS),
    hair: r() < 0.12 ? null : pick(r, HAIRS),
    size: 0.96 + r() * 0.1,
    helmet: 0,
    lid: pick(r, LIDS),
  };
  if (helmet) o.helmet = r() < 0.6 ? 1 : 2;
  return o;
}
