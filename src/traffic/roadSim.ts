import RAPIER from '@dimforge/rapier3d-compat';
import type { RoadPath } from '../levels/RoadPath';
import type { LevelDefinition } from '../levels/types';
import { overlaps, type Box } from './drive';
import { MODELS } from './models';
import { Traffic, type RoadPlayer, type Vehicle } from './Traffic';

/** 不用畫面的國道、山路車流模擬：給測試與 npm run sim-traffic 統計 */
export interface RoadSimOptions {
  seconds: number;
  /** 玩家的里程與橫向位置 */
  s: number;
  offset: number;
  hour?: number;
  scale?: number;
  /** parked 停著不動；drive 順著車流；wrong 逆向；weave 一直左右亂切 */
  player: 'parked' | 'drive' | 'wrong' | 'weave';
  each?: (t: Traffic, time: number, p: RoadPlayer) => void;
}
export interface RoadSimResult {
  vehicles: number;
  speed: number;
  crashes: number;
  hitPlayer: number;
  /** 最大煞車力道（m/s²） */
  brake: number;
  passed: number;
  popped: number;
  horns: number;
  stuck: number;
  notes: string[];
}

export function simulateRoad(road: RoadPath, def: LevelDefinition, o: RoadSimOptions): RoadSimResult {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const t = new Traffic(road, def, world, o.scale ?? 1);
  const DT = 1 / 30;
  const out: RoadSimResult = { vehicles: 0, speed: 0, crashes: 0, hitPlayer: 0, brake: 0, passed: 0, popped: 0, horns: 0, stuck: 0, notes: [] };
  t.onHorn = () => out.horns++;
  const p: RoadPlayer = { s: o.s, offset: o.offset, v: 0, along: 0, drift: 0, length: 4.5, width: 1.85, skew: 0 };
  const box = (v: Vehicle): Box => ({ x: v.at.x, z: v.at.z, yaw: v.at.yaw, hl: MODELS[v.model].length / 2, hw: MODELS[v.model].width / 2 });
  const pairs = new Set<string>();
  const hit = new Set<number>();
  const still = new Map<number, number>();
  const before = new Map<number, boolean>();
  let [n, sum, looks] = [0, 0, 0];
  for (let i = 0; i < o.seconds / DT; i++) {
    const time = i * DT;
    const dir = o.player === 'wrong' ? -1 : 1;
    if (o.player !== 'parked') {
      // 前面有車就跟著
      const lead = t.vehicles.some((v) => v.dir === dir && dir * (v.s - p.s) > 0 && dir * (v.s - p.s) < 12 + p.v * 1.3 && Math.abs(v.dir * 1.75 - p.offset) < 2.5);
      p.v = Math.max(0, Math.min(def.motorway ? 25 : 12, p.v + (lead && o.player !== 'wrong' ? -6 : 2.5) * DT));
      p.along = p.v * dir;
      p.s += p.along * DT;
      if (o.player === 'weave') {
        const w = Math.sin(time * 0.7) * 3.2 + o.offset;
        p.drift = (w - p.offset) / DT;
        p.offset = w;
        p.skew = Math.atan2(p.drift, Math.max(3, p.v));
      }
      if (p.s < 400 || p.s > road.length - 400) {
        p.s = o.s;
        t.reset(road, def);
      }
    }
    t.step(DT, o.hour ?? 10, p);
    world.step();
    o.each?.(t, time, p);
    if (i % 6) continue;
    looks++;
    n += t.vehicles.length;
    const a = road.at(Math.round((p.s / road.length) * road.segments));
    const mine: Box = { x: a.x + a.rx * p.offset, z: a.z + a.rz * p.offset, yaw: Math.atan2(a.fx, a.fz), hl: 2.25, hw: 0.925 };
    for (const v of t.vehicles) {
      sum += v.v;
      out.brake = Math.max(out.brake, -v.a);
      if (overlaps(box(v), mine, -0.05) && !hit.has(v.id)) {
        hit.add(v.id);
        // 停著的車被玩家撞上不算它的
        if (v.v > 0.5) out.hitPlayer++;
        out.notes.push(`撞到玩家 #${v.id} ${v.kind} ${time.toFixed(1)} 秒 方向 ${v.dir} v=${v.v.toFixed(1)} a=${v.a.toFixed(1)} ${v.why}`);
      }
      if (o.player === 'parked' && v.dir === (Math.sign(p.offset) || 1)) {
        const past = v.dir * (v.s - p.s) > 8;
        if (past && before.get(v.id) === false) out.passed++;
        before.set(v.id, past);
      }
      const s = v.v < 0.2 && v.why !== '等玩家' ? (still.get(v.id) ?? 0) + 0.2 : 0;
      still.set(v.id, s);
      if (s > 90 && s < 90.2) {
        out.stuck++;
        out.notes.push(`卡住 #${v.id} ${v.kind} ${time.toFixed(0)} 秒 s=${v.s.toFixed(0)} ${v.why}`);
      }
    }
    for (let x = 0; x < t.vehicles.length; x++)
      for (let y = x + 1; y < t.vehicles.length; y++) {
        const [v, w] = [t.vehicles[x], t.vehicles[y]];
        if (Math.abs(v.s - w.s) > 20 || !overlaps(box(v), box(w), -0.08)) continue;
        const k = `${v.id}-${w.id}`;
        if (pairs.has(k)) continue;
        pairs.add(k);
        out.crashes++;
        out.notes.push(`互撞 ${k} ${v.kind}/${w.kind} ${time.toFixed(0)} 秒 s=${v.s.toFixed(0)} 方向 ${v.dir}/${w.dir} 道 ${v.pos.toFixed(1)}>${v.target}/${w.pos.toFixed(1)}>${w.target} v=${v.v.toFixed(1)}/${w.v.toFixed(1)} ${v.why}|${w.why}`);
      }
  }
  out.vehicles = n / looks;
  out.speed = (sum / n) * 3.6;
  out.popped = t.stats.popped;
  t.dispose();
  world.free();
  return out;
}
