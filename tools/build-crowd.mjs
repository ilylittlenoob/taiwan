// 路人與機車騎士：BPY_PYTHON=<python> node tools/build-crowd.mjs [--keep]（--keep 沿用上次 Blender 匯出的檔）
// 人物是 tools/blender/anime.py 的角色（VRoid 官方範例，先跑 tools/fetch-anime.sh）。
// 每個人合成一個網格、三級精細度，貼圖拼成一張 → public/models/crowd.bin.gz、crowd.webp（格式見 src/crowd/Crowd.ts）
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { spawn } from 'node:child_process';
import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';

/** 哪些角色；順序就是貼圖的格子（一列三個） */
const PEOPLE = ['mei', 'yui', 'sora', 'sora-knit', 'ren'];
const TARGET = [9000, 3000, 800];
const CELL = 1024;
const COLS = 3;
/** 一個人的貼圖怎麼排（像素，左上角與大小） */
const SLOT = { cloth: [0, 0, 1024, 512], jeans: [0, 0, 512, 512], tank: [512, 0, 512, 512], hair: [0, 512, 512, 512], skin_head: [512, 512, 256, 256], eye: [768, 512, 256, 256], skin: [512, 768, 256, 256], lash: [768, 768, 256, 192], shoe: [768, 960, 64, 64] };
/** 留下的骨頭；其他併到上一層。fingers 是整隻手的手指（握把手時一起彎） */
const BONES = ['root', 'spine04', 'spine03', 'spine01', 'neck02', 'head', ...['L', 'R'].flatMap((s) => ['clavicle', 'upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist', 'fingers', 'upperleg01', 'upperleg02', 'lowerleg01', 'lowerleg02', 'foot', 'toe1-1'].map((n) => `${n}.${s}`))];
/** 換顏色的部位：0 不換、1 上衣、2 褲裙、3 頭髮、4 臉（光影柔和） */
const PART = { top: 1, bottom: 2, hair: 3, face: 4 };
const root = path.join(import.meta.dirname, '..');
const temp = path.join(root, 'data/models/crowd');
await mkdir(temp, { recursive: true });
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const F = 18; // 位置 3、法線 3、貼圖 2、部位 1、是不是透明片 1、骨頭 4、權重 4

const build = (who, out) =>
  new Promise((ok, fail) => {
    const p = spawn(process.env.BPY_PYTHON ?? 'python3', [path.join(root, 'tools/blender/anime.py'), '--who', who, '--lod', '1', '--out', out]);
    let log = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (log += d));
    p.on('error', fail);
    p.on('close', (code) => (code || /Traceback/.test(log) ? fail(new Error(log.slice(-3000))) : ok()));
  });

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const spin = (v, k, a) => { const [c, s, d] = [Math.cos(a), Math.sin(a), dot(k, v) * (1 - Math.cos(a))]; const x = cross(k, v); return v.map((q, i) => q * c + x[i] * s + k[i] * d); };

/** 手指先彎成放鬆的樣子（建模時是伸直的）：回傳每節手指骨頭的變形 */
function relax(at) {
  const bend = {};
  for (const s of ['L', 'R']) {
    const side = s === 'L' ? 1 : -1;
    for (let f = 1; f <= 5; f++) {
      // T 字姿勢手心朝下：往下彎＝繞 z 軸轉
      let move = (p) => p;
      let dir = (n) => n;
      for (let k = 1; k <= 3; k++) {
        const name = `finger${f}-${k}.${s}`;
        const c = at[name];
        const [axis, a] = f === 1 ? [[0, 1, 0], side * 0.22] : [[0, 0, 1], -side * (k === 1 ? 0.18 + f * 0.04 : 0.36)];
        const [m0, d0] = [move, dir];
        move = (p) => m0(spin(sub(p, c), axis, a).map((v, i) => v + c[i]));
        dir = (n) => d0(spin(n, axis, a));
        bend[name] = [move, dir];
      }
    }
  }
  return bend;
}

const pieces = [];
let size = 0;
const put = (a) => { const at = size; const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); pieces.push(b); size += b.length; const pad = (4 - (size % 4)) % 4; if (pad) { pieces.push(Buffer.alloc(pad)); size += pad; } return at; };
const people = [];
const tiles = [];
const rows = Math.ceil(PEOPLE.length / COLS);
for (const [who, id] of PEOPLE.entries()) {
  const file = path.join(temp, `${id}.glb`);
  if (!process.argv.includes('--keep') || !(await access(file).then(() => true, () => false))) await build(id, file);
  const doc = await io.read(file);
  const joints = doc.getRoot().listSkins()[0].listJoints();
  const at = Object.fromEntries(joints.map((j) => [j.getName(), j.getWorldTranslation()]));
  for (const s of ['L', 'R']) at[`fingers.${s}`] = [2, 3, 4, 5].map((f) => at[`finger${f}-1.${s}`]).reduce((a, b) => a.map((v, i) => v + b[i] / 4), [0, 0, 0]);
  const bend = relax(at);
  /** 併到哪一根 */
  const owner = joints.map((j) => {
    for (let o = j; o; o = o.getParentNode()) {
      const n = o.getName();
      if (/^finger[2-5]/.test(n)) return BONES.indexOf(`fingers.${n.at(-1)}`);
      const i = BONES.indexOf(n);
      if (i >= 0) return i;
    }
    return 0;
  });
  const soup = [];
  /** 各部位的平均亮度（換顏色時用） */
  const tone = Array.from({ length: 5 }, () => [0, 0]);
  for (const node of doc.getRoot().listNodes().filter((n) => n.getMesh()))
    for (const p of node.getMesh().listPrimitives()) {
      const mat = p.getMaterial();
      const name = mat.getName().split('.')[0];
      const slot = SLOT[name] ?? SLOT.cloth;
      const [x0, y0] = [(who % COLS) * CELL, Math.floor(who / COLS) * CELL];
      const { data, info } = await sharp(mat.getBaseColorTexture().getImage()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const [P, N, U, J, W] = ['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0'].map((k) => p.getAttribute(k));
      const index = p.getIndices().getArray();
      // 只留用到的那一塊貼圖
      const box = [1, 1, 0, 0];
      for (let i = 0; i < U.getCount(); i++) { const [u, v] = U.getElement(i, []); box[0] = Math.min(box[0], u); box[1] = Math.min(box[1], v); box[2] = Math.max(box[2], u); box[3] = Math.max(box[3], v); }
      const cut = [Math.floor(Math.max(0, box[0]) * info.width), Math.floor(Math.max(0, box[1]) * info.height), Math.ceil(Math.min(1, box[2]) * info.width), Math.ceil(Math.min(1, box[3]) * info.height)];
      const [w, h] = [cut[2] - cut[0], cut[3] - cut[1]];
      if (!tiles.some((t) => t.left === x0 + slot[0] && t.top === y0 + slot[1]))
        tiles.push({ input: await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).extract({ left: cut[0], top: cut[1], width: w, height: h }).resize(slot[2], slot[3], { fit: 'fill' }).raw().toBuffer(), w: slot[2], h: slot[3], left: x0 + slot[0], top: y0 + slot[1] });
      const place = (u, v) => [(x0 + slot[0] + 1 + Math.min(1, Math.max(0, (u * info.width - cut[0]) / w)) * (slot[2] - 2)) / (COLS * CELL), (y0 + slot[1] + 1 + Math.min(1, Math.max(0, (v * info.height - cut[1]) / h)) * (slot[3] - 2)) / (rows * CELL)];
      const e = [];
      /** 整片都是透明的三角形（衣服貼圖留白的地方）不要；衣料跑到頭上的碎片也不要 */
      const alpha = (u, v) => data[(Math.min(info.height - 1, Math.max(0, Math.floor(v * info.height))) * info.width + Math.min(info.width - 1, Math.max(0, Math.floor(u * info.width)))) * 4 + 3];
      const useless = (k) => {
        const c = [0, 1, 2].map((j) => U.getElement(index[k + j], []));
        if (/^(tank|jeans)$/.test(name) && P.getElement(index[k], [])[1] > at.head[1] + 0.02) return true;
        for (const [a, b] of [[0.33, 0.33], [0.9, 0.05], [0.05, 0.9], [0.05, 0.05], [0.48, 0.48], [0.04, 0.48], [0.48, 0.04]]) if (alpha(c[0][0] * a + c[1][0] * b + c[2][0] * (1 - a - b), c[0][1] * a + c[1][1] * b + c[2][1] * (1 - a - b)) > 90) return false;
        return true;
      };
      let skip = false;
      for (let k = 0; k < index.length; k++) {
        if (k % 3 === 0) skip = useless(k);
        if (skip) continue;
        const i = index[k];
        const pos = [...P.getElement(i, e)];
        const nor = [...N.getElement(i, e)];
        const js = [...J.getElement(i, e)];
        const ws = [...W.getElement(i, e)];
        const [q, n] = [[0, 0, 0], [0, 0, 0]];
        const sum = ws.reduce((a, b) => a + b, 0) || 1;
        const share = new Map();
        for (let b = 0; b < 4; b++) {
          const f = ws[b] / sum;
          if (!f) continue;
          const t = bend[joints[js[b]].getName()];
          const [a, c] = t ? [t[0](pos), t[1](nor)] : [pos, nor];
          for (let d = 0; d < 3; d++) { q[d] += a[d] * f; n[d] += c[d] * f; }
          share.set(owner[js[b]], (share.get(owner[js[b]]) ?? 0) + f);
        }
        // 掛在很遠的骨頭上的點（剪裁衣服時留下的）：改跟最近的骨頭
        if (name !== 'hair') {
          const gap = (b) => Math.hypot(...at[BONES[b]].map((v, d) => v - pos[d]));
          const lost = [...share].filter(([b]) => gap(b) > 0.55);
          for (const [b] of lost) share.delete(b);
          if (lost.length) {
            if (!share.size) share.set(BONES.map((_, b) => b).sort((x, y) => gap(x) - gap(y))[0], 1);
            const all = [...share.values()].reduce((x, y) => x + y, 0);
            for (const [b, w] of share) share.set(b, w / all);
          }
        }
        // 肩膀附近的點誤掛在前臂、手掌上（被衣服蓋住、剪裁時留下的），動作時會拉成長刺：改跟肩膀
        for (const [b, w] of [...share]) {
          const n0 = BONES[b];
          if (!/^(upperarm02|lowerarm|wrist|fingers)/.test(n0) || Math.abs(pos[0]) > Math.abs(at[n0][0]) - 0.13) continue;
          const c = BONES.indexOf(`clavicle.${n0.at(-1)}`);
          share.delete(b);
          share.set(c, (share.get(c) ?? 0) + w);
          for (let d = 0; d < 3; d++) { q[d] = pos[d]; n[d] = nor[d]; }
        }
        if (Math.hypot(...n) < 0.2) n.splice(0, 3, ...(Math.hypot(...nor) > 0.2 ? nor : [0, 1, 0]));
        // 手臂上少數沒有權重的點會被拉成長刺：改跟著最近的手臂骨頭
        const armed = [...share.keys()].some((b) => /arm|wrist|fingers|clavicle/.test(BONES[b]));
        if (!armed && Math.abs(pos[0]) > Math.abs(at['upperarm01.L'][0]) + 0.05 && Math.abs(pos[1] - at['wrist.L'][1]) < 0.12 && name !== 'hair') {
          const s = pos[0] > 0 ? 'L' : 'R';
          const near = ['upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist', 'fingers'].filter((b) => Math.abs(at[`${b}.${s}`][0]) <= Math.abs(pos[0])).pop() ?? 'upperarm01';
          share.clear();
          share.set(BONES.indexOf(`${near}.${s}`), 1);
          for (let d = 0; d < 3; d++) { q[d] = pos[d]; n[d] = nor[d]; }
        }
        const top = [...share].sort((a, b) => b[1] - a[1]).slice(0, 4);
        while (top.length < 4) top.push([0, 0]);
        const [u, v] = U.getElement(i, e);
        // 貼圖左半是上衣、右半是褲裙
        const part = name === 'hair' ? PART.hair : /^(eye|lash|skin_head)$/.test(name) ? PART.face : /^(cloth|tank|jeans)$/.test(name) ? (name === 'jeans' || (name === 'cloth' && u > 0.5) ? PART.bottom : PART.top) : 0;
        const px = (Math.min(info.height - 1, Math.max(0, Math.floor(v * info.height))) * info.width + Math.min(info.width - 1, Math.max(0, Math.floor(u * info.width)))) * 4;
        if (data[px + 3] > 128) { tone[part][0] += 0.21 * (data[px] / 255) ** 2.2 + 0.72 * (data[px + 1] / 255) ** 2.2 + 0.07 * (data[px + 2] / 255) ** 2.2; tone[part][1]++; }
        soup.push([...q, ...n, ...place(u, v), part, name === 'lash' || name === 'eye' ? 1 : 0, ...top.map((t) => t[0]), ...top.map((t) => t[1])]);
      }
    }
  // 相同的角合成一個頂點
  const seen = new Map();
  const verts = [];
  const index = new Uint32Array(soup.length);
  soup.forEach((v, i) => { const k = v.map((x) => Math.round(x * 20000)).join(); let n = seen.get(k); if (n === undefined) { seen.set(k, (n = verts.length)); verts.push(v); } index[i] = n; });
  const n = verts.length;
  const pos = new Float32Array(n * 3);
  const attr = new Float32Array(n * 7);
  verts.forEach((v, i) => { pos.set(v.slice(0, 3), i * 3); attr.set([v[3], v[4], v[5], v[6] * COLS, v[7] * rows, v[8] / 4, v[9]], i * 7); });
  // 眼睛、嘴在近的兩級保留多一點
  const lods = TARGET.map((target, level) => {
    const k = [0.35, 0.25, 0.12][level];
    const [out, error] = MeshoptSimplifier.simplifyWithAttributes(index, pos, 3, attr, 7, [k, k, k, 1, 1, 0.4, 0.4], null, target * 3, 1, level ? ['Prune', 'Permissive'] : ['Prune']);
    const ix = new Uint32Array(out);
    const [remap, count] = MeshoptEncoder.reorderMesh(ix, true, true);
    const A = { P: new Int16Array(count * 4), N: new Int8Array(count * 4), U: new Uint16Array(count * 2), J: new Uint8Array(count * 4), W: new Uint8Array(count * 4) };
    verts.forEach((v, i) => {
      const o = remap[i];
      if (o === undefined || o === 0xffffffff) return; // 沒用到的點
      for (let j = 0; j < 3; j++) { A.P[o * 4 + j] = Math.round((v[j] / 2) * 32767); A.N[o * 4 + j] = Math.round(v[3 + j] * 127); }
      A.N[o * 4 + 3] = v[8]; // 部位
      A.U.set([Math.round(v[6] * 65535), Math.round(v[7] * 65535)], o * 2);
      A.J.set(v.slice(10, 14), o * 4);
      const w = v.slice(14, 18).map((x) => Math.round(x * 255));
      w[0] += 255 - w.reduce((a, b) => a + b, 0);
      A.W.set(w, o * 4);
    });
    if (count > 65535) throw new Error('頂點太多');
    console.log(`${id} 第 ${level} 級：${index.length / 3} → ${ix.length / 3} 面、${count} 點，誤差 ${(error * 100).toFixed(2)}%`);
    return { v: count, i: ix.length, at: [put(A.P), put(A.N), put(A.U), put(A.J), put(A.W), put(new Uint16Array(ix))] };
  });
  people.push({ id, tone: tone.map(([a, b]) => +(a / (b || 1)).toFixed(4)), joints: BONES.map((b) => at[b].map((x) => +x.toFixed(4))), lods });
}
// 自己貼：合成函式會把透明處的底色清掉，縮小後邊緣會變黑
const sheet = Buffer.alloc(COLS * CELL * rows * CELL * 4, 128);
for (const t of tiles) for (let y = 0; y < t.h; y++) t.input.copy(sheet, ((t.top + y) * COLS * CELL + t.left) * 4, y * t.w * 4, (y + 1) * t.w * 4);
await sharp(sheet, { raw: { width: COLS * CELL, height: rows * CELL, channels: 4 } }).webp({ quality: 84, alphaQuality: 80, exact: true }).toFile(path.join(root, 'public/models/crowd.webp'));
const text = Buffer.from(JSON.stringify({ bones: BONES, people }));
const lead = Buffer.alloc(4);
const pad = Buffer.alloc((4 - (text.length % 4)) % 4, 32);
lead.writeUInt32LE(text.length + pad.length);
const gz = gzipSync(Buffer.concat([lead, text, pad, ...pieces]), { level: 9 });
await writeFile(path.join(root, 'public/models/crowd.bin.gz'), gz);
console.log(`crowd.bin.gz ${(gz.length / 1024).toFixed(0)} KB`);
