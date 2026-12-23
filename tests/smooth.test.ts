import { describe, expect, it } from 'vitest';
import type { CityRoads, RawEdge } from '../src/city/CityData';
import { fillet, smoothStreets } from '../src/city/smooth';

const roads = (nodes: number, edges: RawEdge[]): CityRoads => ({ classes: [], half: [], names: [''], nodes, signals: [], edges });
/** 相鄰兩段之間最大的轉角 */
const sharpest = (q: number[]) => {
  let top = 0;
  for (let i = 3; i < q.length - 3; i += 3) {
    const [ux, uz, vx, vz] = [q[i] - q[i - 3], q[i + 1] - q[i - 2], q[i + 3] - q[i], q[i + 4] - q[i + 1]];
    top = Math.max(top, Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz)));
  }
  return top;
};

describe('街道的轉折換成圓弧', () => {
  it('兩端在原本的路上，偏離轉折點不超過 1.3 m', () => {
    const arc = fillet([0, 0, 0], [50, 0, 100], [50, 50, 200], [25, 25])!;
    expect(arc[0][1]).toBeCloseTo(0);
    expect(arc.at(-1)![0]).toBeCloseTo(50);
    expect(Math.min(...arc.map((p) => Math.hypot(p[0] - 50, p[1])))).toBeLessThan(1.31);
    for (const p of arc) expect(p[0] <= 50.001 && p[1] >= -0.001).toBe(true);
    expect(fillet([0, 0, 0], [50, 0, 0], [100, 0.5, 0], [25, 25])).toBeNull();
  });

  it('頭尾的路口不動，中間沒有尖角', () => {
    const r = roads(2, [[0, 1, 5, 0, 0, [0, 0, 0, 500, 0, 0, 500, 500, 0]]]);
    expect(smoothStreets(r)).toBe(1);
    const q = r.edges[0][5];
    expect(q.slice(0, 2)).toEqual([0, 0]);
    expect(q.slice(-3, -1)).toEqual([500, 500]);
    expect(sharpest(q)).toBeLessThan(0.6);
  });

  it('兩條路相接的點也變圓，而且還是同一點', () => {
    const r = roads(3, [[0, 1, 5, 0, 0, [0, 0, 0, 500, 0, 0]], [2, 1, 5, 0, 0, [500, 500, 0, 500, 0, 0]]]);
    smoothStreets(r);
    const [a, b] = r.edges.map((e) => e[5]);
    expect(a.slice(-3)).toEqual(b.slice(-3));
    expect(a.slice(-3, -1)).not.toEqual([500, 0]);
  });

  it('三岔路口、橋、國道不動', () => {
    const edges = (): RawEdge[] => [[0, 1, 5, 2, 0, [0, 0, 0, 500, 0, 0, 500, 500, 0]], [1, 2, 0, 0, 0, [500, 500, 0, 900, 500, 0, 900, 900, 0]], [1, 3, 5, 0, 0, [500, 500, 0, 0, 500, 0]]];
    const r = roads(4, edges());
    expect(smoothStreets(r)).toBe(0);
    expect(r.edges).toEqual(edges());
  });
});
