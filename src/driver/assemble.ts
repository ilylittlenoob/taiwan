import * as THREE from 'three';
import { clamp } from '../core/math';
import { loader, parseBare } from '../vehicle/glbCar';
import { FACE_MARKS, turnNormal, warpOf, type Frame, type Warp } from './figure';
import { amount, FACES, heightOf, partsOf, type Look } from './look';
import { bonesOf, skinned } from './measure';
import { borrowed } from './adopt';
import { clothe, type Clothed } from './wardrobe/clothe';
import { OUTFITS } from './look';

/**
 * 把臉、頭髮、衣服三個零件組成一個人，套上體型。
 * 零件共用同一副骨架（tools/blender/anime.py 的 --piece）；這裡把網格換算到建模姿勢的公尺座標，
 * 和關節一起變形，再綁到新的骨架上。
 */
export interface Body {
  root: THREE.Group;
  /** 建模姿勢的身高（公尺，含頭髮；腿長調整後） */
  tall: number;
  /** 要縮放成多高 */
  height: number;
  /** 建模姿勢的手腕位置（手套從這裡開始）與下巴高度（髮尾漸層） */
  wrist: number;
  chin: number;
  /** 自由搭配：胯下、腋下、脖子的高度。身體貼圖上畫的絲襪與背心，四肢要換成膚色 */
  bare: [number, number, number] | null;
  /** 匯入的模型：不換顏色 */
  foreign: boolean;
}

/** 讀檔案：遊戲裡是網路，檢查時是硬碟 */
export type ReadPart = (path: string) => Promise<THREE.Group>;
export const partPath = (part: string, lod: number): string => `models/human/${part}-${lod}.glb`;

const cache = new Map<string, Promise<THREE.Group>>();
/** 遊戲裡讀零件：換髮型、拉滑桿時不用重新下載 */
export const fetchPart: ReadPart = (path) => {
  let p = cache.get(path);
  if (!p) {
    p = loader().loadAsync(import.meta.env.BASE_URL + path).then((g) => g.scene as THREE.Group);
    p.catch(() => cache.delete(path));
    cache.set(path, p);
    if (cache.size > 14) cache.delete(cache.keys().next().value!);
  }
  return p;
};
/** 檢查用（Node）：不讀貼圖 */
export const bareParts = (read: (file: string) => Promise<Uint8Array>): ReadPart => async (path) => {
  const raw = await read(path);
  return parseBare(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
};

interface Joint { name: string; parent: string | null; at: THREE.Vector3; turn: THREE.Quaternion }

/** 骨架在建模姿勢的關節位置與方向（公尺） */
function joints(root: THREE.Object3D): Joint[] {
  root.updateMatrixWorld(true);
  return bonesOf(root).map((b) => {
    const [at, turn] = [new THREE.Vector3(), new THREE.Quaternion()];
    b.matrixWorld.decompose(at, turn, new THREE.Vector3());
    return { name: b.name, parent: (b.parent as THREE.Bone)?.isBone ? b.parent!.name : null, at, turn };
  });
}

function frameOf(list: Joint[], tall: number): Frame {
  const at = (n: string) => list.find((j) => j.name === n)!.at;
  const s = at('upperarm01L');
  return {
    tall, foot: at('footL').y, knee: at('lowerleg01L').y, hip: at('upperleg01L').y, chest: at('spine01').y, neck: at('neck01').y,
    head: at('head').toArray(), shoulder: s.toArray(), elbow: at('lowerarm01L').toArray(), wrist: at('wristL').toArray(),
  };
}

const tallOf = (face: string) => (face === 'c' ? 1.78 : 1.66);

/** 把一個網格換算到建模姿勢、變形、改綁到新的骨架 */
function rebind(m: THREE.SkinnedMesh, bones: Map<string, number>, warp: Warp | null, tuck: ((p: THREE.Vector3) => number) | null = null, push: ((p: THREE.Vector3) => void) | null = null): THREE.BufferGeometry {
  const g = m.geometry;
  const src = g.attributes;
  const out = new THREE.BufferGeometry();
  const n = src.position.count;
  const [pos, nor] = [new Float32Array(n * 3), new Float32Array(n * 3)];
  const bind = new Float32Array(n * 3);
  const index = new Uint16Array(n * 4);
  const weight = new Float32Array(n * 4);
  const ids = m.skeleton.bones.map((b) => bones.get(b.name) ?? 0);
  // 建模姿勢時每根骨頭算出來都一樣，用權重最大的那根
  const mats = m.skeleton.bones.map((b, i) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, m.skeleton.boneInverses[i]).multiply(m.bindMatrix));
  const norms = mats.map((x) => new THREE.Matrix3().getNormalMatrix(x));
  const morph = g.morphAttributes.position?.[0];
  const lids = morph ? new Float32Array(n * 3) : null;
  const [p, q, w] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const [a, b, c]: [number, number, number][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) {
    let best = 0;
    for (let k = 0; k < 4; k++) {
      const v = src.skinWeight.getComponent(i, k);
      weight[i * 4 + k] = v;
      index[i * 4 + k] = ids[src.skinIndex.getComponent(i, k)];
      if (v > src.skinWeight.getComponent(i, best)) best = k;
    }
    const j = src.skinIndex.getComponent(i, best);
    p.fromBufferAttribute(src.position, i);
    if (morph) w.fromBufferAttribute(morph, i).add(p).applyMatrix4(mats[j]);
    p.applyMatrix4(mats[j]);
    q.fromBufferAttribute(src.normal, i).applyMatrix3(norms[j]).normalize();
    push?.(p);
    bind.set([p.x, p.y, p.z], i * 3);
    if (warp) {
      if (lids) {
        warp(w.x, w.y, w.z, c);
        w.set(...c);
      }
      turnNormal(warp, p.x, p.y, p.z, [q.x, q.y, q.z], b);
      warp(p.x, p.y, p.z, a);
      const inside = tuck?.(p) ?? 0;
      p.set(...a);
      q.set(...b);
      if (inside) p.addScaledVector(q, -inside);
    }
    pos.set([p.x, p.y, p.z], i * 3);
    nor.set([q.x, q.y, q.z], i * 3);
    lids?.set([w.x - p.x, w.y - p.y, w.z - p.z], i * 3);
  }
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('bind', new THREE.BufferAttribute(bind, 3));
  if (src.uv) out.setAttribute('uv', src.uv);
  out.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
  out.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
  if (lids) {
    out.morphAttributes.position = [new THREE.BufferAttribute(lids, 3)];
    out.morphTargetsRelative = true;
  }
  out.setIndex(g.index);
  return out;
}

/** 由零件組成一個人 */
export function build(parts: THREE.Group[], look: Look, face: string, foreign = false, tall = tallOf(face), lod = 1): Body {
  const list = joints(parts[0]);
  const mix = !foreign && OUTFITS[look.outfit].id === 'mix';
  if (mix)
    for (const s of ['L', 'R']) {
      const [a, b] = ['lowerarm01', 'wrist'].map((n) => list.find((j) => j.name === n + s)!.at);
      list.push({ name: `drape${s}`, parent: `lowerarm02${s}`, at: a.clone().lerp(b, 0.45), turn: new THREE.Quaternion() });
    }
  for (const p of parts.slice(1)) p.updateMatrixWorld(true);
  const marks = FACE_MARKS[face] ?? FACE_MARKS.a;
  const warp = foreign ? null : warpOf(look, frameOf(list, tall), marks);
  const top: [number, number, number] = [0, tall, 0];
  const wrist = list.find((j) => j.name === 'wristL')!.at.x;
  const root = new THREE.Group();
  const order = new Map(list.map((j, i) => [j.name, i]));
  const at = list.map((j) => (warp ? new THREE.Vector3(...warp(j.at.x, j.at.y, j.at.z, [0, 0, 0])) : j.at.clone()));
  const bones = list.map((j, i) => {
    const b = new THREE.Bone();
    b.name = j.name;
    const up = j.parent === null ? -1 : order.get(j.parent)!;
    if (up < 0) {
      b.position.copy(at[i]);
      b.quaternion.copy(j.turn);
    } else {
      const inv = list[up].turn.clone().invert();
      b.position.copy(at[i]).sub(at[up]).applyQuaternion(inv);
      b.quaternion.copy(inv).multiply(j.turn);
    }
    return b;
  });
  list.forEach((j, i) => (j.parent === null ? root : bones[order.get(j.parent)!]).add(bones[i]));
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  // 皮膚和衣服的三角形切法不同，變形越多越容易從布料之間露出來：衣服底下的皮膚往內縮一點（手、脖子以上不動）
  const collar = list.find((j) => j.name === 'neck01')!.at.y;
  const much = warp ? Math.max(...['weight', 'muscle', 'waist', 'hips', 'arms', 'thigh', 'calf', 'chest'].map((k) => Math.abs(amount(look, k)))) : 0;
  const tuck = (p: THREE.Vector3) => 0.005 * much * clamp((collar - 0.05 - p.y) / 0.04, 0, 1) * clamp((wrist - 0.06 - Math.abs(p.x)) / 0.05, 0, 1);
  let worn: Clothed | null = null;
  if (mix) {
    const raw = parts.flatMap((p) => skinned(p).map((m) => ({ name: (m.material as THREE.Material).name, geometry: rebind(m, order, null) })));
    worn = clothe(`${face}${lod}`, raw, list.map((j) => ({ name: j.name, at: j.at.toArray() })), look, lod, warp);
  }
  for (const part of parts)
    for (const m of skinned(part)) {
      const name = (m.material as THREE.Material).name;
      if (worn && name === 'shoe') continue;
      const push = worn && name === 'hair' ? worn.push : null;
      const mesh = new THREE.SkinnedMesh(rebind(m, order, warp, name === 'skin' && much ? tuck : null, push), (m.material as THREE.Material).clone());
      mesh.name = m.name;
      mesh.bind(skeleton, new THREE.Matrix4());
      if (worn && name === 'skin') mesh.geometry.setIndex(worn.bare(mesh.geometry));
      if (mesh.geometry.morphAttributes.position) mesh.updateMorphTargets();
      root.add(mesh);
    }
  for (const { name, geometry } of worn?.pieces ?? []) {
    const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide });
    mat.name = name;
    const mesh = new THREE.SkinnedMesh(geometry, mat);
    mesh.name = `human_${name}`;
    mesh.bind(skeleton, new THREE.Matrix4());
    root.add(mesh);
  }
  if (warp) warp(0, tall, 0, top);
  return { root, tall: top[1], height: heightOf(look), wrist, chin: marks.chin, foreign, bare: mix ? [list.find((j) => j.name === 'upperleg01L')!.at.y - 0.075, list.find((j) => j.name === 'upperarm01L')!.at.y - 0.07, collar] : null };
}

/** 依設定載入並組好；匯入的模型不在這台裝置上時改用預設的臉 */
export async function assemble(look: Look, lod: number, read: ReadPart = fetchPart): Promise<Body> {
  if (FACES[look.base].id === 'own') {
    const mine = await borrowed();
    if (mine) return build([mine.root], look, 'own', true, mine.tall);
    look = { ...look, base: 0 };
  }
  const p = partsOf(look);
  return build(await Promise.all([p.fit, p.face, p.hair].map((n) => read(partPath(n, lod)))), look, FACES[look.base].id!, false, undefined, lod);
}
