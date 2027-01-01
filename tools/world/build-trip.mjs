/**
 * 由全島路網產生一條可以開的山路：public/world/trips/<代號>.json。
 *
 *   node tools/world/build-trip.mjs [lanyang]
 *
 * 平面走向取自 public/world/roads/main.bin（OSM），高度取自 public/world/terrain/（內政部 DTM），橋與隧道在兩端之間拉直。
 * 座標是 TWD97 TM2（EPSG:3826）的公尺數，遊戲載入時依 LEG 切段，每段減去自己的原點。
 * 接在舊關卡後面的（join）：開頭沿用舊關卡最後 3000 m 的路面，接縫處連續。
 * 里程由 OSM 的里程牌（data/osm/milestones.json）校正，每條省道各算各的。
 */
import fs from 'node:fs';
import { createServer } from 'vite';
import { gaussian, lengths, locate, minRadius, overpass, relax, resample, toTm2 } from '../geo.mjs';

const TRIPS = {
  lanyang: {
    name: '武嶺 → 宜蘭',
    roads: '台14甲 → 台8 → 台7甲 → 台7',
    join: 'public/levels/wuling-full/road.json',
    stops: ['wuling', 'lishan', 'yilan'],
    refs: ['台14甲', '台8', '台7甲', '台7'],
    /** 山路的最大坡度 */
    grade: 0.13,
  },
};
const STEP = 8;
const OVERLAP = 3000;
const id = process.argv[2] ?? 'lanyang';
const trip = TRIPS[id];
if (!trip) throw new Error(`沒有「${id}」，可以用：${Object.keys(TRIPS).join('、')}`);

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
const { readNetwork, inflate, route, snap, trace } = await server.ssrLoadModule('/src/world/network.ts');
const { PLACES } = await server.ssrLoadModule('/src/world/trips.ts');
const { readGrid, packOf, heightIn, CHUNK } = await server.ssrLoadModule('/src/world/chunks.ts');
await server.close();
const net = readNetwork(await inflate(fs.readFileSync('public/world/roads/main.bin')));
const refsOf = (e) => net.names[net.ref[e]].split(';');
const ok = (e) => refsOf(e).some((r) => trip.refs.includes(r));

// ── 走向 ──
const line = [];
const marks = []; // 每一段路：起、訖里程、編號、路名、旗標
let at = 0;
for (let i = 1; i < trip.stops.length; i++) {
  const [a, b] = [trip.stops[i - 1], trip.stops[i]].map((k) => snap(net, ...toTm2(...PLACES[k].at), ok));
  const t = route(net, a, b, (e) => !ok(e) && !!net.names[net.ref[e]] && net.cls[e] > 2);
  if (!t) throw new Error(`${trip.stops[i - 1]} → ${trip.stops[i]} 走不通`);
  for (const leg of t.path) {
    const len = Math.abs(leg.to - leg.from);
    marks.push({ from: at, to: (at += len), ref: trip.refs.find((r) => refsOf(leg.e).includes(r)) ?? marks.at(-1)?.ref, name: net.names[net.name[leg.e]], flag: net.flag[leg.e] });
  }
  const p = trace(net, t);
  for (let k = 0; k < p.length; k += 2) if (!line.length || Math.hypot(p[k] - line.at(-1)[0], p[k + 1] - line.at(-1)[1]) > 0.05) line.push([p[k], p[k + 1]]);
}
const total = lengths(line).at(-1);
// 折返（走錯岔路又倒回來）會變成尖角
for (let i = 2; i < line.length; i++) {
  const [a, b, c] = [line[i - 2], line[i - 1], line[i]];
  const d = Math.abs(Math.atan2(Math.sin(Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0])), Math.cos(Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]))));
  if (d > 2.7) console.warn(`尖角：(${b.map((v) => v.toFixed(0))})`);
}
let path = relax(resample(line, 0, total, STEP));
// 太急的彎（OSM 在路口、髮夾彎頂常畫成尖角，內側路面會疊在一起）就地磨圓到 TIGHT 公尺；磨完重新取等距的點
const TIGHT = 10.5;
const bend = (p, i) => {
  const [a, b, c] = [p[i - 1], p[i], p[i + 1]];
  const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
  return area < 1e-9 ? Infinity : (Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]) * Math.hypot(c[0] - a[0], c[1] - a[1])) / (4 * area);
};
let pushed = 0;
for (let pass = 0; pass < 60; pass++) {
  const sharp = new Set();
  for (let i = 1; i < path.length - 1; i++) if (bend(path, i) < TIGHT) for (let j = Math.max(1, i - 2); j <= Math.min(path.length - 2, i + 2); j++) sharp.add(j);
  if (!sharp.size) break;
  pushed = Math.max(pushed, pass + 1);
  // 往外推：彎頂離開圓心，兩側往內收，總長差不多
  const old = path;
  path = old.map((q, i) => {
    if (!sharp.has(i)) return q;
    const w = [-2, -1, 0, 1, 2].map((d) => old[Math.min(old.length - 1, Math.max(0, i + d))]);
    return [0, 1].map((c) => (-3 * w[0][c] + 12 * w[1][c] + 17 * w[2][c] + 12 * w[3][c] - 3 * w[4][c]) / 35 * 0.5 + ((w[1][c] + w[2][c] + w[3][c]) / 3) * 0.5);
  });
}
path = resample(path, 0, lengths(path).at(-1), STEP);
console.log(`磨圓急彎 ${pushed} 輪`);
console.log(`${trip.name}：${(total / 1000).toFixed(1)} km，${path.length} 點，最小半徑 ${minRadius(path).toFixed(1)} m`);

// ── 高度 ──
const packs = new Map();
const grids = new Map();
async function load(x, y) {
  const [i, j] = [Math.floor(x / CHUNK), Math.floor(y / CHUNK)];
  const k = `${i}_${j}`;
  if (grids.has(k)) return;
  const p = packOf(i, j);
  if (!packs.has(p)) {
    const f = `public/world/terrain/${p}.bin`;
    const b = fs.existsSync(f) ? fs.readFileSync(f) : null;
    packs.set(p, b && b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  }
  grids.set(k, packs.get(p) && (await readGrid(packs.get(p), i, j)));
}
for (const p of path) await load(...p);
const ground = path.map(([x, y]) => heightIn(grids.get(`${Math.floor(x / CHUNK)}_${Math.floor(y / CHUNK)}`), ((x % CHUNK) + CHUNK) % CHUNK, ((y % CHUNK) + CHUNK) % CHUNK));
const raw = ground.slice();
// 連續的橋或隧道合在一起；中間隔不到 30 m 的也算同一段
// 磨圓之後里程變了：用位置找出原來的里程對到現在哪裡
const was = lengths(line);
const now = lengths(path);
const moved = (q) => {
  let i = was.findIndex((v) => v >= q);
  if (i <= 0) i = i < 0 ? was.length - 1 : 1;
  const t = (q - was[i - 1]) / (was[i] - was[i - 1]);
  const p = [0, 1].map((c) => line[i - 1][c] + (line[i][c] - line[i - 1][c]) * t);
  // 只找附近的，才不會對到髮夾彎的另一邊
  const g = Math.round((q * now.at(-1)) / total / STEP);
  const [a, b] = [Math.max(0, g - 80), Math.min(path.length, g + 80)];
  return locate(path.slice(a, b), now.slice(a, b), p).s;
};
for (const m of marks) [m.from, m.to] = [moved(m.from), moved(m.to)];
const spans = (bit, min) => {
  const out = [];
  for (const m of marks) if (m.flag & bit) (out.length && m.from - out.at(-1)[1] < 30 ? (out.at(-1)[1] = m.to) : out.push([m.from, m.to]));
  return out.filter(([a, b]) => b - a >= min);
};
const bridges = spans(2, 12);
const tunnels = spans(4, 25);
const straighten = (a, b, pad) => {
  const [i, j] = [Math.max(0, Math.floor(a / STEP) - pad), Math.min(path.length - 1, Math.ceil(b / STEP) + pad)];
  for (let k = i + 1; k < j; k++) ground[k] = ground[i] + ((ground[j] - ground[i]) * (k - i)) / (j - i);
};
for (const [a, b] of tunnels) straighten(a, b, 2);
for (const [a, b] of bridges) straighten(a, b, 1);
let heights = gaussian(ground, STEP, 40);
// 坡度上限：由兩側夾，取上下界的中間
// 髮夾彎磨圓後兩點的距離變短，要用實際的距離
const limit = path.map((p, i) => (i ? trip.grade * Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0));
const clampGrade = (h) => {
  const [lo, hi] = [h.slice(), h.slice()];
  for (let i = 1; i < h.length; i++) [lo[i], hi[i]] = [Math.max(lo[i], lo[i - 1] - limit[i]), Math.min(hi[i], hi[i - 1] + limit[i])];
  for (let i = h.length - 2; i >= 0; i--) [lo[i], hi[i]] = [Math.max(lo[i], lo[i + 1] - limit[i + 1]), Math.min(hi[i], hi[i + 1] + limit[i + 1])];
  return h.map((_, i) => (lo[i] + hi[i]) / 2);
};
heights = clampGrade(gaussian(clampGrade(heights), STEP, 12));
const spanned = [...bridges, ...tunnels];
const off = raw.map((h, i) => (spanned.some(([a, b]) => i * STEP > a - 40 && i * STEP < b + 40) ? 0 : Math.abs(h - heights[i])));

// ── 接上舊關卡 ──
let lead = 0;
if (trip.join) {
  const o = JSON.parse(fs.readFileSync(trip.join, 'utf8'));
  const old = o.points.map(([x, h, z]) => [o.origin.x + x, o.origin.y - z, o.origin.elevation + h]);
  const s = lengths(path);
  const end = old.at(-1);
  const q = locate(path, s, end);
  const k = Math.ceil(q.s / STEP) + 1;
  const d = [0, 1].map((c) => end[c] - (path[k - 1][c] + ((path[k][c] - path[k - 1][c]) * (q.s - s[k - 1])) / (s[k] - s[k - 1])));
  const dh = end[2] - heights[k];
  console.log(`接縫：平面差 ${Math.hypot(...d).toFixed(2)} m，高度差 ${dh.toFixed(2)} m`);
  const keep = old.slice(-Math.round(OVERLAP / STEP));
  const fade = (i, m) => Math.max(0, 1 - ((i - k) * STEP) / m) ** 2 * (3 - 2 * Math.max(0, 1 - ((i - k) * STEP) / m));
  const rest = path.slice(k).map((p, n) => [p[0] + d[0] * fade(k + n, 120), p[1] + d[1] * fade(k + n, 120), heights[k + n] + dh * fade(k + n, 300)]);
  path = [...keep, ...rest];
  lead = keep.length * STEP - k * STEP;
  heights = path.map((p) => p[2]);
}
let steep = 0;
for (let i = 1; i < path.length; i++) if (Math.abs(heights[i] - heights[i - 1]) > 0.14 * Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1])) console.warn(`陡：${(i * 8 / 1000).toFixed(2)} km (${path[i].map((v) => v.toFixed(0))})`);
for (let i = 1; i < path.length; i++) steep = Math.max(steep, Math.abs(heights[i] - heights[i - 1]) / Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
console.log(`海拔 ${Math.round(Math.min(...heights))}～${Math.round(Math.max(...heights))} m，最大坡度 ${(steep * 100).toFixed(1)}%，橋 ${bridges.length} 座、隧道 ${tunnels.length} 座（最長 ${Math.round(Math.max(0, ...tunnels.map(([a, b]) => b - a)))} m），橋隧以外路面與地形差最多 ${Math.max(...off).toFixed(0)} m`);

// ── 里程：各省道自己的里程牌 ──
const stones = (await overpass('[out:json][timeout:60];node["highway"="milestone"]["network"~"台(7|7甲|8|14|14甲)線"](23.9,120.9,24.9,121.9);out;', 'data/osm/milestones.json')).elements;
const s = lengths(path);
const sections = [];
for (const m of marks) {
  const [from, to] = [Math.max(0, m.from + lead), m.to + lead];
  if (sections.at(-1)?.ref === m.ref) sections.at(-1).to = to;
  else sections.push({ ref: m.ref, from, to });
}
sections[0].from = 0;
sections.at(-1).to = s.at(-1);
for (const r of sections) {
  const km = stones
    .filter((e) => e.tags.network === `${r.ref}線`)
    .map((e) => {
      const m = /^(\d+)(?:K\+(\d+)|\.(\d+))?/i.exec((e.tags.distance ?? '').trim());
      const q = locate(path, s, toTm2(e.lat, e.lon));
      return m && q.d < 30 && q.s >= r.from - 50 && q.s <= r.to + 50 ? [q.s, +m[1] + (m[2] ? +m[2] / 1000 : m[3] ? +`0.${m[3]}` : 0)] : null;
    })
    .filter(Boolean)
    .sort((a, b) => a[0] - b[0]);
  const dir = km.length > 1 && km.at(-1)[1] < km[0][1] ? -1 : 1;
  // 順序不對或間距差太多的丟掉
  const good = km.filter(([p, k], i) => i === 0 || (dir * (k - km[i - 1][1]) > 0 && Math.abs(Math.abs(k - km[i - 1][1]) * 1000 - (p - km[i - 1][0])) < 250));
  if (good.length < 2) throw new Error(`${r.ref} 的里程牌不夠（${good.length}）`);
  const ends = (p) => {
    let i = 0;
    while (i < good.length - 2 && good[i + 1][0] < p) i++;
    const [[a, ka], [b, kb]] = [good[i], good[i + 1]];
    return p < a ? ka - (dir * (a - p)) / 1000 : p > b ? kb + (dir * (p - b)) / 1000 : ka + ((kb - ka) * (p - a)) / (b - a);
  };
  r.kms = [[r.from, ends(r.from)], ...good.filter(([p]) => p > r.from + 20 && p < r.to - 20), [r.to, ends(r.to)]].map(([p, k]) => [+p.toFixed(1), +k.toFixed(3)]);
  console.log(`  ${r.ref}：${r.kms[0][1].toFixed(1)}K → ${r.kms.at(-1)[1].toFixed(1)}K（里程牌 ${good.length} 支）`);
}
const move = ([a, b]) => [+(a * 1 + lead).toFixed(1), +(b * 1 + lead).toFixed(1)];
fs.mkdirSync('public/world/trips', { recursive: true });
const out = {
  source: ['© OpenStreetMap contributors（ODbL）', '內政部 20 公尺網格數值地形模型（政府資料開放授權條款第1版）'],
  crs: 'EPSG:3826',
  id,
  name: trip.name,
  step: STEP,
  overlap: OVERLAP,
  sections: sections.map((r) => ({ ...r, from: +r.from.toFixed(1), to: +r.to.toFixed(1) })),
  bridges: bridges.map(move).filter(([a]) => a > 0),
  tunnels: tunnels.map(move).filter(([a]) => a > 0),
  places: Object.entries(PLACES).map(([key, p]) => ({ key, name: p.name, ...locate(path, s, toTm2(...p.at)) })).filter((p) => p.d < 1000).map(({ key, name, s }) => ({ key, name, s: Math.round(s) })).sort((a, b) => a.s - b.s),
  points: path.map((p, i) => [+p[0].toFixed(2), +p[1].toFixed(2), +heights[i].toFixed(2)]),
};
fs.writeFileSync(`public/world/trips/${id}.json`, JSON.stringify(out));
console.log(`已輸出 ${id}.json（${(fs.statSync(`public/world/trips/${id}.json`).size / 1e6).toFixed(1)} MB）；地點：${out.places.map((p) => `${p.name} ${(p.s / 1000).toFixed(1)}`).join('、')}`);
