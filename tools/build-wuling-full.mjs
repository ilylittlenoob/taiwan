/**
 * 產生「台14甲 全程：霧社 → 武嶺」的地理資料（0K → 31.7K）。離線執行：
 *
 *   node tools/build-wuling-full.mjs [--refresh] [--range 10-15]
 *
 * 需要：data/dtm/ 內的內政部 20 m DTM（EPSG:3826）。
 * OSM（Overpass）：台14甲道路、沿線建築物輪廓、地名與里程牌，快取在 data/osm/。
 * 輸出 public/levels/wuling-full/：
 *   road.json        道路（8 m 一點）、地名、檢查點、建築物、區塊索引
 *   chunks/x_z.bin   500 m × 500 m 的近景高度（20 m，26×26，uint16，海拔 ×16），只輸出道路兩側 1.5 km 內的區塊
 *   far.bin          遠景高度（100 m），道路外 14 km
 * --range a-b：只重新輸出里程 a～b 公里附近的高度區塊（road.json 一律重新產生）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadDtm, sampleDtm } from './dtm.mjs';
import { chain, dist, gaussian, heightGrid, lengths, locate, minRadius, overpass, relax, resample, toTm2 } from './geo.mjs';

const { values: opt } = parseArgs({
  options: {
    dtm: { type: 'string', default: 'data/dtm' },
    out: { type: 'string', default: 'public/levels/wuling-full' },
    refresh: { type: 'boolean', default: false },
    range: { type: 'string' },
  },
});

const BBOX = '23.98,121.08,24.18,121.32';
/** 檢查點與沿途地名（位置取自 OpenStreetMap） */
const PLACES = {
  wushe: { name: '霧社', lat: 24.023725, lon: 121.134344 },
  qingjing: { name: '清境', lat: 24.0585242, lon: 121.1626901 },
  cuifeng: { name: '翠峰', lat: 24.1047323, lon: 121.1956678 },
  yuanfeng: { name: '鳶峰', lat: 24.1177037, lon: 121.2367905 },
  kunyang: { name: '昆陽', lat: 24.1222443, lon: 121.2720254 },
  trailhead: { name: '合歡山主峰登山口', lat: 24.1336374, lon: 121.2715853 },
  wuling: { name: '武嶺', lat: 24.1371101, lon: 121.2761354 },
};
const CHECKPOINTS = ['qingjing', 'cuifeng', 'yuanfeng', 'kunyang', 'wuling'];
/** 建築物：霧社街區與清境一帶 */
const TOWNS = [
  { name: '霧社', box: '24.014,121.122,24.036,121.146' },
  { name: '清境', box: '24.036,121.142,24.078,121.178' },
];
const PEAKS = [
  { name: '合歡山主峰', lat: 24.1426062, lon: 121.2711951 },
  { name: '合歡尖山', lat: 24.1444094, lon: 121.2836037 },
  { name: '奇萊北峰', lat: 24.1183377, lon: 121.3345459 },
  { name: '能高山', lat: 24.0433, lon: 121.2851 },
];

const CHUNK = 500;
const NEAR_CELL = 20;
const SIDE = 1500;
const FAR_SIDE = 14000;
const FAR_CELL = 100;
const SCALE = 1 / 16;
const STEP = 8;
const round = (v, d = 2) => Number(v.toFixed(d));

const osm = await overpass(
  `[out:json][timeout:90];(way["highway"]["ref"~"^(台)?14甲$"](${BBOX});node["place"](${BBOX});node["highway"="milestone"](${BBOX}););out geom;`,
  'data/osm/wuling-full.json',
  opt.refresh,
);
const ways = osm.elements.filter((e) => e.type === 'way');
const line = chain(ways);
let s = lengths(line);
const tm2 = Object.fromEntries(Object.entries(PLACES).map(([k, p]) => [k, toTm2(p.lat, p.lon)]));
let from = locate(line, s, tm2.wushe);
let to = locate(line, s, tm2.wuling);
if (from.s > to.s) {
  line.reverse();
  s = lengths(line);
  from = locate(line, s, tm2.wushe);
  to = locate(line, s, tm2.wuling);
}
if (from.d > 60 || to.d > 60) throw new Error(`道路沒有經過霧社或武嶺（相距 ${from.d.toFixed(0)}、${to.d.toFixed(0)} m）`);

// 里程：用 OSM 的里程牌（每 500 m 一支）做分段線性校正
const marks = osm.elements
  .filter((e) => e.type === 'node' && e.tags?.highway === 'milestone')
  .map((e) => {
    const t = e.tags.distance ?? e.tags.ref ?? e.tags.name ?? '';
    const m = /^(\d+)(?:K\+(\d+)|\.(\d+))?/i.exec(t.trim());
    if (!m) return null;
    const km = Number(m[1]) + (m[2] ? Number(m[2]) / 1000 : m[3] ? Number(`0.${m[3]}`) : 0);
    const at = locate(line, s, toTm2(e.lat, e.lon));
    return at.d < 30 ? { km, s: at.s } : null;
  })
  .filter(Boolean)
  .sort((a, b) => a.s - b.s);
// 別條路的里程牌（例如 80.5K）會剛好落在路旁：和大多數里程牌的「距離－里程」差太多的丟掉
const shift = marks.map((m) => m.s - m.km * 1000).sort((x, y) => x - y)[Math.floor(marks.length / 2)];
for (let i = marks.length - 1; i >= 0; i--) if (Math.abs(marks[i].s - marks[i].km * 1000 - shift) > 600) marks.splice(i, 1);
for (let i = marks.length - 1; i > 0; i--) if (marks[i].km <= marks[i - 1].km || marks[i].s < marks[i - 1].s + 100) marks.splice(i, 1);
const kmAt = (at) => {
  if (marks.length < 2) return at / 1000;
  let i = marks.findIndex((m) => m.s > at);
  if (i <= 0) i = i === 0 ? 1 : marks.length - 1;
  const [a, b] = [marks[i - 1], marks[i]];
  return a.km + ((at - a.s) / (b.s - a.s)) * (b.km - a.km);
};
console.log(`里程牌 ${marks.length} 支，${marks[0]?.km}K～${marks.at(-1)?.km}K`);

// 起點就是 0K（霧社和台14線的路口），終點在武嶺後 40 m
const [a, b] = [from.s + 2, to.s + 40];
const raw = resample(line, a, b, STEP);
const path2d = relax(raw);
console.log(`道路：${kmAt(a).toFixed(2)}K → ${kmAt(b).toFixed(2)}K，${((b - a) / 1000).toFixed(2)} km；最小半徑 ${minRadius(raw).toFixed(1)} → ${minRadius(path2d).toFixed(1)} m`);

const xs = path2d.map((p) => p[0]);
const ys = path2d.map((p) => p[1]);
const grow = (m) => ({ x0: Math.min(...xs) - m, x1: Math.max(...xs) + m, y0: Math.min(...ys) - m, y1: Math.max(...ys) + m });
const tiles = await loadDtm(opt.dtm, grow(FAR_SIDE + 200));
if (!tiles.length) {
  console.error(`\n找不到涵蓋這個範圍的 DTM。請把內政部 20 m DTM 放進 ${opt.dtm}/ 後再執行一次。`);
  process.exit(1);
}
const ground = path2d.map((p) => sampleDtm(tiles, ...p));
if (ground.some(Number.isNaN)) throw new Error('DTM 沒有完整涵蓋道路');
const heights = gaussian(ground, STEP, 45);
let grade = 0;
for (let i = 1; i < heights.length; i++) grade = Math.max(grade, Math.abs(heights[i] - heights[i - 1]) / STEP);
console.log(`海拔 ${heights[0].toFixed(0)} → ${heights.at(-1).toFixed(0)} m，最大坡度 ${(grade * 100).toFixed(1)}%`);

// 原點放在路線範圍的中心，離原點最遠的地方也只有 10 km 左右
const ox = Math.round((Math.min(...xs) + Math.max(...xs)) / 2 / CHUNK) * CHUNK;
const oy = Math.round((Math.min(...ys) + Math.max(...ys)) / 2 / CHUNK) * CHUNK;
const oh = Math.round(heights[0]);
const local = ([x, y]) => [round(x - ox), round(oy - y)]; // x 向東、z 向南

// ── 高度區塊 ─────────────────────────────
const out = opt.out;
fs.mkdirSync(path.join(out, 'chunks'), { recursive: true });
const [rangeA, rangeB] = opt.range ? opt.range.split('-').map(Number) : [-Infinity, Infinity];
const near = path2d.filter((_, i) => {
  const km = kmAt(a + i * STEP);
  return km >= rangeA - 2 && km <= rangeB + 2;
});
const chunks = new Set();
const keyOf = (x, z) => `${Math.floor(x / CHUNK)}_${Math.floor(z / CHUNK)}`;
const allChunks = new Set();
for (const p of path2d) {
  const [x, z] = local(p);
  for (let dx = -SIDE; dx <= SIDE; dx += CHUNK / 2) for (let dz = -SIDE; dz <= SIDE; dz += CHUNK / 2) if (Math.hypot(dx, dz) <= SIDE + CHUNK) allChunks.add(keyOf(x + dx, z + dz));
}
for (const p of near) {
  const [x, z] = local(p);
  for (let dx = -SIDE; dx <= SIDE; dx += CHUNK / 2) for (let dz = -SIDE; dz <= SIDE; dz += CHUNK / 2) if (Math.hypot(dx, dz) <= SIDE + CHUNK) chunks.add(keyOf(x + dx, z + dz));
}
const N = CHUNK / NEAR_CELL + 1;
let written = 0;
for (const key of chunks) {
  const [ci, cj] = key.split('_').map(Number);
  // 區域座標 (x, z) → TWD97：x 向東、z 向南
  const x0 = ci * CHUNK + ox;
  const y1 = oy - cj * CHUNK;
  const g = heightGrid(tiles, { x0, x1: x0 + CHUNK, y0: y1 - CHUNK, y1 }, NEAR_CELL);
  if (g.nx !== N || g.nz !== N) throw new Error(`區塊大小不對：${g.nx}×${g.nz}`);
  const bin = new Uint16Array(N * N);
  g.h.forEach((v, i) => (bin[i] = Math.max(0, Math.min(65535, Math.round(v / SCALE)))));
  fs.writeFileSync(path.join(out, 'chunks', `${key}.bin`), Buffer.from(bin.buffer));
  written++;
}
// 不再需要的舊區塊刪掉
for (const f of fs.readdirSync(path.join(out, 'chunks'))) if (!allChunks.has(f.replace('.bin', ''))) fs.rmSync(path.join(out, 'chunks', f));
console.log(`近景區塊：輸出 ${written} 塊（全部 ${allChunks.size} 塊，每塊 ${N}×${N}）`);

const farBox = grow(FAR_SIDE);
let far = null;
if (!opt.range || !fs.existsSync(path.join(out, 'far.bin'))) {
  far = heightGrid(tiles, farBox, FAR_CELL);
  const bin = new Uint16Array(far.h.length);
  far.h.forEach((v, i) => (bin[i] = Math.max(0, Math.min(65535, Math.round(v / SCALE)))));
  fs.writeFileSync(path.join(out, 'far.bin'), Buffer.from(bin.buffer));
  console.log(`遠景：${far.nx}×${far.nz}（${(bin.byteLength / 1024).toFixed(0)} KB）`);
}
const farMeta = { x: round(farBox.x0 - ox), z: round(oy - farBox.y1), cell: FAR_CELL, nx: Math.ceil((farBox.x1 - farBox.x0) / FAR_CELL) + 1, nz: Math.ceil((farBox.y1 - farBox.y0) / FAR_CELL) + 1 };

// ── 地名與建築物 ─────────────────────────
const s2 = lengths(path2d);
const place = (p) => {
  const q = toTm2(p.lat, p.lon);
  const at = locate(path2d, s2, q);
  const elevation = sampleDtm(tiles, ...q);
  return { name: p.name, at: local(q), s: round(at.s, 1), km: round(kmAt(a + at.s), 2), elevation: Number.isNaN(elevation) ? null : round(elevation, 1) };
};
const hamlets = osm.elements
  .filter((e) => e.type === 'node' && e.tags?.place && e.tags?.name)
  .map((e) => ({ ...place({ name: e.tags.name.split(' ')[0], lat: e.lat, lon: e.lon }), kind: e.tags.place }))
  .filter((p) => {
    const q = locate(path2d, s2, [p.at[0] + ox, oy - p.at[1]]);
    return q.d < 400;
  });

const buildings = [];
for (const town of TOWNS) {
  const data = await overpass(`[out:json][timeout:90];way["building"](${town.box});out geom tags;`, `data/osm/wuling-full-buildings-${town.name}.json`, opt.refresh);
  for (const w of data.elements) {
    if (w.type !== 'way' || !w.geometry || w.geometry.length < 4) continue;
    const pts = w.geometry.slice(0, -1).map((p) => local(toTm2(p.lat, p.lon)));
    const cx = pts.reduce((v, p) => v + p[0], 0) / pts.length;
    const cz = pts.reduce((v, p) => v + p[1], 0) / pts.length;
    const at = locate(path2d, s2, [cx + ox, oy - cz]);
    if (at.d > 250) continue; // 離路太遠看不到
    const levels = Number(w.tags?.['building:levels']) || (w.tags?.tourism ? 3 : 2);
    buildings.push({
      town: town.name,
      s: round(at.s, 0),
      levels: Math.min(levels, 8),
      kind: w.tags?.tourism ?? w.tags?.amenity ?? w.tags?.shop ?? w.tags?.building ?? 'yes',
      name: w.tags?.name ?? null,
      points: pts.map(([x, z]) => [round(x - cx, 1), round(z - cz, 1)]),
      center: [round(cx, 1), round(cz, 1)],
    });
  }
}
console.log(`建築物：${buildings.length} 棟（霧社 ${buildings.filter((b) => b.town === '霧社').length}、清境 ${buildings.filter((b) => b.town === '清境').length}）`);

const road = {
  source: ['© OpenStreetMap contributors（ODbL）', '內政部地政司 20m DTM（政府資料開放授權條款第1版）'],
  crs: 'EPSG:3826',
  origin: { x: ox, y: oy, elevation: oh },
  heightScale: SCALE,
  kmStart: round(kmAt(a), 3),
  /** 每 500 m 一個里程對照 [s, km]，HUD 用 */
  kms: Array.from({ length: Math.floor((b - a) / 500) + 1 }, (_, i) => [i * 500, round(kmAt(a + i * 500), 3)]),
  points: path2d.map((p, i) => [local(p)[0], round(heights[i] - oh), local(p)[1]]),
  places: Object.fromEntries(Object.entries(PLACES).map(([k, p]) => [k, place(p)])),
  checkpoints: CHECKPOINTS,
  hamlets,
  peaks: PEAKS.map(place),
  buildings,
  chunk: { size: CHUNK, cell: NEAR_CELL, n: N, keys: [...allChunks].sort() },
  far: farMeta,
};
// 18.4K 的髮夾彎 OSM 畫得太急（半徑 6.6 m），內側路面會摺疊、把車子彈起來：彎頂往外推最多 2.6 m
const HAIRPIN = [[-487.4, -3246.98], [-479.99, -3248.93], [-472.45, -3251.71], [-463.93, -3253.04], [-456.8, -3250.34], [-453.5, -3245.08], [-453.87, -3239.22], [-458.36, -3233.87], [-466.13, -3231.47], [-474.25, -3231.7], [-481.99, -3231.36], [-489.78, -3229.72]];
const off = (p) => Math.hypot(p[0] - HAIRPIN[0][0], p[2] - HAIRPIN[0][1]);
const first = road.points.reduce((k, p, i) => (off(p) < off(road.points[k]) ? i : k), 0);
if (off(road.points[first]) > 3) throw new Error('找不到 18.4K 的髮夾彎');
HAIRPIN.forEach(([x, z], i) => ([road.points[first + i][0], road.points[first + i][2]] = [x, z]));
fs.writeFileSync(path.join(out, 'road.json'), JSON.stringify(road));
console.log(`已輸出 ${out}/road.json（${road.points.length} 點、${(fs.statSync(path.join(out, 'road.json')).size / 1024).toFixed(0)} KB）`);
for (const k of CHECKPOINTS) console.log(`  ${road.places[k].name}：${road.places[k].km}K，海拔 ${road.places[k].elevation} m，s = ${road.places[k].s}`);
