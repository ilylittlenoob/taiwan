import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { LEVELS, loadLevel } from '../src/levels/registry';
import { Level } from '../src/levels/Level';
import type { LevelDefinition } from '../src/levels/types';
import { pilotCity, pilotRoad } from '../src/nav/pilotSim';

const load = async (i: number, j: number) => {
  const f = `public/levels/hsinchu/t/${i}_${j}.json`;
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
};
let town: LevelDefinition;
beforeAll(async () => {
  globalThis.fetch = (async (input: string | URL) => {
    const f = `public/${String(input).replace(/^\.?\//, '')}`;
    return fs.existsSync(f) ? new Response(fs.readFileSync(f), { headers: { 'content-type': f.endsWith('.json') ? 'application/json' : 'application/octet-stream' } }) : new Response(null, { status: 404 });
  }) as typeof fetch;
  // 導航地圖的街道用不到
  Object.assign(globalThis, { Path2D: class { moveTo() {} lineTo() {} } });
  town = await loadLevel(LEVELS.find((l) => l.id === 'hsinchu')!);
}, 60000);

describe('自動駕駛', () => {
  // 都是公開地點：城隍廟、護城河旁、竹北、新竹車站前
  it.each([
    ['新竹市區', [-6134, -2569], [-7300, -3000]],
  ] as [string, [number, number], [number, number]][])('%s：照導航開到目的地，不闖紅燈、不撞', async (name, from, to) => {
    const r = await pilotCity(town, load, { from, to, name, seconds: 600 });
    if (process.env.OUT) fs.appendFileSync(process.env.OUT, JSON.stringify(r, null, 1) + '\n');
    expect(r.arrived).toBe(true);
    expect([r.walls, r.contact, r.red]).toEqual([0, 0, 0]);
  }, 300000);

  it('山路：跟車、過彎、會車', async () => {
    const level = new Level(await loadLevel(LEVELS.find((l) => l.id === 'wuling')!));
    const r = await pilotRoad(level, { s: 200, seconds: 240, limit: 50 });
    if (process.env.OUT) fs.appendFileSync(process.env.OUT, JSON.stringify(r, null, 1) + '\n');
    expect([r.walls, r.contact]).toEqual([0, 0]);
    expect(r.metres).toBeGreaterThan(1800);
    expect(r.off).toBeLessThan(0.9);
  }, 300000);

  it('山路往回開：靠右、會車，方向相反也一樣', async () => {
    const level = new Level(await loadLevel(LEVELS.find((l) => l.id === 'wuling')!));
    const r = await pilotRoad(level, { s: 4200, seconds: 240, limit: 50, back: true });
    expect([r.walls, r.contact]).toEqual([0, 0]);
    expect(r.metres).toBeGreaterThan(1800);
    expect(r.off).toBeLessThan(0.9);
  }, 300000);
});
