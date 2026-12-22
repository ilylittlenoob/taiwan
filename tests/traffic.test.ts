import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { motorway, RoadPath } from '../src/levels/RoadPath';
import type { LevelDefinition } from '../src/levels/types';
import { density, idm, KINDS, Traffic } from '../src/traffic/Traffic';

beforeAll(async () => {
  await RAPIER.init();
});

/** 10 km 直線、緩彎的國道 */
function setup() {
  const pts: [number, number, number][] = [];
  for (let i = 0; i <= 2000; i++) pts.push([Math.sin(i / 300) * 80, 0, i * 5]);
  const road = new RoadPath(pts, false, motorway(3));
  const def = { motorway: { leg: { route: 'n3n' }, exits: [{ s: 5200 }] } } as unknown as LevelDefinition;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  return { road, traffic: new Traffic(road, def, world), world };
}

describe('車流', () => {
  it('IDM：前方空曠時加速到期望速度，前車很近時煞車', () => {
    expect(idm(20, 30, 1000, 0, 1.5)).toBeGreaterThan(0.5);
    expect(idm(30, 30, 10, 5, 1.5)).toBeLessThan(-3);
  });
  it('尖峰車比半夜多', () => {
    expect(density(8)).toBeGreaterThan(density(3) * 3);
  });
  it('開 5 分鐘：不重疊、大型車不走內側、有換道、速度合理', () => {
    const { traffic, world } = setup();
    const player = { s: 5000, offset: 9, v: 27 };
    let changes = 0;
    const lane = new Map<number, number>();
    let heavyInner = 0;
    for (let t = 0; t < 300 * 30; t++) {
      traffic.step(1 / 30, 8, player);
      world.step();
      for (const v of traffic.vehicles) {
        if (lane.has(v.id) && lane.get(v.id) !== v.lane) changes++;
        lane.set(v.id, v.lane);
        if (KINDS[v.kind].heavy && v.pos < 0.5) heavyInner++;
      }
      // 每秒檢查一次重疊
      if (t % 30 === 0) {
        for (const dir of [1, -1]) {
          const list = traffic.vehicles.filter((v) => v.dir === dir && v.target === v.pos);
          for (const a of list)
            for (const b of list) {
              if (a === b || a.lane !== b.lane) continue;
              const gap = Math.abs(a.s - b.s) - (KINDS[a.kind].length + KINDS[b.kind].length) / 2;
              expect(gap, `${a.kind}#${a.id} 與 ${b.kind}#${b.id} 重疊`).toBeGreaterThan(-0.5);
            }
        }
      }
    }
    expect(traffic.vehicles.length).toBeGreaterThan(40);
    expect(changes).toBeGreaterThan(10);
    expect(heavyInner).toBe(0);
    const speeds = traffic.vehicles.filter((v) => v.dir === 1).map((v) => v.v * 3.6);
    expect(Math.max(...speeds)).toBeLessThan(130);
    traffic.dispose();
  }, 60000);
});
