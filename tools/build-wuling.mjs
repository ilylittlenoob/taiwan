/**
 * 產生武嶺關卡的地理資料。離線執行一次即可：
 *
 *   node tools/build-wuling.mjs
 *
 * 需要：data/dtm/ 內的內政部 20 m DTM（EPSG:3826）。
 * 道路取自 OpenStreetMap（Overpass API），第一次抓取後快取在 data/osm/wuling.json。
 * 輸出：public/levels/wuling/road.json、heightmap.bin
 *
 * 選項：--dtm <資料夾>  --out <資料夾>  --refresh（重新抓取 OSM）
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import proj4 from 'proj4';
import { loadDtm, sampleDtm } from './dtm.mjs';

const { values: opt } = parseArgs({
  options: {
    dtm: { type: 'string', default: 'data/dtm' },
    out: { type: 'string', default: 'public/levels/wuling' },
    refresh: { type: 'boolean', default: false },
  },
});

const TM2 = '+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs';
const toTm2 = (lat, lon) => proj4('WGS84', TM2, [lon, lat]);

/** 位置皆取自 OpenStreetMap */
const PLACES = {
  yuanfeng: { name: '鳶峰', lat: 24.1177037, lon: 121.2367905 },
  kunyang: { name: '昆陽', lat: 24.1222443, lon: 121.2720254 },
  trailhead: { name: '合歡山主峰登山口', lat: 24.1336374, lon: 121.2715853 },
  wuling: { name: '武嶺', lat: 24.1371101, lon: 121.2761354 },
};
const PEAKS = [
  { name: '合歡山主峰', lat: 24.1426062, lon: 121.2711951 },
  { name: '合歡尖山', lat: 24.1444094, lon: 121.2836037 },
  { name: '石門山', lat: 24.1524223, lon: 121.2845461 },
  { name: '奇萊北峰', lat: 24.1183377, lon: 121.3345459 },
];
/** OSM 上的 34K 里程牌，用來校正里程 */
const MILESTONE = { km: 34, lat: 24.1501214, lon: 121.2842087 };

const SIDE = 1500; // 近景範圍：道路兩側
const NEAR_CELL = 20;
const FAR_SIDE = 14000;
const FAR_CELL = 100;
/** 高度以 1/16 m 存成 16 位元，可到 4095 m */
const SCALE = 1 / 16;

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

async function fetchRoad() {
  const cache = 'data/osm/wuling.json';
  if (!opt.refresh && fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
  // OSM 的 ref 寫作「14甲」，也接受「台14甲」
  const query = `[out:json][timeout:60];way["highway"]["ref"~"^(台)?14甲$"](24.08,121.20,24.18,121.32);out geom;`;
  let failure;
  for (const host of ['https://overpass-api.de', 'https://overpass.private.coffee', 'https://overpass.kumi.systems']) {
    try {
      const res = await fetch(`${host}/api/interpreter`, {
        method: 'POST',
        headers: { 'User-Agent': 'osm-road-extract/1.0', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      fs.mkdirSync(path.dirname(cache), { recursive: true });
      fs.writeFileSync(cache, JSON.stringify(data));
      return data;
    } catch (err) {
      failure = `${host}：${err.message}`;
      console.warn(`Overpass 失敗，換下一台（${failure}）`);
    }
  }
  throw new Error(`無法取得 OSM 道路。${failure}`);
}

/** 把路段依共用端點串成一條線。 */
function chain(ways) {
  const rest = ways.map((w) => w.geometry.map((p, i) => ({ id: w.nodes[i], p: toTm2(p.lat, p.lon) })));
  let line = rest.shift();
  for (let grew = true; grew && rest.length; ) {
    grew = false;
    for (let i = 0; i < rest.length; i++) {
      const w = rest[i];
      const [a, b] = [line[0].id, line.at(-1).id];
      const [c, d] = [w[0].id, w.at(-1).id];
      if (b === c) line = [...line, ...w.slice(1)];
      else if (b === d) line = [...line, ...w.reverse().slice(1)];
      else if (a === d) line = [...w, ...line.slice(1)];
      else if (a === c) line = [...w.reverse(), ...line.slice(1)];
      else continue;
      rest.splice(i, 1);
      grew = true;
      break;
    }
  }
  return line.map((n) => n.p);
}

const lengths = (line) => {
  const s = [0];
  for (let i = 1; i < line.length; i++) s.push(s[i - 1] + dist(line[i], line[i - 1]));
  return s;
};

/** 線上最接近某點的里程 */
function locate(line, s, p) {
  let best = { d: Infinity, s: 0 };
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l2));
    const d = dist(p, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    if (d < best.d) best = { d, s: s[i - 1] + (s[i] - s[i - 1]) * t };
  }
  return best;
}

function resample(line, from, to, step) {
  const s = lengths(line);
  const n = Math.round((to - from) / step);
  const out = [];
  let i = 1;
  for (let k = 0; k <= n; k++) {
    const at = from + ((to - from) * k) / n;
    while (i < s.length - 1 && s[i] < at) i++;
    const t = (at - s[i - 1]) / (s[i] - s[i - 1] || 1);
    out.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t]);
  }
  return out;
}

const radius = (a, b, c) => {
  const [x, y, z] = [dist(a, b), dist(b, c), dist(a, c)];
  const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
  return area < 1e-6 ? Infinity : (x * y * z) / (4 * area);
};

/** 以 16 m 弦長量到的最小半徑 */
const minRadius = (p) => {
  let r = Infinity;
  for (let i = 2; i < p.length - 2; i++) r = Math.min(r, radius(p[i - 2], p[i], p[i + 2]));
  return r;
};

/**
 * OSM 節點間是折線，輕微平滑成連續的彎。
 * 不刻意放大半徑：髮夾彎維持真實的位置與急度。
 */
function relax(line) {
  let p = line;
  for (let pass = 0; pass < 2; pass++)
    p = p.map((q, i) => (i === 0 || i === p.length - 1 ? q : [0, 1].map((c) => q[c] / 2 + (p[i - 1][c] + p[i + 1][c]) / 4)));
  return p;
}

function gaussian(values, step, sigma) {
  const r = Math.ceil((sigma * 3) / step);
  return values.map((_, i) => {
    let sum = 0;
    let w = 0;
    for (let j = -r; j <= r; j++) {
      const k = Math.exp(-0.5 * ((j * step) / sigma) ** 2);
      // 端點外以斜率延伸，起訖高度才不會被拉平
      const q = i + j;
      const v = q < 0 ? 2 * values[0] - values[Math.min(-q, values.length - 1)] : q >= values.length ? 2 * values.at(-1) - values[Math.max(0, 2 * (values.length - 1) - q)] : values[q];
      sum += v * k;
      w += k;
    }
    return sum / w;
  });
}

function heightGrid(tiles, box, cell) {
  const nx = Math.ceil((box.x1 - box.x0) / cell) + 1;
  const nz = Math.ceil((box.y1 - box.y0) / cell) + 1;
  const h = new Float32Array(nx * nz);
  let missing = 0;
  // 第 0 列為最北，對應區域座標 z 最小
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const v = sampleDtm(tiles, box.x0 + i * cell, box.y1 - j * cell);
      h[j * nx + i] = v;
      if (Number.isNaN(v)) missing++;
    }
  if (missing) fillHoles(h, nx, nz);
  return { nx, nz, h, missing: missing / h.length };
}

/** 缺值由外圍的有效值逐圈補上 */
function fillHoles(h, nx, nz) {
  let queue = [];
  for (let i = 0; i < h.length; i++) if (!Number.isNaN(h[i])) queue.push(i);
  if (!queue.length) throw new Error('DTM 沒有涵蓋這個範圍');
  while (queue.length) {
    const next = [];
    for (const i of queue) {
      const x = i % nx;
      for (const [dx, dj] of [[1, 0], [-1, 0], [0, nx], [0, -nx]]) {
        const j = i + dx + dj;
        if (x + dx < 0 || x + dx >= nx || j < 0 || j >= nx * nz || !Number.isNaN(h[j])) continue;
        h[j] = h[i];
        next.push(j);
      }
    }
    queue = next;
  }
}

const osm = await fetchRoad();
const ways = osm.elements.filter((e) => e.type === 'way');
const line = chain(ways);
let s = lengths(line);
const tm2 = Object.fromEntries(Object.entries(PLACES).map(([k, p]) => [k, toTm2(p.lat, p.lon)]));
let from = locate(line, s, tm2.yuanfeng);
let to = locate(line, s, tm2.wuling);
if (from.s > to.s) {
  line.reverse();
  s = lengths(line);
  from = locate(line, s, tm2.yuanfeng);
  to = locate(line, s, tm2.wuling);
}
if (from.d > 60 || to.d > 60) throw new Error(`道路沒有經過鳶峰或武嶺（相距 ${from.d.toFixed(0)}、${to.d.toFixed(0)} m）`);

const mark = locate(line, s, toTm2(MILESTONE.lat, MILESTONE.lon));
const kmAt = (at) => MILESTONE.km + (at - mark.s) / 1000;
// 兩端各多留一小段，起點與終點地標才不會貼著路端
const [a, b] = [from.s - 60, to.s + 40];
const STEP = 8;
const raw = resample(line, a, b, STEP);
const path2d = relax(raw);
const shift = Math.max(...path2d.map((p, i) => dist(p, raw[i])));
console.log(`道路：${kmAt(a).toFixed(2)}K → ${kmAt(b).toFixed(2)}K，${((b - a) / 1000).toFixed(2)} km；最小半徑 ${minRadius(raw).toFixed(1)} → ${minRadius(path2d).toFixed(1)} m，平滑最多移動 ${shift.toFixed(1)} m`);

const xs = path2d.map((p) => p[0]);
const ys = path2d.map((p) => p[1]);
const grow = (m) => ({ x0: Math.min(...xs) - m, x1: Math.max(...xs) + m, y0: Math.min(...ys) - m, y1: Math.max(...ys) + m });
const tiles = await loadDtm(opt.dtm, grow(FAR_SIDE + 200));
if (!tiles.length) {
  console.error(`\n找不到涵蓋這個範圍的 DTM。請把內政部 20 m DTM（.tif .asc .grd .xyz，EPSG:3826）放進 ${opt.dtm}/ 後再執行一次。`);
  process.exit(1);
}
console.log(`DTM：${tiles.map((t) => `${t.file}（${t.nx}×${t.ny}，${t.cell} m）`).join('、')}`);

const ground = path2d.map((p) => sampleDtm(tiles, ...p));
if (ground.some(Number.isNaN)) throw new Error('DTM 沒有完整涵蓋道路，請補上缺少的圖幅');
// 道路實際上經過整地：以 45 m 的尺度平滑，去掉 20 m 網格的階梯感
const heights = gaussian(ground, STEP, 45);
let grade = 0;
for (let i = 1; i < heights.length; i++) grade = Math.max(grade, Math.abs(heights[i] - heights[i - 1]) / STEP);
console.log(`海拔 ${heights[0].toFixed(0)} → ${heights.at(-1).toFixed(0)} m，最大坡度 ${(grade * 100).toFixed(1)}%`);

const [ox, oy] = path2d[0];
const oh = heights[0];
const round = (v, d = 2) => Number(v.toFixed(d));
const local = ([x, y]) => [round(x - ox), round(oy - y)]; // x 向東、z 向南
const grids = [
  ['near', grow(SIDE), NEAR_CELL],
  ['far', grow(FAR_SIDE), FAR_CELL],
].map(([name, box, cell]) => ({ name, box, cell, ...heightGrid(tiles, box, cell) }));

let offset = 0;
const meta = {};
for (const g of grids) {
  meta[g.name] = { x: round(g.box.x0 - ox), z: round(oy - g.box.y1), cell: g.cell, nx: g.nx, nz: g.nz, offset };
  offset += g.h.length;
  if (g.missing > 0) console.warn(`${g.name}：${(g.missing * 100).toFixed(1)}% 沒有 DTM 資料，以鄰近高度補上`);
}
const bin = new Uint16Array(offset);
for (const g of grids) g.h.forEach((v, i) => (bin[meta[g.name].offset + i] = Math.max(0, Math.min(65535, Math.round(v / SCALE)))));

const place = (p) => {
  const q = toTm2(p.lat, p.lon);
  const at = locate(path2d, lengths(path2d), q);
  const elevation = sampleDtm(tiles, ...q);
  return { name: p.name, at: local(q), s: round(at.s, 1), elevation: Number.isNaN(elevation) ? null : round(elevation, 1) };
};
const road = {
  source: ['© OpenStreetMap contributors（ODbL）', '內政部地政司 20m DTM（政府資料開放授權條款第1版）'],
  crs: 'EPSG:3826',
  origin: { x: round(ox), y: round(oy), elevation: round(oh) },
  heightScale: SCALE,
  kmStart: round(kmAt(a), 3),
  points: path2d.map((p, i) => [local(p)[0], round(heights[i] - oh), local(p)[1]]),
  places: Object.fromEntries(Object.entries(PLACES).map(([k, p]) => [k, place(p)])),
  peaks: PEAKS.map(place),
  grids: meta,
};
fs.mkdirSync(opt.out, { recursive: true });
fs.writeFileSync(path.join(opt.out, 'road.json'), JSON.stringify(road));
fs.writeFileSync(path.join(opt.out, 'heightmap.bin'), Buffer.from(bin.buffer));
console.log(`已輸出 ${opt.out}/road.json（${road.points.length} 點）與 heightmap.bin（${(bin.byteLength / 1024).toFixed(0)} KB）`);
