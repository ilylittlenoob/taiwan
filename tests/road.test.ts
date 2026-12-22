import { describe, expect, it } from 'vitest';
import { RoadPath } from '../src/levels/RoadPath';
import { TEST_TRACK } from '../src/levels/testTrack';

describe('測試彎道', () => {
  const road = new RoadPath(TEST_TRACK);
  const n = road.samples.length;

  it('彎道半徑不小於 16 m', () => {
    const minR = 1 / Math.max(...road.samples.map((p) => Math.abs(p.k)));
    console.log(`全長 ${road.length.toFixed(0)} m，最小半徑 ${minR.toFixed(1)} m`);
    expect(minR).toBeGreaterThan(16);
  });

  it('坡度不超過 12%', () => {
    for (let i = 0; i < n; i++) expect(Math.abs(road.at(i + 1).y - road.at(i).y) / 2).toBeLessThan(0.12);
  });

  it('不相鄰路段不會太近', () => {
    let min = Infinity;
    for (let i = 0; i < n; i++)
      for (let j = i + 40; j < Math.min(n, n - 40 + i); j++) {
        const a = road.at(i);
        const b = road.at(j);
        min = Math.min(min, Math.hypot(a.x - b.x, a.z - b.z));
      }
    expect(min).toBeGreaterThan(26);
  });

  it('nearest 的 offset 右側為正', () => {
    const [x, , z] = road.point(100, 3);
    expect(road.nearest(x, z).offset).toBeCloseTo(3, 1);
  });
});
