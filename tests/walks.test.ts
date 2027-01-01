import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { City, type Edge } from '../src/city/CityData';
import { rng } from '../src/core/math';
import { board, locate, stroll } from '../src/city/stroll';
import { bendShape, folded, rim, widthOf } from '../src/city/walks';

const open = (id: string) => {
  const dir = `public/levels/${id}/`;
  const bin = fs.readFileSync(`${dir}heights.bin`);
  return new City(JSON.parse(fs.readFileSync(`${dir}city.json`, 'utf8')), JSON.parse(fs.readFileSync(`${dir}roads.json`, 'utf8')), new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2));
};

/** 踩進別條車道多深（公尺） */
const inside = (city: City, x: number, y: number, z: number, accept: (e: Edge) => boolean = () => true) => {
  const q = city.nearest(x, z, y, 14, accept, 1.5);
  return q ? q.half - q.distance : -9;
};

// 路網重做過（bake-city）之後要重跑 tools/build-walks.mjs
describe.each(['hsinchu', 'taipei', 'taoyuan', 'taichung', 'tainan', 'kaohsiung', 'neon'])('%s 的人行道', (id) => {
  const city = open(id);
  const runs = [...city.walks.values()].flat();

  it('夠多、夠寬，寬度沿線漸變，兩端接得起來', () => {
    expect(runs.length).toBeGreaterThan(5000);
    for (const r of runs) {
      for (let i = 0; i < r.at.length; i += 2) {
        expect(r.at[i + 1]).toBeGreaterThan(0.85);
        expect(r.at[i + 1]).toBeLessThan(3.05);
        if (i) expect(Math.abs(r.at[i + 1] - r.at[i - 1])).toBeLessThan(0.14 * (r.at[i] - r.at[i - 2]) + 0.05);
      }
      expect(r.e.bridge || r.e.tunnel || r.e.cls < 2 || r.e.cls > 5).toBe(false);
    }
    let gap = 0;
    for (const list of city.bends.values())
      for (const b of list) {
        if (b.kind < 2) expect(folded(bendShape(city, b))).toBe(false);
        if (b.kind !== 0) continue;
        const { inner, outer } = bendShape(city, b);
        for (const [side, q] of [[inner, 0], [outer, 1]] as const) {
          const s = b.b.end ? b.b.run.at.at(-2)! : b.b.run.at[0];
          const p = rim(city, b.b.run.e, b.b.run.k, s, q * widthOf(b.b.run, s));
          gap = Math.max(gap, Math.hypot(side.at(-1)![0] - p[0], side.at(-1)![2] - p[2]));
        }
      }
    expect(gap).toBeLessThan(0.02);
  });

  it('行人走三百步都在人行道上，只有過巷口時在路面', () => {
    const r = rng(42);
    let [steps, bends, off] = [0, 0, 0];
    for (let n = 0; n < 250; n++) {
      const run = runs[Math.floor(r() * runs.length)];
      const p = board(city, run.e, run.at[0], r);
      if (!p) continue;
      let last = locate(city, p);
      for (let k = 0; k < 300; k++) {
        stroll(city, p, 0.5, r);
        const q = locate(city, p);
        steps++;
        if (p.bend) bends++;
        // 一步不會跳走
        expect(Math.hypot(q.x - last.x, q.z - last.z), `${q.x.toFixed(0)},${q.z.toFixed(0)}`).toBeLessThan(1.6);
        expect(Math.abs(q.y - last.y)).toBeLessThan(0.45);
        if (p.bend?.kind !== 2 && !p.zebra && inside(city, q.x, q.y, q.z) > 0) off++;
        last = q;
      }
    }
    expect(steps).toBeGreaterThan(40000);
    expect(bends).toBeGreaterThan(300);
    expect(off / steps).toBeLessThan(0.002);
  });
});
