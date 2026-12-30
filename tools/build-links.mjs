// 跨城市導航用的接點：src/nav/links.json。用法：node tools/build-links.mjs（改了路網、cities.json 的 joins 或國道之後重跑）
// on：從市區開得上國道的里程範圍；off：從國道這一段下得到市區；towns：各城市門牌裡的鄉鎮市區
import { createServer } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

process.chdir(path.join(import.meta.dirname, '..'));
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
const { City } = await server.ssrLoadModule('/src/city/CityData.ts');
const { joinRoutes } = await server.ssrLoadModule('/src/city/load.ts');
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const MAIN = { 台北市: 'taipei', 新北市: 'taipei', 桃園市: 'taoyuan', 台中市: 'taichung', 台南市: 'tainan', 高雄市: 'kaohsiung' };
const out = { routes: {}, cities: {}, towns: {}, mountain: [] };
for (const r of ['n1s', 'n3n']) {
  const d = read(`public/levels/highway/${r}.json`);
  out.routes[r] = (d.points.length - 1) * d.step;
}
for (const [id, setup] of Object.entries(read('src/city/cities.json'))) {
  if (setup.future) continue;
  const dir = `public/levels/${id}/`;
  const bin = fs.readFileSync(`${dir}heights.bin`);
  const city = joinRoutes(new City(read(`${dir}city.json`), read(`${dir}roads.json`), new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2)));
  const c = (out.cities[id] = { on: {}, off: {} });
  const wide = (o, r, s) => (o[r] = o[r] ? [Math.min(o[r][0], s), Math.max(o[r][1], s)] : [s, s]);
  // 從起點走得到的國道入口：前一段不是國道
  const reached = new Set();
  city.route(city.nearest(...city.info.home, null, 300), (e) => (reached.add(e.id), false), (e) => !!e.gate);
  for (const e of city.edges) if (e.gate && city.links[e.a].some((k) => reached.has(k) && (city.edges[k].b === e.a || !city.edges[k].oneway))) wide(c.on, e.gate.route, e.gate.s);
  // 沒有單行道死路地走得回市區：反向從市區找太慢，每段各試一次
  const known = new Map();
  for (const e of [...city.edges].filter((e) => e.gate).sort((a, b) => b.gate.s - a.gate.s)) {
    const next = city.links[e.b].find((k) => known.get(k) && city.edges[k].a === e.b);
    const p = city.at(e, 0);
    const ok = next !== undefined || !!city.route({ edge: e, s: 0, x: p.x, y: p.y, z: p.z, distance: 0, dx: p.dx, dz: p.dz, half: p.half }, (o) => reached.has(o.id));
    known.set(e.id, ok);
    if (ok) wide(c.off, e.gate.route, e.gate.s);
  }
  for (const line of fs.readFileSync(`${dir}address.txt`, 'utf8').split('\n')) {
    if (line[0] !== '#') continue;
    const [town, county] = line.slice(1).split(' ').reverse();
    // 同名的區（東區、北區）分不出是哪一座城市
    if (county && MAIN[county] !== id) continue;
    out.towns[town] = town in out.towns && out.towns[town] !== id ? null : id;
  }
}
out.towns = Object.fromEntries(Object.entries(out.towns).filter(([, v]) => v));
const { loadWulingFull } = await server.ssrLoadModule('/src/levels/wulingFull.ts');
globalThis.fetch = async (u) => { const f = 'public' + String(u); const ok = fs.existsSync(f); return { ok, status: ok ? 200 : 404, headers: new Map([['content-type', 'application/json']]), json: async () => read(f), arrayBuffer: async () => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); } }; };
out.mountain = (await loadWulingFull()).checkpoints.map((c) => ({ name: c.name, s: Math.round(c.s) }));
fs.writeFileSync('src/nav/links.json', JSON.stringify(out, null, 1).replace(/\[\s+([\d.]+),\s+([\d.]+)\s+\]/g, '[$1, $2]') + '\n');
console.log(JSON.stringify(out.cities), out.mountain);
await server.close();
process.exit(0);
