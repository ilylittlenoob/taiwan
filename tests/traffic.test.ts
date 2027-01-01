import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { CAR_GROUP, DEBRIS_GROUP, groups, ROAD_GROUP, SOLID } from '../src/levels/RoadCollision';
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

  it('撞上前車：前車被推開、開雙黃燈，後面的車停下來不穿過去；換段後收乾淨', () => {
    const { road, traffic, world } = setup();
    world.timestep = 1 / 60;
    world.createCollider(RAPIER.ColliderDesc.cuboid(300, 1, 6000).setTranslation(0, -1, 5000).setCollisionGroups(groups(ROAD_GROUP, SOLID)));
    const player = { s: 5000, offset: 9, v: 0 };
    for (let t = 0; t < 60 * 20; t++) {
      traffic.step(1 / 60, 8, player);
      world.step();
    }
    // 等一台好好開著、在玩家附近（有剛體）的小客車
    const pick = () => traffic.vehicles.find((q) => q.dir === 1 && q.kind === 'car' && Math.abs(q.s - 5000) < 140 && q.v > 15 && q.pos === q.target)!;
    for (let t = 0; t < 60 * 60 && !pick(); t++) {
      traffic.step(1 / 60, 8, player);
      world.step();
    }
    const v = pick();
    // 一顆 1.4 噸的球從後面追上來
    const ball = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(v.at.x - Math.sin(v.at.yaw) * 5, 0.9, v.at.z - Math.cos(v.at.yaw) * 5).setGravityScale(0));
    world.createCollider(RAPIER.ColliderDesc.ball(0.7).setMass(1400).setCollisionGroups(groups(CAR_GROUP, DEBRIS_GROUP)).setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS), ball);
    const fast = v.v + 14;
    ball.setLinvel({ x: Math.sin(v.at.yaw) * fast, y: 0, z: Math.cos(v.at.yaw) * fast }, true);
    const events = new RAPIER.EventQueue(true);
    const before = v.v;
    let top = 0;
    let through = 0;
    for (let t = 0; t < 60 * 12; t++) {
      traffic.step(1 / 60, 8, player, { position: ball.translation(), velocity: ball.linvel() });
      world.step(events);
      const hits: number[] = [];
      events.drainContactForceEvents((e) => hits.push(e.collider1(), e.collider2()));
      for (const h of hits) if (traffic.handles.has(h)) traffic.hit(h);
      if (v.crash.free) top = Math.max(top, v.v);
      if (v.crash.free && !v.aside) for (const o of traffic.vehicles) if (o !== v && o.dir === 1 && !o.crash.free && Math.abs(o.s - v.s) < 1 && Math.abs(o.pos - v.pos) < 0.3) through++;
      expect(Number.isFinite(v.at.x + v.s + v.v)).toBe(true);
    }
    expect(top).toBeGreaterThan(before + 3);
    expect(through).toBe(0);
    traffic.rebase(road, { motorway: { leg: { route: 'n3n' }, exits: [] } } as unknown as LevelDefinition, 0);
    expect(traffic.vehicles.every((q) => !q.crash.free)).toBe(true);
    traffic.dispose();
    expect(world.bodies.len()).toBe(1);
  }, 60000);
});
