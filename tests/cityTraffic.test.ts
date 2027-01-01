import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { CityTraffic } from '../src/city/CityTraffic';
import { loadCityForTest } from './cityData';

describe('市區車流', () => {
  beforeAll(() => RAPIER.init());
  it('新竹市區兩分鐘：動得起來、不瞬移、車子不重疊', async () => {
    const city = loadCityForTest();
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const t = new CityTraffic(city, world, 1);
    const player = { x: -6134, y: -100, z: -2569, v: 0 };
    let jump = 0;
    let overlap = 0;
    let speed = 0;
    let counted = 0;
    const last = new Map<object, { x: number; z: number }>();
    for (let i = 0; i < 120 * 30; i++) {
      t.step(1 / 30, 8, i / 30, player);
      for (const v of t.vehicles) {
        const p = last.get(v);
        if (p) jump = Math.max(jump, Math.hypot(v.pose.x - p.x, v.pose.z - p.z));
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
          const limit = cars[a].scooter && cars[b].scooter ? 0.5 : 1.3;
          if (Math.hypot(cars[a].pose.x - cars[b].pose.x, cars[a].pose.z - cars[b].pose.z) < limit && Math.abs(cars[a].pose.y - cars[b].pose.y) < 2) overlap++;
        }
    }
    const scooters = t.vehicles.filter((v) => v.scooter).length;
    expect(t.vehicles.length).toBeGreaterThan(40);
    expect(scooters).toBeGreaterThan(12);
    expect(speed / counted).toBeGreaterThan(2.5);
    // 遠處的車四步才動一次
    expect(jump).toBeLessThan(2.4);
    expect(overlap / 100).toBeLessThan(1);
    t.dispose();
    expect(world.bodies.len()).toBe(0);
  }, 60000);

  it('撞機車：騎士和機車分開飛走，離遠了就收掉，不留下剛體', () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const t = new CityTraffic(loadCityForTest(), world, 1);
    const player = { x: -6134, y: -100, z: -2569, v: 0 };
    for (let i = 0; i < 300; i++) t.step(1 / 30, 8, i / 30, player);
    const v = t.vehicles.find((q) => q.scooter)!;
    const bodies = world.bodies.len();
    v.crash.follow(v.pose, 1 / 30, [{ position: v.pose, velocity: { x: 0, y: 0, z: 0 } }]);
    v.crash.body.setLinvel({ x: 11, y: 0, z: 0 }, true);
    expect(t.hit(v.crash.handle)).toBeGreaterThan(2.5);
    expect(v.rider).not.toBeNull();
    expect(world.bodies.len()).toBe(bodies + 1);
    // 沒有地面：一路往下掉，之後要被收掉
    for (let i = 0; i < 300; i++) {
      t.step(1 / 30, 8, 10 + i / 30, player);
      world.step();
    }
    expect(t.vehicles.includes(v)).toBe(false);
    t.dispose();
    expect(world.bodies.len()).toBe(0);
  }, 60000);
});
