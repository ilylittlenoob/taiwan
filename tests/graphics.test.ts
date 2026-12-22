import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { QUALITY } from '../src/core/quality';
import { GALACTIC_CENTER, GALACTIC_POLE, skyRotation } from '../src/env/stars';
import { planDecals } from '../src/levels/decals';
import { ROAD, RoadPath } from '../src/levels/RoadPath';
import { TEST_TRACK } from '../src/levels/testTrack';

describe('畫面細節', () => {
  it('昂貴的新效果只在超高開啟', () => {
    for (const id of ['high', 'medium', 'low'] as const) {
      const q = QUALITY[id];
      expect([q.ssgi, q.contactShadows, q.aerial, q.lens, q.terrainDetail, q.detailedTrees]).toEqual(Array(6).fill(false));
      expect([q.blades, q.cloudSeaSteps, q.aa === 'taa' ? 1 : 0]).toEqual([0, 0, 0]);
    }
    for (const id of ['medium', 'low'] as const) expect([QUALITY[id].road, QUALITY[id].carDetail]).toEqual([0, false]);
  });

  it('路面貼花每次相同，且不超出路面', () => {
    const road = new RoadPath(TEST_TRACK);
    const plan = planDecals(road);
    expect(plan).toEqual(planDecals(road));
    expect(new Set(plan.map((d) => d.kind)).size).toBeGreaterThanOrEqual(5);
    for (const d of plan) {
      expect(d.s >= 0 && d.s + d.length <= road.length).toBe(true);
      expect(Math.max(Math.abs(d.from), Math.abs(d.to)) + d.width / 2).toBeLessThanOrEqual(ROAD.edge);
    }
  });

  it('星空方位：北極星在正北、仰角約等於緯度，且銀心與銀極垂直', () => {
    for (const lst of [0, 7, 14.5]) {
      const pole = new Vector3(0, 0, 1).applyMatrix4(skyRotation(lst));
      expect(pole.y).toBeCloseTo(Math.sin((24.1 * Math.PI) / 180), 3);
      expect(pole.z).toBeLessThan(0); // z 為南
      expect(pole.x).toBeCloseTo(0, 5);
    }
    // 恆星時等於赤經時，該星在子午線上
    const a = (5 / 12) * Math.PI;
    expect(new Vector3(Math.cos(a), Math.sin(a), 0).applyMatrix4(skyRotation(5)).x).toBeCloseTo(0, 5);
    expect(GALACTIC_POLE.dot(GALACTIC_CENTER)).toBeCloseTo(0, 2);
  });
});
