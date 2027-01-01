import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { CityLevel } from '../city/CityLevel';
import { CityTraffic, type PlayerCar } from '../city/CityTraffic';
import { streetBodies, type TileLoader } from '../city/cityScan';
import { lightOf } from '../city/junctions';
import { laneAt, onLeg } from '../city/lanePath';
import { neutralInput } from '../input/bindings';
import { buildGroundCollision, buildRoadCollision } from '../levels/RoadCollision';
import type { Level } from '../levels/Level';
import type { RouteGoal } from '../levels/cities';
import type { LevelDefinition } from '../levels/types';
import { overlaps, type Box } from '../traffic/drive';
import { Traffic, type RoadPlayer } from '../traffic/Traffic';
import { carById, DEFAULT_CAR, groundOf } from '../vehicle/cars';
import { VehicleSim } from '../vehicle/VehicleSim';
import { Copilot, type Scene } from './Copilot';
import type { PilotStyle } from './pilot';

/** 不用畫面的自動駕駛模擬：真正的車輛物理、街道碰撞體、車流與號誌。給測試與 npm run sim-pilot */
export interface PilotRun {
  arrived: boolean;
  seconds: number;
  metres: number;
  /** 撞到護欄或牆、碰到別的車、闖紅燈、最高車速（km/h）、最大減速度 */
  walls: number;
  contact: number;
  red: number;
  top: number;
  brake: number;
  /** 離自己要走的路徑最遠幾公尺 */
  off: number;
  /** 最久停著多久（秒） */
  wait: number;
  notes: string[];
}
const DT = 1 / 120;

function eyes(car: VehicleSim): { box: PlayerCar; yaw: number } {
  const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation);
  const { halfWidth, front, rear } = car.car.shape;
  const yaw = Math.atan2(f.x, f.z);
  const { x, y, z } = car.position;
  return { yaw, box: { x, y: y - groundOf(car.car), z, v: Math.abs(car.speed), yaw, vx: car.velocity.x, vz: car.velocity.z, yawRate: car.yawRate, length: front - rear, width: halfWidth * 2, grip: car.gripScale } };
}
const blank = (): PilotRun => ({ arrived: false, seconds: 0, metres: 0, walls: 0, contact: 0, red: 0, top: 0, brake: 0, off: 0, wait: 0, notes: [] });

export async function pilotCity(def: LevelDefinition, load: TileLoader, o: { from: [number, number]; to: RouteGoal; name?: string; seconds: number; car?: string; hour?: number; scale?: number; style?: PilotStyle; each?: (t: number, car: VehicleSim, p: Copilot, traffic: CityTraffic) => void }): Promise<PilotRun> {
  await RAPIER.init();
  const level = new CityLevel(def);
  const { city } = level.world;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const { walls, around } = streetBodies(level.world, load, world);
  const traffic = new CityTraffic(city, world, o.scale ?? 1);
  const car = new VehicleSim(world, carById(o.car ?? DEFAULT_CAR));
  const near = city.nearest(o.from[0], o.from[1], null, 600, (e) => e.cls >= 2 && e.cls <= 5 && !e.bridge && !e.tunnel)!;
  const leg = { edge: near.edge, forward: true };
  const at = onLeg(city, leg, near.s, laneAt(city, leg, near.s, 0, false));
  await around(at.x, at.z);
  world.step();
  car.place(at.x, at.y, at.z, at.yaw);
  level.heading = at.yaw;
  level.guiding = o.to !== null;
  if (o.to) level.navigate({ name: o.name ?? '終點', to: o.to }, car.position);
  const out = blank();
  const pilot = new Copilot((t) => out.notes.push(t), () => {});
  const events = new RAPIER.EventQueue(true);
  const touched = new Set<number>();
  const red = new Set<unknown>();
  let index = 0;
  let wait = 0;
  let told = -9;
  let last = { x: at.x, z: at.z };
  const mine: Box = { x: 0, z: 0, yaw: 0, hl: 0, hw: 0 };
  for (let i = 0; i < o.seconds / DT; i++) {
    const t = i * DT;
    if (i % 30 === 0) await around(car.position.x, car.position.z);
    const { box, yaw } = eyes(car);
    level.heading = yaw;
    const scene: Scene = { car, world, level, traffic, box, road: {} as RoadPlayer, input: neutralInput(), hour: o.hour ?? 10, limit: 50, wish: null, style: o.style ?? 'normal', aeb: false };
    if (i === 120) pilot.toggle('auto', scene);
    const v0 = car.speed;
    car.step(i < 120 ? { ...neutralInput(), handbrake: true } : pilot.drive(scene, DT), DT);
    world.step(events);
    car.sync();
    traffic.step(DT, o.hour ?? 10, t, eyes(car).box, car);
    const q = level.locate(car.position.x, car.position.y, car.position.z, index);
    index = q.index;
    // 換路線的最短間隔平常由畫面更新倒數
    (level as unknown as { wait: number }).wait -= DT;
    events.drainContactForceEvents((e) => {
      const pair = [e.collider1(), e.collider2()];
      for (const h of pair) if (traffic.handles.has(h)) traffic.hit(h);
      if (e.totalForceMagnitude() > 2500 && pair.some((h) => walls.has(h)) && !(i % 6)) {
        out.walls++;
        if (out.notes.length < 60) out.notes.push(`撞牆 ${t.toFixed(1)} 秒 (${car.position.x.toFixed(0)},${car.position.z.toFixed(0)}) v=${car.speed.toFixed(1)} ${pilot.label}`);
      }
    });
    o.each?.(t, car, pilot, traffic);
    out.seconds = t;
    out.top = Math.max(out.top, car.speed * 3.6);
    if (i > 240) out.brake = Math.max(out.brake, (v0 - car.speed) / DT);
    out.metres += Math.hypot(car.position.x - last.x, car.position.z - last.z);
    last = { x: car.position.x, z: car.position.z };
    wait = car.speed < 0.3 ? wait + DT : 0;
    out.wait = Math.max(out.wait, wait);
    const g = traffic.pilot;
    if (g) {
      const s = Math.sin(g.pose.yaw);
      const c = Math.cos(g.pose.yaw);
      const off = Math.abs((car.position.z - g.pose.z) * s - (car.position.x - g.pose.x) * c);
      if (off > 0.9 && t - told > 5 && out.notes.length < 60 && ((told = t), true)) out.notes.push(`偏離 ${off.toFixed(2)} ${t.toFixed(1)} 秒 (${car.position.x.toFixed(0)},${car.position.z.toFixed(0)}) v=${car.speed.toFixed(1)} ${pilot.label}`);
      out.off = Math.max(out.off, off);
      const c0 = g.plan[0];
      // 車頭過停止線的那一刻是紅燈
      if (!g.curve && c0?.junction && c0.approach && !red.has(c0) && Math.abs(g.s + g.length / 2 - c0.line - 0.6) < 0.5 && g.v > 1 && lightOf(c0.junction, c0.approach, c0.kind, t, o.hour ?? 10) === 'red') {
        red.add(c0);
        out.red++;
        out.notes.push(`闖紅燈 ${t.toFixed(1)} 秒`);
      }
    }
    if (i % 6 === 0) {
      const b = eyes(car).box;
      Object.assign(mine, { x: b.x, z: b.z, yaw: b.yaw, hl: b.length! / 2, hw: b.width! / 2 });
      for (const v of traffic.vehicles) if (!touched.has(v.id) && Math.abs(v.pose.y - b.y) < 2.5 && overlaps(mine, { x: v.pose.x, z: v.pose.z, yaw: v.pose.yaw, hl: v.length / 2, hw: v.width / 2 }, -0.03)) {
        touched.add(v.id);
        out.contact++;
        out.notes.push(`碰到 #${v.id} ${v.kind} ${t.toFixed(1)} 秒 (${b.x.toFixed(0)},${b.z.toFixed(0)}) 我 ${car.speed.toFixed(1)} 它 ${v.v.toFixed(1)} ${v.why}｜${pilot.label}`);
      }
    }
    if (i > 240 && pilot.mode === 'off') {
      out.arrived = out.notes.at(-1)?.startsWith('已抵達') ?? false;
      break;
    }
  }
  traffic.dispose();
  world.free();
  return out;
}

/** 山路、國道：沿一條路開 */
export async function pilotRoad(level: Level, o: { s: number; seconds: number; limit: number; car?: string; hour?: number; style?: PilotStyle; traffic?: boolean; wish?: number; /** 反方向：往里程小的那頭開（山路） */ back?: boolean; each?: (t: number, car: VehicleSim, p: Copilot) => void }): Promise<PilotRun> {
  const dir = o.back ? -1 : 1;
  await RAPIER.init();
  const { road, def } = level;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const walls = buildRoadCollision(world, road);
  const ground = level.groundGeometries();
  buildGroundCollision(world, ground);
  for (const g of ground) g.dispose();
  const car = new VehicleSim(world, carById(o.car ?? DEFAULT_CAR));
  let index = Math.round((o.s / road.length) * road.segments);
  const p0 = road.at(index);
  const [x, y, z] = road.point(index, road.w.spawn * dir);
  world.step();
  car.place(x, y, z, Math.atan2(p0.fx * dir, p0.fz * dir));
  const traffic = o.traffic === false ? null : new Traffic(road, def, world, 1);
  const out = blank();
  const pilot = new Copilot((t) => out.notes.push(t), () => {});
  const events = new RAPIER.EventQueue(true);
  const touched = new Set<number>();
  let wait = 0;
  const where = (): RoadPlayer => {
    const q = road.nearest(car.position.x, car.position.z, index);
    index = q.index;
    const p = q.sample;
    const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation);
    const { halfWidth, front, rear } = car.car.shape;
    return { s: p.s, offset: q.offset, v: Math.abs(car.speed), along: car.velocity.x * p.fx + car.velocity.z * p.fz, drift: car.velocity.x * p.rx + car.velocity.z * p.rz, length: front - rear, width: halfWidth * 2, skew: Math.atan2(f.x * p.rx + f.z * p.rz, f.x * p.fx + f.z * p.fz), grip: 1 };
  };
  for (let i = 0; i < o.seconds / DT; i++) {
    const t = i * DT;
    const scene: Scene = { car, world, level, traffic, box: eyes(car).box, road: where(), input: neutralInput(), hour: o.hour ?? 10, limit: o.limit, wish: o.wish ?? null, style: o.style ?? 'normal', aeb: false };
    if (i === 60) pilot.toggle('auto', scene);
    const v0 = car.speed;
    car.step(i < 60 ? { ...neutralInput(), handbrake: true } : pilot.drive(scene, DT), DT);
    world.step(events);
    car.sync();
    traffic?.step(DT, o.hour ?? 10, where(), car);
    events.drainContactForceEvents((e) => {
      const pair = [e.collider1(), e.collider2()];
      for (const h of pair) if (traffic?.handles.has(h)) traffic.hit(h);
      if (e.totalForceMagnitude() > 2500 && pair.some((h) => walls.has(h)) && !(i % 6)) out.walls++;
    });
    o.each?.(t, car, pilot);
    out.seconds = t;
    out.top = Math.max(out.top, car.speed * 3.6);
    if (i > 120) out.brake = Math.max(out.brake, (v0 - car.speed) / DT);
    wait = car.speed < 0.3 ? wait + DT : 0;
    out.wait = Math.max(out.wait, wait);
    const r = where();
    out.metres = (r.s - o.s) * dir;
    const g = traffic?.pilot;
    if (g) out.off = Math.max(out.off, Math.abs(r.offset * dir - ((road.w.lanes ?? [1.75])[0] + g.pos * 3.75 + g.side)));
    if (traffic && i % 6 === 0) {
      const b = eyes(car).box;
      for (const v of traffic.vehicles) {
        const [l, w] = traffic.sizeOf(v);
        if (touched.has(v.id) || Math.abs(v.at.y - b.y) > 2.5 || !overlaps({ x: b.x, z: b.z, yaw: b.yaw!, hl: b.length! / 2, hw: b.width! / 2 }, { x: v.at.x, z: v.at.z, yaw: v.at.yaw, hl: l / 2, hw: w / 2 }, -0.03)) continue;
        touched.add(v.id);
        out.contact++;
        out.notes.push(`碰到 #${v.id} ${v.kind} 方向 ${v.dir} ${t.toFixed(1)} 秒 s=${r.s.toFixed(0)} 我 ${car.speed.toFixed(1)} 它 ${v.v.toFixed(1)} ${v.why}｜${pilot.label}`);
      }
    }
    if (i > 120 && pilot.mode === 'off') {
      out.arrived = out.notes.at(-1)?.startsWith('到終點') ?? false;
      break;
    }
  }
  traffic?.dispose();
  world.free();
  return out;
}
