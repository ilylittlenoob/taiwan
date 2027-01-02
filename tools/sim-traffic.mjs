// 市區車流的自動模擬：統計碰撞、闖紅燈、卡死、逆向，以及玩家停在路中時有沒有被撞
// 用法：npm run sim-traffic -- [--city hsinchu] [--minutes 30] [--player parked|drive|none] [--hour 8] [--at x,z] [--scale 1]
//       npm run sim-traffic -- --road hill|highway [--player parked|drive|wrong|weave]   台14甲、國道的車流（hill 加 --gate 是有管制紅綠燈的隘口，--hour 8 車多才啟用）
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
const road = arg('road', null);
if (road) {
  const { simulateRoad } = await load('/src/traffic/roadSim.ts');
  const { RoadPath, motorway } = await load('/src/levels/RoadPath.ts');
  const hill = road === 'hill';
  // 國道用一段 10 km 的彎道代表：車流只看道路的形狀與車道
  const points = hill ? JSON.parse(fs.readFileSync('public/levels/wuling-full/road.json', 'utf8')).points : Array.from({ length: 2001 }, (_, i) => [Math.sin(i / 120) * 260, 0, i * 5]);
  const path3 = new RoadPath(points, false, hill ? undefined : motorway(3));
  const player = arg('player', 'parked');
  const r = simulateRoad(path3, hill ? (process.argv.includes('--gate') ? { gates: [9300, 9460] } : {}) : { motorway: { leg: { route: 'n3n' }, exits: [{ s: 5200 }] } }, { seconds: Number(arg('minutes', 30)) * 60, s: hill ? 9000 : 5000, offset: Number(arg('offset', hill ? 1.75 : 7)), hour: Number(arg('hour', 10)), scale: Number(arg('scale', 1)), player });
  console.log(`${hill ? '山路' : '國道'} 玩家 ${player}：${arg('minutes', 30)} 分鐘、平均 ${r.vehicles.toFixed(0)} 台、平均 ${r.speed.toFixed(1)} km/h｜互撞 ${r.crashes}、撞上玩家 ${r.hitPlayer}、最大煞車 ${r.brake.toFixed(1)} m/s²、卡死 ${r.stuck}、憑空消失 ${r.popped}、按喇叭 ${r.horns}、繞過玩家 ${r.passed}`);
  for (const n of r.notes.slice(0, 10)) console.log('   ', n);
  process.exit(0);
}
const { City } = await load('/src/city/CityData.ts');
const { simulate } = await load('/src/city/trafficSim.ts');
const dir = `public/levels/${id}/`;
const bin = fs.readFileSync(dir + 'heights.bin');
const city = new City(JSON.parse(fs.readFileSync(dir + 'city.json', 'utf8')), JSON.parse(fs.readFileSync(dir + 'roads.json', 'utf8')), new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2));
const spots = { hsinchu: [-6134, -2569], taipei: [0, 0], taichung: [0, 0], tainan: [0, 0], kaohsiung: [0, 0], taoyuan: [4384, -34], neon: [0, 0] };
const at = arg('at', null)?.split(',').map(Number) ?? spots[id];
const t0 = performance.now();
const r = simulate(city, { seconds: Number(arg('minutes', 30)) * 60, at, hour: Number(arg('hour', 8)), scale: Number(arg('scale', 1)), player: arg('player', 'drive') });
const { notes, ...sum } = r;
console.log(`${id} 玩家 ${arg('player', 'drive')}（計算 ${((performance.now() - t0) / 1000).toFixed(0)} 秒）`);
console.log(`  ${sum.minutes} 分鐘、平均 ${sum.vehicles.toFixed(0)} 台、平均 ${sum.speed.toFixed(1)} km/h｜互撞 ${sum.crashes}、撞上停著的玩家 ${sum.hitPlayer}、和行駛中的玩家接觸 ${sum.contact}、闖紅燈 ${sum.red}、卡死 ${sum.stuck}、逆向 ${sum.wrongWay}、繞過玩家 ${sum.passed}`);
for (const n of notes.slice(0, Number(arg('notes', 15)))) console.log('   ', n);
await server.close();
process.exit(0);
