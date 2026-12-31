/**
 * 下載一塊還沒有地圖的地方：用 Overpass 抓半徑 2 km 的道路與建築，再用城市的建置工具產生可以開的地圖。
 * 用法：node tools/fetch-region.mjs <緯度> <經度>。遊戲裡「下載此區域」由 vite.config.ts 執行這支程式。
 * 全部存在 data/regions/<代號>/（不提交，也不會打包到正式版）。需要 python3 與 pip install pyarrow shapely pyproj numpy pillow
 *
 * 進度印在「▸」開頭的行，遊戲畫面會顯示最後一行。
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { overpass, toTm2 } from './geo.mjs';

process.chdir(path.join(import.meta.dirname, '..'));
const [lat, lng] = process.argv.slice(2).map(Number);
const step = (s) => console.log(`▸ ${s}`);
const fail = (s) => {
  step(s);
  process.exit(1);
};
if (!(lat > 21.8 && lat < 25.4 && lng > 119.9 && lng < 122.1)) fail('只能下載台灣本島的範圍');

const python = ['python3', 'python'].find((p) => spawnSync(p, ['-c', 'import pyarrow, shapely, pyproj, numpy, PIL']).status === 0);
if (!python) fail('需要 Python 與套件，請先執行：pip install pyarrow shapely pyproj numpy pillow');

const RADIUS = 2000;
const [e, n] = toTm2(lat, lng).map((v) => Math.round(v / 100) * 100);
const id = `region-${e}-${n}`;
const dir = `data/regions/${id}/`;
fs.mkdirSync(dir, { recursive: true });
fs.rmSync(`${dir}ready`, { force: true });
const setup = { name: '下載的區域', origin: [e, n], bounds: [-RADIUS, -RADIUS, RADIUS, RADIUS], start: [lat, lng], places: [], landmarks: [], drives: [], shift: [] };
const save = () => fs.writeFileSync(`${dir}setup.json`, JSON.stringify(setup, null, 1));
save();

const run = (cmd, args) =>
  new Promise((done, stop) => {
    const p = spawn(cmd, args, { env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    let out = '';
    const add = (b) => {
      out += b;
      process.stdout.write(b);
    };
    p.stdout.on('data', add);
    p.stderr.on('data', add);
    p.on('error', stop);
    p.on('close', (code) => (code ? stop(new Error(out.trim().split('\n').at(-1) ?? `${cmd} 失敗`)) : done(out)));
  });

try {
  step('下載道路與建築（OpenStreetMap）…');
  const [a, b] = [(RADIUS + 120) / 110700, (RADIUS + 120) / 101500];
  const box = `(${lat - a},${lng - b},${lat + a},${lng + b})`;
  const kinds = ['way[highway]', 'way[railway~"^(rail|narrow_gauge)$"]', 'wr[building]', 'wr[landuse]', 'wr[natural]', 'wr[leisure]', 'way[waterway]', 'way[amenity~"^(school|university|college|hospital|grave_yard)$"]', 'node[highway=traffic_signals]', 'node[shop=convenience]', 'node[amenity~"^(restaurant|cafe|fast_food)$"]', 'node[place]'];
  await overpass(`[out:json][timeout:180];(${kinds.map((k) => `${k}${box};`).join('')});out body geom;`, `${dir}osm.json`);
  step('整理道路與建築…');
  await run(python, ['tools/region.py', dir.slice(0, -1)]);
  Object.assign(setup, JSON.parse(fs.readFileSync(`${dir}setup.json`, 'utf8')));
  step('讀取地形…');
  const log = await run('node', ['tools/crop-dtm.mjs', id]);
  setup.flat = Number(/DTM 涵蓋 (\d+)%/.exec(log)?.[1] ?? 0) < 60;
  save();
  if (setup.flat) step('缺少這一區的 DTM（內政部 20 公尺網格數值地形），先用平地代替，地形非真實');
  step(`產生地圖${setup.flat ? '（缺少 DTM，地形非真實）' : ''}…`);
  await run(python, ['tools/build-city.py', id]);
  step('整理路面高度…');
  await run('node', ['tools/bake-city.mjs', id]);
  step('鋪人行道…');
  await run('node', ['tools/build-walks.mjs', id]);
  fs.writeFileSync(`${dir}ready`, '');
  step(setup.flat ? `${setup.name} 完成。缺少這一區的 DTM，先用平地代替（地形非真實）；把 DTM 放進 data/dtm/ 再下載一次就會換成真的地形` : `${setup.name} 完成`);
  process.exit(0);
} catch (err) {
  fail(`下載失敗：${err.message}`);
}
