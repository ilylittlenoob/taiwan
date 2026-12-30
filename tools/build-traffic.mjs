// 路上的車與機車：node tools/build-traffic.mjs [hatch,bus,…] [--keep]（BPY_PYTHON 是裝了 bpy 的 Python）
// 1. tools/blender/ 建模並烤成一個網格（traffic_bake.py）→ data/models/traffic/<車款>.bin
// 2. 減面成三級精細度，打包成 public/models/traffic.bin.gz（格式見 src/traffic/baked.ts）
// 只給幾個車款時只重建那幾個，其他沿用上一次的 data/models/traffic/；--pack 只重新減面、打包
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const SMALL = [15000, 6000, 2600];
/** 車款：[腳本, 三級的面數] */
const MODELS = {
  ...Object.fromEntries(['hatch', 'sedan', 'taxi', 'ev', 'crossover', 'suv'].map((k) => [k, ['street.py', SMALL]])),
  van: ['traffic_heavy.py', [10000, 3400, 900]], minitruck: ['traffic_heavy.py', [12000, 3600, 900]], truck: ['traffic_heavy.py', [13000, 4200, 1000]], semi: ['traffic_heavy.py', [18000, 5200, 1200]], bus: ['traffic_heavy.py', [14000, 4600, 1000]],
  // 第四個欄位：縷空的東西，不塞車內的暗色方塊
  scooter: ['traffic_scooter.py', [7000, 2400, 520], true], escooter: ['traffic_scooter.py', [7000, 2400, 520], true], helmet: ['traffic_scooter.py', [1500, 500, 140], true], cap: ['traffic_scooter.py', [1300, 460, 130], true],
};
const root = path.join(import.meta.dirname, '..');
const temp = path.join(root, 'data/models/traffic');
const args = process.argv.slice(2);
await mkdir(temp, { recursive: true });
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const python = process.env.BPY_PYTHON ?? 'python3';
const F = 14;

const bake = (id) =>
  new Promise((ok, fail) => {
    const p = spawn(python, [path.join(root, 'tools/blender', MODELS[id][0]), '--car', `ai-${id}`, '--lod', '3', '--no-cabin', '--bake', path.join(temp, `${id}.bin`)]);
    let log = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (log += d));
    p.on('error', fail);
    p.on('close', (code) => (code || /Traceback/.test(log) ? fail(new Error(log.slice(-3000))) : (console.log(`${id}：${log.match(/看不到.*/)?.[0] ?? ''}`), ok())));
  });
if (!args.includes('--pack')) {
  const todo = (args.find((a) => !a.startsWith('-'))?.split(',') ?? Object.keys(MODELS)).slice();
  await Promise.all(Array.from({ length: 3 }, async () => { for (let id; (id = todo.shift()); ) await bake(id); }));
}

/**
 * 從 90 個方向看過去（正投影、深度緩衝），只留下看得到的三角形；只看得到背面的翻過來。
 * 車殼內側的面不拿掉的話，減面後會穿到外面，變成一塊一塊的黑影。
 */
function outside(raw, { N = 900, total = 110, least = 0 } = {}) {
  const tris = raw.length / F / 3;
  const front = new Uint32Array(tris);
  const back = new Uint32Array(tris);
  const expect = new Float32Array(tris);
  const depth = new Float32Array(N * N);
  const who = new Int32Array(N * N);
  let reach = 0;
  for (let i = 0; i < raw.length; i += F) reach = Math.max(reach, Math.hypot(raw[i], raw[i + 1], raw[i + 2]));
  for (let d = 0; d < total; d++) {
    const y = 1 - (2 * d + 1) / total;
    if (y < -0.35) continue;
    const r = Math.sqrt(1 - y * y);
    const a = d * 2.399963;
    const dir = [r * Math.cos(a), y, r * Math.sin(a)];
    const l = Math.hypot(dir[0], dir[2]);
    const u = [dir[2] / l, 0, -dir[0] / l];
    const v = [dir[1] * u[2] - dir[2] * u[1], dir[2] * u[0] - dir[0] * u[2], dir[0] * u[1] - dir[1] * u[0]];
    depth.fill(-Infinity);
    who.fill(-1);
    const k = N / 2 / reach;
    const P = new Float32Array(9);
    for (let t = 0; t < tris; t++) {
      for (let c = 0; c < 3; c++) {
        const o = (t * 3 + c) * F;
        const [x, yy, z] = [raw[o], raw[o + 1], raw[o + 2]];
        P[c * 3] = (x * u[0] + yy * u[1] + z * u[2]) * k + N / 2;
        P[c * 3 + 1] = (x * v[0] + yy * v[1] + z * v[2]) * k + N / 2;
        P[c * 3 + 2] = x * dir[0] + yy * dir[1] + z * dir[2];
      }
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = P;
      const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(det) < 1e-9) continue;
      expect[t] += Math.abs(det) / 4;
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), x1 = Math.min(N - 1, Math.floor(Math.max(ax, bx, cx)));
      const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy))), y1 = Math.min(N - 1, Math.floor(Math.max(ay, by, cy)));
      for (let py = y0; py <= y1; py++)
        for (let px = x0; px <= x1; px++) {
          const s = ((px - ax) * (cy - ay) - (cx - ax) * (py - ay)) / det;
          const q = ((bx - ax) * (py - ay) - (px - ax) * (by - ay)) / det;
          if (s < 0 || q < 0 || s + q > 1) continue;
          const w = az + s * (bz - az) + q * (cz - az);
          if (w <= depth[py * N + px]) continue;
          depth[py * N + px] = w;
          who[py * N + px] = det > 0 ? t : t + tris;
        }
    }
    for (const w of who) if (w >= 0) (w < tris ? front : back)[w % tris]++;
  }
  // 太小、剛好沒有取樣到的三角形：旁邊有看得到的就留著
  const cell = (o) => `${Math.round(raw[o] * 400)},${Math.round(raw[o + 1] * 400)},${Math.round(raw[o + 2] * 400)}`;
  const lit = new Map();
  for (let t = 0; t < tris; t++) if (front[t] > back[t]) for (let c = 0; c < 3; c++) lit.set(cell((t * 3 + c) * F), t);
  const out = [];
  let flipped = 0;
  for (let t = 0; t < tris; t++) {
    const o = t * 3 * F;
    // 大半被別的面蓋住：鈑件縫裡面、燈座後面的底層
    if (least && expect[t] > 4 && front[t] + back[t] < expect[t] * least) continue;
    const tri = [0, 1, 2].map((c) => raw.slice(o + c * F, o + c * F + F));
    if (!front[t] && !back[t]) {
      const near = [0, 1, 2].map((c) => lit.get(cell(o + c * F)));
      if (near.some((n) => n === undefined)) continue;
      const n = near[0] * 3 * F;
      if (raw[n + 3] * tri[0][3] + raw[n + 4] * tri[0][4] + raw[n + 5] * tri[0][5] < 0.3) continue;
    } else if (back[t] > front[t] * 1.5) {
      flipped++;
      for (const v of tri) for (const j of [3, 4, 5]) v[j] *= -1;
      tri.reverse();
    }
    // 頂點法線背對自己這一面的也修正
    const e = [1, 2].map((c) => [0, 1, 2].map((j) => tri[c][j] - tri[0][j]));
    const g = [e[0][1] * e[1][2] - e[0][2] * e[1][1], e[0][2] * e[1][0] - e[0][0] * e[1][2], e[0][0] * e[1][1] - e[0][1] * e[1][0]];
    const gl = Math.hypot(...g) || 1;
    for (const v of tri) if ((v[3] * g[0] + v[4] * g[1] + v[5] * g[2]) / gl < 0.35) for (const j of [0, 1, 2]) v[3 + j] = g[j] / gl;
    out.push(...tri);
  }
  const all = new Float32Array(out.length * F);
  out.forEach((v, i) => all.set(v, i * F));
  return { raw: all, note: `${tris} → ${out.length / 3} 面，翻正 ${flipped}` };
}

/** 相距 eps 以內的點接在一起：鈑件縫、零件的邊接成連續的面，減面後才不會裂開 */
function close(raw, eps) {
  const n = raw.length / F;
  const at = new Map();
  const spots = [];
  const near = (x, y, z) => {
    const [i, j, k] = [x, y, z].map((v) => Math.floor(v / eps));
    let best = -1;
    let d = eps * eps;
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++)
      for (const s of at.get(`${i + a},${j + b},${k + c}`) ?? []) {
        const e = (spots[s][0] - x) ** 2 + (spots[s][1] - y) ** 2 + (spots[s][2] - z) ** 2;
        if (e < d) [best, d] = [s, e];
      }
    if (best >= 0) return spots[best];
    const key = `${i},${j},${k}`;
    if (at.has(key)) at.get(key).push(spots.length);
    else at.set(key, [spots.length]);
    spots.push([x, y, z]);
    return spots.at(-1);
  };
  const out = raw.slice();
  for (let i = 0; i < n; i++) out.set(near(raw[i * F], raw[i * F + 1], raw[i * F + 2]), i * F);
  return out;
}

/** 車殼裡面放一塊黑色的方塊：輪拱、水箱罩、鈑件縫後面看過去是黑的，不會看穿 */
function core(raw, small) {
  const max = [0, 0, 0];
  for (let i = 0; i < raw.length; i += F) for (let j = 0; j < 3; j++) max[j] = Math.max(max[j], Math.abs(raw[i + j]));
  const [w, l] = small ? [max[0] - 0.42, max[2] - 0.3] : [max[0] - 0.62, max[2] - 0.35];
  const [y0, y1] = small ? [0.24, 0.62] : [0.5, 0.85];
  const out = [];
  for (const [n, u, v] of [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]]])
    for (const s of [1, -1]) {
      const at = (a, b) => {
        const p = [0, 1, 2].map((j) => n[j] * s + u[j] * a * s + v[j] * b);
        return [p[0] * w, (y0 + y1) / 2 + (p[1] * (y1 - y0)) / 2, p[2] * l, ...n.map((x) => x * s), 0.01, 0.01, 0.01, 0, 1, 0, 0, 0.3];
      };
      const [a, b, c, d] = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
      out.push(a, b, c, a, c, d);
    }
  const all = new Float32Array(raw.length + out.length * F);
  all.set(raw);
  out.forEach((v, i) => all.set(v, raw.length + i * F));
  return all;
}

/** 遠一點的精細度：車牌換成一整片（減面會把字和底板一起扯碎） */
function plate(raw, dir) {
  const box = [1e9, 1e9, 1e9, -1e9, -1e9];
  const mine = (o) => raw[o + 9] < 0.5 && !raw[o + 12] && Math.abs(raw[o]) < 0.24 && raw[o + 1] < 1.3 && raw[o + 2] * dir > 1.5;
  for (let i = 0; i < raw.length; i += F) {
    if (!mine(i) || Math.abs(raw[i + 6] - 0.62) > 0.01 || Math.abs(raw[i + 8] - 0.6) > 0.01 || raw[i + 5] * dir < 0.7) continue;
    for (let j = 0; j < 3; j++) box[j] = Math.min(box[j], j === 2 ? -raw[i + j] * dir : raw[i + j]); // 前後都當成往 -z
    for (let j = 0; j < 2; j++) box[3 + j] = Math.max(box[3 + j], raw[i + j]);
  }
  const [x0, y0, z, x1, y1] = box;
  if (x1 - x0 < 0.25 || x1 - x0 > 0.45) return { raw, quad: null };
  const out = [];
  for (let i = 0; i < raw.length; i += F * 3) {
    const inside = [0, 1, 2].every((c) => { const o = i + c * F; return mine(o) && raw[o] > x0 - 0.02 && raw[o] < x1 + 0.02 && raw[o + 1] > y0 - 0.02 && raw[o + 1] < y1 + 0.02 && Math.abs(-raw[o + 2] * dir - z) < 0.04; });
    if (!inside) out.push(raw.subarray(i, i + F * 3));
  }
  const all = new Float32Array(out.length * F * 3);
  out.forEach((v, i) => all.set(v, i * F * 3));
  return { raw: all, quad: [x0, y0, z, x1, y1, dir] };
}

/** 把車牌貼在減面後的車頭、車尾外面 5 mm */
function stick(raw, [x0, y0, z, x1, y1, dir]) {
  const lean = [z, z];
  for (let i = 0; i < raw.length; i += F * 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [raw[i + k * F], raw[i + k * F + 1], -raw[i + k * F + 2] * dir]);
    if (Math.min(a[2], b[2], c[2]) > z + 0.05) continue;
    const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(det) < 1e-9) continue;
    for (let u = 0; u <= 8; u++) for (let v = 0; v <= 4; v++) {
      const [x, y] = [x0 + ((x1 - x0) * u) / 8, y0 + ((y1 - y0) * v) / 4];
      const s = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / det;
      const q = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / det;
      if (s < 0 || q < 0 || s + q > 1) continue;
      const d = a[2] + s * (b[2] - a[2]) + q * (c[2] - a[2]);
      if (d < z - 0.12) continue; // 後保險桿、貨斗尾端這種更外面的東西
      if (v <= 2) lean[0] = Math.min(lean[0], d);
      if (v >= 2) lean[1] = Math.min(lean[1], d);
    }
  }
  const at = (x, y, k) => [x, y, (0.005 - lean[k]) * dir, 0, 0, dir, 0.5, 0.5, 0.49, 0, 0.5, 0, 0, 0.9];
  const [a, b, c, d] = [at(x1, y0, 0), at(x0, y0, 0), at(x0, y1, 1), at(x1, y1, 1)];
  return Float32Array.from([...raw, ...(dir < 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c]).flat()]);
}

/** 相同的角合併成一個頂點 */
function weld(raw) {
  const n = raw.length / F;
  const ids = new Map();
  const index = new Uint32Array(n);
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = raw.subarray(i * F, i * F + F);
    const key = [v[0] * 2e4, v[1] * 2e4, v[2] * 2e4, v[3] * 50, v[4] * 50, v[5] * 50, v[6] * 400, v[7] * 400, v[8] * 400, v[9], v[10] * 50, v[11] * 50, v[12]].map(Math.round).join();
    let k = ids.get(key);
    if (k === undefined) { ids.set(key, (k = out.length)); out.push(v); }
    index[i] = k;
  }
  const verts = new Float32Array(out.length * F);
  out.forEach((v, i) => verts.set(v, i * F));
  // 縮成一條線的三角形不要
  const keep = [];
  for (let i = 0; i < n; i += 3) if (index[i] !== index[i + 1] && index[i + 1] !== index[i + 2] && index[i] !== index[i + 2]) keep.push(index[i], index[i + 1], index[i + 2]);
  return { verts, index: new Uint32Array(keep) };
}

const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
const pieces = [];
let size = 0;
const put = (a) => { const at = size; const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); pieces.push(b); size += b.length; const pad = (4 - (size % 4)) % 4; if (pad) { pieces.push(Buffer.alloc(pad)); size += pad; } return at; };
const head = {};
const one = process.env.ONE?.split(',');
for (const [id, [, targets, open]] of Object.entries(MODELS)) {
  if (one && !one.includes(id)) continue;
  const buf = await readFile(path.join(temp, `${id}.bin`));
  // 飾板伸到車殼以外的點貼不到曲面，會落在原點：連到那裡的三角形不要
  const baked = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
  const good = [];
  for (let i = 0; i < baked.length; i += F * 3) if (open || [0, 1, 2].every((c) => Math.hypot(...baked.subarray(i + c * F, i + c * F + 3)) > 0.03)) good.push(baked.subarray(i, i + F * 3));
  const solid = new Float32Array(good.length * F * 3);
  good.forEach((v, i) => solid.set(v, i * F * 3));
  const { raw, note } = outside(solid);
  console.log(`${id}：${note}`);
  const full = weld(raw);
  let reach = 0;
  for (let i = 0; i < raw.length; i += F) reach = Math.max(reach, Math.abs(raw[i]), Math.abs(raw[i + 1]), Math.abs(raw[i + 2]));
  reach += 0.02; // 遠級的車牌會貼到最外面，不留餘裕 Int16 會溢位
  const lods = [];
  let last = null;
  let bare = raw;
  const plates = open ? [] : [-1, 1].flatMap((dir) => { const p = plate(bare, dir); bare = p.raw; return p.quad ? [p.quad] : []; });
  targets.forEach((target, level) => {
    const small = targets === SMALL;
    const { verts, index } = level && open ? weld(outside(raw, { least: 0.05 }).raw) : level === 1 ? weld(core(close(outside(bare, { least: 0.09 }).raw, 0.01), small)) : level ? weld(close(last, 0.006)) : full;
    const n = verts.length / F;
    const pos = new Float32Array(n * 3);
    const attr = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) {
      const v = verts.subarray(i * F, i * F + F);
      pos.set(v.subarray(0, 3), i * 3);
      attr.set([v[3], v[4], v[5], Math.sqrt(v[6]), Math.sqrt(v[7]), Math.sqrt(v[8]), v[9], v[12] / 2, v[13]], i * 9);
    }
    // 車燈、車身色的界線在最遠的一級才可以模糊掉
    const w = [[0.5, 0.5, 0.5, 0.6, 0.6, 0.6, 0.6, 1, 0.1], [0.3, 0.3, 0.3, 0.8, 0.8, 0.8, 0.8, 1.5, 0], [0.15, 0.15, 0.15, 0.6, 0.6, 0.6, 0.8, 1.5, 0]][level];
    const flags = level ? ['Prune', 'Permissive'] : ['Prune'];
    const thin = (ix, goal) => MeshoptSimplifier.simplifyWithAttributes(ix, pos, 3, attr, 9, w, null, Math.min(goal * 3, ix.length), 1, flags);
    // 車燈分開減面：和車身一起減的話，小小的燈會整個不見，晚上就不亮了
    const [body, lamps] = [[], []];
    for (let i = 0; i < index.length; i += 3) (verts[index[i] * F + 12] ? lamps : body).push(index[i], index[i + 1], index[i + 2]);
    const share = level && lamps.length ? Math.min(lamps.length / 3, Math.round(target * 0.1)) : 0;
    const [main, error] = share ? thin(new Uint32Array(body), target - share) : thin(index, target);
    const out = share ? Uint32Array.from([...main, ...thin(new Uint32Array(lamps), share)[0]]) : main;
    // 減面後會有翻面、法線對不上的三角形：攤開來再整理一次
    const soup = new Float32Array(out.length * F);
    for (let i = 0; i < out.length; i++) soup.set(verts.subarray(out[i] * F, out[i] * F + F), i * F);
    // 最遠的一級從上一級的結果再減：看不到的底層已經拿掉了，不會穿出來變成黑色碎片
    last = outside(soup, { N: 500, total: 70 }).raw;
    const { verts: V, index: ix } = weld(level ? plates.reduce(stick, last) : last);
    const [remap, count] = MeshoptEncoder.reorderMesh(ix, true, true);
    const P = new Int16Array(count * 4);
    const N = new Int8Array(count * 4);
    const C = new Uint8Array(count * 4);
    const M = new Uint8Array(count * 4);
    for (let i = 0; i < V.length / F; i++) {
      const k = remap[i];
      if (k === 0xffffffff) continue;
      const v = V.subarray(i * F, i * F + F);
      for (let j = 0; j < 3; j++) { P[k * 4 + j] = Math.round((v[j] / reach) * 32767); N[k * 4 + j] = Math.round(v[3 + j] * 127); C[k * 4 + j] = byte(Math.sqrt(v[6 + j])); }
      C[k * 4 + 3] = byte(v[9]);
      M.set([byte(v[10]), byte(v[11]), v[12] * 40, byte(v[13])], k * 4);
    }
    lods.push({ v: count, i: ix.length, at: [put(P), put(N), put(C), put(M), put(new Uint16Array(ix))] });
    if (count > 65535) throw new Error(`${id} 頂點太多`);
    console.log(`${id} 第 ${level} 級：${(index.length / 3000).toFixed(0)}k → ${ix.length / 3} 面、${count} 點，誤差 ${(error * 100).toFixed(2)}%`);
  });
  // 頭燈、尾燈的中心與大小（夜裡遠處的光點用）
  const lamp = (kind) => {
    const box = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
    for (let i = 0; i < full.verts.length / F; i++) {
      const v = full.verts.subarray(i * F, i * F + F);
      if (v[12] !== kind || v[0] < (open ? -0.01 : 0.2) || (kind === 2) !== v[2] < 0) continue;
      for (let j = 0; j < 3; j++) { box[j] = Math.min(box[j], v[j]); box[3 + j] = Math.max(box[3 + j], v[j]); }
    }
    return box.map((x) => +x.toFixed(3));
  };
  head[id] = { reach, lods, head: lamp(1), tail: lamp(2) };
}
const text = Buffer.from(JSON.stringify(head));
const lead = Buffer.alloc(4);
const pad = Buffer.alloc((4 - (text.length % 4)) % 4, 32);
lead.writeUInt32LE(text.length + pad.length);
const gz = gzipSync(Buffer.concat([lead, text, pad, ...pieces]), { level: 9 });
await writeFile(process.env.OUT ?? path.join(root, 'public/models/traffic.bin.gz'), gz);
console.log(`public/models/traffic.bin.gz：${(gz.length / 1024).toFixed(0)} KB（解開 ${(size / 1024).toFixed(0)} KB）`);
