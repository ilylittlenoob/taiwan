/**
 * 全島資料的掃描：區塊接縫、道路斷點、縣市交界、各縣市之間走不走得通、和舊關卡接合處的高度差。
 *
 *   node tools/world/scan.mjs [--verbose]
 *
 * 紅色要是 0。報告寫到 reports/world.json。
 */
import fs from 'node:fs';
import { createServer } from 'vite';
import { toTm2 } from '../geo.mjs';

const verbose = process.argv.includes('--verbose');
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
const { PACK, CHUNK, packOf, readGrid, heightIn } = await server.ssrLoadModule('/src/world/chunks.ts');
const { readNetwork, inflate, route, snap, strong, trace } = await server.ssrLoadModule('/src/world/network.ts');
const { TRIPS, PLACES } = await server.ssrLoadModule('/src/world/trips.ts');
await server.close();
const report = { red: [], yellow: [], info: {} };
const red = (kind, text) => report.red.push({ kind, text });
const yellow = (kind, text) => report.yellow.push({ kind, text });

// ── 地形：全部讀進來，相鄰區塊共用的邊界點必須相同 ──
const grids = new Map();
for (const f of fs.readdirSync('public/world/terrain')) {
  const b = fs.readFileSync(`public/world/terrain/${f}`);
  const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  const [pi, pj] = f.replace('.bin', '').split('_').map((v) => v * PACK);
  await Promise.all(Array.from({ length: PACK * PACK }, async (_, k) => {
    const [i, j] = [pi + (k % PACK), pj + Math.floor(k / PACK)];
    const g = await readGrid(buf, i, j);
    if (g) grids.set(`${i}_${j}`, g);
  }));
}
let worst = 0;
let pairs = 0;
for (const [k, g] of grids) {
  const [i, j] = k.split('_').map(Number);
  for (const [di, dj] of [[1, 0], [0, 1]]) {
    const o = grids.get(`${i + di}_${j + dj}`);
    if (!o) continue;
    pairs++;
    for (let m = 0; m <= 10; m++) {
      const at = (q, a, b) => q.h[Math.round((b * (q.n - 1)) / 10) * q.n + Math.round((a * (q.n - 1)) / 10)];
      const d = di ? at(g, 10, m) - at(o, 0, m) : at(g, m, 10) - at(o, m, 0);
      if (Number.isNaN(d)) continue;
      worst = Math.max(worst, Math.abs(d));
      if (Math.abs(d) > 0.13) red('接縫', `區塊 ${k} 和 ${i + di}_${j + dj} 差 ${d.toFixed(2)} m`);
    }
  }
}
report.info.terrain = { chunks: grids.size, fine: [...grids.values()].filter((g) => g.n > 11).length, pairs, worst };
const height = (x, y) => {
  const g = grids.get(`${Math.floor(x / CHUNK)}_${Math.floor(y / CHUNK)}`);
  return g ? heightIn(g, x - Math.floor(x / CHUNK) * CHUNK, y - Math.floor(y / CHUNK) * CHUNK) : NaN;
};

// ── 陸地上的缺口：沒有高度、又不和外海相連的地方（2 平方公里以下是潟湖與河口） ──
{
  const [x0, y0, step, nx, ny] = [140000, 2410000, 500, 440, 800];
  const mark = new Uint8Array(nx * ny);
  for (let k = 0; k < nx * ny; k++) mark[k] = Number.isNaN(height(x0 + (k % nx) * step + 250, y0 + Math.floor(k / nx) * step + 250)) ? 1 : 0;
  const flood = (s) => {
    const list = [s];
    mark[s] = 2;
    for (const k of list) for (const q of [k % nx ? k - 1 : -1, k % nx < nx - 1 ? k + 1 : -1, k - nx, k + nx]) if (mark[q] === 1) {
      mark[q] = 2;
      list.push(q);
    }
    return list;
  };
  flood(0);
  for (let k = 0; k < nx * ny; k++) {
    if (mark[k] !== 1) continue;
    const hole = flood(k);
    if (hole.length >= 8) red('缺口', `(${x0 + (k % nx) * step}, ${y0 + Math.floor(k / nx) * step}) 附近有 ${hole.length / 4} 平方公里沒有地形`);
  }
}

// ── 路網：斷點 ──
const net = readNetwork(await inflate(fs.readFileSync('public/world/roads/main.bin')));
const deg = (n) => net.at[n + 1] - net.at[n];
// 主要道路的末端旁邊幾公尺就有別的路，多半是資料沒接好
const cell = new Map();
const bucket = (x, y) => `${Math.floor(x / 50)}_${Math.floor(y / 50)}`;
const posOf = new Float64Array(net.nodes * 2);
for (let e = 0; e < net.edges; e++) for (const [n, k] of [[net.a[e], net.first[e]], [net.b[e], net.first[e + 1] - 1]]) posOf.set(net.xy.subarray(k * 2, k * 2 + 2), n * 2);
for (let n = 0; n < net.nodes; n++) {
  const b = bucket(posOf[n * 2], posOf[n * 2 + 1]);
  cell.has(b) ? cell.get(b).push(n) : cell.set(b, [n]);
}
let gaps = 0;
for (let n = 0; n < net.nodes; n++) {
  if (deg(n) !== 1) continue;
  const e = net.links[net.at[n]];
  if (net.cls[e] > 3) continue;
  const [x, y] = [posOf[n * 2], posOf[n * 2 + 1]];
  const [bi, bj] = [Math.floor(x / 50), Math.floor(y / 50)];
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const m of cell.get(`${bi + i}_${bj + j}`) ?? []) {
    const d = Math.hypot(posOf[m * 2] - x, posOf[m * 2 + 1] - y);
    const f = net.links[net.at[m]];
    if (m === n || m === (net.a[e] === n ? net.b[e] : net.a[e]) || d > 15 || net.cls[f] > 3) continue;
    gaps++;
    yellow('斷點', `${net.names[net.ref[e]] || net.names[net.name[e]] || '無名'} 的末端 (${x.toFixed(0)}, ${y.toFixed(0)}) 旁邊 ${d.toFixed(1)} m 有另一個路口沒有接上`);
  }
}
// 連通：不管單行方向
const group = new Int32Array(net.nodes).fill(-1);
const sizes = [];
for (let s = 0; s < net.nodes; s++) {
  if (group[s] >= 0) continue;
  const stack = [s];
  group[s] = sizes.length;
  let len = 0;
  while (stack.length) {
    const n = stack.pop();
    for (let i = net.at[n]; i < net.at[n + 1]; i++) {
      const e = net.links[i];
      len += net.length[e] / 2;
      const m = net.a[e] === n ? net.b[e] : net.a[e];
      if (group[m] < 0) {
        group[m] = sizes.length;
        stack.push(m);
      }
    }
  }
  sizes.push(len);
}
const main = sizes.indexOf(Math.max(...sizes));
const total = sizes.reduce((a, b) => a + b, 0);
report.info.roads = { edges: net.edges, km: Math.round(total / 1000), connected: +((sizes[main] / total) * 100).toFixed(2), gaps };

// ── 路線：去回都要走得通，依指定的省道走 ──
const ok = strong(net, group.indexOf(main));
const node = (id) => {
  const [lat, lon] = PLACES[id].at;
  const [x, y] = toTm2(lat, lon);
  return snap(net, x, y, (e) => ok[net.a[e]] && ok[net.b[e]] && net.cls[e] !== 7 && net.cls[e] !== 0);
};
report.info.trips = [];
for (const trip of TRIPS) {
  for (const back of trip.oneway ? [false] : [false, true]) {
    const stops = back ? [...trip.stops].reverse() : trip.stops;
    let metres = 0;
    let [low, high, water, steep] = [Infinity, -Infinity, 0, 0];
    const refs = [];
    for (let i = 1; i < stops.length; i++) {
      const [a, b] = [node(stops[i - 1]), node(stops[i])];
      for (const [q, id] of [[a, stops[i - 1]], [b, stops[i]]]) if (q.d > 1000) red('地點', `${PLACES[id].name} 離最近的主要道路 ${q.d.toFixed(0)} m`);
      const t = route(net, a, b);
      if (!t) {
        red('路線', `${trip.name}${back ? '（回程）' : ''}：${PLACES[stops[i - 1]].name} → ${PLACES[stops[i]].name} 走不通`);
        continue;
      }
      metres += t.metres;
      let run = null;
      for (const { e, from, to } of t.path) {
        const r = net.names[net.ref[e]].split(';')[0];
        if (!run || run.r !== r) refs.push((run = { r, m: 0 }));
        run.m += Math.abs(to - from);
      }
      const line = trace(net, t);
      for (let k = 0; k < line.length; k += 2) {
        const h = height(line[k], line[k + 1]);
        if (Number.isNaN(h)) water++;
        else [low, high] = [Math.min(low, h), Math.max(high, h)];
        if (k) {
          const d = Math.hypot(line[k] - line[k - 2], line[k + 1] - line[k - 1]);
          if (d > 4000) red('斷點', `${trip.name}：(${line[k].toFixed(0)}, ${line[k + 1].toFixed(0)}) 有 ${d.toFixed(0)} m 的直線`);
        }
      }
    }
    if (water) yellow('地形', `${trip.name} 有 ${water} 個點沒有地形`);
    const main5 = refs.filter((r) => r.m > 2500).map((r) => `${r.r || '其他'} ${(r.m / 1000).toFixed(0)}`);
    for (const need of trip.via ?? []) if (!refs.some((r) => r.r === need && r.m > 300)) red('路線', `${trip.name}${back ? '（回程）' : ''} 沒有走 ${need}`);
    report.info.trips.push({ name: trip.name + (back ? '（回程）' : ''), km: Math.round(metres / 1000), altitude: [Math.round(low), Math.round(high)], via: main5 });
  }
}

// ── 舊關卡：同一個位置的路面高度和新的地形差多少 ──
const old = {};
const compare = (name, points, limit) => {
  const d = points.map(([x, y, h]) => h - height(x, y)).filter((v) => !Number.isNaN(v)).sort((a, b) => a - b);
  const q = (k) => +d[Math.floor((d.length - 1) * k)].toFixed(2);
  old[name] = { points: d.length, median: q(0.5), p5: q(0.05), p95: q(0.95) };
  if (Math.abs(q(0.5)) > limit) red('接合', `${name} 的路面和新地形中位數差 ${q(0.5)} m`);
};
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const w = json('public/levels/wuling-full/road.json');
compare('台14甲', w.points.map(([x, h, z]) => [w.origin.x + x, w.origin.y - z, w.origin.elevation + h]), 1);
for (const r of ['n1s', 'n3n']) {
  const h = json(`public/levels/highway/${r}.json`);
  compare(r, h.points.map(([x, y, z]) => [h.origin.x + x, h.origin.y - z, y]), 6); // 高架很多，只看有沒有整段偏掉
}
for (const id of ['hsinchu', 'taipei', 'taoyuan', 'taichung', 'tainan', 'kaohsiung']) {
  const { origin, base } = json(`public/levels/${id}/city.json`);
  const pts = [];
  for (const [, , cls, flag, , p] of json(`public/levels/${id}/roads.json`).edges) if (!(flag & 6) && cls > 1 && cls < 7) for (let k = 0; k < p.length; k += 9) pts.push([origin.x + p[k] / 10, origin.y - p[k + 1] / 10, base + p[k + 2] / 100]);
  compare(id, pts, 1);
}
report.info.old = old;

fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/world.json', JSON.stringify(report, null, 1));
console.log(JSON.stringify(report.info.terrain), JSON.stringify(report.info.roads));
console.table(report.info.trips.map((t) => ({ 路線: t.name, 公里: t.km, 海拔: t.altitude.join('～'), 經過: t.via.join('、').slice(0, 110) })));
console.table(old);
console.log(`紅 ${report.red.length}、黃 ${report.yellow.length}`);
for (const r of report.red.slice(0, 40)) console.log('紅', r.kind, r.text);
if (verbose) for (const r of report.yellow.slice(0, 60)) console.log('黃', r.kind, r.text);
process.exitCode = report.red.length ? 1 : 0;
