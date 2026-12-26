// 整理路網（立體交叉的淨空、並行路段、路口坡面）：data/overture/<城市>/city-roads.json → public/levels/<城市>/roads.json
// OUT=<資料夾> 先寫到別處比較
// 先執行 python tools/build-city.py <城市>，再執行 node tools/bake-city.mjs <城市>
import { createServer } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

process.chdir(path.join(import.meta.dirname, '..'));
const id = process.argv[2] ?? 'hsinchu';
// 玩家下載的區域（tools/fetch-region.mjs）放在 data/regions/<代號>/
const local = id.startsWith('region-') ? `data/regions/${id}/` : null;
const dir = local ? `${local}level/` : `public/levels/${id}/`;
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
const { City } = await server.ssrLoadModule('/src/city/CityData.ts');
const { settleRoads, packRoads } = await server.ssrLoadModule('/src/city/settle.ts');
const raw = JSON.parse(fs.readFileSync(local ? `${local}source/city-roads.json` : `data/overture/${id}/city-roads.json`, 'utf8'));
const { smoothStreets } = await server.ssrLoadModule('/src/city/smooth.ts');
const { drop = [], smooth } = local ? {} : JSON.parse(fs.readFileSync('src/city/cities.json', 'utf8'))[id];
for (const [x, z] of drop) {
  // 中點：頭尾頂點的平均
  const off = (e) => Math.hypot((e[5][0] + e[5].at(-3)) / 20 - x, (e[5][1] + e[5].at(-2)) / 20 - z);
  const k = raw.edges.reduce((b, e, i) => (off(e) < off(raw.edges[b]) ? i : b), 0);
  if (off(raw.edges[k]) > 3) throw new Error(`drop 找不到路段（${x}, ${z}）`);
  raw.edges.splice(k, 1);
  raw.halves.splice(k, 1);
}
if (smooth) console.log(`轉折換成圓弧 ${smoothStreets(raw)} 處`);
const bin = fs.readFileSync(dir + 'heights.bin');
const city = new City(JSON.parse(fs.readFileSync(dir + 'city.json', 'utf8')), raw, new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2));
const t0 = Date.now();
settleRoads(city, (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`));
fs.writeFileSync((process.env.OUT ? `${process.env.OUT}/${id}/` : dir) + 'roads.json', JSON.stringify(packRoads(city, raw)));
console.log(`roads.json ${(fs.statSync((process.env.OUT ? `${process.env.OUT}/${id}/` : dir) + 'roads.json').size / 1e6).toFixed(1)} MB`);
await server.close();
process.exit(0);
