import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { Breakables } from '../src/city/Breakables';
import { neutralInput } from '../src/input/bindings';
import { BARRIER_GROUP, groups, ROAD_GROUP, SOLID } from '../src/levels/RoadCollision';
import { Crash, MASS, SCOOTER_MASS, throwRider } from '../src/traffic/Crash';
import { VehicleSim } from '../src/vehicle/VehicleSim';

const DT = 1 / 120;

/** 平地上以 speed（m/s）往 +Z 開的車；each 在每一步之後執行，hits 是玩家碰到的碰撞體 */
function scene(speed: number) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(200, 1, 200).setTranslation(0, -1, 0).setFriction(0.6).setCollisionGroups(groups(ROAD_GROUP, SOLID)));
  const car = new VehicleSim(world);
  car.place(0, 0, -20, 0);
  world.step();
  for (let i = 0; i < 60; i++) {
    car.step({ ...neutralInput(), handbrake: true }, DT);
    world.step();
    car.sync();
  }
  car.body.setLinvel({ x: 0, y: 0, z: speed }, true);
  car.sync();
  const events = new RAPIER.EventQueue(true);
  const run = (seconds: number, each: (hits: number[]) => void) => {
    for (let i = 0; i < seconds / DT; i++) {
      car.step(neutralInput(), DT);
      world.step(events);
      car.sync();
      const hits: number[] = [];
      events.drainContactForceEvents((e) => hits.push(e.collider1(), e.collider2()));
      each(hits);
    }
  };
  return { world, car, run };
}

describe('撞擊物理', () => {
  beforeAll(() => RAPIER.init());

  /** other：對方的車速（往 +Z 為正） */
  function crash(speed: number, other: number, mass: number) {
    const { car, run, world } = scene(speed);
    const c = new Crash(world, { width: 1.8, height: 1.45, length: 4.6, mass });
    let z = 0;
    c.follow({ x: 0, y: 0, z, yaw: other < 0 ? Math.PI : 0 }, DT, [], true);
    let before = 0;
    let after: { car: number; other: number } | null = null;
    let wait = 30;
    run(4, (hits) => {
      if (!c.free && !hits.includes(c.handle)) before = car.velocity.z;
      if (hits.includes(c.handle)) c.hit();
      if (c.free) {
        c.tumble(DT);
        if (--wait === 0) after = { car: car.velocity.z, other: c.velocity.z };
      } else c.follow({ x: 0, y: 0, z: (z += other * DT), yaw: other < 0 ? Math.PI : 0 }, DT, [car]);
    });
    return { before, after: after!, c, car };
  }

  it('追撞停著的車：對方被撞出去，自己也慢下來，動量守恆', () => {
    const { before, after, c, car } = crash(20, 0, MASS.car);
    expect(after.other).toBeGreaterThan(7);
    expect(after.car).toBeLessThan(before - 7);
    expect(after.other).toBeGreaterThan(after.car);
    const total = after.car * car.car.mass + after.other * MASS.car;
    expect(total / (before * car.car.mass)).toBeGreaterThan(0.8);
    expect(total / (before * car.car.mass)).toBeLessThan(1.02);
    expect(c.body.translation().y).toBeLessThan(1);
  });

  it('對撞：兩台都往後彈', () => {
    const { after } = crash(18, -18, MASS.car);
    expect(after.car).toBeLessThan(0);
    expect(after.other).toBeGreaterThan(0);
  });

  it('撞聯結車：自己彈回來，聯結車幾乎不動', () => {
    const { after } = crash(20, 0, MASS.semi);
    expect(after.car).toBeLessThan(2);
    expect(after.other).toBeLessThan(3);
  });

  it('撞機車：連人帶車飛起來，汽車只慢一點', () => {
    const { world, car, run } = scene(16);
    const c = new Crash(world, { width: 0.6, height: 1.2, length: 1.8, mass: SCOOTER_MASS, light: true });
    c.follow({ x: 0.2, y: 0, z: 0, yaw: 0 }, DT, [], true);
    let rider: RAPIER.RigidBody | null = null;
    let [top, high] = [0, 0];
    run(3, (hits) => {
      if (hits.includes(c.handle) && !c.free) rider = throwRider(world, c.body, c.hit());
      if (c.free) top = Math.max(top, c.tumble(DT).y);
      else c.follow({ x: 0.2, y: 0, z: 0, yaw: 0 }, DT, [car]);
      if (rider) high = Math.max(high, rider.translation().y);
    });
    expect(top).toBeGreaterThan(0.8);
    expect(high).toBeGreaterThan(0.6);
    expect(Math.hypot(c.body.translation().x, c.body.translation().z)).toBeGreaterThan(8);
    expect(car.velocity.z).toBeGreaterThan(9);
    expect(c.body.translation().y).toBeGreaterThan(-0.5);
  });

  it('輕輕碰到的車停下來之後開回原本的位置', () => {
    const { world, car, run } = scene(2.5);
    car.place(0, 0, -4.8, 0);
    car.body.setLinvel({ x: 0, y: 0, z: 2.5 }, true);
    const c = new Crash(world, { width: 1.8, height: 1.45, length: 4.6, mass: MASS.car });
    const lane = { x: 0, y: 0, z: 0, yaw: 0 };
    c.follow(lane, DT, [], true);
    let touched = false;
    run(12, (hits) => {
      if (hits.includes(c.handle)) {
        c.hit();
        touched = true;
      }
      if (c.free) {
        const p = c.tumble(DT);
        const goal = { ...lane, z: Math.max(0, p.z) };
        if (c.recovers(p, goal)) c.recover(p, goal);
      } else c.follow({ ...lane, z: c.body.translation().z }, DT, []);
    });
    expect(touched).toBe(true);
    expect(c.free).toBe(false);
  });

  /** 一根電線桿 */
  function pole(speed: number) {
    const s = scene(speed);
    const at = new Float32Array([0.3, -0.3, 0, 0, 1]);
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 1);
    mesh.setMatrixAt(0, new THREE.Matrix4());
    mesh.userData.prop = { kind: 'pole', at };
    const cut: number[] = [];
    const props = new Breakables(s.world, () => [mesh], (x) => cut.push(x));
    let hit = 0;
    let far = 0;
    let after = 0;
    let ahead = 0;
    s.run(2.5, (hits) => {
      for (const h of hits) if (props.handles.has(h)) hit = Math.max(hit, props.hit(h, s.car));
      props.step(s.car);
      if (hit && ++after === 60) s.world.bodies.forEach((b) => { if (b !== s.car.body && b.isDynamic()) ahead = b.translation().z - s.car.position.z; });
      s.world.bodies.forEach((b) => { if (b !== s.car.body && b.isDynamic()) far = Math.max(far, Math.hypot(b.translation().x - 0.3, b.translation().z)); });
    });
    props.render();
    return { ...s, props, mesh, cut, hit, far, ahead };
  }

  it('撞電線桿：桿子斷掉飛走，電線拿掉，車子慢下來但沒有停死', () => {
    const { props, mesh, cut, hit, far, ahead, car, world } = pole(20);
    expect(hit).toBeGreaterThan(5);
    expect(props.broken.size).toBe(1);
    expect(cut).toHaveLength(1);
    expect(far).toBeGreaterThan(5);
    expect(ahead).toBeGreaterThan(1.5); // 在車子前面，不是倒在後面
    const m = new THREE.Matrix4();
    mesh.getMatrixAt(0, m);
    expect(m.determinant()).toBe(0);
    expect(props.root.children).toHaveLength(1);
    expect(car.velocity.length()).toBeGreaterThan(4);
    expect(car.velocity.length()).toBeLessThan(19);
    props.dispose();
    expect(world.bodies.len()).toBe(1);
  });

  it('慢慢頂到電線桿：桿子不動，車子被擋住', () => {
    const { props, car } = pole(3);
    expect(props.broken.size).toBe(0);
    expect(car.position.z).toBeLessThan(0);
  });

  it('撞飛的車會被牆擋住', () => {
    const { world, run, car } = scene(28);
    world.createCollider(RAPIER.ColliderDesc.cuboid(10, 2, 0.3).setTranslation(0, 1, 12).setCollisionGroups(groups(BARRIER_GROUP, SOLID)));
    const c = new Crash(world, { width: 1.8, height: 1.45, length: 4.6, mass: MASS.car });
    c.follow({ x: 0, y: 0, z: 0, yaw: 0 }, DT, [], true);
    run(3, (hits) => {
      if (hits.includes(c.handle)) c.hit();
      if (!c.free) c.follow({ x: 0, y: 0, z: 0, yaw: 0 }, DT, [car]);
    });
    expect(c.free).toBe(true);
    expect(c.body.translation().z).toBeLessThan(12);
  });
});
