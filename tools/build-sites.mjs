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

const flat = (poly, h) => ({ center: [0, 1].map((k) => round(poly.reduce((s, p) => s + p[k], 0) / poly.length)), h: [h, 0, 0, 0, 0, 0] });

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
];

fs.writeFileSync('src/levels/sites.json', `${JSON.stringify({ source: ['© OpenStreetMap contributors（ODbL）', '內政部 20 公尺網格數值地形模型（政府資料開放授權條款第1版）'], sites }, null, 1).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]/g, '[$1, $2]')}\n`);
console.log(`已輸出 src/levels/sites.json（${sites.length} 個景點）`);
