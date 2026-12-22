import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { CityTraffic } from '../src/city/CityTraffic';
import { loadCityForTest } from './cityData';

describe('市區車流', () => {
  beforeAll(() => RAPIER.init());
  it('新竹市區兩分鐘：動得起來、不瞬移、車子不重疊', async () => {
    const city = loadCityForTest();
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const t = new CityTraffic(city, world, null, 1);
    const player = { x: -6134, y: -100, z: -2569, v: 0 };
    let jump = 0;
    let overlap = 0;
    let worst = '';
    let trail: string[] = [];
    const hist = new Map<object, string[]>();
    const pt = (v: (typeof t.vehicles)[number]) => `s${v.s.toFixed(2)} ${v.pose.x.toFixed(2)},${v.pose.z.toFixed(2)} yaw${v.pose.yaw.toFixed(2)} r${v.rate.toFixed(2)} e${v.edge.id} c${v.edge.cls} h${v.edge.half}`;
    let samples = 0;
    let speed = 0;
    let counted = 0;
    const last = new Map<object, { x: number; z: number }>();
    for (let i = 0; i < 120 * 30; i++) {
      t.step(1 / 30, 8, i / 30, player);
      for (const v of t.vehicles) {
        const p = last.get(v);
        const d = p ? Math.hypot(v.pose.x - p.x, v.pose.z - p.z) : 0;
        if (d > jump) [jump, worst, trail] = [d, `v=${v.v} s=${v.s} L=${v.edge.length} last=${v.last?.edge.length} next=${v.next?.edge.length}`, [...(hist.get(v) ?? []), pt(v)]];
        hist.set(v, [...(hist.get(v) ?? []).slice(-4), pt(v)]);
        last.set(v, { x: v.pose.x, z: v.pose.z });
      }
      if (i % 30 || i < 600) continue;
      const cars = t.vehicles;
      for (const v of cars) {
        speed += v.v;
        counted++;
      }
      for (let a = 0; a < cars.length; a++)
        for (let b = a + 1; b < cars.length; b++) {
          samples++;
          const limit = cars[a].scooter && cars[b].scooter ? 0.5 : 1.3;
          if (Math.hypot(cars[a].pose.x - cars[b].pose.x, cars[a].pose.z - cars[b].pose.z) < limit && Math.abs(cars[a].pose.y - cars[b].pose.y) < 2) overlap++;
        }
    }
    const scooters = t.vehicles.filter((v) => v.scooter).length;
    console.log({ worst, trail, n: t.vehicles.length, scooters, jump, overlap, perSecond: overlap / 100, mean: speed / counted, samples });
    expect(t.vehicles.length).toBeGreaterThan(40);
    expect(scooters).toBeGreaterThan(12);
    expect(speed / counted).toBeGreaterThan(2.5);
    expect(jump).toBeLessThan(1.5);
    expect(overlap / 100).toBeLessThan(1);
    t.dispose();
    expect(world.bodies.len()).toBe(0);
  }, 60000);
});
