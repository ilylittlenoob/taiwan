// 整理路網（立體交叉的淨空、並行路段、路口坡面）：data/overture/city-roads.json → public/levels/hsinchu/roads.json
// 先執行 python tools/build-city.py，再執行 node tools/bake-city.mjs
import { createServer } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

process.chdir(path.join(import.meta.dirname, '..'));
const dir = 'public/levels/hsinchu/';
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
const { City } = await server.ssrLoadModule('/src/city/CityData.ts');
const { settleRoads, packRoads } = await server.ssrLoadModule('/src/city/settle.ts');
const raw = JSON.parse(fs.readFileSync('data/overture/city-roads.json', 'utf8'));
const bin = fs.readFileSync(dir + 'heights.bin');
const city = new City(JSON.parse(fs.readFileSync(dir + 'city.json', 'utf8')), raw, new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2));
const t0 = Date.now();
settleRoads(city, (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`));
fs.writeFileSync(dir + 'roads.json', JSON.stringify(packRoads(city, raw)));
console.log(`roads.json ${(fs.statSync(dir + 'roads.json').size / 1e6).toFixed(1)} MB`);
await server.close();
process.exit(0);
