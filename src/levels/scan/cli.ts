import fs from 'node:fs';
import path from 'node:path';
import { Level, LEVELS, loadLevel, type LevelEntry } from '../Level';
import { HIGHWAY_MODES, legCount, legId, loadLeg } from '../highway';
import { legCountOf, loadTripLeg, TRIP_MODES } from '../../world/trip';
import { citySetup } from '../../city/landmarks';
import type { CityTileData } from '../../city/CityData';
import { bridgeLines, expressways } from '../../city/bridges';
import { allTiles, driveCity, scanCity } from '../../city/cityScan';
import { NeonLevel } from '../../neon/NeonLevel';
import { scanNeon } from '../../neon/scan';
import type { LevelDefinition, LevelFixes } from '../types';
import { driveTest, type DriveRun } from './drive';
import { diffIssues, kmLabel, reportHtml, type ScanReport } from './report';
import { debug, ISSUE_NAMES, scanLevel, type Issue } from './scan';

/** npm run scan 的進入點（Node）。用法見 tools/scan.mjs。 */

/** 讓關卡載入程式在 Node 讀 public/ 底下的檔案 */
function localFetch(): void {
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input).replace(/^\.?\//, '');
    const file = path.join('public', url);
    if (!fs.existsSync(file)) return new Response(null, { status: 404 });
    const type = file.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    return new Response(fs.readFileSync(file), { headers: { 'content-type': type } });
  }) as typeof fetch;
}

/** 城市：part 是 'k/n'（分成 n 份平行跑，每份只掃一部分的格子與路線）；still 是靜態檢查，--drive-only 時不做 */
async function scanTown(def: LevelDefinition, drive: boolean, part: string | null, still: boolean, spots: string | null, bridges = false): Promise<ScanReport> {
  const w = def.city!;
  const [k, n] = part ? part.split('/').map(Number) : [1, 1];
  // --spots 'x,z;x,z'：只掃這些位置所在的格子，修路網時快速確認用
  const { bounds, tile } = w.city.info;
  const only = spots?.split(';').map((v) => v.split(',').map(Number));
  const all = allTiles(w.city).filter(({ i, j }) => !only || only.some(([x, z]) => Math.floor((x - bounds[0]) / tile) === i && Math.floor((z - bounds[1]) / tile) === j));
  const load = async (i: number, j: number) => {
    const f = path.join('public/levels', w.city.info.id, 't', `${i}_${j}.json`);
    return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as CityTileData) : null;
  };
  const result = await scanCity(w, load, !still ? [] : all.slice(Math.floor((all.length * (k - 1)) / n), Math.floor((all.length * k) / n)));
  const drives: DriveRun[] = [];
  if (drive) {
    const at = (name: string) => w.city.info.places.find((p) => p.name === name)!.at;
    const runs = citySetup(w.city.info.id).drives.map(([a, b, v]) => [`${a ?? '車庫'}→${b ?? '國道'}`, a === null ? null : at(a), b === null ? null : at(b), v] as const);
    for (const [name, a, b, v] of runs.filter((_, q) => q % n === k - 1)) {
      const { run, issues, gate } = await driveCity(w, load, a, b, v, name);
      drives.push(run);
      result.issues.push(...issues);
      console.log(`  自動駕駛 ${name} ${v} km/h：${(run.distance / 1000).toFixed(2)} km，模擬 ${run.time.toFixed(0)} 秒，問題 ${issues.length}${b ? '' : gate ? '，開到國道交流道' : '，沒有開到國道'}`);
    }
  }
  if (bridges) {
    // 每座橋、高架、匝道靠兩側各開一次 70 km/h，快速道路開 250 km/h。急彎蹭到牆不算；彈一下是黃色，卡住、飛起來是紅色
    const inside = (p: [number, number, number]) => p[0] > bounds[0] + 150 && p[0] < bounds[2] - 150 && p[2] > bounds[1] + 150 && p[2] < bounds[3] - 150;
    const jobs = [
      ...bridgeLines(w.city).filter((l) => ![...l.edges].every((e) => e.cls > 5 && e.cls < 7)).flatMap((l) => [-0.7, 0.7].map((side) => ({ l, side, v: 70, fast: false }))),
      ...expressways(w.city).map((l) => ({ l, side: 0, v: 250, fast: true })),
    ].filter(({ l }) => l.points.every(inside) && (!only || l.points.some((p) => only.some(([x, z]) => Math.hypot(p[0] - x, p[2] - z) < 60))));
    // 相鄰的橋排在一起，建好的街道可以共用
    jobs.sort((a, b) => Math.floor(a.l.points[0][0] / 1000) - Math.floor(b.l.points[0][0] / 1000) || a.l.points[0][2] - b.l.points[0][2]);
    const mine = jobs.slice(Math.floor((jobs.length * (k - 1)) / n), Math.floor((jobs.length * k) / n));
    const cache = new Map();
    for (const { l, side, v, fast } of mine) {
      const { run, issues } = await driveCity(w, load, [0, 0], null, v, l.name, { path: l.points, side, cache, ...(fast ? { car: 'kaiju-r35', air: 0.12, grip: 14 } : { air: 0.35, grip: 4 }) });
      drives.push(run);
      const real = issues.filter((i) => i.type !== 'hit').map((i) => (i.type === 'bounce' && i.unit !== 's' ? { ...i, severity: 'yellow' as const } : i));
      result.issues.push(...real);
      if (fast || real.length) console.log(`  ${l.name} ${v} km/h：${(run.distance / 1000).toFixed(2)} km，最高 ${run.top.toFixed(0)} km/h，離地最久 ${(run.air ?? 0).toFixed(2)} 秒${real.map((i) => `\n    ${i.severity === 'red' ? '紅' : '黃'} ${i.detail}`).join('')}`);
    }
    console.log(`  橋與快速道路試駕 ${mine.length} 趟`);
  }
  return { ...result, city: true, path: def.points.map(([x, y, z], i) => [x, z, y, i] as [number, number, number, number]), date: new Date().toLocaleString('zh-TW', { hour12: false }), drives, diff: null };
}

async function scanEntry(entry: LevelEntry, drive: boolean, part: string | null = null, still = true, spots: string | null = null, bridges = false): Promise<ScanReport> {
  const def = await loadLevel(entry);
  if (def.city) return scanTown(def, drive && !bridges, part, still && !bridges, spots, bridges);
  const level = def.neon ? new NeonLevel(def) : new Level(def);
  const result = def.neon ? scanNeon(def) : scanLevel(def, { road: level.road, terrain: level.terrain, edges: level.edges, corridor: level.corridor });
  const drives: DriveRun[] = [];
  if (drive) {
    for (const [speed, strict] of [[40, true], [80, false]] as const) {
      const t0 = performance.now();
      const { run, issues } = await driveTest(level, speed, strict);
      drives.push(run);
      result.issues.push(...issues);
      console.log(`  自動駕駛 ${speed} km/h：${(run.distance / 1000).toFixed(2)} km，模擬 ${run.time.toFixed(0)} 秒（實際 ${((performance.now() - t0) / 1000).toFixed(1)} 秒），問題 ${issues.length}`);
    }
    result.issues.sort((a, b) => a.s - b.s);
  }
  return { ...result, date: new Date().toLocaleString('zh-TW', { hour12: false }), drives, diff: null };
}

/** --fix：地形穿出路面的路段加深切削、浮空或埋入的設施移到地面上，寫進 public/levels/<id>/fixes.json */
function applyFixes(id: string, issues: Issue[]): number {
  const file = path.join('public', 'levels', id, 'fixes.json');
  const fixes: LevelFixes = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { cuts: [], props: {} };
  let n = 0;
  for (const i of issues) {
    if (i.severity !== 'red') continue;
    if (i.type === 'terrain') {
      fixes.cuts.push({ s: Math.round(i.s + i.length / 2), length: Math.round(i.length + 4) });
      n++;
    } else if ((i.type === 'float' || i.type === 'buried') && i.fix) {
      fixes.props[i.fix.key] = Math.round(((fixes.props[i.fix.key] ?? 0) + i.fix.dy) * 100) / 100;
      n++;
    }
  }
  if (n) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(fixes, null, 2) + '\n');
  }
  return n;
}

export async function main(argv: string[]): Promise<number> {
  const arg = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i < 0 ? null : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : '');
  };
  const want = arg('level') || 'all';
  localFetch();
  let entries = want === 'all' ? LEVELS : LEVELS.filter((l) => l.id === want);
  // 全島路網的山路：--level trip-lanyang（整條）或 trip-lanyang-3
  const trip = /^trip-(\w+?)(?:-(\d+))?$/.exec(want);
  if (trip) {
    const count = await legCountOf(trip[1]);
    const legs = trip[2] === undefined ? [...Array(count).keys()] : [Number(trip[2])];
    entries = legs.map((k) => ({ id: `trip-${trip[1]}-${k}`, name: `${trip[1]} 第 ${k + 1}／${count} 段`, description: '', modes: TRIP_MODES, load: () => loadTripLeg(trip[1], k) }));
  }
  // 國道的分段：--level highway-n1s（整條）或 highway-n1s-3（第 4 段）
  const leg = /^highway-(\w+?)(?:-(\d+))?$/.exec(want);
  if (!entries.length && leg) {
    const count = await legCount(leg[1]);
    const legs = leg[2] === undefined ? [...Array(count).keys()] : [Number(leg[2])];
    entries = legs.map((k) => ({ id: legId(leg[1], k), name: `國道 ${leg[1]} 第 ${k + 1}／${count} 段`, description: '', modes: HIGHWAY_MODES, load: () => loadLeg(leg[1], k) }));
  }
  if (!entries.length) {
    console.error(`找不到關卡「${want}」。可用：${LEVELS.map((l) => l.id).join('、')}、highway-n1s、highway-n3n、all`);
    return 2;
  }
  const drive = arg('no-drive') === null;
  const gameUrl = arg('url') || 'http://localhost:5173/';
  const dumpTypes = arg('dump')?.split(',');
  fs.mkdirSync('reports', { recursive: true });
  let red = 0;
  for (const e of entries) {
    console.log(`\n${e.name}`);
    const part = arg('part') || null;
    let report = await scanEntry(e, drive, part, arg('drive-only') === null, arg('spots'), arg('bridges') !== null);
    if (arg('fix') !== null && !report.city) {
      for (let round = 1; round <= 3; round++) {
        const n = applyFixes(report.level, report.issues);
        if (!n) break;
        console.log(`  --fix 第 ${round} 輪：修正 ${n} 項，重新掃描…`);
        report = await scanEntry(e, drive);
      }
    }
    const latest = path.join('reports', `scan-${e.id}${arg('bridges') !== null ? '-bridges' : arg('drive-only') === null ? '' : '-drive'}${part ? `-part${part.replace('/', 'of')}` : ''}-latest.json`);
    if (fs.existsSync(latest)) {
      const before = JSON.parse(fs.readFileSync(latest, 'utf8')) as ScanReport;
      report.diff = { ...diffIssues(report.issues, before.issues), previous: before.date };
    }
    const stamp = new Date().toISOString().slice(0, 10);
    const base = path.join('reports', `scan-${e.id}${arg('bridges') !== null ? '-bridges' : arg('drive-only') === null ? '' : '-drive'}${part ? `-part${part.replace('/', 'of')}` : ''}-${stamp}`);
    fs.writeFileSync(`${base}.html`, reportHtml(report, gameUrl));
    fs.writeFileSync(`${base}.json`, JSON.stringify(report, null, 1));
    fs.writeFileSync(latest, JSON.stringify(report, null, 1));

    const reds = report.issues.filter((i) => i.severity === 'red');
    red += reds.length;
    console.log(`  紅 ${reds.length}、黃 ${report.issues.length - reds.length}（${report.stats.samples.toLocaleString()} 個取樣點、${report.stats.triangles.toLocaleString()} 個三角形，靜態檢查 ${report.stats.ms} ms）`);
    if (report.diff) console.log(`  和上次比：新增 ${report.diff.added}、修好 ${report.diff.fixed}`);
    const by = new Map<string, number>();
    for (const i of report.issues) {
      const k = `${i.severity === 'red' ? '紅' : '黃'} ${ISSUE_NAMES[i.type]}`;
      by.set(k, (by.get(k) ?? 0) + 1);
    }
    for (const [k, v] of by) console.log(`    ${k}：${v}`);
    for (const i of (dumpTypes ? report.issues.filter((i) => dumpTypes.includes(i.type)) : reds).slice(0, dumpTypes ? 999 : 20))
      console.log(`    ${kmLabel(report, i.s).padEnd(12)} ${ISSUE_NAMES[i.type]}：${i.detail}`);
    const probe = arg('probe');
    if (probe && debug.index && debug.road) {
      const [x, z] = probe.split(',').map(Number);
      const q = debug.road.nearest(x, z);
      console.log('  probe', x, z, 'offset', q.offset.toFixed(2), JSON.stringify(debug.index.query(x, z).map((h) => [h.tag, +h.y.toFixed(2)])));
    }
    console.log(`  報告：${base}.html`);
  }
  return red ? 1 : 0;
}
