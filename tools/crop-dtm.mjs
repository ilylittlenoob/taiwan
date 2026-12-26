/**
 * 從 data/dtm/ 的內政部 20 m DTM 與 data/dsm/ 的 DSM（全島或分幅皆可）裁出一個城市需要的範圍，存成 data/<城市>-dtm.bin.gz。
 * 檔案只有幾 MB，會提交到專案：換一台電腦或在雲端都能重建，不需要全島原始檔。
 *
 * 用法：node tools/crop-dtm.mjs [城市，預設 hsinchu；見 src/city/cities.json] [--dtm <資料夾>] [--dsm <資料夾>] [--out <檔案>]
 * 格式（gzip）：第一行 JSON 標頭，之後依序是各網格的 int16 小端（公寸；-32768 是無資料，海面多半如此），由北往南、由西往東。
 */
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { loadDtm, sampleDtm } from './dtm.mjs';

const { values: opt, positionals } = parseArgs({ allowPositionals: true, options: { dtm: { type: 'string', default: 'data/dtm' }, dsm: { type: 'string', default: 'data/dsm' }, out: { type: 'string' } } });
const id = positionals[0] ?? 'hsinchu';
const local = id.startsWith('region-') ? `data/regions/${id}/` : null; // 玩家下載的區域（tools/fetch-region.mjs）
opt.out ??= local ? `${local}dtm.bin.gz` : `data/${id}-dtm.bin.gz`;

// 範圍（TWD97 TM2）：近處多 600 m，遠景多 20.2 km
const { origin: [OX, OY], bounds: [X0, Z0, X1, Z1] } = local ? JSON.parse(fs.readFileSync(`${local}setup.json`, 'utf8')) : JSON.parse(fs.readFileSync(new URL('../src/city/cities.json', import.meta.url), 'utf8'))[id];
const grid = (name, cell, pad, more = 0) => ({ name, x: OX + X0 - pad, y: OY - Z0 + pad + more, cell, nx: (X1 - X0 + 2 * pad) / cell + 1, nz: (Z1 - Z0 + 2 * (pad + more)) / cell + 1 });
const grids = [grid('near', 20, 600), grid('surface', 20, 600), grid('far', 100, 20200, 100)]; // surface 是 DSM：含建築與樹的表面高度
const [far] = grids.slice(-1);
const box = { x0: far.x - 100, x1: far.x + far.nx * far.cell + 100, y0: far.y - far.nz * far.cell - 100, y1: far.y + 100 };
const tiles = await loadDtm(opt.dtm, box);
if (!tiles.length && !local) {
  console.error(`${opt.dtm}/ 裡沒有涵蓋這個城市的 DTM（.tif .asc .grd .xyz .csv，TWD97 TM2）。`);
  process.exit(1);
}
const surface = await loadDtm(opt.dsm, box);
if (!surface.length) console.warn(`${opt.dsm}/ 裡沒有 DSM：樓層只能用推估`);
console.log(`DTM ${tiles.length} 個圖幅、DSM ${surface.length} 個圖幅`);

/** 同一圖幅會被縣市界切成兩個檔案，圖幅之間也差一格：20 m 對齊的格點先拼成一張，內插才不會在接縫留洞 */
function mosaic(list) {
  const fit = list.filter((t) => Math.abs(t.cell - 20) < 0.01 && Math.abs(t.x0 % 20) < 0.01 && Math.abs(t.y0 % 20) < 0.01);
  const [x0, y0] = [Math.floor(box.x0 / 20) * 20, Math.floor(box.y0 / 20) * 20];
  const [nx, ny] = [Math.ceil((box.x1 - x0) / 20) + 1, Math.ceil((box.y1 - y0) / 20) + 1];
  const z = new Float32Array(nx * ny).fill(-9999);
  for (const t of fit)
    for (let r = 0; r < t.ny; r++)
      for (let c = 0; c < t.nx; c++) {
        const v = t.z[r * t.nx + c];
        const [i, j] = [Math.round((t.x0 - x0) / 20) + c, Math.round((t.y0 - y0) / 20) + r];
        if (v > -200 && i >= 0 && j >= 0 && i < nx && j < ny) z[j * nx + i] = v;
      }
  return [{ x0, y0, cell: 20, nx, ny, z }, ...list.filter((t) => !fit.includes(t))];
}
const source = { ground: mosaic(tiles), surface: mosaic(surface) };

const parts = [Buffer.from(`${JSON.stringify({ crs: 'EPSG:3826', unit: 0.1, none: -32768, grids })}\n`)];
let covered = 1;
for (const g of grids) {
  const z = new Int16Array(g.nx * g.nz);
  let none = 0;
  let [lo, hi] = [Infinity, -Infinity];
  for (let j = 0; j < g.nz; j++)
    for (let i = 0; i < g.nx; i++) {
      const v = sampleDtm(g.name === 'surface' ? source.surface : source.ground, g.x + i * g.cell, g.y - j * g.cell);
      if (Number.isFinite(v)) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
      else none++;
      z[j * g.nx + i] = Number.isFinite(v) ? Math.round(v * 10) : -32768;
    }
  console.log(`${g.name}：${g.nx}×${g.nz}，海拔 ${lo.toFixed(1)}～${hi.toFixed(1)} m，無資料 ${((none / z.length) * 100).toFixed(1)}%`);
  if (g.name === 'near') covered = 1 - none / z.length;
  parts.push(Buffer.from(z.buffer));
}
fs.writeFileSync(opt.out, gzipSync(Buffer.concat(parts), { level: 9 }));
console.log(`${opt.out}：${(fs.statSync(opt.out).size / 1e6).toFixed(1)} MB`);
// 沒有 DTM（或只蓋到一小角）：全部當成平地，遊戲裡會標示「地形非真實」。這一行給 fetch-region.mjs 看
if (local) console.log(`DTM 涵蓋 ${(covered * 100).toFixed(0)}%`);
