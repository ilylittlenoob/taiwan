import RAPIER from '@dimforge/rapier3d-compat';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { assemble, bareParts } from '../src/driver/assemble';
import { lookOf } from '../src/driver/look';
import { skinned } from '../src/driver/measure';
import { exits } from '../src/driver/OnFoot';
import { Standing } from '../src/driver/Studio';
import { groundBelow, PACE, roomFor, Walker } from '../src/driver/Walker';
import { GamepadSource } from '../src/input/GamepadSource';
import { defaultInputSettings } from '../src/input/bindings';
import { InputManager } from '../src/input/InputManager';
import { BARRIER_GROUP, groups, ROAD_GROUP, SOLID } from '../src/levels/RoadCollision';
import { carById, CARS } from '../src/vehicle/cars';
import { VehicleSim } from '../src/vehicle/VehicleSim';
import { DT, rig } from './helpers';

beforeAll(() => RAPIER.init());

/** 一塊平地，再加上 solids（中心、半徑） */
function yard(...solids: [number, number, number, number, number, number][]) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(60, 1, 60).setTranslation(0, -1, 0).setCollisionGroups(groups(ROAD_GROUP, SOLID)));
  for (const [x, y, z, a, b, c] of solids) world.createCollider(RAPIER.ColliderDesc.cuboid(a, b, c).setTranslation(x, y, z).setCollisionGroups(groups(BARRIER_GROUP, SOLID)));
  world.step();
  const walk = (w: Walker, seconds: number, x: number, z: number, floor?: (x: number, z: number) => number | null) => {
    for (let t = 0; t < seconds; t += DT) {
      w.step(DT, x, z, floor);
      world.step();
    }
  };
  return { world, walk };
}
const at = (x: number, y: number, z: number) => ({ x, y, z });

describe('下車走動', () => {
  it('走路與跑步的速度，轉向前進的方向', () => {
    const { world, walk } = yard();
    const w = new Walker(world, 1.66, at(0, 0, 0), 0);
    walk(w, 2, PACE.walk, 0);
    expect(w.speed).toBeCloseTo(PACE.walk, 1);
    expect(w.yaw).toBeCloseTo(Math.PI / 2, 1);
    walk(w, 2, 0, PACE.run);
    expect(w.speed).toBeCloseTo(PACE.run, 1);
    expect(w.pos.y).toBeCloseTo(0, 1);
    walk(w, 0.6, 0, 0);
    expect(w.speed).toBeLessThan(0.05);
  });
  it('牆擋得住，斜著走會沿牆滑過去；緣石走得上去，護欄翻不過去', () => {
    const { world, walk } = yard([0, 1, 3, 10, 1, 0.2], [0, 0.09, -6, 10, 0.09, 2], [0, 0.4, -20, 10, 0.43, 0.15]);
    const w = new Walker(world, 1.66, at(0, 0, 0), 0);
    walk(w, 3, 0, PACE.run);
    expect(w.pos.z).toBeLessThan(2.8);
    walk(w, 1.5, 1.5, 3);
    expect(w.pos.x).toBeGreaterThan(1);
    w.put(at(0, 0, 0), 0);
    walk(w, 3.4, 0, -PACE.walk);
    expect(w.pos.y).toBeCloseTo(0.18, 1); // 踏上 18 公分的人行道
    w.put(at(0, 0, -15), 0);
    walk(w, 3, 0, -PACE.run);
    expect(w.pos.z).toBeGreaterThan(-19.9);
  });
  it('走出碰撞體的範圍踩在地形上；真的懸空才掉下去，掉太深會回到原地', () => {
    const { world, walk } = yard();
    const w = new Walker(world, 1.66, at(0, 0, 58), 0);
    walk(w, 2, 0, PACE.run, (_x, z) => Math.min(0, (60 - z) * 0.1));
    expect(w.pos.z).toBeGreaterThan(64);
    expect(w.pos.y).toBeCloseTo((60 - w.pos.z) * 0.1, 1);
    const v = new Walker(world, 1.66, at(0, 0, 58), 0);
    walk(v, 1, 0, PACE.run);
    expect(v.pos.y).toBeLessThan(-0.5);
    walk(v, 4, 0, 0);
    expect(v.pos.y).toBeGreaterThan(-26);
  });
  it('路上的車開過來會被推開，不會被輾過去', () => {
    const { world, walk } = yard();
    const w = new Walker(world, 1.66, at(0, 0, 0), 0);
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0.3, 0.7, -8));
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.9, 0.6, 2.2).setCollisionGroups(groups(8, 4 | 8)), body);
    for (let t = 0; t < 2.4; t += DT) {
      body.setNextKinematicTranslation({ x: 0.3, y: 0.7, z: -8 + t * 7 });
      walk(w, DT / 2, 0, 0);
      const c = body.translation();
      if (t > 1.6) expect(Math.abs(w.pos.x - c.x) > 0.8 || Math.abs(w.pos.z - c.z) > 2.1).toBe(true);
    }
    expect(w.pos.y).toBeLessThan(0.3);
  });
  it('每台車的左邊都下得了車；左邊貼牆改走右邊，兩邊都貼牆不能下', async () => {
    for (const { id } of CARS) {
      const { car, run } = await rig(undefined, id);
      run(1.5, { handbrake: true });
      const e = exits((car as unknown as { world: RAPIER.World }).world, car, -0.3, 1.66);
      expect(e?.side, id).toBe('L');
    }
    const wall = (...xs: number[]) => {
      const { world } = yard(...xs.map((x): [number, number, number, number, number, number] => [x, 1, 0, 0.1, 1, 8]));
      const car = new VehicleSim(world, carById('kaze86'));
      car.place(0, 0, 0, 0);
      world.step();
      return exits(world, car, -0.3, 1.66)?.side ?? null;
    };
    expect(wall(1.15)).toBe('R');
    expect(wall(1.15, -1.15)).toBe(null);
  });
  it('站不下的地方與地面高度', () => {
    const { world } = yard([0, 1.2, 0, 0.3, 0.2, 0.3]);
    expect(roomFor(world, at(0, 0, 0), 1.66)).toBe(false);
    expect(roomFor(world, at(3, 0, 0), 1.66)).toBe(true);
    expect(groundBelow(world, at(3, 2, 3), 5)).toBeCloseTo(0, 3);
  });
  it('停在陡坡上拉起手煞車，人下車後車子不會溜走', async () => {
    const { world } = yard();
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.atan(0.16));
    const slope = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    slope.timestep = DT;
    slope.createCollider(RAPIER.ColliderDesc.cuboid(30, 1, 60).setRotation(q).setFriction(1).setCollisionGroups(groups(ROAD_GROUP, SOLID)));
    for (const id of ['kaze86', 'kaiju-r35', 'volt-x', 'genbu']) {
      const car = new VehicleSim(slope, carById(id));
      const y = groundBelow(slope, at(0, 20, 0), 40) ?? 1;
      car.place(0, y, 0, 0, 0.16);
      slope.step();
      const go = (s: number) => { for (let t = 0; t < s; t += DT) { car.step({ throttle: 0, brake: 0, steer: 0, clutch: 0, handbrake: true }, DT); slope.step(); car.sync(); } };
      go(2);
      const z = car.position.z;
      go(10);
      expect(Math.abs(car.position.z - z), id).toBeLessThan(0.25);
      car.dispose();
    }
    world.free();
  });
});

describe('走動的動作', () => {
  it('跑步、走路、中間的混合：腳不會插進地裡，也沒有壞掉的骨頭', async () => {
    const read = bareParts((f) => readFile(`public/${f}`));
    for (const who of ['mio', 'ren']) {
      const look = lookOf(who);
      const s = new Standing(await assemble(look, 2, read), look, false, null);
      expect(s.stride.run).toBeGreaterThan(s.stride.walk * 1.5);
      const v = new THREE.Vector3();
      for (let i = 0; i < 12; i++) {
        const t = i / 12;
        for (const k of [0, 0.5, 1]) {
          s.motion = [{ clip: 'walk', t, weight: 1 - k }, { clip: 'run', t, weight: k }];
          s.update(0);
          s.root.updateMatrixWorld(true);
          let low = Infinity;
          for (const m of skinned(s.body.root)) {
            m.skeleton.update();
            for (let j = 0; j < m.geometry.attributes.position.count; j += 5) low = Math.min(low, m.getVertexPosition(j, v).applyMatrix4(m.matrixWorld).y);
          }
          expect(low, `${who} t${t.toFixed(2)} k${k}`).toBeGreaterThan(-0.07);
          expect(low).toBeLessThan(0.2);
        }
      }
    }
  });
});

describe('走動的操作', () => {
  it('鍵盤：沿用開車的方向鍵，Shift 跑', () => {
    const input = new InputManager(undefined, () => []);
    for (const k of ['KeyW', 'KeyD', 'ShiftLeft']) input.keyboard.keyDown(k);
    input.update(1 / 60);
    expect(input.walk.y).toBeCloseTo(Math.SQRT1_2, 3);
    expect(input.walk.x).toBeCloseTo(Math.SQRT1_2, 3);
    expect(input.walk.run).toBe(true);
  });
  it('搖桿：短按視角鍵換視角，長按上下車；指定按鈕後各管各的', () => {
    const s = defaultInputSettings();
    let down = false;
    const pad = () => ({ index: 0, id: 'Xbox', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: false, touched: false, value: i === 3 && down ? 1 : 0 })) }) as unknown as Gamepad;
    const g = new GamepadSource(s, () => [pad()]);
    const hold = (sec: number) => {
      const seen = new Set<string>();
      const tick = () => { g.update(1 / 60); for (const a of ['exit', 'camera'] as const) if (g.wasPressed(a)) seen.add(a); };
      tick();
      down = true;
      for (let t = 0; t < sec; t += 1 / 60) tick();
      down = false;
      tick();
      return [...seen];
    };
    expect(hold(0.1)).toEqual(['camera']);
    expect(hold(1)).toEqual(['exit']);
    s.pad.exit = 13;
    expect(hold(1)).toEqual(['camera']);
  });
});
