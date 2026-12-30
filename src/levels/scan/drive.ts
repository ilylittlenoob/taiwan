import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { clamp } from '../../core/math';
import { neutralInput, type DriveInput } from '../../input/bindings';
import { carById, DEFAULT_CAR } from '../../vehicle/cars';
import { VehicleSim } from '../../vehicle/VehicleSim';
import { buildGroundCollision, buildRoadCollision, END_MARGIN } from '../RoadCollision';
import type { Level } from '../Level';
import type { Issue } from './scan';

const DT = 1 / 120;
const MOUNTAIN_LANE = 1.75;

export interface DriveRun {
  /** 目標速度（km/h） */
  speed: number;
  /** 實際開完的距離（公尺）與模擬秒數 */
  distance: number;
  time: number;
  /** 最高車速（km/h） */
  top: number;
  resets: number;
  /** 四輪同時離地最久幾秒 */
  air?: number;
}

/**
 * 第二層：用遊戲真正的車輛物理，沿右側車道以固定速度從起點開到終點（不渲染、加速模擬）。
 * 記錄掉出世界、卡住、被彈起、撞到護欄。strict 為 true 時撞護欄算紅色（低速不該撞）。
 */
export async function driveTest(level: Level, speedKmh: number, strict: boolean, carId = DEFAULT_CAR): Promise<{ run: DriveRun; issues: Issue[] }> {
  await RAPIER.init();
  const { road } = level;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  let barriers: Set<number>;
  if (level.open) barriers = level.physics(world);
  else {
    barriers = buildRoadCollision(world, road);
    const ground = level.groundGeometries();
    buildGroundCollision(world, ground);
    for (const g of ground) g.dispose();
  }
  const LANE = level.open ? road.w.spawn : MOUNTAIN_LANE;
  const car = new VehicleSim(world, carById(carId));
  const events = new RAPIER.EventQueue(true);
  const n = road.samples.length;
  const start = END_MARGIN + 3;
  const end = road.closed ? n - 1 : n - 1 - END_MARGIN - 4;
  const issues: Issue[] = [];
  const tag = `${speedKmh} km/h`;
  const report = (type: Issue['type'], severity: Issue['severity'], value: number, unit: Issue['unit'], detail: string) => {
    const p = car.position;
    const s = road.at(hint).s;
    // 同一處只記一次
    if (issues.some((i) => i.type === type && Math.abs(i.s - s) < 20)) return;
    issues.push({ type, severity, s, length: 0, x: p.x, y: p.y, z: p.z, value, unit, detail: `${tag}：${detail}` });
  };

  let hint = start;
  const place = (i: number) => {
    const p = road.at(i);
    const [x, y, z] = road.point(i, LANE);
    car.place(x, y, z, Math.atan2(p.fx, p.fz));
    for (let k = 0; k < 60; k++) {
      car.step({ ...neutralInput(), handbrake: true }, DT);
      world.step(events);
      car.sync();
    }
    events.drainContactForceEvents(() => {});
    hint = i;
  };
  place(start);
  world.step();

  const target = speedKmh / 3.6;
  // 嚴格模式照彎道限速（橫向 5 m/s²），高速模式只稍微收油，用來檢查高速穿透
  const ay = strict ? 5 : 9;
  let t = 0;
  let travelled = 0;
  let slow = 0;
  let top = 0;
  let resets = 0;
  let lastVy = 0;
  let contact = 0;
  const limit = (road.length / Math.max(4, target * 0.5)) * 3 + 60;
  while (hint < end && t < limit) {
    const q = road.nearest(car.position.x, car.position.z, hint);
    const d = q.index - hint;
    if (d > 0 && d < 15) {
      travelled += d * (road.length / road.segments);
      hint = q.index;
    }
    const look = Math.round((4 + car.speed * 0.28) / 2);
    const [ax, , az] = road.point(q.index + look, LANE);
    const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation);
    const dx = ax - car.position.x;
    const dz = az - car.position.z;
    const err = Math.atan2(dx * -f.z + dz * f.x, dx * f.x + dz * f.z);
    let want = target;
    for (let j = 0; j < 30; j++) {
      const k = Math.abs(road.at(q.index + j).k);
      want = Math.min(want, Math.sqrt(ay / Math.max(k, 1e-4) + 8 * Math.max(0, j * 2 - 6)));
    }
    const e = want - car.speed;
    const input: Partial<DriveInput> = { steer: clamp(err * 3, -1, 1), throttle: clamp(e * 0.4, 0, 1), brake: clamp(-e * 0.3, 0, 1) };
    car.step({ ...neutralInput(), ...input }, DT);
    world.step(events);
    car.sync();
    t += DT;
    top = Math.max(top, car.speed * 3.6);
    events.drainContactForceEvents((ev) => {
      if (barriers.has(ev.collider1()) || barriers.has(ev.collider2())) contact = Math.max(contact, ev.totalForceMagnitude());
    });
    if (contact > 0) {
      report('hit', strict ? 'red' : 'yellow', contact / 1000, 'm', `撞到護欄（接觸力 ${(contact / 1000).toFixed(1)} kN）`);
      contact = 0;
    }

    const vy = car.velocity.y;
    const surface = road.point(q.index, q.offset)[1];
    // 掉出世界：比路面低很多，或離開路面太遠
    if (car.position.y < surface - 4 || Math.abs(q.offset) > 14) {
      report('fall', 'red', surface - car.position.y, 'm', `掉出路面（低於路面 ${(surface - car.position.y).toFixed(1)} m、橫向 ${q.offset.toFixed(1)} m）`);
      place(Math.min(end, hint + 8));
      resets++;
      lastVy = 0;
      continue;
    }
    // 被彈起：垂直速度突然變大
    if (vy > 3.5 || (vy - lastVy) / DT > 70) report('bounce', 'red', vy, 'm/s', `垂直速度 ${vy.toFixed(1)} m/s`);
    lastVy = vy;
    // 卡住超過 3 秒：重新放回前方繼續
    slow = car.speed < 1 ? slow + DT : 0;
    if (slow > 3) {
      report('stuck', 'red', 3, 's', '卡住超過 3 秒');
      place(Math.min(end, hint + 10));
      resets++;
      slow = 0;
    }
  }
  if (hint < end) report('stuck', 'red', t, 's', `時間到了還沒開到終點（停在 ${(road.at(hint).s / 1000).toFixed(2)} km）`);
  world.free();
  return { run: { speed: speedKmh, distance: travelled, time: t, top, resets }, issues };
}
