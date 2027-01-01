/**
 * 全島地形區塊：data/dtm/ 的內政部 20 m DTM → public/world/terrain/<東>_<北>.bin（10 km 一包，內含 1 km 區塊）與 public/world/island.bin。
 *
 *   node tools/world/build-terrain.mjs [--county 宜蘭縣,花蓮縣] [--chunks 278_2670,279_2670] [--part k/n]
 *
 * 精細度：主要道路附近（A、B 級）每 20 m 一點，其他（C 級）每 100 m 一點；兩種的邊界點重合。
 * 省略範圍就是整個台灣本島；指定範圍時只重算那些區塊，同一包裡的其他區塊保留。
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';
import { openDtm } from '../dtm.mjs';

const { values: opt } = parseArgs({ options: { county: { type: 'string' }, chunks: { type: 'string' }, part: { type: 'string' } } });
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
const { encodeGrid, joinPack, sliceOf, slotOf, packOf, PACK, CHUNK } = await server.ssrLoadModule('/src/world/chunks.ts');
const { readNetwork, inflate } = await server.ssrLoadModule('/src/world/network.ts');
await server.close();

const OUT = 'public/world/terrain';
fs.mkdirSync(OUT, { recursive: true });
/** 武嶺看得到的奇萊、合歡群峰：離路遠，稜線也要和現實一致 */
const VIEWS = [[276, 2664, 290, 2680]];
/** 各等級道路兩側多遠用細的地形（公里） */
const REACH = [1.2, 1.2, 1.2, 0.7, 0.4, 0, 0, 0.4];

const key = (i, j) => `${i}_${j}`;
const land = new Set();
const counties = JSON.parse(fs.readFileSync('public/world/counties.json', 'utf8'));
const pick = opt.county?.split(',').map((c) => c.replace('台', '臺'));
for (const c of pick ?? []) if (!counties[c]) throw new Error(`沒有「${c}」，可以用：${Object.keys(counties).join('、')}`);
for (const [name, rows] of Object.entries(counties)) if (!pick || pick.includes(name)) for (const [j, runs] of Object.entries(rows)) for (const [a, b] of runs) for (let i = a; i <= b; i++) land.add(key(i, +j));
let want = [...land];
if (opt.chunks) want = opt.chunks.split(',');

const net = readNetwork(await inflate(fs.readFileSync('public/world/roads/main.bin')));
const fine = new Set();
for (let e = 0; e < net.edges; e++) {
  const r = REACH[net.cls[e]] * 1000;
  if (!r) continue;
  for (let k = net.first[e]; k < net.first[e + 1]; k++) {
    const [x, y] = [net.xy[k * 2], net.xy[k * 2 + 1]];
    for (let j = Math.floor((y - r) / CHUNK); j <= Math.floor((y + r) / CHUNK); j++) for (let i = Math.floor((x - r) / CHUNK); i <= Math.floor((x + r) / CHUNK); i++) fine.add(key(i, j));
  }
}
for (const [a, b, c, d] of VIEWS) for (let j = b; j <= d; j++) for (let i = a; i <= c; i++) fine.add(key(i, j));

const packs = new Map();
for (const k of want) {
  const [i, j] = k.split('_').map(Number);
  const p = packOf(i, j);
  if (!packs.has(p)) packs.set(p, []);
  packs.get(p).push([i, j]);
}
const [part, parts] = (opt.part ?? '1/1').split('/').map(Number);
const dtm = await openDtm('data/dtm', 6);
let [near, far, bytes] = [0, 0, 0];
for (const [p, list] of [...packs].filter((_, k) => k % parts === part - 1)) {
  const file = `${OUT}/${p}.bin`;
  const made = new Map();
  // 沒有要重算的區塊照舊
  if (fs.existsSync(file) && (opt.county || opt.chunks)) {
    const old = fs.readFileSync(file);
    const buf = old.buffer.slice(old.byteOffset, old.byteOffset + old.length);
    const [pi, pj] = p.split('_').map((v) => v * PACK);
    for (let j = 0; j < PACK; j++) for (let i = 0; i < PACK; i++) {
      const s = sliceOf(buf, pi + i, pj + j);
      if (s) made.set(slotOf(i, j), s);
    }
  }
  for (const [i, j] of list) {
    const n = fine.has(key(i, j)) ? 51 : 11;
    const cell = CHUNK / (n - 1);
    const [x, y] = [i * CHUNK, j * CHUNK];
    await dtm.ensure({ x0: x, x1: x + CHUNK, y0: y, y1: y + CHUNK });
    const h = new Float64Array(n * n);
    let any = false;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) any = !Number.isNaN((h[r * n + c] = dtm.sample(x + c * cell, y + r * cell))) || any;
    if (!any) {
      made.delete(slotOf(i, j));
      continue;
    }
    const z = zlib.deflateRawSync(encodeGrid(n, h), { level: 9 });
    made.set(slotOf(i, j), z);
    n === 51 ? near++ : far++;
  }
  if (!made.size) continue;
  const out = joinPack(made);
  bytes += out.length;
  fs.writeFileSync(file, out);
}
console.log(`地形：細 ${near} 塊、粗 ${far} 塊，${(bytes / 1e6).toFixed(1)} MB`);
