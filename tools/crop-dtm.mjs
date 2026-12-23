/**
 * 從 data/dtm/ 的內政部 20 m DTM 與 data/dsm/ 的 DSM（全島或分幅皆可）裁出新竹需要的範圍，存成 data/hsinchu-dtm.bin.gz。
 * 檔案只有幾 MB，會提交到專案：換一台電腦或在雲端都能重建新竹，不需要全島原始檔。
 *
 * 用法：node tools/crop-dtm.mjs [--dtm <資料夾>] [--dsm <資料夾>] [--out <檔案>]
 * 格式（gzip）：第一行 JSON 標頭，之後依序是各網格的 int16 小端（公寸；-32768 是無資料，海面多半如此），由北往南、由西往東。
 */
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { loadDtm, sampleDtm } from './dtm.mjs';

const { values: opt } = parseArgs({ options: { dtm: { type: 'string', default: 'data/dtm' }, dsm: { type: 'string', default: 'data/dsm' }, out: { type: 'string', default: 'data/hsinchu-dtm.bin.gz' } } });

// 和 tools/build-city.py 的 ORIGIN、範圍一致（TWD97 TM2）
const [OX, OY] = [253000, 2741500];
const grids = [
  { name: 'near', x: OX - 11600, y: OY + 10100, cell: 20, nx: 1161, nz: 1011 },
  { name: 'surface', x: OX - 11600, y: OY + 10100, cell: 20, nx: 1161, nz: 1011 }, // DSM：含建築與樹的表面高度
  { name: 'far', x: OX - 31200, y: OY + 29800, cell: 100, nx: 625, nz: 597 },
];
const [far] = grids.slice(-1);
const box = { x0: far.x - 100, x1: far.x + far.nx * far.cell + 100, y0: far.y - far.nz * far.cell - 100, y1: far.y + 100 };
const tiles = await loadDtm(opt.dtm, box);
if (!tiles.length) {
  console.error(`${opt.dtm}/ 裡沒有涵蓋新竹的 DTM（.tif .asc .grd .xyz .csv，TWD97 TM2）。`);
  process.exit(1);
}
const surface = await loadDtm(opt.dsm, box);
if (!surface.length) console.warn(`${opt.dsm}/ 裡沒有 DSM：樓層只能用推估`);
for (const t of [...tiles, ...surface]) console.log(`${t.file}：${t.cell} m，${t.nx}×${t.ny}`);

const parts = [Buffer.from(`${JSON.stringify({ crs: 'EPSG:3826', unit: 0.1, none: -32768, grids })}\n`)];
for (const g of grids) {
  const z = new Int16Array(g.nx * g.nz);
  let none = 0;
  let [lo, hi] = [Infinity, -Infinity];
  for (let j = 0; j < g.nz; j++)
    for (let i = 0; i < g.nx; i++) {
      const v = sampleDtm(g.name === 'surface' ? surface : tiles, g.x + i * g.cell, g.y - j * g.cell);
      if (Number.isFinite(v)) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
      else none++;
      z[j * g.nx + i] = Number.isFinite(v) ? Math.round(v * 10) : -32768;
    }
  console.log(`${g.name}：${g.nx}×${g.nz}，海拔 ${lo.toFixed(1)}～${hi.toFixed(1)} m，無資料 ${((none / z.length) * 100).toFixed(1)}%`);
  parts.push(Buffer.from(z.buffer));
}
fs.writeFileSync(opt.out, gzipSync(Buffer.concat(parts), { level: 9 }));
console.log(`${opt.out}：${(fs.statSync(opt.out).size / 1e6).toFixed(1)} MB`);
