import * as THREE from 'three';
import { bonesOf, skinned } from './measure';

/**
 * 匯入自己的角色（.glb／.vrm）：認出骨架的名稱，擺成 T 字姿勢，換成駕駛動作用的骨架。
 * 支援 VRM（0.x、1.0）、Mixamo，以及常見的命名方式。檔案只存在這台裝置（IndexedDB），不會上傳。
 */
export interface Guest {
  root: THREE.Group;
  tall: number;
  name: string;
}
export interface Refusal {
  error: string;
  /** 缺少哪些骨頭（中文） */
  missing: string[];
}

const FINGERS = ['thumb', 'index', 'middle', 'ring', 'little'] as const;
const FINGER_NAMES = ['拇指', '食指', '中指', '無名指', '小指'];
const PARTS = { shoulder: '肩膀', upperArm: '上臂', lowerArm: '前臂', hand: '手掌', upperLeg: '大腿', lowerLeg: '小腿', foot: '腳掌', toes: '腳趾' } as const;
type Part = keyof typeof PARTS;
const CORE: [RegExp, Part][] = [
  [/^(shoulder|clavicle|collar(bone)?)$/, 'shoulder'],
  [/^(upperarm(01|1)?|uparm|arm)$/, 'upperArm'],
  [/^(lowerarm(01|1)?|forearm(01|1)?|elbow)$/, 'lowerArm'],
  [/^(hand|wrist)$/, 'hand'],
  [/^(upperleg(01|1)?|upleg|thigh(01|1)?)$/, 'upperLeg'],
  [/^(lowerleg(01|1)?|leg|calf(01|1)?|shin(01|1)?|knee)$/, 'lowerLeg'],
  [/^(foot|ankle)$/, 'foot'],
  [/^(toes?|toebase|ball|toe11)$/, 'toes'],
];

/** 骨頭名稱 → 代號，例如 upperArm.L、finger2-1.R、hips；認不出來回傳 null */
export function roleOf(raw: string): string | null {
  let s = raw.replace(/^.*mixamorig\d*:?/i, '').replace(/^(J_Bip_(C_)?|DEF[-_]|ORG[-_]|Bip0*1?[_ ]|CC_Base_)/i, '');
  let side = '';
  if (/left/i.test(s)) [side, s] = ['L', s.replace(/left/i, '')];
  else if (/right/i.test(s)) [side, s] = ['R', s.replace(/right/i, '')];
  else {
    const m = /(?:^|[_\-. ])([lrLR])(?=$|[_\-. ])/.exec(s) ?? /(?<=[a-z0-9])([LR])$/.exec(s);
    if (m) [side, s] = [m[1].toUpperCase(), s.slice(0, m.index) + '_' + s.slice(m.index + m[0].length)];
  }
  const core = s.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!side) {
    if (/^(hips?|pelvis|root)$/.test(core)) return 'hips';
    if (/^(spine|chest|upperchest|torso|abdomen)\d*$/.test(core)) return 'spine';
    if (/^neck(01|1)?$/.test(core)) return 'neck';
    return core === 'head' ? 'head' : null;
  }
  const f = /^(?:hand|f)?(thumb|index|middle|mid|ring|little|pinky)(?:finger)?0?([123])$/.exec(core);
  if (f) return `finger${{ thumb: 1, index: 2, middle: 3, mid: 3, ring: 4, little: 5, pinky: 5 }[f[1]]}-${f[2]}.${side}`;
  const own = /^finger([1-5])([123])$/.exec(core);
  if (own) return `finger${own[1]}-${own[2]}.${side}`;
  const part = CORE.find(([re]) => re.test(core));
  return part ? `${part[1]}.${side}` : null;
}

/** VRM 檔案裡寫好的對照表：代號 → 第幾個節點 */
export function vrmRoles(json: { extensions?: Record<string, unknown> }): Map<string, number> | null {
  type Human = { humanoid?: { humanBones?: { bone: string; node: number }[] | Record<string, { node: number }> } };
  const ext = (json.extensions?.VRMC_vrm ?? json.extensions?.VRM) as Human | undefined;
  const bones = ext?.humanoid?.humanBones;
  if (!bones) return null;
  const list = Array.isArray(bones) ? bones.map((b) => [b.bone, b.node] as const) : Object.entries(bones).map(([k, v]) => [k, v.node] as const);
  const one = !Array.isArray(bones);
  const out = new Map<string, number>();
  for (const [bone, node] of list) {
    const m = /^(left|right)(.+)$/.exec(bone);
    if (!m) {
      if (['hips', 'neck', 'head', 'spine', 'chest', 'upperChest'].includes(bone)) out.set(bone, node);
      continue;
    }
    const s = m[1] === 'left' ? 'L' : 'R';
    const f = /^(Thumb|Index|Middle|Ring|Little)(Metacarpal|Proximal|Intermediate|Distal)$/.exec(m[2]);
    if (f) {
      const i = FINGERS.indexOf(f[1].toLowerCase() as (typeof FINGERS)[number]) + 1;
      // 1.0 的拇指從掌骨算起
      const k = i === 1 && one ? { Metacarpal: 1, Proximal: 2, Intermediate: 2, Distal: 3 }[f[2]] : { Metacarpal: 1, Proximal: 1, Intermediate: 2, Distal: 3 }[f[2]];
      out.set(`finger${i}-${k}.${s}`, node);
    } else if (m[2] !== 'Eye') out.set(`${m[2][0].toLowerCase()}${m[2].slice(1)}.${s}`, node);
  }
  return out;
}

type Found = Map<string, THREE.Object3D>;

/** 依名稱找出需要的骨頭 */
export function findBones(root: THREE.Object3D): Found {
  const out: Found = new Map();
  const spines: THREE.Object3D[] = [];
  for (const b of bonesOf(root)) {
    const role = roleOf(b.name);
    if (role === 'spine') spines.push(b);
    else if (role && !out.has(role)) out.set(role, b);
  }
  // 腰到胸口：第一節、中間、最上面
  if (spines.length) {
    out.set('spine', spines[0]);
    if (spines.length > 1) out.set('upperChest', spines[spines.length - 1]);
    if (spines.length > 2) out.set('chest', spines[spines.length >> 1]);
  }
  return out;
}

/** 少了就不能開車的骨頭 */
export function lacking(found: Found): string[] {
  const out: string[] = [];
  for (const [k, label] of [['hips', '骨盆'], ['spine', '脊椎'], ['head', '頭']]) if (!found.has(k)) out.push(label);
  for (const s of ['L', 'R'] as const) {
    const side = s === 'L' ? '左' : '右';
    for (const p of ['upperArm', 'lowerArm', 'hand', 'upperLeg', 'lowerLeg', 'foot'] as const) if (!found.has(`${p}.${s}`)) out.push(side + PARTS[p]);
    for (let f = 1; f <= 5; f++) if (![1, 2, 3].every((k) => found.has(`finger${f}-${k}.${s}`))) out.push(`${side}手${FINGER_NAMES[f - 1]}（三節）`);
  }
  return out;
}

const V = THREE.Vector3;
const world = (o: THREE.Object3D) => new V().setFromMatrixPosition(o.matrixWorld);

/** 轉動骨頭，讓它到下一個關節的方向變成 to */
function aim(bone: THREE.Object3D, next: THREE.Object3D, to: THREE.Vector3): void {
  const d = world(next).sub(world(bone)).normalize();
  const turn = new THREE.Quaternion().setFromUnitVectors(d, to);
  const now = bone.getWorldQuaternion(new THREE.Quaternion());
  const up = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.copy(up.invert().multiply(turn.multiply(now)));
  bone.updateWorldMatrix(false, true);
}

const MOST = 400_000;

/** 把模型換成駕駛用的角色 */
export function adopt(scene: THREE.Object3D, found: Found, name = '匯入的角色'): Guest | Refusal {
  const no = (error: string, missing: string[] = []): Refusal => ({ error, missing });
  const meshes = skinned(scene);
  if (!meshes.length) return no('這個檔案沒有綁定骨架的人物。請匯入有骨架（rig）的 .glb 或 .vrm');
  const gone = lacking(found);
  if (gone.length) return no('骨架不相容：有些骨頭找不到，或名稱認不出來', gone);
  if (meshes.reduce((n, m) => n + (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3, 0) > MOST) return no('模型太精細（超過 40 萬面），請先減面');
  const at = (k: string) => world(found.get(k)!);

  // 面向前方、左手在 +x、腳踩在 0、合理的身高
  const holder = new THREE.Group();
  holder.add(scene);
  holder.updateMatrixWorld(true);
  const spineUp = at('head').sub(at('hips')).normalize();
  if (spineUp.y < 0.7) {
    holder.quaternion.setFromUnitVectors(spineUp, new V(0, 1, 0));
    holder.updateMatrixWorld(true);
  }
  const across = at('upperArm.L').sub(at('upperArm.R'));
  holder.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new V(0, 1, 0), Math.atan2(across.z, across.x)));
  holder.updateMatrixWorld(true);
  // 手臂打平成 T 字（A 字姿勢的模型也能用）
  for (const s of ['L', 'R'] as const) {
    const out = new V(s === 'L' ? 1 : -1, 0, 0);
    aim(found.get(`upperArm.${s}`)!, found.get(`lowerArm.${s}`)!, out);
    aim(found.get(`lowerArm.${s}`)!, found.get(`hand.${s}`)!, out);
    aim(found.get(`hand.${s}`)!, found.get(`finger3-1.${s}`)!, out);
  }
  holder.updateMatrixWorld(true);

  // 每個頂點在這個姿勢的位置
  const baked = meshes.map((m) => {
    const g = m.geometry;
    const n = g.attributes.position.count;
    const pos = new Float32Array(n * 3);
    const nor = new Float32Array(n * 3);
    const blink = Object.entries(m.morphTargetDictionary ?? {}).find(([k]) => /(eye_close|blink)$/i.test(k))?.[1];
    const morph = blink === undefined ? undefined : g.morphAttributes.position?.[blink];
    const lids = morph ? new Float32Array(n * 3) : null;
    const mats = m.skeleton.bones.map((b, i) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, m.skeleton.boneInverses[i]).multiply(m.bindMatrix).elements);
    const sum = new THREE.Matrix4();
    const e = sum.elements;
    const normal = new THREE.Matrix3();
    const [p, q, w] = [new V(), new V(), new V()];
    if (!g.attributes.normal) g.computeVertexNormals();
    for (let i = 0; i < n; i++) {
      e.fill(0);
      let total = 0;
      for (let k = 0; k < 4; k++) total += g.attributes.skinWeight.getComponent(i, k);
      for (let k = 0; k < 4; k++) {
        const v = total > 0 ? g.attributes.skinWeight.getComponent(i, k) / total : k ? 0 : 1;
        if (!v) continue;
        const a = mats[g.attributes.skinIndex.getComponent(i, k)];
        for (let j = 0; j < 16; j++) e[j] += a[j] * v;
      }
      p.fromBufferAttribute(g.attributes.position, i);
      if (lids) {
        w.fromBufferAttribute(morph!, i);
        if (!g.morphTargetsRelative) w.sub(p);
        w.add(p).applyMatrix4(sum);
      }
      p.applyMatrix4(sum);
      q.fromBufferAttribute(g.attributes.normal, i).applyMatrix3(normal.getNormalMatrix(sum));
      if (q.lengthSq() < 1e-12) q.set(0, 1, 0);
      q.normalize().toArray(nor, i * 3);
      p.toArray(pos, i * 3);
      if (lids) w.sub(p).toArray(lids, i * 3);
    }
    return { m, pos, nor, lids };
  });
  let [low, high] = [Infinity, -Infinity];
  for (const { pos } of baked) for (let i = 1; i < pos.length; i += 3) { low = Math.min(low, pos[i]); high = Math.max(high, pos[i]); }
  const mid = at('hips');
  const size = high - low;
  if (!(size > 0)) return no('讀不到模型的大小');
  // 單位不是公尺的模型縮成一般身高
  const k = size > 1.2 && size < 2.3 ? 1 : 1.7 / size;
  const place = (p: THREE.Vector3) => p.set((p.x - mid.x) * k, (p.y - low) * k, (p.z - mid.z) * k);

  // 駕駛用的骨架：手臂與腿各分兩節
  const B = (n: string) => place(at(n));
  const order: string[] = [];
  const P: Record<string, THREE.Vector3> = {};
  const parent: Record<string, string | null> = {};
  const add = (n: string, p: THREE.Vector3, up: string | null) => { order.push(n); P[n] = p; parent[n] = up; };
  /** 原本的骨頭 → 新的骨頭；兩節的依位置分 */
  const rename = new Map<THREE.Object3D, string | [string, string]>();
  const map = (role: string, to: string | [string, string]) => { const b = found.get(role); if (b) rename.set(b, to); };
  const hips = B('hips');
  const spine = B('spine');
  const upper = found.has('upperChest') ? B('upperChest') : found.has('chest') ? B('chest') : spine.clone().lerp(B('head'), 0.45);
  const chest = found.has('chest') && found.has('upperChest') ? B('chest') : spine.clone().lerp(upper, 0.5);
  const head = B('head');
  const neck = found.has('neck') ? B('neck') : upper.clone().lerp(head, 0.7);
  add('root', hips, null);
  add('spine05', hips.clone().lerp(spine, 0.6), 'root');
  add('spine04', spine, 'spine05');
  add('spine03', chest, 'spine04');
  add('spine02', chest.clone().lerp(upper, 0.5), 'spine03');
  add('spine01', upper, 'spine02');
  for (const i of [0, 1, 2]) add(`neck0${i + 1}`, neck.clone().lerp(head, i / 3), i ? `neck0${i}` : 'spine01');
  add('head', head, 'neck03');
  map('hips', 'root'); map('spine', 'spine04'); map('chest', 'spine03'); map('upperChest', 'spine01'); map('neck', 'neck01'); map('head', 'head');
  for (const s of ['L', 'R'] as const) {
    const b = (n: string) => B(`${n}.${s}`);
    add(`pelvis${s}`, hips.clone().lerp(b('upperLeg'), 0.5), 'root');
    const split = (to: string, from: Part, next: Part, up: string) => {
      add(`${to}01${s}`, b(from), up);
      add(`${to}02${s}`, b(from).lerp(b(next), 0.5), `${to}01${s}`);
      map(`${from}.${s}`, [`${to}01${s}`, `${to}02${s}`]);
    };
    split('upperleg', 'upperLeg', 'lowerLeg', `pelvis${s}`);
    split('lowerleg', 'lowerLeg', 'foot', `upperleg02${s}`);
    add(`foot${s}`, b('foot'), `lowerleg02${s}`);
    add(`toe1-1${s}`, found.has(`toes.${s}`) ? b('toes') : b('foot').setY(0.03).add(new V(0, 0, 0.12)), `foot${s}`);
    const arm = b('upperArm');
    const collar = found.has(`shoulder.${s}`) ? b('shoulder') : upper.clone().lerp(arm, 0.3).setY(arm.y);
    add(`clavicle${s}`, collar, 'spine01');
    add(`shoulder01${s}`, collar.clone().lerp(arm, 0.7), `clavicle${s}`);
    split('upperarm', 'upperArm', 'lowerArm', `shoulder01${s}`);
    split('lowerarm', 'lowerArm', 'hand', `upperarm02${s}`);
    add(`wrist${s}`, b('hand'), `lowerarm02${s}`);
    add(`eye${s}`, head.clone().add(new V(s === 'L' ? 0.032 : -0.032, (high * k - low * k - head.y) * 0.34, 0.07)), 'head');
    map(`foot.${s}`, `foot${s}`); map(`toes.${s}`, `toe1-1${s}`); map(`shoulder.${s}`, `clavicle${s}`); map(`hand.${s}`, `wrist${s}`);
    for (let f = 1; f <= 5; f++) for (let j = 1; j <= 3; j++) {
      add(`finger${f}-${j}${s}`, b(`finger${f}-${j}`), j > 1 ? `finger${f}-${j - 1}${s}` : `wrist${s}`);
      map(`finger${f}-${j}.${s}`, `finger${f}-${j}${s}`);
    }
  }
  const root = new THREE.Group();
  const bones: Record<string, THREE.Bone> = {};
  for (const n of order) {
    const b = (bones[n] = new THREE.Bone());
    b.name = n;
    b.position.copy(P[n]);
    const up = parent[n];
    if (up) b.position.sub(P[up]);
    (up ? bones[up] : root).add(b);
  }
  root.updateMatrixWorld(true);
  const list = order.map((n) => bones[n]);
  const skeleton = new THREE.Skeleton(list);
  const ownerOf = (b: THREE.Object3D | null): string | [string, string] => {
    for (; b; b = b.parent) { const r = rename.get(b); if (r) return r; }
    return 'root';
  };
  const headBone = order.indexOf('head');

  for (const { m, pos, nor, lids } of baked) {
    const src = m.geometry;
    const n = pos.length / 3;
    const owners = m.skeleton.bones.map(ownerOf);
    const index = new Uint16Array(n * 4);
    const weight = new Float32Array(n * 4);
    const isHead = new Uint8Array(n);
    const p = new V();
    for (let i = 0; i < n; i++) {
      place(p.fromArray(pos, i * 3)).toArray(pos, i * 3);
      const acc = new Map<number, number>();
      const give = (name: string, v: number) => { if (v > 0) { const j = order.indexOf(name); acc.set(j, (acc.get(j) ?? 0) + v); } };
      for (let c = 0; c < 4; c++) {
        const v = src.attributes.skinWeight.getComponent(i, c);
        if (v <= 0) continue;
        const o = owners[src.attributes.skinIndex.getComponent(i, c)];
        if (typeof o === 'string') give(o, v);
        else {
          // 兩節之間 30% 的長度平順交接
          const a = P[o[0]];
          const d = P[o[1]].clone().sub(a);
          const t = THREE.MathUtils.smoothstep(p.clone().sub(a).dot(d) / d.lengthSq(), 0.7, 1.3);
          give(o[0], v * (1 - t));
          give(o[1], v * t);
        }
      }
      const top = [...acc].sort((x, y) => y[1] - x[1]).slice(0, 4);
      if (!top.length) top.push([0, 1]);
      const sum = top.reduce((x, y) => x + y[1], 0);
      top.forEach(([j, v], c) => { index[i * 4 + c] = j; weight[i * 4 + c] = v / sum; });
      isHead[i] = +(top[0][0] === headBone);
      if (lids) { lids[i * 3] *= k; lids[i * 3 + 1] *= k; lids[i * 3 + 2] *= k; }
    }
    const tri = src.index ? src.index.array : Uint32Array.from({ length: n }, (_, i) => i);
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const groups = Array.isArray(m.material) && src.groups.length ? src.groups : [{ start: 0, count: tri.length, materialIndex: 0 }];
    for (const g of groups) {
      // 頭和身體分開：車內視角要藏起自己的頭
      const sides: number[][] = [[], []];
      for (let i = g.start; i + 2 < g.start + g.count; i += 3) sides[+(isHead[tri[i]] + isHead[tri[i + 1]] + isHead[tri[i + 2]] === 3)].push(tri[i], tri[i + 1], tri[i + 2]);
      sides.forEach((ids, top) => {
        if (!ids.length) return;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        if (src.attributes.uv) geo.setAttribute('uv', src.attributes.uv);
        geo.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
        geo.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
        if (lids) {
          geo.morphAttributes.position = [new THREE.BufferAttribute(lids, 3)];
          geo.morphTargetsRelative = true;
        }
        geo.setIndex(new THREE.BufferAttribute(n > 65535 ? new Uint32Array(ids) : new Uint16Array(ids), 1));
        const from = mats[g.materialIndex ?? 0] as THREE.MeshStandardMaterial;
        const mat = new THREE.MeshStandardMaterial({ map: from.map ?? null, color: from.color?.clone(), side: from.side, alphaTest: from.alphaTest || (from.transparent ? 0.4 : 0) });
        mat.name = top ? 'own_head' : 'own';
        const mesh = new THREE.SkinnedMesh(geo, mat);
        mesh.name = `own_${m.name}`;
        mesh.bind(skeleton, new THREE.Matrix4());
        root.add(mesh);
      });
    }
  }
  return { root, tall: size * k, name };
}

// ── 存取 ──
const DB = 'taiwan-characters';
const open = () =>
  new Promise<IDBDatabase>((ok, fail) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
const ask = async <T>(mode: IDBTransactionMode, job: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open();
  try {
    return await new Promise<T>((ok, fail) => {
      const r = job(db.transaction('files', mode).objectStore('files'));
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
  } finally {
    db.close();
  }
};

let guest: Promise<Guest | null> | null = null;

/** 讀檔並檢查；成功的話存起來 */
export async function importFile(file: File): Promise<Guest | Refusal> {
  if (file.size > 120e6) return { error: '檔案太大（上限 120 MB）', missing: [] };
  const data = await file.arrayBuffer();
  const got = await read(data, file.name.replace(/\.\w+$/, ''));
  if ('error' in got) return got;
  guest = Promise.resolve(got);
  try {
    await ask('readwrite', (s) => s.put({ data, name: got.name }, 'own'));
  } catch {
    // 無痕模式或空間不足：這次還是能用，只是不會記住
  }
  return got;
}

async function read(data: ArrayBuffer, name: string): Promise<Guest | Refusal> {
  const { loader } = await import('../vehicle/glbCar');
  let gltf;
  try {
    gltf = await loader().parseAsync(data, '');
  } catch {
    return { error: '讀不出這個檔案。只支援 .glb 與 .vrm（模型和貼圖要包在同一個檔案裡）', missing: [] };
  }
  gltf.scene.updateMatrixWorld(true);
  const roles = vrmRoles(gltf.parser.json);
  const found: Found = roles ? new Map() : findBones(gltf.scene);
  if (roles) for (const [k, node] of roles) found.set(k, (await gltf.parser.getDependency('node', node)) as THREE.Object3D);
  return adopt(gltf.scene, found, name);
}

/** 存在這台裝置的角色；沒有就是 null */
export function borrowed(): Promise<Guest | null> {
  return (guest ??= (async () => {
    if (typeof indexedDB === 'undefined') return null;
    try {
      const saved = (await ask('readonly', (s) => s.get('own'))) as { data: ArrayBuffer; name: string } | undefined;
      if (!saved) return null;
      const got = await read(saved.data, saved.name);
      return 'error' in got ? null : got;
    } catch {
      return null;
    }
  })());
}
