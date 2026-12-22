import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadLeg } from '../src/levels/highway';
import { levelCore, type LevelCore } from '../src/levels/registry';
import { Land, riceSeason } from '../src/levels/scenery/data';
import { MARGIN, houseMesh, shapesAlong } from '../src/levels/scenery/houses';
import { placePlants, plantRules } from '../src/levels/Vegetation';
import type { LevelDefinition } from '../src/levels/types';

const cores: Record<string, { def: LevelDefinition; core: LevelCore }> = {};
beforeAll(async () => {
  globalThis.fetch = (async (input: string | URL) => {
    const file = path.join('public', String(input).replace(/^\.?\//, ''));
    if (!fs.existsSync(file)) return new Response(null, { status: 404 });
    return new Response(fs.readFileSync(file), { headers: { 'content-type': file.endsWith('.json') ? 'application/json' : 'application/octet-stream' } });
  }) as typeof fetch;
  // 台中、嘉義、高雄
  for (const [name, leg] of [['台中', 6], ['嘉義', 10], ['高雄', 14]] as const) {
    const def = await loadLeg('n1s', leg);
    cores[name] = { def, core: levelCore(def) };
  }
}, 120000);

const share = (name: string, kinds: Land[]) => {
  const { def, core } = cores[name];
  let hit = 0;
  let all = 0;
  for (let i = 0; i < core.road.segments; i += 100)
    for (let off = 60; off < 1500; off += 80)
      for (const side of [-1, 1]) {
        const [x, , z] = core.road.point(i, off * side);
        all++;
        if (kinds.includes(def.scenery!.at(x, z))) hit++;
      }
  return hit / all;
};

describe('國道兩旁的景觀', () => {
  it('嘉義是農田，高雄、台中是市區', () => {
    const farm = [Land.Paddy, Land.Cane, Land.Dry, Land.Banana, Land.Orchard, Land.Pond];
    expect(share('嘉義', farm)).toBeGreaterThan(0.3);
    expect(share('高雄', [Land.Town, Land.Industry, Land.Park])).toBeGreaterThan(0.45);
    expect(share('高雄', farm)).toBeLessThan(share('嘉義', farm) / 2);
    const tall = (name: string) => cores[name].def.scenery!.boxes.levels.filter((v) => v >= 14).length;
    expect(tall('高雄')).toBeGreaterThan(300);
    expect(tall('台中')).toBeGreaterThan(300);
    expect(tall('嘉義')).toBeLessThan(tall('台中') / 3);
  });

  it('建築不在路上，底部埋進地面', () => {
    for (const { def, core } of Object.values(cores)) {
      const { corridor, road, terrain } = core;
      const span = { from: 0, to: Math.floor(road.segments / 3) };
      const shapes = shapesAlong(def.scenery!, corridor!, span);
      expect(shapes.length).toBeGreaterThan(50);
      for (const s of shapes)
        for (const [x, z] of s.ring) {
          expect(terrain!.sample(x, z).distance).toBeGreaterThanOrEqual(road.w.edge + MARGIN);
          expect(corridor!.height(x, z)).toBeGreaterThan(s.base);
        }
      const b = def.scenery!.boxes;
      for (let k = 0; k < b.count; k += 7) {
        const reach = Math.hypot(b.w[k], b.d[k]) / 2;
        const near = terrain!.sample(b.x[k], b.z[k]).distance;
        // 200 m 外才用方塊；大型廠房的角也不會碰到路
        if (near - reach < road.w.edge) {
          const [c, s] = [Math.cos(b.angle[k]), Math.sin(b.angle[k])];
          for (const [u, v] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]])
            expect(terrain!.sample(b.x[k] + c * u * b.w[k] - s * v * b.d[k], b.z[k] + s * u * b.w[k] + c * v * b.d[k]).distance).toBeGreaterThan(road.w.edge);
        }
      }
    }
  }, 60000);

  it('分段建出來和整條一起建相同', () => {
    const { def, core } = cores['台中'];
    const n = 600;
    const count = (from: number, to: number) => houseMesh(def.scenery!, core.corridor!, { from, to })?.position.length ?? 0;
    expect(count(0, 200) + count(200, n)).toBe(count(0, n));
  });

  it('田裡種對的東西，水上和水田沒有樹', () => {
    const { def, core } = cores['嘉義'];
    const rules = plantRules(def, core.road, { grass: 1, props: 1, detailedTrees: false });
    const seen: Record<string, number> = {};
    for (const b of placePlants(rules, core.road, core.terrain!, 0, { from: 0, to: 3000 }))
      for (let k = 0; k < b.matrices.length; k += 16) {
        const land = def.scenery!.at(b.matrices[k + 12], b.matrices[k + 14]);
        expect([Land.Paddy, Land.Pond, Land.Water]).not.toContain(land);
        const { model } = rules[b.rule];
        if (model === 'cane') expect(land).toBe(Land.Cane);
        seen[model] = (seen[model] ?? 0) + 1;
      }
    expect(seen.cane).toBeGreaterThan(200);
    expect(seen.broadleaf).toBeGreaterThan(200);
  }, 60000);

  it('水田的季節：四月全綠、六月金黃、二月灌水、十二月大多休耕', () => {
    const at = (m: number) => riceSeason(new Date(2026, m - 1, 15));
    expect(at(4)[1]).toBeGreaterThan(0.95);
    expect(at(6)[2]).toBeGreaterThan(0.5);
    expect(at(2)[0]).toBeGreaterThan(0.4);
    expect(at(12).reduce((a, b) => a + b)).toBeLessThan(0.3);
    for (let d = 0; d < 365; d++) expect(riceSeason(new Date(2026, 0, 1 + d)).reduce((a, b) => a + b)).toBeLessThan(1.001);
  });
});
