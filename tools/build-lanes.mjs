// 車道層級的路網：把 OSM 的車道數、速限、轉向車道、轉向限制對到整理好的路網 → 寫進 public/levels/<城市>/roads.json 的 traffic
// 用法：node tools/build-lanes.mjs <城市> …（在 bake-city.mjs 之後；資料先用 tools/fetch-lanes.py 下載到 data/osm/lanes-<城市>.json）
// OSM 沒有標示的路段不寫，遊戲依道路等級與寬度推估（CityData.ts 的 LIMIT、lanesFor）
import { createServer } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

process.chdir(path.join(import.meta.dirname, '..'));
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
const { City, lanesFor, LIMIT } = await server.ssrLoadModule('/src/city/CityData.ts');
const KIND = { motorway: [0], trunk: [1, 2], primary: [2, 3], secondary: [3, 2], tertiary: [4, 3], unclassified: [5, 4], residential: [5, 6], living_street: [6, 5] };
const number = (v) => (Number.isFinite(Number.parseFloat(v)) ? Number.parseFloat(v) : 0);
const mask = (v) => v.split(';').reduce((m, t) => m | (t.includes('left') ? 1 : t.includes('right') ? 4 : 2), 0);

for (const id of process.argv.slice(2)) {
  const dir = `public/levels/${id}/`;
  const roads = JSON.parse(fs.readFileSync(dir + 'roads.json', 'utf8'));
  delete roads.traffic;
  const bin = fs.readFileSync(dir + 'heights.bin');
  const city = new City(JSON.parse(fs.readFileSync(dir + 'city.json', 'utf8')), roads, new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2));
  const src = JSON.parse(fs.readFileSync(`data/osm/lanes-${id}.json`, 'utf8'));

  // ── 沿著每條路取樣，投票決定是路網的哪一段 ──
  const votes = new Map();
  for (const w of src.ways) {
    const link = w.highway.endsWith('_link');
    const kinds = link ? [7] : [...KIND[w.highway], ...(w.highway === 'trunk' ? [3] : [])];
    const one = w.oneway === 'yes' || w.oneway === '-1' || w.highway.startsWith('motorway');
    const flip = w.oneway === '-1' ? -1 : 1;
    const up = (w.bridge && w.bridge !== 'no') || number(w.layer) > 0;
    for (let i = 1; i < w.p.length; i++) {
      const [a, b] = [w.p[i - 1], w.p[i]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.round(l / 12));
      const [dx, dz] = [((b[0] - a[0]) / l) * flip, ((b[1] - a[1]) / l) * flip];
      for (let q = 0; q < n && l > 0.5; q++) {
        const t = (q + 0.5) / n;
        const near = city.nearest(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, null, 7, (e) => e.oneway === one && kinds.includes(e.cls) && e.bridge === !!up && (!w.name || !e.name || e.name === w.name));
        if (!near) continue;
        const dot = near.dx * dx + near.dz * dz;
        if (Math.abs(dot) < 0.94 || (one && dot < 0)) continue;
        const v = votes.get(near.edge.id) ?? votes.set(near.edge.id, new Map()).get(near.edge.id);
        const key = dot > 0 ? w : (w.back ??= { ...w, back: undefined, reversed: true });
        v.set(key, (v.get(key) ?? 0) + l / n);
      }
    }
  }
  const out = { lanes: [], limit: [], turns: [], bans: [] };
  let odd = 0;
  for (const [edge, v] of [...votes].sort((a, b) => a[0] - b[0])) {
    const e = city.edges[edge];
    const [w, cover] = [...v].reduce((a, b) => (b[1] > a[1] ? b : a));
    if (cover < e.length * 0.4) continue;
    const limit = number(w.maxspeed);
    if (limit >= 15 && limit <= 110 && limit !== LIMIT[e.cls]) out.limit.push([edge, limit]);
    const [f, b] = w.reversed ? [w['lanes:backward'], w['lanes:forward']] : [w['lanes:forward'], w['lanes:backward']];
    const total = number(w.lanes);
    const lanes = e.oneway ? total : Math.max(number(f), number(b)) || Math.ceil(total / 2);
    if (lanes) {
      // 標示和量到的路寬兜不起來就不用
      const wide = (e.oneway ? e.half * 2 - 1 : e.half - 0.4) / lanes;
      if (wide < 2.5 || wide > 6) odd++;
      else if (lanes !== lanesFor(e.half, e.oneway)) out.lanes.push([edge, lanes]);
      if (!(wide < 2.5 || wide > 6)) e.lanes = lanes;
    }
    const turns = e.oneway ? [[1, w['turn:lanes']]] : [[1, w.reversed ? w['turn:lanes:backward'] : w['turn:lanes:forward']], [0, w.reversed ? w['turn:lanes:forward'] : w['turn:lanes:backward']]];
    for (const [way, t] of turns) if (t) {
      const list = t.split('|').map(mask);
      if (list.length === e.lanes) out.turns.push([edge, way, ...list]);
    }
  }
  // ── 轉向限制 ──
  const grid = new Map();
  const cell = (x, z) => `${Math.floor(x / 20)},${Math.floor(z / 20)}`;
  city.links.forEach((l, n) => l.length > 2 && (grid.get(cell(city.node[n * 3], city.node[n * 3 + 1])) ?? grid.set(cell(city.node[n * 3], city.node[n * 3 + 1]), []).get(cell(city.node[n * 3], city.node[n * 3 + 1]))).push(n));
  for (const [kind, [x, z], from, to] of src.bans) {
    let node = -1;
    let best = 14;
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const n of grid.get(cell(x + i * 20, z + j * 20)) ?? []) {
      const d = Math.hypot(city.node[n * 3] - x, city.node[n * 3 + 1] - z);
      if (d < best) [best, node] = [d, n];
    }
    if (node < 0) continue;
    const pick = (leg, into) => {
      const p = leg.at(-1);
      const [dx, dz] = [p[0] - x, p[1] - z];
      const l = Math.hypot(dx, dz) || 1;
      let [found, top] = [null, 0.9];
      for (const i of new Set(city.links[node])) {
        const e = city.edges[i];
        const near = city.at(e, e.a === node ? Math.min(e.length, l) : Math.max(0, e.length - l));
        const [qx, qz] = [near.x - city.node[node * 3], near.z - city.node[node * 3 + 1]];
        const dot = (qx * dx + qz * dz) / (Math.hypot(qx, qz) * l || 1);
        if (dot > top && (!e.oneway || (e.a === node) === into)) [found, top] = [e, dot];
      }
      return found;
    };
    const [f, t] = [pick(from, false), pick(to, true)];
    if (!f || !t || f === t) continue;
    if (kind.startsWith('no_') && !kind.includes('u_turn')) out.bans.push([node, f.id, t.id]);
    else if (kind.startsWith('only_')) for (const i of new Set(city.links[node])) if (i !== f.id && i !== t.id) out.bans.push([node, f.id, i]);
  }
  roads.traffic = out;
  fs.writeFileSync(dir + 'roads.json', JSON.stringify(roads));
  const t0 = performance.now();
  const check = new City(city.info, roads, new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2));
  const t1 = performance.now();
  const js = check.junctions;
  console.log(`${id} OSM 對上 ${votes.size} 段（車道 ${out.lanes.length}、速限 ${out.limit.length}、轉向車道 ${out.turns.length}、轉向限制 ${out.bans.length}，寬度不符 ${odd}）；號誌路口 ${js.length}，左轉箭頭 ${js.filter((j) => j.phases.some((p) => p.kind === 'left')).length}（${(performance.now() - t1).toFixed(0)} ms，讀路網 ${(t1 - t0).toFixed(0)} ms）`);
}
await server.close();
process.exit(0);
