import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { clamp } from '../src/core/math';
import { neutralInput, type DriveInput } from '../src/input/bindings';
import { buildRoadCollision, CAR_GROUP, groups, ROAD_GROUP } from '../src/levels/RoadCollision';
import { RoadPath } from '../src/levels/RoadPath';
import { TEST_LEVEL } from '../src/levels/testTrack';
import type { LevelDefinition } from '../src/levels/types';
import { carById, DEFAULT_CAR } from '../src/vehicle/cars';
import { VehicleSim } from '../src/vehicle/VehicleSim';

export const DT = 1 / 120;
const START = 8;

export async function rig(level: LevelDefinition = TEST_LEVEL, carId = DEFAULT_CAR) {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const road = new RoadPath(level.points, level.closed);
  const barriers = buildRoadCollision(world, road);
  const car = new VehicleSim(world, carById(carId));
  const events = new RAPIER.EventQueue(true);
  const [x, y, z] = road.point(START, 1.75);
  const p = road.at(START);
  car.place(x, y, z, Math.atan2(p.fx, p.fz));
  world.step(); // 建立射線查詢結構
  let hits = 0;
  const step = (input: Partial<DriveInput> = {}) => {
    car.step({ ...neutralInput(), ...input }, DT);
    world.step(events);
    car.sync();
    events.drainContactForceEvents((e) => {
      if (barriers.has(e.collider1()) || barriers.has(e.collider2())) hits++;
    });
  };
  const run = (seconds: number, input: Partial<DriveInput> = {}) => {
    for (let t = 0; t < seconds; t += DT) step(input);
  };
  return { road, car, step, run, hits: () => hits };
}

type Rig = Awaited<ReturnType<typeof rig>>;

/** 用純追蹤法沿右側車道開完指定的取樣點數。 */
export function autopilot({ car, road, step }: Rig, distance: number, timeout: number, ay = 5) {
  const n = road.samples.length;
  let hint = START;
  let travelled = 0;
  let maxOff = 0;
  let t = 0;
  while (travelled < distance && t < timeout) {
    const q = road.nearest(car.position.x, car.position.z, hint);
    let d = q.index - hint;
    if (d < -n / 2) d += n;
    if (d > n / 2) d -= n;
    travelled += d;
    hint = q.index;
    maxOff = Math.max(maxOff, Math.abs(q.offset - 1.75));

    const look = Math.round((4 + car.speed * 0.28) / 2);
    const [ax, , az] = road.point(q.index + look, 1.75);
    const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation);
    const dx = ax - car.position.x;
    const dz = az - car.position.z;
    const err = Math.atan2(dx * -f.z + dz * f.x, dx * f.x + dz * f.z);
    let target = 25;
    for (let j = 0; j < 30; j++) {
      const k = Math.abs(road.at(q.index + j).k);
      target = Math.min(target, Math.sqrt(ay / Math.max(k, 1e-4) + 8 * Math.max(0, j * 2 - 6)));
    }
    const e = target - car.speed;
    step({ steer: clamp(err * 3, -1, 1), throttle: clamp(e * 0.4, 0, 1), brake: clamp(-e * 0.3, 0, 1) });
    t += DT;
  }
  return { travelled, maxOff, time: t };
}

/** 空曠平地，量操控特性用，不會被護欄干擾。 */
export async function skidpad(carId = DEFAULT_CAR) {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(2000, 1, 2000).setTranslation(0, -1, 0).setCollisionGroups(groups(ROAD_GROUP, CAR_GROUP)),
  );
  const car = new VehicleSim(world, carById(carId));
  car.place(0, 0, 0, 0);
  world.step();
  const step = (input: Partial<DriveInput> = {}) => {
    car.step({ ...neutralInput(), ...input }, DT);
    world.step();
    car.sync();
  };
  const run = (seconds: number, input: Partial<DriveInput> = {}) => {
    for (let t = 0; t < seconds; t += DT) step(input);
  };
  return { car, step, run };
}
