// 市區車流的自動模擬：統計碰撞、闖紅燈、卡死、逆向，以及玩家停在路中時有沒有被撞
// 用法：npm run sim-traffic -- [--city hsinchu] [--minutes 30] [--player parked|drive|none] [--hour 8] [--at x,z] [--scale 1]
import { createServer } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

process.chdir(path.join(import.meta.dirname, '..'));
const arg = (k, d) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const id = arg('city', 'hsinchu');
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
const load = (p) => server.ssrLoadModule(p);
const RAPIER = (await import('@dimforge/rapier3d-compat')).default;
await RAPIER.init();
await load('/tests/setup.ts').catch(() => {});
const { City } = await load('/src/city/CityData.ts');
const { simulate } = await load('/src/city/trafficSim.ts');
const dir = `public/levels/${id}/`;
const bin = fs.readFileSync(dir + 'heights.bin');
const city = new City(JSON.parse(fs.readFileSync(dir + 'city.json', 'utf8')), JSON.parse(fs.readFileSync(dir + 'roads.json', 'utf8')), new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2));
const spots = { hsinchu: [-6134, -2569], taipei: [0, 0], taichung: [0, 0], tainan: [0, 0], kaohsiung: [0, 0], taoyuan: [0, 0], neon: [0, 0] };
const at = arg('at', null)?.split(',').map(Number) ?? spots[id];
const t0 = performance.now();
const r = simulate(city, { seconds: Number(arg('minutes', 30)) * 60, at, hour: Number(arg('hour', 8)), scale: Number(arg('scale', 1)), player: arg('player', 'drive') });
const { notes, ...sum } = r;
console.log(`${id} 玩家 ${arg('player', 'drive')}（計算 ${((performance.now() - t0) / 1000).toFixed(0)} 秒）`);
console.log(`  ${sum.minutes} 分鐘、平均 ${sum.vehicles.toFixed(0)} 台、平均 ${sum.speed.toFixed(1)} km/h｜互撞 ${sum.crashes}、撞上停著的玩家 ${sum.hitPlayer}、和行駛中的玩家接觸 ${sum.contact}、闖紅燈 ${sum.red}、卡死 ${sum.stuck}、逆向 ${sum.wrongWay}、繞過玩家 ${sum.passed}`);
for (const n of notes.slice(0, Number(arg('notes', 15)))) console.log('   ', n);
await server.close();
process.exit(0);
