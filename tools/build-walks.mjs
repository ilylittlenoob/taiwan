// 人行道：依路緣到房子之間的空地決定哪些街道有、多寬 → 寫進 public/levels/<城市>/roads.json 的 walks
// 用法：node tools/build-walks.mjs <城市> …（在 bake-city.mjs、infill.py 之後；路網或房子重做過就要重跑）
import { createServer } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

process.chdir(path.join(import.meta.dirname, '..'));
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
const { City } = await server.ssrLoadModule('/src/city/CityData.ts');
const { planWalks } = await server.ssrLoadModule('/src/city/walkPlan.ts');
for (const id of process.argv.slice(2)) {
  const dir = id.startsWith('region-') ? `data/regions/${id}/level/` : `public/levels/${id}/`;
  const roads = JSON.parse(fs.readFileSync(dir + 'roads.json', 'utf8'));
  delete roads.walks;
  const bin = fs.readFileSync(dir + 'heights.bin');
  const city = new City(JSON.parse(fs.readFileSync(dir + 'city.json', 'utf8')), roads, new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2));
  const t0 = Date.now();
  const tile = (i, j) => (fs.existsSync(`${dir}t/${i}_${j}.json`) ? JSON.parse(fs.readFileSync(`${dir}t/${i}_${j}.json`, 'utf8')) : null);
  roads.walks = planWalks(city, tile, (s) => console.log(`${id} [${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`));
  fs.writeFileSync(dir + 'roads.json', JSON.stringify(roads));
}
await server.close();
process.exit(0);
