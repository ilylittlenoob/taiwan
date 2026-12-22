import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { clamp } from '../src/core/math';
import { neutralInput } from '../src/input/bindings';
import { buildRoadCollision } from '../src/levels/RoadCollision';
import { RoadPath } from '../src/levels/RoadPath';
import { carById } from '../src/vehicle/cars';
import { VehicleSim } from '../src/vehicle/VehicleSim';
import { DT } from './helpers';

/** 以側向加速度 ay 為目標，從 start 開到 end（取樣點），回傳秒數；碰護欄或逾時回傳 Infinity。 */
export async function sector(road: RoadPath, carId: string, start: number, end: number, ay: number, grip: number, setup?: (c: VehicleSim) => void) {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const barriers = buildRoadCollision(world, road);
  const car = new VehicleSim(world, carById(carId));
  car.gripScale = grip;
  setup?.(car);
  const events = new RAPIER.EventQueue(true);
  const [x, y, z] = road.point(start, 1.75);
  const p = road.at(start);
  car.place(x, y, z, Math.atan2(p.fx, p.fz));
  world.step();
  let hint = start;
  let hit = false;
  let t = 0;
  while (hint < end && t < 900 && !hit) {
    hint = road.nearest(car.position.x, car.position.z, hint).index;
    const look = Math.round((4 + car.speed * 0.28) / 2);
    const [ax, , az] = road.point(hint + look, 1.2);
    const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation);
    const dx = ax - car.position.x;
    const dz = az - car.position.z;
    const err = Math.atan2(dx * -f.z + dz * f.x, dx * f.x + dz * f.z);
    let target = 60;
    for (let j = 0; j < 60; j++) target = Math.min(target, Math.sqrt(ay / Math.max(Math.abs(road.at(hint + j).k), 1e-4) + 2 * ay * 0.8 * Math.max(0, j * 2 - 4)));
    const e = target - car.speed;
    car.step({ ...neutralInput(), steer: clamp(err * 3.5, -1, 1), throttle: clamp(e * 0.6, 0, 1), brake: clamp(-e * 0.4, 0, 1) }, DT);
    world.step(events);
    car.sync();
    events.drainContactForceEvents((v) => {
      if (barriers.has(v.collider1()) || barriers.has(v.collider2())) hit = true;
    });
    t += DT;
  }
  world.free();
  return hit || hint < end ? Infinity : t;
}
