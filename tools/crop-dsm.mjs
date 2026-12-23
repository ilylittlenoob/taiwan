/**
 * 從 data/dsm/ 的內政部 20 m DSM（全島一個檔，或各縣市的分幅）算出國道兩側地上物的高度，存成 data/highway-dsm.bin.gz。
 * 只留路線兩側約 2 km 的格子，檔案幾 MB，會提交到專案；tools/build-scenery.py 讀它決定高樓的樓層。
 * 可以分批執行：這次的資料沒有涵蓋的地方，保留檔案裡原有的內容。
 *
 * 用法：node tools/crop-dsm.mjs [--dsm <資料夾>] [--dtm <資料夾>] [--out <檔案>]
 * 格式（gzip）：第一行 JSON 標頭，之後每格 200×200 個 uint8（20 m 一點，由北往南、由西往東；0.5 m 為單位，255 是無資料）。
 * 高度＝DSM − 遊戲的地面（public/levels/highway/ 的 chunks，來自 DTM）；離路 1 km 以外優先用 data/dtm/，沒有時用 far。
 */
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import { loadDtm, openDtm, sampleDtm } from './dtm.mjs';

const { values: opt } = parseArgs({ options: { dsm: { type: 'string', default: 'data/dsm' }, dtm: { type: 'string', default: 'data/dtm' }, out: { type: 'string', default: 'data/highway-dsm.bin.gz' } } });
const HW = 'public/levels/highway/';
const idx = JSON.parse(fs.readFileSync(`${HW}index.json`, 'utf8'));
const { keys, size: T } = JSON.parse(fs.readFileSync(`${HW}scenery/index.json`, 'utf8'));
const [N, CELL, PAD] = [T / 20, 20, 4];

/** 遊戲地面的高度；near 是 20 m 的近景，far 是 200 m 的遠景 */
const cache = new Map();
function ground(kind, x, z) {
  const { size, n } = idx[kind];
  const [ci, cj] = [Math.floor(x / size), Math.floor(z / size)];
  const file = `${HW}${kind === 'chunk' ? 'chunks' : 'far'}/${ci}_${cj}.bin`;
  if (!cache.has(file)) {
    const b = fs.existsSync(file) ? fs.readFileSync(file) : null;
    cache.set(file, b && new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)));
    if (cache.size > 400) cache.delete(cache.keys().next().value);
  }
  const c = cache.get(file);
  if (!c) return NaN;
  const [u, v] = [((x - ci * size) / size) * (n - 1), ((z - cj * size) / size) * (n - 1)];
  const [i, j] = [Math.min(n - 2, Math.floor(u)), Math.min(n - 2, Math.floor(v))];
  const at = (a, b) => c[(j + b) * n + i + a];
  const mix = (a, b, t) => a + (b - a) * t;
  return mix(mix(at(0, 0), at(1, 0), u - i), mix(at(0, 1), at(1, 1), u - i), v - j) * idx.heightScale;
}

const old = new Map();
if (fs.existsSync(opt.out)) {
  const b = gunzipSync(fs.readFileSync(opt.out));
  const nl = b.indexOf(10);
  JSON.parse(b.subarray(0, nl).toString()).keys.forEach((k, i) => old.set(k, b.subarray(nl + 1 + i * N * N, nl + 1 + (i + 1) * N * N)));
}

/** 全島一個 GeoTIFF 時分塊讀；分幅則全部讀進來，以 10 km 分堆，取樣時才不用找遍每一張。沒有資料回傳 null */
async function open(dir) {
  if (fs.existsSync(dir) && fs.readdirSync(dir, { recursive: true }).some((f) => /\.tiff?$/i.test(f))) {
    const t = await openDtm(dir);
    return { ensure: (box) => t.ensure(box), at: (x, y) => t.sample(x, y) };
  }
  const tiles = await loadDtm(dir, { x0: 140000, x1: 360000, y0: 2400000, y1: 2800000 });
  if (!tiles.length) return null;
  console.log(`${dir}：${tiles.length} 個圖幅`);
  const bins = new Map();
  for (const t of tiles)
    for (let i = Math.floor(t.x0 / 10000); i <= Math.floor((t.x0 + t.nx * t.cell) / 10000); i++)
      for (let j = Math.floor(t.y0 / 10000); j <= Math.floor((t.y0 + t.ny * t.cell) / 10000); j++) {
        const k = `${i},${j}`;
        if (!bins.has(k)) bins.set(k, []);
        bins.get(k).push(t);
      }
  return {
    ensure: async () => {},
    /** 圖幅的邊緣差一格，格點剛好在上面時直接取值，不內插 */
    at(x, y) {
      const list = bins.get(`${Math.floor(x / 10000)},${Math.floor(y / 10000)}`) ?? [];
      for (const t of list) {
        const [i, j] = [(x - t.x0) / t.cell, (y - t.y0) / t.cell];
        if (i < 0 || j < 0 || i > t.nx - 1 || j > t.ny - 1 || i % 1 || j % 1) continue;
        const v = t.z[j * t.nx + i];
        if (v > -200) return v;
      }
      return sampleDtm(list, x, y);
    },
  };
}
const surface = await open(opt.dsm);
if (!surface) {
  console.error(`${opt.dsm}/ 裡沒有 DSM（.tif .asc .grd .xyz .csv，TWD97 TM2）`);
  process.exit(1);
}
const bare = await open(opt.dtm);

const M = N + PAD * 2;
const parts = new Map();
let fresh = 0;
for (const key of keys) {
  const [ti, tj] = key.split('_').map(Number);
  const [x0, z0] = [ti * T, tj * T];
  const box = { x0: 250000 + x0 - 200, x1: 250000 + x0 + T + 200, y0: 2650000 - z0 - T - 200, y1: 2650000 - z0 + 200 };
  await surface.ensure(box);
  await bare?.ensure(box);
  const top = new Float32Array(M * M);
  let seen = 0;
  for (let j = 0; j < M; j++)
    for (let i = 0; i < M; i++) {
      const v = surface.at(250000 + x0 + (i - PAD) * CELL, 2650000 - z0 - (j - PAD) * CELL);
      top[j * M + i] = v;
      if (Number.isFinite(v)) seen++;
    }
  const was = old.get(key);
  if (!seen) {
    if (was) parts.set(key, was);
    continue;
  }
  fresh++;
  const out = new Uint8Array(N * N).fill(255);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const v = top[(j + PAD) * M + i + PAD];
      const [x, z] = [x0 + i * CELL, z0 + j * CELL];
      if (!Number.isFinite(v)) {
        if (was) out[j * N + i] = was[j * N + i];
        continue;
      }
      let g = ground('chunk', x, z);
      if (!Number.isFinite(g) && bare) g = bare.at(250000 + x, 2650000 - z);
      if (!Number.isFinite(g)) {
        // 離路遠的地方只有 200 m 的地面：平地改用四周 80 m 內最低的表面，比較準
        g = ground('far', x, z) || 0;
        let low = Infinity;
        for (let b = 0; b <= PAD * 2; b++) for (let a = 0; a <= PAD * 2; a++) low = Math.min(low, top[(j + b) * M + i + a] || Infinity);
        if (Math.abs(low - g) < 6) g = low;
      }
      out[j * N + i] = Math.max(0, Math.min(254, Math.round((v - g) * 2)));
    }
  parts.set(key, out);
}
const list = [...parts.keys()];
fs.writeFileSync(opt.out, gzipSync(Buffer.concat([Buffer.from(`${JSON.stringify({ unit: 0.5, none: 255, size: T, cell: CELL, n: N, keys: list })}\n`), ...list.map((k) => parts.get(k))]), { level: 9 }));
console.log(`${opt.out}：這次更新 ${fresh} 格，共 ${list.length}／${keys.length} 格，${(fs.statSync(opt.out).size / 1e6).toFixed(1)} MB`);
