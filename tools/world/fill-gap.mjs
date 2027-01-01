/**
 * 內政部 20 m DTM 在大雪山北側（約 251～263.5、2704.7～2718.2 公里）整塊沒有資料，DSM 也一樣。
 * 用公開的全球高程（AWS Terrain Tiles）補上，並沿著缺口邊緣對齊內政部的高度，接起來沒有落差。
 * 輸出 data/dtm-gap.bin.gz（已提交，openDtm 取不到值時會讀它；平常不用重跑）。
 *   node tools/world/fill-gap.mjs
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { openDtm } from '../dtm.mjs';
import proj4 from 'proj4';
import { TM2 } from '../geo.mjs';

const BOX = { x0: 250400, y0: 2704200, x1: 264000, y1: 2718700 };
const CELL = 20;
const Z = 12;
const [nx, ny] = [(BOX.x1 - BOX.x0) / CELL + 1, (BOX.y1 - BOX.y0) / CELL + 1];

const toLonLat = (x, y) => proj4(TM2, 'WGS84', [x, y]);

/** 8 位元 RGB、沒有交錯的 PNG */
function png(buf) {
  let [p, w, h] = [8, 0, 0];
  const idat = [];
  while (p < buf.length) {
    const [n, t] = [buf.readUInt32BE(p), buf.toString('latin1', p + 4, p + 8)];
    const d = buf.subarray(p + 8, p + 8 + n);
    if (t === 'IHDR') [w, h] = [d.readUInt32BE(0), d.readUInt32BE(4)];
    if (t === 'IDAT') idat.push(d);
    p += 12 + n;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = (raw.length / h - 1) / w;
  const row = w * bpp;
  const out = new Uint8Array(h * row);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const a = x >= bpp ? out[y * row + x - bpp] : 0;
      const b = y ? out[(y - 1) * row + x] : 0;
      const c = x >= bpp && y ? out[(y - 1) * row + x - bpp] : 0;
      const q = a + b - c;
      const [pa, pb, pc] = [Math.abs(q - a), Math.abs(q - b), Math.abs(q - c)];
      const add = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
      out[y * row + x] = raw[y * (row + 1) + 1 + x] + add;
    }
  }
  return { w, bpp, out };
}

const tiles = new Map();
async function world(x, y) {
  const [lon, lat] = toLonLat(x, y);
  const k = 2 ** Z * 256;
  const r = (lat * Math.PI) / 180;
  const [u, v] = [((lon + 180) / 360) * k - 0.5, ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * k - 0.5];
  const at = async (a, b) => {
    const key = `${a >> 8}/${b >> 8}`;
    if (!tiles.has(key)) {
      const res = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${key}.png`);
      if (!res.ok) throw new Error(`高程圖磚 ${key}：${res.status}`);
      tiles.set(key, png(Buffer.from(await res.arrayBuffer())));
    }
    const t = tiles.get(key);
    const o = ((b & 255) * t.w + (a & 255)) * t.bpp;
    return t.out[o] * 256 + t.out[o + 1] + t.out[o + 2] / 256 - 32768;
  };
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const [fu, fv] = [u - i, v - j];
  const [a, b, c, d] = [await at(i, j), await at(i + 1, j), await at(i, j + 1), await at(i + 1, j + 1)];
  return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
}

const dtm = await openDtm('data/dtm', 8, null);
await dtm.ensure(BOX);
const own = new Float64Array(nx * ny);
const wide = new Float64Array(nx * ny);
for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
  const [x, y] = [BOX.x0 + i * CELL, BOX.y0 + j * CELL];
  own[j * nx + i] = dtm.sample(x, y);
  wide[j * nx + i] = await world(x, y);
}
// 缺口邊緣：自己有值、旁邊沒有值的點，記下兩份資料差多少
const rim = [];
for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
  const k = j * nx + i;
  if (!Number.isNaN(own[k]) && [k - 1, k + 1, k - nx, k + nx].some((q) => Number.isNaN(own[q]))) rim.push([i, j, own[k] - wide[k]]);
}
const z = new Int16Array(nx * ny);
let filled = 0;
for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
  const k = j * nx + i;
  let h = own[k];
  if (Number.isNaN(h)) {
    let [s, w] = [0, 0];
    for (const [a, b, d] of rim) {
      const r = (a - i) * (a - i) + (b - j) * (b - j);
      const q = 1 / (r * Math.sqrt(r));
      s += d * q;
      w += q;
    }
    h = wide[k] + s / w;
    filled++;
  }
  z[k] = Math.round(h * 8);
}
const gap = rim.map((r) => r[2]).sort((a, b) => a - b);
console.log(`補了 ${((filled * CELL * CELL) / 1e6).toFixed(0)} 平方公里；邊緣 ${rim.length} 點，兩份資料相差 中位 ${gap[gap.length >> 1].toFixed(1)} m，九成在 ${gap[Math.floor(gap.length * 0.05)].toFixed(1)}～${gap[Math.floor(gap.length * 0.95)].toFixed(1)} m`);
const head = Buffer.from(new Int32Array([BOX.x0, BOX.y0, CELL, nx, ny]).buffer);
fs.writeFileSync('data/dtm-gap.bin.gz', zlib.gzipSync(Buffer.concat([head, Buffer.from(z.buffer)]), { level: 9 }));
