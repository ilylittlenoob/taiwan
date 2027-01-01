// 自動駕駛模擬（不用畫面）：真正的車輛物理、街道、車流與號誌
// 用法：npm run sim-pilot -- --city hsinchu --from x,z --to x,z [--car id] [--seconds 600] [--hour 10] [--style calm|normal|brisk]
//       npm run sim-pilot -- --level wuling|trip-lanyang-3|highway-n1s-0 [--at 公尺] [--back 往回開] [--limit 50] [--no-traffic]
import { createServer } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

process.chdir(path.join(import.meta.dirname, '..'));
const arg = (k, d) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const f = `public/${String(input).replace(/^\.?\//, '')}`;
  if (/^https?:/.test(String(input))) return real(input, init);
  return fs.existsSync(f) ? new Response(fs.readFileSync(f), { headers: { 'content-type': f.endsWith('.json') ? 'application/json' : 'application/octet-stream' } }) : new Response(null, { status: 404 });
};
Object.assign(globalThis, { Path2D: class { moveTo() {} lineTo() {} } });
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
const load = (p) => server.ssrLoadModule(p);
await load('/tests/setup.ts').catch(() => {});
const { LEVELS, loadLevel, loadById } = await load('/src/levels/registry.ts');
const { pilotCity, pilotRoad } = await load('/src/nav/pilotSim.ts');
const common = { car: arg('car', undefined), hour: Number(arg('hour', 10)), style: arg('style', 'normal'), seconds: Number(arg('seconds', 600)) };
const t0 = performance.now();
let r;
const road = arg('level', null);
if (road) {
  const { Level } = await load('/src/levels/Level.ts');
  const level = new Level(await loadById(road));
  r = await pilotRoad(level, { ...common, back: process.argv.includes('--back'), s: Number(arg('at', 200)), limit: Number(arg('limit', road === 'highway' ? 110 : 50)), traffic: !process.argv.includes('--no-traffic') });
} else {
  const id = arg('city', 'hsinchu');
  const point = (k) => arg(k, null)?.split(',').map(Number) ?? null;
  const dir = `public/levels/${id === 'hsinchu-2087' ? 'neon' : id}/t/`;
  const tile = async (i, j) => (fs.existsSync(`${dir}${i}_${j}.json`) ? JSON.parse(fs.readFileSync(`${dir}${i}_${j}.json`, 'utf8')) : null);
  // 一路往前找：誰擋住誰
  const chain = (v) => { const out = []; for (let q = v; q && out.length < 6; q = q.blocker) out.push(`#${q.id} ${q.kind} v${q.v.toFixed(1)} ${q.why}${q.curve ? '〔路口〕' : ''} 等 ${q.wait.toFixed(0)} 讓 ${q.yields}`); return out.join(' ← '); };
  let last = -99;
  const each = process.argv.includes('--trace') ? (t, car, p, traffic) => {
    if (t - last < Number(arg("trace", 5)) || t < Number(arg("since", 0))) return;
    last = t;
    const g = traffic.pilot;
    if (g?.blocker?.yields && car.speed < 0.3) { const y = traffic.vehicles.find((v) => v.id === g.blocker.yields); if (y) console.log('   讓的車', y.id, y.kind, y.v.toFixed(1), y.why, `路 ${y.leg.edge.name} s=${y.s.toFixed(0)}/${y.leg.edge.length.toFixed(0)} a0=${y.plan[0]?.a0.toFixed(0)} 在路口 ${!!y.curve} 有權 ${y.holds.length} 等 ${y.wait.toFixed(0)} 前車 ${y.blocker?.id} 停 ${y.stunned} ${y.holds.map((h) => h.kind + h.from.edge.name + '→' + h.to.edge.name)}`); }
    console.log(t.toFixed(0), `(${car.position.x.toFixed(0)},${car.position.z.toFixed(0)})`, `${(car.speed * 3.6).toFixed(0)} km/h`, p.label, g ? `偏 ${Math.hypot(car.position.x - g.pose.x, car.position.z - g.pose.z).toFixed(1)} 舵 ${car.steerAngle.toFixed(2)} u=${g.curve ? `${g.curve.kind} ${g.u.toFixed(1)}/${g.curve.length.toFixed(1)}` : ""} 線 ${g.plan[0] ? (g.plan[0].line - g.s - g.length / 2).toFixed(1) : ""} a=${g.a.toFixed(1)} 車道 ${g.lane.toFixed(1)}→${g.laneTo} 路 ${g.leg.edge.name || g.leg.edge.id} s=${g.s.toFixed(0)}/${g.leg.edge.length.toFixed(0)}` : '', g?.blocker && car.speed < 0.3 && !process.argv.includes('--who') ? `｜前車 ${chain(g.blocker)}` : '');
  } : undefined;
  r = await pilotCity(await loadLevel(LEVELS.find((l) => l.id === id)), tile, { ...common, from: point('from'), to: point('to'), each });
}
const { notes, ...sum } = r;
console.log(`${((performance.now() - t0) / 1000).toFixed(0)} 秒算完`, JSON.stringify(sum, (_, v) => (typeof v === 'number' ? Number(v.toFixed(1)) : v)));
for (const n of notes) console.log('   ', n);
process.exit(0);
