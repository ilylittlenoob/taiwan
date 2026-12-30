import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { expressways } from '../src/city/bridges';
import type { CityWorld } from '../src/levels/cities';
import { driveCity } from '../src/city/cityScan';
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

describe('新竹的橋與快速道路', () => {
  it('台68 用 250 km/h 開到底，不會飛起來', async () => {
    const line = expressways(w.city).filter((l) => l.name.includes('南寮竹東')).sort((a, b) => b.points.length - a.points.length)[0];
    const { run, issues } = await driveCity(w, load, [0, 0], null, 250, line.name, { path: line.points, side: 0, car: 'kaiju-r35', grip: 14, air: 0.12 });
    // 終點接平面道路的地方坡度會轉折，彈一下不算；離地的單位是秒
    expect(issues.filter((i) => i.type !== 'bounce' || i.unit === 's').map((i) => i.detail)).toEqual([]);
    expect(run.top).toBeGreaterThan(230);
    expect(run.air).toBeLessThan(0.12);
  }, 180000);

  it('東大路匝道夾在武陵路高架橋兩側車道中間：主線不會被抬高、匝道不會被壓低，開上去不會卡住', async () => {
    const at = (x: number, z: number, y: number) => w.city.nearest(x, z, y, 4, (e) => e.bridge && e.cls === 1);
    const ramp = w.city.edges.filter((e) => e.name === '東大路入口匝道' && e.bridge);
    expect(ramp.length).toBe(2);
    // 同一個斷面上，匝道和右側主線在匯入前 60 m 都差不到 1 m
    let n = 0;
    for (const e of ramp) for (let s = 0; s < Math.min(60, e.length); s += 6) {
      const p = w.city.at(e, s);
      const q = at(p.x + p.dz * 5.5, p.z - p.dx * 5.5, p.y);
      if (!q) continue;
      n++;
      expect(Math.abs(q.y - p.y)).toBeLessThan(1);
    }
    expect(n).toBeGreaterThan(5);
    const [short, long] = [...ramp].sort((a, b) => a.length - b.length);
    const path: [number, number, number][] = [];
    for (const [e, back] of [[long, true], [short, false]] as const)
      for (let i = 0, m = Math.ceil(e.length / 6); i <= m; i++) {
        const p = w.city.at(e, ((back ? m - i : i) / m) * e.length);
        const o = path.at(-1);
        if (!o || Math.hypot(p.x - o[0], p.z - o[2]) > 4) path.push([p.x, p.y, p.z]);
      }
    for (const side of [-0.7, 0.7]) {
      const { run, issues } = await driveCity(w, load, [0, 0], null, 60, '匝道', { path, side });
      expect(issues.map((i) => i.detail)).toEqual([]);
      expect(run.resets).toBe(0);
    }
  }, 120000);
});
