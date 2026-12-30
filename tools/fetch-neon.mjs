// 「新竹 2087」的道路骨架：東門城周圍的真實 OSM 道路 → src/neon/roads.json
// 用法：node tools/fetch-neon.mjs [--refresh]（原始資料存在 data/osm/neon.json）
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const RAW = 'data/osm/neon.json';
const OUT = 'src/neon/roads.json';
/** 原點：東門圓環東側；1 度換算成公尺（TWD97 在這個緯度） */
const [LAT, LNG] = [24.80405, 120.97125];
const [KX, KZ] = [101050, 110760];
const BOX = '24.8000,120.9670,24.8075,120.9755';
/** 只留這個範圍內（公尺）的車行道路 */
const REACH = 330;
const CLASS = { primary: 3, secondary: 3, tertiary: 4, residential: 5, unclassified: 5, living_street: 6 };

if (!fs.existsSync(RAW) || process.argv.includes('--refresh')) {
  const query = `[out:json][timeout:50];(way["highway"](${BOX});way["historic"](${BOX});way["waterway"](${BOX}););out geom;`;
  for (const host of ['overpass-api.de', 'overpass.kumi.systems']) {
    try {
      const text = execFileSync('curl', ['-sf', '-m', '80', '--data-urlencode', `data=${query}`, `https://${host}/api/interpreter`], { maxBuffer: 1 << 28 }).toString();
      JSON.parse(text);
      fs.writeFileSync(RAW, text);
      break;
    } catch {
      console.log(`${host} 沒有回應，換下一個`);
    }
  }
}
const { elements } = JSON.parse(fs.readFileSync(RAW, 'utf8'));
const xz = (p) => [Math.round((p.lon - LNG) * KX * 10) / 10, Math.round(-(p.lat - LAT) * KZ * 10) / 10];
const key = (p) => p.join();
const ways = elements.filter((e) => CLASS[e.tags?.highway] && e.geometry).map((e) => ({ ...e, p: e.geometry.map(xz) }));
const used = new Map();
for (const w of ways) w.p.forEach((p, i) => used.set(key(p), (used.get(key(p)) ?? 0) + (i === 0 || i === w.p.length - 1 ? 2 : 1)));
const nodes = new Map();
const node = (p) => nodes.get(key(p)) ?? (nodes.set(key(p), nodes.size), nodes.size - 1);
const edges = [];
for (const w of ways) {
  let from = 0;
  for (let i = 1; i < w.p.length; i++) {
    if (i < w.p.length - 1 && used.get(key(w.p[i])) < 2) continue;
    const p = w.p.slice(from, i + 1);
    from = i;
    if (p.every(([x, z]) => Math.hypot(x + 40, z) > REACH)) continue;
    const back = w.tags.oneway === '-1';
    edges.push({ name: w.tags.name ?? '', cls: CLASS[w.tags.highway], oneway: w.tags.oneway === 'yes' || back || w.tags.junction === 'roundabout', p: back ? p.reverse() : p });
  }
}
for (const e of edges) [e.a, e.b] = [node(e.p[0]), node(e.p.at(-1))];
const shape = (test) => elements.filter((e) => test(e.tags ?? {}) && e.geometry).map((e) => e.geometry.map(xz));
const out = {
  source: '© OpenStreetMap contributors (ODbL)',
  origin: [LAT, LNG],
  nodes: nodes.size,
  edges,
  gate: shape((t) => t.historic === 'city_gate')[0],
  moat: shape((t) => t.name === '東門大排水').filter((p) => p.some(([x, z]) => Math.hypot(x + 70, z + 15) < 90)),
};
fs.writeFileSync(OUT, JSON.stringify(out).replaceAll('{"name"', '\n{"name"') + '\n');
console.log(`${OUT}：${edges.length} 段路、${nodes.size} 個節點`);
