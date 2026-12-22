/**
 * 產生「國道：台北 ⇄ 高雄」的地理資料。離線執行：
 *
 *   node tools/build-highway.mjs [--route n1s|n3n|all] [--range 100-150] [--refresh]
 *
 * 先執行 node tools/fetch-highway.mjs 下載 OSM（快取在 data/osm/highway-*.json）。
 * 需要 data/dtm/ 的內政部 20 m DTM（全島 GeoTIFF，依需要分塊讀取）。
 *
 * 兩條路線各自一個方向的車道（主線雙向在 OSM 是分開的兩條線）：
 *   n1s  國1 南下：台北交流道 → 高雄端
 *   n3n  國3 北上：高雄端（大鵬灣）→ 台北（接回國1，形成一圈）
 * 輸出 public/levels/highway/：
 *   <路線>.json       道路（8 m 一點，全島共用的區域座標）、里程對照、車道數、橋梁、隧道、
 *                     交流道、服務區、收費門架、測速照相、隔音牆
 *   chunks/x_z.bin    1 km × 1 km 的近景高度（20 m，51×51，uint16，海拔 ×16），路線兩側 1 km 內
 *   far/x_z.bin       10 km × 10 km 的遠景高度（200 m，51×51），路線兩側 12 km 內
 *   index.json        區塊索引與座標原點
 * --range a-b：只重算里程 a～b 公里附近的高度區塊（路線資料一律重新產生）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { openDtm } from './dtm.mjs';
import { gaussian, lengths, minRadius, relax, resample, toTm2 } from './geo.mjs';

const { values: opt } = parseArgs({
  options: {
    dtm: { type: 'string', default: 'data/dtm' },
    out: { type: 'string', default: 'public/levels/highway' },
    route: { type: 'string', default: 'all' },
    'no-terrain': { type: 'boolean', default: false },
    range: { type: 'string' },
  },
});

/** 全島共用的區域座標原點（TWD97）：x 向東、z 向南，單位公尺 */
const ORIGIN = { x: 250000, y: 2650000 };
const CHUNK = 1000;
const NEAR_CELL = 20;
const SIDE = 1000;
const FAR_CHUNK = 10000;
const FAR_CELL = 200;
const FAR_SIDE = 12000;
const SCALE = 1 / 16;
const STEP = 8;
/** 國道縱坡上限（設計規範一般 4～5%，山區少數路段更陡） */
const MAX_GRADE = 0.05;
const round = (v, d = 2) => Number(v.toFixed(d));
const local = ([x, y]) => [round(x - ORIGIN.x), round(ORIGIN.y - y)];

/** OSM 標錯的主線路段：缺 ref 的橋、誤標成 4、5 號的國3 北上 */
const PATCH = { 1: [1282662647, 1282662648], 3: [1427299080, 188602641, 1594987753, 1594930240] };
/** 不走的平行高架（國1 汐五、五楊高架；遊戲走平面的中山高） */
const VIADUCT = /汐止五股|五股楊梅/;

const ROUTES = {
  n1s: {
    ref: '1',
    name: '國1 南下',
    road: '中山高速公路',
    // 台北交流道附近（南下方向）出發，到高雄端
    start: { lat: 25.0781, lon: 121.5093 },
    end: { lat: 22.5776, lon: 120.3173 },
    south: true,
  },
  n3n: {
    ref: '3',
    name: '國3 北上',
    road: '福爾摩沙高速公路',
    // 大鵬灣端出發，北上到汐止系統（接回國1）
    start: { lat: 22.4415, lon: 120.4982 },
    end: { lat: 25.0797, lon: 121.6478 },
    south: false,
  },
};

const read = (name) => JSON.parse(fs.readFileSync(`data/osm/highway-${name}.json`, 'utf8'));
if (!fs.existsSync('data/osm/highway-main.json')) {
  console.error('找不到 OSM 資料，請先執行 node tools/fetch-highway.mjs');
  process.exit(1);
}
const main = read('main');
const gaps = ['gap1', 'gap3'].flatMap((g) => (fs.existsSync(`data/osm/highway-${g}.json`) ? read(g).elements : []));
const links = read('links');
const points = read('points');
const structures = read('structures');

/** 依行車方向把一條國道的路段接成一條線（OSM 的雙向主線是兩條單行道） */
function carriageway(r) {
  const byId = new Map();
  for (const w of [...main.elements, ...gaps]) {
    if (w.type !== 'way' || !w.geometry || w.tags?.highway !== 'motorway') continue;
    const ours = (w.tags.ref === r.ref && !VIADUCT.test(w.tags.name ?? '')) || PATCH[r.ref].includes(w.id);
    if (ours) byId.set(w.id, w);
  }
  const ways = [...byId.values()];
  const key = (p) => `${p.lat.toFixed(7)},${p.lon.toFixed(7)}`;
  const byStart = new Map();
  for (const w of ways) {
    const k = key(w.geometry[0]);
    (byStart.get(k) ?? byStart.set(k, []).get(k)).push(w);
  }
  const start = toTm2(r.start.lat, r.start.lon);
  const end = toTm2(r.end.lat, r.end.lon);
  // 起點附近的主線路段（兩個方向都有）：依序接看看，接得到終點的就是要的方向
  const near = (w, p, reach) => w.geometry.some((g) => {
    const q = toTm2(g.lat, g.lon);
    return Math.hypot(q[0] - p[0], q[1] - p[1]) < reach;
  });
  for (const first of ways.filter((w) => near(w, start, 500))) {
    const seq = follow(first);
    if (near(seq.at(-1), end, 800) || seq.some((w) => near(w, end, 300))) return flatten(seq);
  }
  throw new Error(`${r.name}：起點附近的主線都接不到終點，OSM 主線可能有缺口`);

  function follow(first) {
  const seq = [first];
  const seen = new Set([first.id]);
  for (;;) {
    const next = (byStart.get(key(seq.at(-1).geometry.at(-1))) ?? []).filter((w) => !seen.has(w.id));
    if (!next.length) break;
    // 分岔時選路名相同、方向最接近的
    const tail = seq.at(-1).geometry;
    const heading = (a, b) => Math.atan2(b.lon - a.lon, b.lat - a.lat);
    const h0 = heading(tail.at(-2), tail.at(-1));
    next.sort((a, b) => Math.abs(Math.sin((heading(a.geometry[0], a.geometry[1]) - h0) / 2)) - Math.abs(Math.sin((heading(b.geometry[0], b.geometry[1]) - h0) / 2)));
    seq.push(next[0]);
    seen.add(next[0].id);
  }
  return seq;
  }

  function flatten(seq) {
  // 每個點記下來自哪個路段（橋、隧道、車道數）
  const line = [];
  const tags = [];
  for (const w of seq)
    w.geometry.forEach((p, i) => {
      if (i === 0 && line.length) return;
      line.push(toTm2(p.lat, p.lon));
      tags.push(w.tags);
    });
  return { line, tags };
  }
}

/** 快速找最近點：200 m 格子索引，回傳里程、距離與在哪一側（右側為正） */
function locator(line, s) {
  const CELL = 200;
  const grid = new Map();
  for (let i = 0; i < line.length - 1; i++) {
    const k = `${Math.floor(line[i][0] / CELL)},${Math.floor(line[i][1] / CELL)}`;
    (grid.get(k) ?? grid.set(k, []).get(k)).push(i);
  }
  return (p, reach = 1) => {
    let best = { d: Infinity, s: 0, side: 0 };
    const [ci, cj] = [Math.floor(p[0] / CELL), Math.floor(p[1] / CELL)];
    for (let dj = -reach; dj <= reach; dj++)
      for (let di = -reach; di <= reach; di++)
        for (const i of grid.get(`${ci + di},${cj + dj}`) ?? []) {
          const [a, b] = [line[i], line[i + 1]];
          const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1;
          const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l2));
          const d = Math.hypot(p[0] - a[0] - (b[0] - a[0]) * t, p[1] - a[1] - (b[1] - a[1]) * t);
          // TWD97 的 y 向北；行進方向的右側 = 外積為負
          const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
          if (d < best.d) best = { d, s: s[i] + Math.sqrt(l2) * t, side: cross < 0 ? 1 : -1 };
        }
    return best;
  };
}

/** 依路段標籤分出連續的範圍，例如橋梁與隧道 [起, 訖, 名稱] */
function spans(s, tags, test) {
  const out = [];
  for (let i = 0; i < tags.length; i++) {
    const hit = test(tags[i]);
    const last = out.at(-1);
    if (hit && last && last.open) last.to = s[i];
    else if (hit) out.push({ from: s[i], to: s[i], name: tags[i].name ?? null, open: true });
    else if (last) last.open = false;
  }
  return out.filter((x) => x.to - x.from > 20).map((x) => ({ from: round(x.from, 0), to: round(x.to, 0), name: x.name }));
}

const dtm = await openDtm(opt.dtm);
const chunkSet = new Set();
const farSet = new Set();
const range = opt.range?.split('-').map(Number);
const index = fs.existsSync(path.join(opt.out, 'index.json')) ? JSON.parse(fs.readFileSync(path.join(opt.out, 'index.json'), 'utf8')) : { routes: {} };
fs.mkdirSync(path.join(opt.out, 'chunks'), { recursive: true });
fs.mkdirSync(path.join(opt.out, 'far'), { recursive: true });

for (const [id, r] of Object.entries(ROUTES)) {
  if (opt.route !== 'all' && opt.route !== id) continue;
  const { line, tags } = carriageway(r);
  let s = lengths(line);
  const locate = locator(line, s);
  const at0 = locate(toTm2(r.start.lat, r.start.lon), 3);
  const at1 = locate(toTm2(r.end.lat, r.end.lon), 3);
  console.log(`\n${r.name}：主線 ${(s.at(-1) / 1000).toFixed(1)} km，起點偏 ${at0.d.toFixed(0)} m、終點偏 ${at1.d.toFixed(0)} m`);
  if (at1.d > 600) {
    const e = seqEnd(line);
    console.error(`主線停在 ${e}`);
  }
  if (at1.d > 600) throw new Error(`${r.name} 沒有接到終點，OSM 主線可能有缺口（在 ${(at1.s / 1000).toFixed(1)} km 附近）`);
  const [a, b] = [at0.s, at1.s];

  // 里程：交流道編號就是公里數（例如 49A 為 49K），用中位數排除離群值後分段線性校正
  const marks = [];
  for (const e of points.elements) {
    if (e.tags?.highway !== 'motorway_junction' || !e.lat) continue;
    const km = Number(/^(\d+)/.exec(e.tags.ref ?? '')?.[1]);
    if (!Number.isFinite(km)) continue;
    const q = locate(toTm2(e.lat, e.lon));
    if (q.d < 25) marks.push({ km, s: q.s, name: e.tags.name ?? '', ref: e.tags.ref, to: e.tags.exit_to ?? e.tags.destination ?? '' });
  }
  marks.sort((x, y) => x.s - y.s);
  const dir = r.south ? 1 : -1;
  const shift = marks.map((m) => m.s - dir * m.km * 1000).sort((x, y) => x - y)[Math.floor(marks.length / 2)];
  const good = marks.filter((m) => Math.abs(m.s - dir * m.km * 1000 - shift) < 2500);
  for (let i = good.length - 1; i > 0; i--) if (dir * (good[i].km - good[i - 1].km) < 0) good.splice(i, 1);
  const kmAt = (at) => {
    if (good.length < 2) return (dir * (at - shift)) / 1000;
    let i = good.findIndex((m) => m.s > at);
    if (i <= 0) i = i === 0 ? 1 : good.length - 1;
    const [p, q] = [good[i - 1], good[i]];
    return p.km + ((at - p.s) / (q.s - p.s || 1)) * (q.km - p.km);
  };

  const path2d = relax(resample(line, a, b, STEP));
  const n = path2d.length;
  const ds = (b - a) / (n - 1);
  // 每個取樣點的路段標籤
  const tagAt = (at) => {
    let i = s.findIndex((v) => v >= at);
    if (i < 0) i = s.length - 1;
    return tags[Math.max(0, i - 1)];
  };
  const ptags = path2d.map((_, k) => tagAt(a + k * ds));
  const ps = path2d.map((_, k) => k * ds);

  // 高度：DTM 地面 → 橋梁、隧道兩端之間直線內插 → 平滑（國道坡度很緩）
  const xs = path2d.map((p) => p[0]);
  const ys = path2d.map((p) => p[1]);
  // 一段一段讀 DTM 區塊並取樣（區塊快取有上限，不能全部讀完才取樣）
  const ground = [];
  for (let k = 0; k < n; k += 200) {
    const seg = path2d.slice(k, k + 200);
    await dtm.ensure({ x0: Math.min(...seg.map((p) => p[0])) - 100, x1: Math.max(...seg.map((p) => p[0])) + 100, y0: Math.min(...seg.map((p) => p[1])) - 100, y1: Math.max(...seg.map((p) => p[1])) + 100 });
    for (const p of seg) ground.push(dtm.sample(...p));
  }
  if (ground.some(Number.isNaN)) throw new Error(`${r.name}：DTM 沒有完整涵蓋道路`);
  const bridges = spans(ps, ptags, (t) => !!t.bridge && t.bridge !== 'no');
  const tunnels = spans(ps, ptags, (t) => t.tunnel === 'yes' || t.tunnel === 'building_passage');
  const deck = [...ground];
  for (const sp of [...bridges, ...tunnels]) {
    const i0 = Math.max(0, Math.round(sp.from / ds) - 3);
    const i1 = Math.min(n - 1, Math.round(sp.to / ds) + 3);
    for (let k = i0; k <= i1; k++) deck[k] = ground[i0] + ((ground[i1] - ground[i0]) * (k - i0)) / Math.max(1, i1 - i0);
  }
  const heights = limitGrade(gaussian(gaussian(deck, STEP, 120), STEP, 60), ds, MAX_GRADE);
  let grade = 0;
  for (let k = 1; k < n; k++) grade = Math.max(grade, Math.abs(heights[k] - heights[k - 1]) / STEP);
  // 車道數（取樣點的連續範圍）
  const lanes = [];
  ptags.forEach((t, k) => {
    const v = Math.max(2, Math.min(6, Number(t.lanes) || 3));
    if (lanes.at(-1)?.[1] !== v) lanes.push([round(ps[k], 0), v]);
  });

  // 沿線設施：交流道、服務區、收費門架、測速照相
  const rlocate = locator(path2d, ps);
  const exits = [];
  for (const e of points.elements) {
    const t = e.tags ?? {};
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    if (lat === undefined) continue;
    const q = rlocate(toTm2(lat, lon), 4);
    if (t.highway === 'motorway_junction' && q.d < 25) exits.push({ s: round(q.s, 0), name: t.name ?? '', ref: t.ref ?? null, to: (t.exit_to ?? t.destination ?? '').split(';').filter(Boolean) });
  }
  exits.sort((x, y) => x.s - y.s);
  // 同一個交流道常有好幾個節點（49A、49B），只留第一個
  const exitList = exits.filter((x, i) => i === 0 || x.name !== exits[i - 1].name || x.s - exits[i - 1].s > 1500);
  const services = [];
  for (const e of points.elements) {
    const t = e.tags ?? {};
    if (!/^(services|rest_area)$/.test(t.highway ?? '') || !/服務區/.test(t.name ?? '')) continue;
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    const q = rlocate(toTm2(lat, lon), 4);
    // 有標方向的（北上、南下）只要這個方向的
    if (/北上|南下/.test(t.name) && !t.name.includes(r.south ? '南下' : '北上')) continue;
    if (q.d < 700 && !services.some((x) => x.name.replace(/\s*\(.*\)/, '') === t.name.replace(/\s*\(.*\)/, ''))) services.push({ s: round(q.s, 0), name: t.name.replace(/\s*\(.*\)/, ''), side: q.side, offset: round(q.d, 0) });
  }
  services.sort((x, y) => x.s - y.s);
  const gantries = [];
  const cameras = [];
  for (const e of points.elements) {
    const t = e.tags ?? {};
    if (!e.lat) continue;
    const isGantry = t.highway === 'toll_gantry';
    const isCamera = t.highway === 'speed_camera';
    if (!isGantry && !isCamera) continue;
    const q = rlocate(toTm2(e.lat, e.lon));
    if (q.d > 30) continue;
    if (isGantry && !gantries.some((g) => Math.abs(g.s - q.s) < 300)) gantries.push({ s: round(q.s, 0), ref: t.ref ?? null });
    if (isCamera && !cameras.some((c) => Math.abs(c.s - q.s) < 150)) cameras.push({ s: round(q.s, 0), limit: Number.parseInt(t.maxspeed ?? '') || null });
  }
  gantries.sort((x, y) => x.s - y.s);
  cameras.sort((x, y) => x.s - y.s);
  // 隔音牆：兩端都在路旁 40 m 內的牆
  const walls = [];
  for (const w of structures.elements) {
    if (w.tags?.wall !== 'noise_barrier' || !w.geometry) continue;
    const q0 = rlocate(toTm2(w.geometry[0].lat, w.geometry[0].lon));
    const q1 = rlocate(toTm2(w.geometry.at(-1).lat, w.geometry.at(-1).lon));
    if (q0.d < 40 && q1.d < 40 && q0.side === q1.side && Math.abs(q1.s - q0.s) > 30) walls.push({ from: round(Math.min(q0.s, q1.s), 0), to: round(Math.max(q0.s, q1.s), 0), side: q0.side });
  }
  walls.sort((x, y) => x.from - y.from);
  // 匝道：起點或終點接在這條主線上的 motorway_link（駛出在右側分岔、駛入在右側匯入）
  const ramps = [];
  for (const w of links.elements) {
    if (!w.geometry || w.geometry.length < 2) continue;
    const p0 = toTm2(w.geometry[0].lat, w.geometry[0].lon);
    const p1 = toTm2(w.geometry.at(-1).lat, w.geometry.at(-1).lon);
    const q0 = rlocate(p0);
    const q1 = rlocate(p1);
    if (q0.d < 6 && q1.d > 15) ramps.push({ kind: 'off', s: round(q0.s, 0), side: q1.side, name: w.tags?.name ?? null });
    else if (q1.d < 6 && q0.d > 15) ramps.push({ kind: 'on', s: round(q1.s, 0), side: q0.side, name: w.tags?.name ?? null });
  }
  ramps.sort((x, y) => x.s - y.s);

  const route = {
    id,
    name: r.name,
    ref: r.ref,
    roadName: r.road,
    source: ['© OpenStreetMap contributors（ODbL）', '內政部地政司 20m DTM（政府資料開放授權條款第1版）'],
    origin: ORIGIN,
    heightScale: SCALE,
    step: round(ds, 3),
    kmStart: round(kmAt(a), 3),
    kms: Array.from({ length: Math.floor((b - a) / 1000) + 1 }, (_, i) => [i * 1000, round(kmAt(a + i * 1000), 3)]),
    points: path2d.map((p, k) => [...local(p), round(heights[k], 2)]).map(([x, z, y]) => [x, y, z]),
    lanes,
    bridges,
    tunnels,
    exits: exitList,
    services,
    gantries,
    cameras,
    walls,
    ramps,
  };
  fs.writeFileSync(path.join(opt.out, `${id}.json`), JSON.stringify(route));
  console.log(
    `${r.name}：${route.kmStart.toFixed(1)}K → ${kmAt(b).toFixed(1)}K，${((b - a) / 1000).toFixed(1)} km，${n} 點；` +
      `最小半徑 ${minRadius(path2d).toFixed(0)} m；海拔 ${Math.min(...heights).toFixed(0)}～${Math.max(...heights).toFixed(0)} m，最大坡度 ${(grade * 100).toFixed(1)}%`,
  );
  console.log(
    `  里程校正 ${good.length} 個交流道；交流道 ${exitList.length}、服務區 ${services.length}（${services.map((x) => x.name.replace('服務區', '')).join('、')}）、` +
      `門架 ${gantries.length}、測速 ${cameras.length}、橋梁 ${bridges.length}、隧道 ${tunnels.length}、隔音牆 ${walls.length}、匝道 ${ramps.length}`,
  );
  index.routes[id] = { name: r.name, length: round(b - a, 0), points: n };

  // 需要的高度區塊（--range 時只算那一段）
  const kms = (k) => kmAt(a + k * ds);
  for (let k = 0; k < n; k += 25) {
    if (range && (Math.min(kms(k), kms(Math.min(n - 1, k + 25))) > range[1] + 1 || Math.max(kms(k), kms(Math.min(n - 1, k + 25))) < range[0] - 1)) continue;
    const [x, z] = local(path2d[k]);
    for (let dx = -SIDE; dx <= SIDE; dx += CHUNK / 2) for (let dz = -SIDE; dz <= SIDE; dz += CHUNK / 2) chunkSet.add(`${Math.floor((x + dx) / CHUNK)}_${Math.floor((z + dz) / CHUNK)}`);
    if (k % 250 === 0)
      for (let dx = -FAR_SIDE; dx <= FAR_SIDE; dx += FAR_CHUNK / 2) for (let dz = -FAR_SIDE; dz <= FAR_SIDE; dz += FAR_CHUNK / 2) farSet.add(`${Math.floor((x + dx) / FAR_CHUNK)}_${Math.floor((z + dz) / FAR_CHUNK)}`);
  }
}

/** 一個區塊的高度：區域座標 (i, j) 起算，row 0 為 z 最小（最北） */
async function writeChunk(dir, key, size, cell) {
  const [ci, cj] = key.split('_').map(Number);
  const N = size / cell + 1;
  const x0 = ci * size + ORIGIN.x;
  const yTop = ORIGIN.y - cj * size;
  await dtm.ensure({ x0: x0 - 50, x1: x0 + size + 50, y0: yTop - size - 50, y1: yTop + 50 });
  const bin = new Uint16Array(N * N);
  let missing = 0;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const v = dtm.sample(x0 + i * cell, yTop - j * cell);
      // 海面與沒有資料的地方當作海拔 0
      if (!(v > 0)) missing++;
      bin[j * N + i] = Math.max(0, Math.min(65535, Math.round((v > 0 ? v : 0) / SCALE)));
    }
  fs.writeFileSync(path.join(opt.out, dir, `${key}.bin`), Buffer.from(bin.buffer));
  return missing === N * N;
}

if (opt['no-terrain']) {
  chunkSet.clear();
  farSet.clear();
}
const order = (set) => [...set].sort((p, q) => p.localeCompare(q, 'en', { numeric: true }));
let t0 = Date.now();
let done = 0;
for (const key of order(chunkSet)) {
  await writeChunk('chunks', key, CHUNK, NEAR_CELL);
  if (++done % 200 === 0) console.log(`近景區塊 ${done}/${chunkSet.size}（${((Date.now() - t0) / 1000).toFixed(0)} 秒）`);
}
t0 = Date.now();
for (const key of order(farSet)) await writeChunk('far', key, FAR_CHUNK, FAR_CELL);
console.log(`近景區塊 ${chunkSet.size} 塊、遠景區塊 ${farSet.size} 塊`);

// 索引：列出目前資料夾裡全部的區塊（--range 時其他區塊保留）
const list = (dir) => fs.readdirSync(path.join(opt.out, dir)).filter((f) => f.endsWith('.bin')).map((f) => f.slice(0, -4)).sort();
Object.assign(index, {
  origin: ORIGIN,
  heightScale: SCALE,
  chunk: { size: CHUNK, cell: NEAR_CELL, n: CHUNK / NEAR_CELL + 1, keys: list('chunks') },
  far: { size: FAR_CHUNK, cell: FAR_CELL, n: FAR_CHUNK / FAR_CELL + 1, keys: list('far') },
});
fs.writeFileSync(path.join(opt.out, 'index.json'), JSON.stringify(index));
const total = (dir) => list(dir).reduce((sum, k) => sum + fs.statSync(path.join(opt.out, dir, `${k}.bin`)).size, 0);
console.log(`已輸出 ${opt.out}（近景 ${(total('chunks') / 1048576).toFixed(1)} MB、遠景 ${(total('far') / 1048576).toFixed(1)} MB）`);
function seqEnd(line) {
  return line.at(-1).map((v) => v.toFixed(0)).join(', ');
}

/**
 * 坡度超過上限的相鄰兩點往中間拉近，保留兩點平均高度，反覆到全線都在上限內。
 * 結果是一條坡度受限、整體仍貼著原地形的縱斷面；切方與填方交給遊戲裡的道路整地。
 */
function limitGrade(h, step, max) {
  const out = Float64Array.from(h);
  const d = max * step;
  for (let pass = 0; pass < 4000; pass++) {
    let worst = 0;
    for (const dir of [1, -1])
      for (let i = dir > 0 ? 0 : out.length - 2; dir > 0 ? i < out.length - 1 : i >= 0; i += dir) {
        const diff = out[i + 1] - out[i];
        const over = Math.abs(diff) - d;
        if (over <= 0) continue;
        worst = Math.max(worst, over);
        const fix = (Math.sign(diff) * over) / 2;
        out[i] += fix;
        out[i + 1] -= fix;
      }
    if (worst < 1e-4) break;
  }
  return [...gaussian([...out], step, 24)];
}
