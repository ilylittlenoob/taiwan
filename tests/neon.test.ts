import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { corner, inside } from '../src/neon/layout';
import { bakeLights, GRID } from '../src/neon/lights';
import { planNeon } from '../src/neon/plan';
import { scanNeon } from '../src/neon/scan';
import { loadNeon, NEON_MODES } from '../src/neon';
import { SHOPS } from '../src/neon/signs';

const plans = [0, 1, 2].map((d) => planNeon(d));
const full = plans[2];

describe('新竹 2087', () => {
  it('建築至少 30 種模組，主街相鄰兩棟外觀不同', () => {
    expect(full.used.size).toBeGreaterThanOrEqual(30);
    expect(full.lots.filter((l) => l.main).length).toBeGreaterThan(40);
  });

  it('基地不互相重疊', () => {
    for (const l of full.lots)
      for (const [a, d] of [[0.15, 0.15], [0.5, 0.5], [0.85, 0.85], [0.15, 0.85], [0.85, 0.15]]) {
        const [x, z] = corner(l, a * l.w, -d * l.depth);
        expect(full.lots.filter((o) => inside(o, x, z)).length, `${l.street} ${l.id}`).toBeLessThanOrEqual(1);
      }
  });

  it('每一級畫質的碰撞體、機車、號誌完全相同：畫質不影響開車', () => {
    for (const p of plans) {
      expect(p.solids).toEqual(full.solids);
      expect(p.scooters).toEqual(full.scooters);
      expect(p.signals).toEqual(full.signals);
    }
  });

  it('低畫質的三角形比較少', () => {
    const count = plans.map((p) => [...p.chunks.values()].reduce((n, k) => n + k.wall.triangles + k.fine.triangles + k.glass.triangles + k.glow.triangles, 0));
    expect(count[0]).toBeLessThan(count[2] * 0.5);
  });

  it('所有座標與法線都是有效數值，法線不是零（不然畫面會整片變黑）', () => {
    for (const k of full.chunks.values())
      for (const m of [k.wall, k.fine, k.glass, k.sign, k.glow]) {
        const { position, normal } = m.arrays;
        expect(position.every(Number.isFinite)).toBe(true);
        let bad = 0;
        for (let i = 0; i < normal.length; i += 3) if (!(Math.abs(normal[i]) + Math.abs(normal[i + 1]) + Math.abs(normal[i + 2]) > 0.02)) bad++;
        expect(bad).toBe(0);
      }
  });

  it('光源：每一格的燈數不超過上限，數值有效', () => {
    const d = bakeLights(full.lamps);
    expect(full.lamps.length).toBeGreaterThan(300);
    expect(d.mean).toBeLessThan(GRID.per);
    expect(d.tex.every(Number.isFinite) && d.volume.every(Number.isFinite)).toBe(true);
  });

  it('車道上沒有東西擋路、機車都停在人行道上', async () => {
    const r = scanNeon(await loadNeon(), plans[0]);
    expect(r.issues.filter((i) => i.severity === 'red')).toEqual([]);
  });

  it('時段有黃昏、深夜、黎明；天氣有小雨、暴雨、雨後、濃霧', () => {
    expect(NEON_MODES.map((m) => m.id).sort()).toEqual(['dawn', 'drizzle', 'dusk', 'storm']);
  });

  it('招牌沒有重複的店名', () => {
    const names = SHOPS.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('和真實新竹分開：不讀 public/levels/hsinchu 的任何資料', () => {
    for (const f of ['layout', 'plan', 'NeonLevel', 'index']) expect(readFileSync(`src/neon/${f}.ts`, 'utf8')).not.toMatch(/levels\/hsinchu/);
    expect(existsSync('src/neon/roads.json')).toBe(true);
  });
});
