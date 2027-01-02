/**
 * 台14甲沿線景點的平面配置：停車場、觀景平台、階梯、公廁、告示牌的位置。
 * 用法：node tools/build-sites.mjs        輸出 src/levels/sites.json（已提交，資料沒變不用重跑）
 *
 * 輪廓與點位取自 OpenStreetMap（data/osm/sites.json，每一筆的 from 是 OSM 編號），
 * 地面高度由內政部 20 m DTM 以二次曲面擬合。OSM 沒有的項目 from 是「配置」，等照片或現地資料再調整。
 * 座標是 TWD97 TM2（公尺）相對於各景點的 at，x 向東、y 向北。
 */
import fs from 'node:fs';
import { openDtm } from './dtm.mjs';
import { toTm2 } from './geo.mjs';

const osm = new Map(JSON.parse(fs.readFileSync('data/osm/sites.json', 'utf8')).elements.map((e) => [e.id, e]));
const dtm = await openDtm('data/dtm', 4);
const round = (v, n = 2) => +v.toFixed(n);

const site = async (id, name, lat, lon, make) => {
  const at = toTm2(lat, lon).map((v) => round(v));
  await dtm.ensure({ x0: at[0] - 400, x1: at[0] + 400, y0: at[1] - 400, y1: at[1] + 400 });
  const rel = (p) => toTm2(p.lat, p.lon).map((v, k) => round(v - at[k]));
  const ring = (w) => osm.get(w).geometry.map(rel);
  /** 封閉的輪廓，最後一點和第一點相同時去掉 */
  const area = (w) => ring(w).slice(0, -1);
  const node = (n) => rel(osm.get(n));
  return { id, name, at, ...make({ ring, area, node, fit: (poly) => fit(at, poly) }) };
};

/** 輪廓內地面高度的二次曲面 h = a + bx + cy + dx² + exy + fy²（x、y 相對於輪廓中心，單位 10 m） */
function fit(at, poly) {
  const c = [0, 1].map((k) => round((Math.min(...poly.map((p) => p[k])) + Math.max(...poly.map((p) => p[k]))) / 2));
  const rows = [];
  for (let x = c[0] - 80; x <= c[0] + 80; x += 3)
    for (let y = c[1] - 80; y <= c[1] + 80; y += 3)
      if (inside(poly, x, y)) {
        const [u, v] = [(x - c[0]) / 10, (y - c[1]) / 10];
        rows.push([[1, u, v, u * u, u * v, v * v], dtm.sample(at[0] + x, at[1] + y)]);
      }
  // 正規方程式，加一點點阻尼避免小輪廓的二次項亂跑
  const n = 6;
  const m = Array.from({ length: n }, (_, i) => Array.from({ length: n + 1 }, (_, j) => (i === j && i > 0 ? (i > 2 ? 3 : 0.02) : 0)));
  const mean = rows.reduce((s, r) => s + r[1], 0) / rows.length;
  for (const [a, h] of rows) for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) m[i][j] += a[i] * a[j];
    m[i][n] += a[i] * (h - mean);
  }
  for (let i = 0; i < n; i++) {
    for (let k = i + 1; k < n; k++) {
      const f = m[k][i] / m[i][i];
      for (let j = i; j <= n; j++) m[k][j] -= f * m[i][j];
    }
  }
  const w = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) w[i] = (m[i][n] - w.reduce((s, v, j) => (j > i ? s + v * m[i][j] : s), 0)) / m[i][i];
  const off = rows.map(([a, h]) => Math.abs(a.reduce((s, v, i) => s + v * w[i], mean) - h));
  console.log(`  擬合：${rows.length} 點，平均海拔 ${mean.toFixed(1)}，與 DTM 差最多 ${Math.max(...off).toFixed(2)} m，坡度約 ${(Math.hypot(w[1], w[2]) * 10).toFixed(1)}%`);
  return { center: c, h: w.map((v, i) => round(v + (i ? 0 : mean), 4)) };
}

function inside(poly, x, y) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, b] = [poly[i], poly[j]];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

const road = JSON.parse(fs.readFileSync('public/levels/wuling-full/road.json', 'utf8'));
/**
 * 清境的原創民宿：蓋在 OSM 一棟真實建築的位置上（只借位置），正面朝最近的馬路。
 * box：模型座標裡房子的範圍 [x0, x1, z0, z1]（tools/blender/qingjing.py，+z 是正面）；floor：門口地面的海拔；
 * bays：門前停車格的橫向位置，drive：車道口的橫向位置（面對房子的正面時，+ 是模型的 +x）
 */
function lodge(at, id, name, osm, [e, n], box, floor, { drive = 0, bays = [], raised = false, side = 2.5, face = null } = {}) {
  let near = null;
  for (const p of road.points) {
    const [x, y] = [road.origin.x + p[0], road.origin.y - p[2]];
    const d = Math.hypot(x - e, y - n);
    if (!near || d < near.d) near = { d, x, y };
  }
  // face：照 OSM 輪廓的方向，不一定正對馬路
  const f = face ?? [(near.x - e) / near.d, (near.y - n) / near.d];
  const side1 = [-f[1], f[0]];
  /** 模型座標 (x, z) → 相對於景點的公尺。模型的原點在房子中央 */
  const put = (x, z) => [round(e - at[0] + side1[0] * x + f[0] * z), round(n - at[1] + side1[1] * x + f[1] * z)];
  const [x0, x1, z0, z1] = box;
  const edge = near.d - 5.8;
  const back = raised ? z1 : z0 - 1.2;
  const poly = [put(x0 - side, back), put(x1 + side, back), put(x1 + side, edge), put(x0 - side, edge)];
  return {
    pad: { id, kind: 'yard', raised: raised || undefined, from: osm, poly, ...flat(poly, floor), entries: [{ at: put(drive, near.d - 2), to: put(drive, near.d - 9), width: 6 }] },
    block: { id, kind: 'lodge', name, from: osm, poly: [put(x0, z0), put(x0, z1), put(x1, z1), put(x1, z0)], pad: id, height: 7, origin: put(0, 0) },
    bays: bays.map(([x, taken, z = edge - 3.6]) => ({ at: put(x, z), face: put(x, z - 5), pad: id, taken: !!taken })),
    rails: raised ? [{ id, from: '配置', pad: id, line: [put(x0 - side, edge - 0.5), put(x0 - side, back)] }, { id, from: '配置', pad: id, line: [put(x1 + side, back), put(x1 + side, edge - 0.5)] }] : [],
  };
}

const flat = (poly, h) => ({ center: [0, 1].map((k) => round(poly.reduce((s, p) => s + p[k], 0) / poly.length)), h: [h, 0, 0, 0, 0, 0] });

/** 里程 → 路上的位置、上山的方向與右手邊（TM2） */
function onRoad(km) {
  const k = road.kms.findIndex((v) => v[1] >= km);
  const [a, b] = [road.kms[k - 1], road.kms[k]];
  // 里程對照表的里程是平滑後的路線（含起伏與彎道），比折線長一點
  const flat = road.points.reduce((l, q, i) => (i ? l + Math.hypot(q[0] - road.points[i - 1][0], q[2] - road.points[i - 1][2]) : 0), 0);
  const s = ((a[0] + ((km - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) * flat) / road.kms.at(-1)[0];
  let run = 0;
  for (let i = 1; i < road.points.length; i++) {
    const [p, q] = [road.points[i - 1], road.points[i]];
    const l = Math.hypot(q[0] - p[0], q[2] - p[2]);
    if (run + l >= s) {
      const t = (s - run) / l;
      const f = [(q[0] - p[0]) / l, -(q[2] - p[2]) / l];
      return { at: [road.origin.x + p[0] + (q[0] - p[0]) * t, road.origin.y - p[2] - (q[2] - p[2]) * t], f, r: [f[1], -f[0]] };
    }
    run += l;
  }
  throw new Error(`沒有 ${km}K`);
}

/** 路邊朝著上山方向的牌子 */
function signAt(at, km, right) {
  const p = onRoad(km);
  const rel = (back) => [0, 1].map((k) => round(p.at[k] - at[k] + p.r[k] * right - p.f[k] * back));
  return { at: rel(0), face: rel(5) };
}

const sites = [
  await site('wuling', '武嶺', 24.137, 121.276, ({ ring, area, node, fit }) => {
    const parking = area(153345299);
    const platform = area(966135031);
    const toilet = area(237332541);
    const east = area(1104102903);
    const steps = ring(1351047887);
    // 公廁前的空地，接到路邊
    const yard = [[18.6, 11.2], [29.6, 13.4], [38.5, 2.6], [39.2, -9.2], [26.4, -10.6], [21.6, -4.5]];
    return {
      elevation: 3275,
      pads: [
        {
          id: 'parking', kind: 'parking', from: 'w153345299', poly: parking, ...fit(parking),
          entries: [{ at: [-41.9, 21.9], to: [-40.9, 37.5], width: 7 }, { at: [-60.4, 23.4], to: [-57.4, 39.2], width: 7 }],
          aisle: [[-40.9, 37.5], [-9.6, 33.5], [-15.6, 59.2], [-40.3, 48.2], [-59.5, 44.4], [-59.7, 39.9], [-57.4, 39.2], [-40.9, 37.5]],
        },
        // 平台高度依標示的 3275 m；DTM 在這裡是 3271～3274 m，所以南側與東側是擋土牆
        { id: 'platform', kind: 'platform', raised: true, from: 'w966135031', poly: platform, ...flat(platform, 3275) },
        { id: 'toilet', kind: 'yard', from: '配置', poly: yard, ...flat(yard, 3270.6), entries: [{ at: [22.5, 15.9], to: [25.5, 3], width: 4, foot: true }] },
        { id: 'east', kind: 'parking', from: 'w1104102903', poly: east, along: true, entries: [{ at: [261, -56], to: [258, -48], width: 14 }], aisle: [[262, -54], [258, -47]] },
      ],
      stairs: [{ id: 'up', from: 'w1351047887', line: steps, width: 2.2, pad: 'platform' }],
      // 欄杆：平台臨崖側、階梯兩側，靠路這一側高出路面 2 m 多，也要有
      rails: [{ id: 'platform', from: '配置', pad: 'platform', line: [platform[1], platform[2], platform[3], platform[4], platform[0], platform[1]], gap: { at: platform[1], width: 2.6 } }],
      blocks: [{ id: 'toilet', kind: 'toilet', name: '公廁', from: 'w237332541', poly: toilet, pad: 'toilet', height: 3.4 }],
      // 隘口兩端的管制紅綠燈：確切桿位沒有公開資料，先放在停車場與公廁前那一段的兩頭
      signals: [{ from: '配置', at: [-96, 42.4] }, { from: '配置', at: [64, 32] }],
      spots: [
        // 可替換的掛載點：樣式等照片確認，現在只放占位牌
        { id: 'sign-3275', kind: 'mount', from: 'n12499322090', at: node(12499322090), pad: 'platform', face: [-19.4, 30], name: '武嶺亭 標高3275公尺' },
        { id: 'camera', kind: 'camera', from: 'n12499322089', at: node(12499322089), pad: 'platform', face: [-35, 40], name: '即時影像攝影機' },
        { id: 'board-a', kind: 'board', from: 'n1660551529', at: node(1660551529), pad: 'platform', face: [-16, 14], name: '解說牌' },
        { id: 'board-b', kind: 'board', from: 'n12499322088', at: node(12499322088), pad: 'parking', face: [0, 10], name: '解說牌' },
        { id: 'map', kind: 'board', from: 'n4271028969', at: node(4271028969), pad: 'parking', face: [-50, 42], name: '地圖解說牌' },
        // 騎上來的單車騎士在這裡休息
        { id: 'bikes', kind: 'bikes', from: '配置', at: [33.4, 4.2], pad: 'toilet', face: [27, 9.9], name: '單車停放架' },
        { id: 'cabinet', kind: 'cabinet', from: 'n12499322087', at: node(12499322087), pad: 'toilet', face: [27, 20], name: '配電箱' },
      ],
    };
  }),
  await site('kunyang', '昆陽', 24.1222, 121.2726, ({ area, fit }) => {
    const parking = area(244295299);
    const toilet = area(237332549);
    // 木棧平台：停車場靠東側山谷的那一邊，OSM 沒有輪廓
    const deck = [[28.6, 2.4], [27.7, -20.6], [32.2, -20.8], [33.1, 2.2]];
    return {
      elevation: 3095,
      pads: [
        { id: 'parking', kind: 'parking', from: 'w244295299', poly: parking, ...fit(parking), entries: [{ at: [10.6, -23.4], to: [17, -12], width: 8 }], aisle: [[10.6, -23.4], [20, -13.6], [20.5, -2.8], [18.2, 8.5], [15.8, 14.6], [2.7, 9.1], [6.4, 4], [20.5, -2.8]] },
        { id: 'deck', kind: 'deck', raised: true, from: '配置', poly: deck, follow: 'parking', lift: 0.15 },
      ],
      rails: [{ id: 'deck', from: '配置', pad: 'deck', wood: true, line: [deck[1], deck[2], deck[3], deck[0]] }],
      blocks: [{ id: 'toilet', kind: 'toilet', name: '公廁', from: 'w237332549', poly: toilet, height: 3.2 }],
      spots: [
        ...[-16, -9, -2].map((y, i) => ({ id: `bench-${i}`, kind: 'bench', from: '配置', at: [29.6 + y * 0.039, y], pad: 'deck', face: [60, y], name: '長椅' })),
        { id: 'board', kind: 'board', from: '配置', at: [31.6, 1], pad: 'deck', face: [22, -6], name: '雲海展望' },
      ],
    };
  }),
  await site('ranch', '青青草原', 24.0588, 121.1636, ({ ring, area, fit }) => {
    const [north, loop] = [area(237322280), area(237322282)];
    return {
      elevation: 1920,
      pads: [
        { id: 'north', kind: 'parking', from: 'w237322280', poly: north, ...fit(north), entries: [{ at: ring(450763293)[0], to: ring(450763293)[1], width: 7 }], aisle: ring(450763295) },
        { id: 'loop', kind: 'parking', from: 'w237322282', poly: loop, ...fit(loop), entries: [{ at: ring(297183129)[5], to: ring(297183129)[4], width: 7 }], aisle: [...ring(297183129).slice(0, 5), ...ring(297183123)] },
      ],
      // 草地：不長樹、可以走上去。範圍與步道是 OSM 的輪廓；路面材質、欄杆等照片
      meadows: [{ id: 'green', name: '青青草原', from: 'w237322272', poly: area(237322272), sheep: 64 }],
      paths: [237322250, 237322251, 237322254, 237322261, 237322262, 237322263, 297183122, 450763294, 450762822, 610522556, 610522557, 610522558, 1193511491].map((w) => ({ from: `w${w}`, line: ring(w), width: w === 237322250 ? 2.2 : 1.8 })),
      spots: [],
    };
  }),
  await site('guanshan', '觀山牧區', 24.0528, 121.1625, ({ ring, area }) => ({
    elevation: 1850,
    pads: [],
    meadows: [{ id: 'view', name: '觀山牧區', from: 'w237322265', poly: area(237322265), sheep: 30 }],
    paths: [237322253, 450762749].map((w) => ({ from: `w${w}`, line: ring(w), width: w === 237322253 ? 2.2 : 1.8 })),
    spots: [],
  })),
  await site('qingjing', '清境', 24.06542, 121.16737, () => {
    const at = toTm2(24.06542, 121.16737).map((v) => round(v));
    const spot = (i) => { const b = road.buildings[i]; return [road.origin.x + b.center[0], road.origin.y - b.center[1]]; };
    const homes = [
      lodge(at, 'chalet', '杉隙木屋', '配置', spot(210), [-8, 8, -5.5, 5.5], 1967.2, { drive: 6, bays: [[-7.5, 1], [-5, 0], [-2.5, 1]] }),
      lodge(at, 'manor', '石楠之丘', '配置', spot(229), [-13, 12.4, -6.5, 6.5], 1979.9, { drive: 8, bays: [[-9, 1], [-6.5, 0], [-4, 1]] }),
      lodge(at, 'glass', '懸谷玻璃屋', '配置', spot(127), [-8, 8, -7.5, 4.5], 1984.2, { raised: true, drive: 2, side: 1.5 }),
      lodge(at, 'house', '阿霞的透天厝', '配置', spot(216), [-5.6, 5.6, -5.2, 5.2], 1992.5, { drive: 3 }),
      lodge(at, 'villa', '紅簷小築', '配置', spot(222), [-10, 10.4, -6, 7.6], 1995.6, { drive: 6, bays: [[-8, 1], [-5.5, 1], [-3, 0]] }),
    ];
    return { elevation: 1990, pads: homes.map((h) => h.pad), rails: homes.flatMap((h) => h.rails), blocks: homes.map((h) => h.block), bays: homes.flatMap((h) => h.bays), spots: [] };
  }),
  await site('cuifeng', '翠峰', 24.10558, 121.19742, ({ area }) => {
    const at = toTm2(24.10558, 121.19742).map((v) => round(v));
    const wall = area(428167130);
    const mid = [0, 1].map((k) => wall.reduce((s, p) => s + p[k], 0) / 4);
    const [b, c] = [wall[1], wall[2]];
    const l = Math.hypot(c[0] - b[0], c[1] - b[1]);
    // 派出所的短邊（山牆）朝馬路
    const home = lodge(at, 'police', '翠峰派出所', 'w428167130', [at[0] + mid[0], at[1] + mid[1]], [-5.6, 5.6, -8.85, 8.85], 2286.7, { face: [(c[1] - b[1]) / l, -(c[0] - b[0]) / l], drive: 1, side: 3.2, bays: [[-5.5, 1, 15], [5.2, 0, 15], [7.7, 1, 15]] });
    // 管制點前後幾公尺、路右側幾公尺（跟著路彎）
    const rel = (along, right) => {
      const p = onRoad(18 + along / 1000);
      return [0, 1].map((k) => round(p.at[k] - at[k] + p.r[k] * right));
    };
    // 管制點右邊的避車彎：公告牌、路燈、等檢查的車
    const bay = [rel(-46, 5.9), rel(-40, 10.4), rel(-33, 10.4), rel(-26, 10.4), rel(-19, 10.4), rel(-12, 10.4), rel(-6, 5.9), rel(-16, 5.9), rel(-26, 5.9), rel(-36, 5.9)];
    return {
      elevation: 2303,
      pads: [
        home.pad,
        { id: 'layby', kind: 'parking', from: '配置', poly: bay, along: true, entries: [{ at: rel(-26, 4.8), to: rel(-26, 8.3), width: 14 }] },
      ],
      blocks: [home.block],
      bays: [...home.bays, ...[[-37, 1], [-30, 0], [-16, 1]].map(([s, taken]) => ({ at: rel(s, 8.4), face: rel(s + 3, 8.4), pad: 'layby', taken: !!taken }))],
      spots: [{ id: 'gate', kind: 'gate', name: '雪季管制點的傘棚', from: '照片', at: rel(0, 0), face: rel(-10, 0) }],
    };
  }),
  await site('yuanfeng', '鳶峰', 24.11792, 121.23718, ({ area, fit }) => {
    const at = toTm2(24.11792, 121.23718).map((v) => round(v));
    const parking = area(237332579);
    const view = area(237332550);
    const ground = fit(parking);
    // 遊客中心的兩個軸：a 往露台（東南）、b 往東北。輪廓取自 Overture（OSM 沒有這棟）
    const ab = (a, b) => [round(0.808 * a + 0.589 * b), round(-0.589 * a + 0.808 * b)];
    const FLOOR = 2753.4;
    const terrace = [[-2.6, 56.5], [-2.6, 42.5], [7.3, 42.5], [7.3, 28], [8, 21.6], [25, 21.6], [25, 18.2], [29.8, 18.2], [31.6, 24], [32, 32], [31.4, 41], [29.4, 49], [26.4, 54.5], [20, 56.5]].map(([a, b]) => ab(a, b));
    // 停車場東側、拱架底下那條步道，一直到坡道上端
    const walk = [[7.6, 20.6], [26.6, -12.2], [30.4, -19.2], [36.4, -18.6], [37, -12.6], [31, -8.4], [16, 14.6], [11, 22.4]];
    const ramp = [ab(27.4, 18.7), [32.9, -4], [34.4, -12.2]];
    const solid = (id, name, a0, a1, b0, b1, height) => ({ id, kind: 'solid', hidden: true, name, from: 'overture', poly: [ab(a0, b0), ab(a0, b1), ab(a1, b1), ab(a1, b0)], pad: 'terrace', height });
    return {
      elevation: 2750,
      pads: [
        { id: 'parking', kind: 'parking', cut: true, tone: 'brick', from: 'w237332579', poly: parking, ...ground, entries: [{ at: [1, 27], to: [9, 11], width: 7 }, { at: [-47, -17], to: [-32, -18], width: 7 }], aisle: [[-32, -18], [-22, -16], [-7, -20], [15, -1], [9, 11], [3, 22]] },
        { id: 'view', kind: 'platform', raised: true, from: 'w237332550', poly: view, ...flat(view, 2757.3) },
        // 石階頂端的轉角：OSM 的階梯斜斜接到平台的西北角
        { id: 'landing', kind: 'platform', raised: true, from: 'OSM', poly: [[6.88, -24.96], [5.49, -27.62], [9.92, -29.94], [9.5, -26.35]], ...flat(view, 2757.3) },
        { id: 'walk', kind: 'deck', tone: 'plank', raised: true, from: '配置', poly: walk, follow: 'parking', lift: 0.12 },
        { id: 'wc', kind: 'yard', tone: 'brick', from: '配置', poly: [[1.2, -23.9], [-8.2, -22.8], [-8.2, -32], [1.2, -32]], follow: 'parking', lift: -0.02 },
        { id: 'terrace', kind: 'deck', tone: 'plank', raised: true, from: 'overture', poly: terrace, ...flat(terrace, FLOOR) },
      ],
      stairs: [
        { id: 'steps', from: 'OSM', line: [[0.4, -23.25], [6.45, -26.42]], width: 2.6, pad: 'landing', base: 'parking', wall: true },
        { id: 'ramp', from: '照片', line: ramp, width: 2.4, pad: 'walk', base: 'terrace', ramp: true },
      ],
      rails: [
        { id: 'view', from: '照片', pad: 'view', bare: true, line: [[8.9, -29.4], [17, -44], [18, -46], [27, -42], [32, -28], [27, -17], [26, -17], [23, -16], [7.85, -25.47]] },
        { id: 'left', from: '照片', pad: 'landing', bare: true, line: [[6.88, -24.96], [7.85, -25.47]] },
        { id: 'right', from: '照片', pad: 'landing', bare: true, line: [[5.49, -27.62], [8.9, -29.4]] },
        { id: 'terrace', from: '照片', pad: 'terrace', bars: true, line: terrace.slice(7).concat([terrace[0]]) },
        { id: 'corner', from: '照片', pad: 'terrace', bars: true, line: [terrace[5], terrace[6]] },
        { id: 'walk', from: '照片', pad: 'walk', bars: true, line: [walk[7], walk[6], walk[5]] },
        { id: 'deck', from: '照片', pad: 'walk', bars: true, line: [walk[2], walk[3], walk[4]] },
      ],
      blocks: [
        { id: 'center', kind: 'lodge', name: '鳶峰遊客中心（星空劇場）', from: 'overture', poly: [ab(9, 22.3), ab(24.7, 22.3), ab(24.7, 31.8), ab(9, 31.8)], pad: 'terrace', height: 4, origin: ab(10, 38) },
        solid('hall', '鳶峰遊客中心', 8.1, 18, 31.4, 44.8, 4.6),
        solid('north', '鳶峰遊客中心', -1.6, 16.4, 45, 54.2, 4),
        solid('tower', '鳶峰遊客中心', 16.6, 20.3, 43.4, 46, 4.7),
        solid('dome', '圓頂天文台', 21.5, 25.3, 47.3, 51.1, 3.2),
        { id: 'toilet', kind: 'toilet', name: '公廁', from: 'w1016812033', poly: area(1016812033), pad: 'wc', height: 3 },
      ],
      spots: [
        { id: 'arches', kind: 'model', name: '彩色拱架', from: '照片', at: [20.6, 2.6], face: [12.2, -2.9], pad: 'walk' },
        { id: 'sign', kind: 'model', name: '鳶峰 24.3K', from: '照片', ...signAt(at, 24.079, 6.6) },
        { id: 'board', kind: 'board', name: '合歡山暗空公園', from: '配置', at: [-26, -20.6], face: [-26, -10], pad: 'parking' },
      ],
    };
  }),
];

fs.writeFileSync('src/levels/sites.json', `${JSON.stringify({ source: ['© OpenStreetMap contributors（ODbL）', '內政部 20 公尺網格數值地形模型（政府資料開放授權條款第1版）'], sites }, null, 1).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]/g, '[$1, $2]')}\n`);
console.log(`已輸出 src/levels/sites.json（${sites.length} 個景點）`);
