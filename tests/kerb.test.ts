import fs from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import type { CityWorld } from '../src/levels/cities';
import { driveCity } from '../src/city/cityScan';
import { rim, widthOf } from '../src/city/walks';
import { LEVELS, loadLevel } from '../src/levels/registry';

let w: CityWorld;
const load = async (i: number, j: number) => {
  const f = `public/levels/hsinchu/t/${i}_${j}.json`;
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
};
beforeAll(async () => {
  globalThis.fetch = (async (input: string | URL) => {
    const f = `public/${String(input).replace(/^\.?\//, '')}`;
    return fs.existsSync(f) ? new Response(fs.readFileSync(f), { headers: { 'content-type': f.endsWith('.json') ? 'application/json' : 'application/octet-stream' } }) : new Response(null, { status: 404 });
  }) as typeof fetch;
  w = (await loadLevel(LEVELS.find((l) => l.id === 'hsinchu')!)).city!;
}, 60000);

it('車子斜著開上人行道再開下來：不會卡在緣石上、不會彈飛', async () => {
  const { city } = w;
  // 挑幾段又長又寬、兩旁沒有房子貼著的人行道
  const runs = [...city.walks.values()].flat().filter((r) => r.at.at(-2)! - r.at[0] > 140 && r.at.every((v, i) => i % 2 === 0 || v > 2.3)).slice(0, 40).filter((_, i) => i % 10 === 0);
  expect(runs.length).toBeGreaterThan(2);
  for (const speed of [25, 60])
    for (const run of runs) {
      const [from, to] = [run.at[0] + 6, run.at[0] + 130];
      const path = Array.from({ length: 42 }, (_, i): [number, number, number] => {
        const s = from + ((to - from) * i) / 41;
        // 中間三分之一右輪壓上人行道，前後都在車道上
        const t = Math.min(1, Math.max(0, Math.min((s - from - 35) / 14, (from + 90 - s) / 14)));
        const [x, y, z] = rim(city, run.e, run.k, s, -1.8 + t * 1.9);
        return [x, y, z];
      });
      if (run.k < 0) path.reverse();
      const { run: d, issues } = await driveCity(w, load, null, null, speed, '人行道', { path, side: 0, air: 0.35 });
      expect(issues.filter((i) => i.severity === 'red').map((i) => i.detail), `${run.e.name} ${widthOf(run, from).toFixed(1)} ${speed}`).toEqual([]);
      expect(d.top).toBeGreaterThan(speed * 0.7);
    }
}, 120000);
