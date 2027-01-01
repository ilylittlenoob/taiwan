import fs from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { lightOf, walkOf, turnOf, ALL_RED, type Approach, type Turn } from '../src/city/junctions';
import { simulate } from '../src/city/trafficSim';
import { motorway, RoadPath } from '../src/levels/RoadPath';
import type { LevelDefinition } from '../src/levels/types';
import { avoid, cornerSpeed, mobil, TTC } from '../src/traffic/drive';
import { simulateRoad } from '../src/traffic/roadSim';
import { loadCityForTest } from './cityData';

beforeAll(() => RAPIER.init());

describe('AI 的判斷', () => {
  it('碰撞時間：4 秒鬆油門、2.5 秒煞車、1.5 秒緊急煞車，不超過煞車極限', () => {
    expect(avoid(TTC.ease + 0.1, 15, 60, 8)).toBe(Infinity);
    expect(avoid(3, 15, 45, 8)).toBeGreaterThan(-1);
    expect(avoid(2, 15, 30, 8)).toBeLessThan(-2.9);
    expect(avoid(1, 15, 15, 8)).toBe(-8);
    expect(avoid(1, 15, 15, 3)).toBe(-3);
  });
  it('彎道半徑越小開越慢；MOBIL 不會害後車急煞', () => {
    expect(cornerSpeed(15, 2.6)).toBeLessThan(cornerSpeed(60, 2.6) / 1.9);
    expect(mobil({ now: -1, then: 1, followerNow: 0, followerThen: -0.5 })).toBe(true);
    expect(mobil({ now: -1, then: 1, followerNow: 0, followerThen: -4 }, 9)).toBe(false);
  });
});

describe.each(['hsinchu', 'taichung', 'neon'])('%s 的號誌', (id) => {
  const city = loadCityForTest(id);
  const list = [...new Set(city.junctions)];
  const crosses = (a: Approach, b: Approach) => Math.abs(a.dx * b.dz - a.dz * b.dx) > 0.54;
  it('任何時刻都不會同時給衝突的方向綠燈；換向之間有全紅', () => {
    expect(list.length).toBeGreaterThan(300);
    for (const j of list) {
      let clear = 0;
      for (let t = 0; t < j.cycle; t += 1) {
        const on: [Approach, Turn][] = [];
        for (const a of j.approaches) for (const turn of ['straight', 'left'] as const) {
          const l = lightOf(j, a, turn, t, 10);
          if (l === 'green' || l === 'yellow') on.push([a, turn]);
        }
        if (!on.length) clear++;
        for (const [a, ta] of on) for (const [b, tb] of on) {
          if (a.group !== b.group) throw new Error(`路口 ${j.id} 第 ${t} 秒：第 ${a.group}、${b.group} 組同時綠燈`);
          if (a !== b && crosses(a, b) && a.group >= 0) throw new Error(`路口 ${j.id}：交叉的方向在同一組`);
          // 有箭頭的路口，左轉和對向直行不會同時走
          if (a.arrow && ta === 'left' && tb === 'straight' && a.dx * b.dx + a.dz * b.dz < -0.8) throw new Error(`路口 ${j.id}：左轉箭頭和對向直行同時亮`);
        }
        // 行人可以走的時候，要橫越的那條路是紅燈
        for (const g of j.legs) if (walkOf(j, g, t, 10).go) for (const [a] of on) expect(a.edge === g.edge, `路口 ${j.id} 的行人`).toBe(false);
      }
      expect(clear).toBeGreaterThanOrEqual(ALL_RED * 2 - 1);
      for (const p of j.phases) {
        expect(p.yellow).toBeGreaterThanOrEqual(3);
        expect(p.yellow).toBeLessThanOrEqual(5);
      }
    }
  });
  it('深夜小路口閃黃、閃紅（2087 沒有）', () => {
    const lights = list.flatMap((j) => j.approaches.map((a) => lightOf(j, a, 'straight', 5, 2)));
    expect(lights.includes('flash-yellow')).toBe(id !== 'neon');
  });
  it('左、右轉的判斷：右轉角度為正', () => {
    expect(turnOf([0, 1], [-1, 0])).toBe('right');
    expect(turnOf([0, 1], [1, 0])).toBe('left');
  });
});

describe('市區車流模擬', () => {
  const city = loadCityForTest();
  it('玩家停在路中 2 分鐘：沒有一台撞上來，有車繞過去；不闖紅燈、不逆向', () => {
    const r = simulate(city, { seconds: 120, at: [-6134, -2569], player: 'parked' });
    expect(r.hitPlayer).toBe(0);
    expect(r.red).toBe(0);
    expect(r.wrongWay).toBe(0);
    expect(r.crashes, r.notes.join('\n')).toBeLessThanOrEqual(2);
    expect(r.vehicles).toBeGreaterThan(50);
  }, 60000);
});

describe('國道與山路車流模擬', () => {
  const d = JSON.parse(fs.readFileSync('public/levels/wuling-full/road.json', 'utf8'));
  const hill = new RoadPath(d.points, false);
  const pts: [number, number, number][] = [];
  for (let i = 0; i <= 2000; i++) pts.push([Math.sin(i / 120) * 260, 0, i * 5]);
  const high = new RoadPath(pts, false, motorway(3));
  const def = { motorway: { leg: { route: 'n3n' }, exits: [] } } as unknown as LevelDefinition;
  const hillDef = {} as LevelDefinition;
  it.each([1.75, 0, -1.75])('山路停在 %s m：5 分鐘都不撞上來，會按喇叭、繞過去', (offset) => {
    const r = simulateRoad(hill, hillDef, { seconds: 300, s: 9000, offset, player: 'parked' });
    expect(r.hitPlayer).toBe(0);
    expect(r.crashes, r.notes.join('\n')).toBe(0);
    expect(r.passed).toBeGreaterThan(2);
    expect(r.horns).toBeGreaterThan(0);
  });
  it.each(['drive', 'wrong', 'weave'] as const)('山路玩家 %s：煞車符合物理極限', (player) => {
    const r = simulateRoad(hill, hillDef, { seconds: 240, s: 9000, offset: player === 'weave' ? 0 : 1.75, player });
    expect(r.brake).toBeLessThanOrEqual(8.01);
    expect(r.crashes).toBe(0);
    if (player === 'drive') expect(r.hitPlayer).toBe(0);
  });
  it('國道停在車道中間：5 分鐘都不撞上來', () => {
    const r = simulateRoad(high, def, { seconds: 300, s: 5000, offset: 7, player: 'parked' });
    expect(r.hitPlayer).toBe(0);
    expect(r.passed).toBeGreaterThan(20);
    expect(r.crashes, r.notes.join('\n')).toBe(0);
  }, 30000);
});
