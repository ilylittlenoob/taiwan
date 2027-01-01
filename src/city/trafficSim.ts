import RAPIER from '@dimforge/rapier3d-compat';
import { overlaps, type Box } from '../traffic/drive';
import type { City } from './CityData';
import { CityTraffic, type CityVehicle, type PlayerCar } from './CityTraffic';
import { lightOf } from './junctions';
import { exits, halfAt, laneOffset, onLeg, type Leg } from './lanePath';

/** 不用畫面的市區車流模擬：給測試與 npm run sim-traffic 統計碰撞、闖紅燈、卡死、逆向 */
export interface SimOptions {
  seconds: number;
  at: [number, number];
  hour?: number;
  scale?: number;
  /** parked：停在路中不動；drive：沿著街道以一般速度開、會停紅燈；none：不在街上 */
  player: 'parked' | 'drive' | 'none';
  /** 每一步之後 */
  each?: (t: CityTraffic, time: number, player: PlayerCar) => void;
}
export interface SimResult {
  minutes: number;
  vehicles: number;
  /** 平均車速 km/h */
  speed: number;
  /** AI 互撞、AI 撞上玩家（玩家停著）、玩家開著時的接觸 */
  crashes: number;
  hitPlayer: number;
  contact: number;
  red: number;
  stuck: number;
  wrongWay: number;
  popped: number;
  passed: number;
  /** 出事的地方 */
  notes: string[];
}

const boxOf = (v: CityVehicle): Box => ({ x: v.pose.x, z: v.pose.z, yaw: v.pose.yaw, hl: v.length / 2, hw: v.width / 2 });

export function simulate(city: City, o: SimOptions): SimResult {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const t = new CityTraffic(city, world, o.scale ?? 1);
  const DT = 1 / 30;
  let now = 0;
  const near = city.nearest(o.at[0], o.at[1], null, 300, (e) => e.cls >= 2 && e.cls <= 4 && e.length > 50 && !e.bridge)!;
  let leg: Leg = { edge: near.edge, forward: true };
  let s = near.edge.length / 2;
  let lane = 0;
  const player: PlayerCar = { x: near.x, y: o.player === 'none' ? -500 : near.y, z: near.z, v: 0, yaw: 0, vx: 0, vz: 0, yawRate: 0, length: 4.5, width: 1.85 };
  const out: SimResult = { minutes: o.seconds / 60, vehicles: 0, speed: 0, crashes: 0, hitPlayer: 0, contact: 0, red: 0, stuck: 0, wrongWay: 0, popped: 0, passed: 0, notes: [] };
  t.onRed = (v) => out.notes.push(`闖紅燈 #${v.id} ${v.kind} ${now.toFixed(1)} 秒 (${v.pose.x.toFixed(0)},${v.pose.z.toFixed(0)}) v=${v.v.toFixed(1)} a=${v.a.toFixed(1)} ${v.why} 有通行權 ${v.holds.length}`);
  const pairs = new Set<string>();
  const touched = new Set<number>();
  const wrong = new Set<number>();
  const behind = new Map<number, boolean>();
  let [sum, n, cars, looks] = [0, 0, 0, 0];
  let turns = 7;
  const mine: Box = { x: 0, z: 0, yaw: 0, hl: 2.25, hw: 0.925 };
  for (let i = 0; i < o.seconds / DT; i++) {
    const time = (now = i * DT);
    // 玩家沿街開：跟車、停紅燈、到路口隨意轉
    if (o.player === 'drive') {
      const node = leg.forward ? leg.edge.b : leg.edge.a;
      const a = city.approach(leg.edge, leg.forward);
      const rest = leg.edge.length - s;
      const red = a && lightOf(a.junction, a.approach, 'straight', time, o.hour ?? 8) !== 'green' && rest > 9 && rest < 24;
      const blocked = t.vehicles.some((v) => {
        const [dx, dz] = [v.pose.x - player.x, v.pose.z - player.z];
        const along = dx * Math.sin(player.yaw!) + dz * Math.cos(player.yaw!);
        return along > 0 && along < 6 + player.v * 1.2 + v.length / 2 && Math.abs(dx * Math.cos(player.yaw!) - dz * Math.sin(player.yaw!)) < 1.9 && Math.abs(v.pose.y - player.y) < 3;
      });
      player.v = Math.max(0, Math.min(11, player.v + (red || blocked ? -6 : rest < 16 && !a ? (player.v > 5 ? -4 : 1) : 2) * DT));
      s += player.v * DT;
      if (s >= leg.edge.length - 0.5) {
        const list = exits(city, leg).filter((x) => x.to.edge.cls <= 5 && city.links[x.to.forward ? x.to.edge.b : x.to.edge.a].length > 1);
        if (list.length) leg = list[(turns = (turns * 31 + 11) % 97) % list.length].to;
        else leg = { edge: leg.edge, forward: !leg.forward };
        s = 0.5;
        void node;
      }
    }
    const spot = onLeg(city, leg, s, laneOffset(leg.edge, halfAt(city, leg, s), lane, false));
    if (o.player !== 'none') {
      const yaw = spot.yaw;
      const spin = i ? Math.atan2(Math.sin(yaw - player.yaw!), Math.cos(yaw - player.yaw!)) / DT : 0;
      Object.assign(player, { vx: Math.sin(yaw) * player.v, vz: Math.cos(yaw) * player.v, yawRate: Math.abs(spin) < 2 ? -spin : 0, x: spot.x, y: spot.y, z: spot.z, yaw });
    }
    t.step(DT, o.hour ?? 8, time, player);
    world.step();
    o.each?.(t, time, player);
    if (i % 6) continue;
    Object.assign(mine, { x: player.x, z: player.z, yaw: player.yaw });
    const list = t.vehicles;
    looks++;
    cars += list.length;
    for (let a = 0; a < list.length; a++) {
      const v = list[a];
      sum += v.v;
      n++;
      const b = boxOf(v);
      if (o.player !== 'none' && Math.abs(v.pose.y - player.y) < 3) {
        if (overlaps(b, mine, -0.05) && !touched.has(v.id)) {
          touched.add(v.id);
          if (o.player === 'parked') {
            if (time > 2) out.hitPlayer++;
          } else out.contact++;
          out.notes.push(`碰到玩家 #${v.id} ${v.kind} ${time.toFixed(0)} 秒 v=${v.v.toFixed(1)} ${v.why}`);
        }
        if (o.player === 'parked' && v.leg.edge === leg.edge && !v.curve && v.leg.forward === leg.forward) {
          const past = v.s > s + 4;
          if (past && behind.get(v.id) === false) out.passed++;
          behind.set(v.id, past);
        }
      }
      if (v.leg.edge.oneway && !v.leg.forward && !wrong.has(v.id)) wrong.add(v.id);
      if (!v.curve && !v.detour && !v.leg.edge.oneway && v.leg.edge.half > 3.6 && !wrong.has(v.id)) {
        const c = city.nearest(v.pose.x, v.pose.z, v.pose.y, 12, (e) => e === v.leg.edge);
        const side = c ? ((v.pose.x - c.x) * -c.dz + (v.pose.z - c.z) * c.dx) * (v.leg.forward ? 1 : -1) : 1;
        if (side < -0.6 && v.side === v.sideTo) wrong.add(v.id);
      }
      for (let q = a + 1; q < list.length; q++) {
        const w = list[q];
        if (Math.abs(w.pose.x - v.pose.x) + Math.abs(w.pose.z - v.pose.z) > 18 || Math.abs(w.pose.y - v.pose.y) > 2.5 || !overlaps(b, boxOf(w), -0.08)) continue;
        const k = `${v.id}-${w.id}`;
        if (pairs.has(k)) continue;
        pairs.add(k);
        out.crashes++;
        out.notes.push(`互撞 ${k} ${v.kind}/${w.kind} ${time.toFixed(0)} 秒 (${v.pose.x.toFixed(0)},${v.pose.z.toFixed(0)}) v=${v.v.toFixed(1)}/${w.v.toFixed(1)} ${v.why}${v.curve ? `〔${v.curve.kind}〕` : ''}|${w.why}${w.curve ? `〔${w.curve.kind}〕` : ''} 夾角 ${(Math.abs(Math.atan2(Math.sin(v.pose.yaw - w.pose.yaw), Math.cos(v.pose.yaw - w.pose.yaw))) * 57).toFixed(0)}`);
      }
    }
  }
  out.vehicles = cars / looks;
  out.speed = (sum / n) * 3.6;
  Object.assign(out, { red: t.stats.red, stuck: t.stats.stuck, popped: t.stats.popped, wrongWay: wrong.size });
  t.dispose();
  world.free();
  return out;
}
