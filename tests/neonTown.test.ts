import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { City, type CityTileData } from '../src/city/CityData';
import { citySetup, CITY_IDS, isRegion, NEON } from '../src/city/landmarks';
import { owned } from '../src/city/tile';
import { bakeLights } from '../src/neon/lights';
import { buildNeonTile, futures, type Future } from '../src/neon/town/future';
import { areaAt, lightUp, planCell, SPAN } from '../src/neon/town/near';
import type { Packed } from '../src/neon/pack';

/** 近處一格的網格（不含行人走的線段） */
const pieces = (l: Future[]) => Object.entries(planCell(l, 1).meshes).filter(([k]) => k !== 'walks').map(([, m]) => m as Packed);

const base = 'public/levels/neon/';
const read = <T>(f: string): T => JSON.parse(readFileSync(base + f, 'utf8')) as T;
const h = readFileSync(`${base}heights.bin`);
const city = new City(read('city.json'), read('roads.json'), new Uint16Array(h.buffer, h.byteOffset, h.length / 2));
const { bounds, tile } = city.info;
const place = (name: string) => city.info.places.find((p) => p.name === name)!.at;
const tileAt = ([x, z]: readonly number[]) => ({ i: Math.floor((x - bounds[0]) / tile), j: Math.floor((z - bounds[1]) / tile) });
const load = (i: number, j: number) => read<CityTileData>(`t/${i}_${j}.json`);
/** 市中心、高鐵特區、竹北、香山各一格 */
const TILES = ['東門城', '竹北高鐵特區', '竹北市區', '香山'].map((n) => tileAt(place(n)));

describe('新竹 2087：整個新竹市與竹北市', () => {
  it('涵蓋東門城、車站、竹科、高鐵、竹北、南寮、香山，每個地方旁邊都有街道', () => {
    for (const p of city.info.places) expect(city.nearest(p.at[0], p.at[1], null, 250), p.name).not.toBeNull();
    expect(city.edges.length).toBeGreaterThan(30000);
  });

  it('自成一張地圖：不列入現代的城市與跨城市導航', () => {
    expect(CITY_IDS).not.toContain(NEON);
    expect(isRegion(NEON)).toBe(true);
    expect(citySetup(NEON).future).toBe(true);
  });

  it('市中心有超高大樓；高度與外觀每次相同', () => {
    const { i, j } = TILES[0];
    const [a, b] = [futures(city, i, j, load(i, j)), futures(city, i, j, load(i, j))];
    expect(a).toEqual(b);
    expect(Math.max(...a.map((f) => f.top - f.floor))).toBeGreaterThan(120);
    expect(a.filter((f) => f.fronts.length).length).toBeGreaterThan(100);
  });

  it('街區與近處的網格都是有效數值，法線不是零（不然畫面會整片變黑）', () => {
    for (const { i, j } of TILES) {
      const data = load(i, j);
      const { meshes } = buildNeonTile(city, i, j, data, owned(city, i, j), 'base');
      const cells = new Map<string, Future[]>();
      for (const f of futures(city, i, j, data)) (cells.get(f.cell) ?? cells.set(f.cell, []).get(f.cell)!).push(f);
      // 收起來的低樓層和近處的格子要一一對應，不然會有破洞
      for (const p of meshes.parts!) expect(cells.has(p.key)).toBe(true);
      const near = [...cells.values()].slice(0, 12).flatMap((l) => pieces(l));
      for (const [m, step] of [...[meshes.walls!, meshes.skins].map((v) => [v, 3] as const), ...[meshes.signs3d, meshes.boards, meshes.glows, ...near].map((v) => [v, 4] as const)]) {
        if (!m) continue;
        expect(m.position.every(Number.isFinite)).toBe(true);
        let bad = 0;
        for (let k = 0; k < m.normal.length; k += step) if (Math.abs(m.normal[k]) + Math.abs(m.normal[k + 1]) + Math.abs(m.normal[k + 2]) < 3) bad++;
        expect(bad).toBe(0);
      }
    }
  });

  it('招牌、騎樓、店面不會擋在車道上', () => {
    const hits: string[] = [];
    for (const { i, j } of TILES) {
      const data = load(i, j);
      const all = futures(city, i, j, data);
      const { meshes } = buildNeonTile(city, i, j, data, owned(city, i, j), 'base');
      const cells = new Map<string, Future[]>();
      for (const f of all) (cells.get(f.cell) ?? cells.set(f.cell, []).get(f.cell)!).push(f);
      for (const m of [meshes.signs3d, meshes.boards, ...[...cells.values()].slice(0, 24).flatMap((l) => pieces(l))]) {
        if (!m) continue;
        for (let k = 0; k < m.position.length; k += 3) {
          const [x, y, z] = m.position.subarray(k, k + 3);
          const q = city.nearest(x, z, y - 1.5, 10, (e) => !e.tunnel);
          if (q && q.distance < q.half - 0.3 && y - q.y > 0.15 && y - q.y < 4.3) hits.push(`${x.toFixed(1)},${z.toFixed(1)} 離地 ${(y - q.y).toFixed(1)}`);
        }
      }
    }
    expect(hits.slice(0, 5)).toEqual([]);
  });

  it('行人只走在騎樓與路邊，不會走到車道上', () => {
    let lines = 0;
    for (const { i, j } of TILES) {
      const walks = planCell(futures(city, i, j, load(i, j)), 0, city).meshes.walks ?? [];
      for (let k = 0; k < walks.length; k += 7, lines++)
        for (const t of [0, 0.25, 0.5, 0.75, 1]) {
          const [x, z] = [0, 2].map((c) => walks[k + c] + (walks[k + 3 + c] - walks[k + c]) * t);
          expect(city.ground(x, z).road, `${x.toFixed(1)},${z.toFixed(1)}`).toBeGreaterThan(-0.05);
        }
    }
    expect(lines).toBeGreaterThan(100);
  });

  it('光照範圍跟著車子移動：地面有坡度時一樣照得到，數值有效', () => {
    const [x, z] = place('東門城');
    const area = areaAt(city, x, z);
    expect([area.nx, area.nz]).toEqual([SPAN, SPAN]);
    const { i, j } = TILES[0];
    const cells = new Map<string, Future[]>();
    for (const f of futures(city, i, j, load(i, j))) (cells.get(f.cell) ?? cells.set(f.cell, []).get(f.cell)!).push(f);
    const lamps = [...cells.values()].flatMap((l) => planCell(l, 0).lamps);
    const d = lightUp(lamps, area);
    expect(d.tex.every(Number.isFinite) && d.volume.every(Number.isFinite)).toBe(true);
    expect(d.peak).toBeGreaterThan(3);
    // 整片抬高、傾斜，光照的結果不變
    const lamp = { a: [area.x + 40, area.y + area.gx * 40 + area.gz * 40 + 5, area.z + 40], b: [area.x + 42, area.y + area.gx * 42 + area.gz * 40 + 5, area.z + 40], n: [0, 0, 0], color: [1, 1, 1], range: 12, flicker: 0 } as Parameters<typeof bakeLights>[0][number];
    const flat = { ...area, x: 0, y: 0, z: 0, gx: 0, gz: 0 };
    const same = bakeLights([{ ...lamp, a: [40, 5, 40], b: [42, 5, 40] }], flat).volume;
    bakeLights([lamp], area).volume.forEach((v, k) => { if (Math.abs(v - same[k]) > 1e-4) throw new Error(`第 ${k} 格不同`); });
  });
});
