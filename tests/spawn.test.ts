import RAPIER from '@dimforge/rapier3d-compat';
import fs from 'node:fs';
import { Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { City, CityTileData } from '../src/city/CityData';
import { latLng, tm2 } from '../src/city/home';
import { buildTile, CHUNK, owned } from '../src/city/tile';
import { neutralInput } from '../src/input/bindings';
import { Level } from '../src/levels/Level';
import { lotSurfaces } from '../src/levels/Landmarks';
import { legAt, loadLeg } from '../src/levels/highway';
import { BARRIER_GROUP, buildGroundCollision, buildRoadCollision, CAR_GROUP, groups, ROAD_GROUP } from '../src/levels/RoadCollision';
import { loadWulingFull } from '../src/levels/wulingFull';
import { cityLanding, compass, headingOf, JUNCTION, roadLanding, yawOf, type Landing } from '../src/nav/spawn';
import { carById, DEFAULT_CAR } from '../src/vehicle/cars';
import { VehicleSim } from '../src/vehicle/VehicleSim';
import { loadCityForTest } from './cityData';

/** 30 個出生點：都是公開地點。用真正的碰撞網格與車輛物理檢查 */
const TOWN: [string, string, number, number, number?][] = [
  ['臺北 101 旁', 'taipei', 25.0338, 121.5645], ['永康街巷弄', 'taipei', 25.033, 121.5297], ['西門町', 'taipei', 25.0421, 121.5081],
  ['板橋車站', 'taipei', 25.0143, 121.4637], ['三重巷弄', 'taipei', 25.0617, 121.488, 90],
  ['中壢車站', 'taoyuan', 24.9537, 121.2256], ['桃園車站後站', 'taoyuan', 24.9882, 121.3135, 180],
  ['逢甲夜市', 'taichung', 24.1796, 120.6463], ['審計新村', 'taichung', 24.1446, 120.6627, 270],
  ['赤崁樓', 'tainan', 22.9975, 120.2025], ['神農街', 'tainan', 22.9975, 120.1962], ['安平老街', 'tainan', 23.0008, 120.1606],
  ['駁二', 'kaohsiung', 22.6203, 120.2816], ['六合夜市', 'kaohsiung', 22.6318, 120.3013], ['左營高鐵', 'kaohsiung', 22.6874, 120.3075, 0],
  ['新竹城隍廟', 'hsinchu', 24.8045, 120.9655], ['竹北高鐵站', 'hsinchu', 24.808, 121.0402], ['竹東市區', 'hsinchu', 24.7365, 121.09],
];
const DT = 1 / 120;

/** 放車、靜置 5 秒，回傳不合格的項目 */
function settle(world: RAPIER.World, p: Landing): string[] {
  const bad: string[] = [];
  const car = new VehicleSim(world, carById(DEFAULT_CAR));
  world.step();
  car.place(p.x, p.y, p.z, p.yaw, p.grade, p.bank);
  if (car.gear !== 1 || car.velocity.length() > 0) bad.push('沒有歸零');
  // 放下去的姿態就要和路面一致，不是掉下去才慢慢擺正
  const up = new Vector3(0, 1, 0).applyQuaternion(car.rotation);
  let grounded = Infinity;
  let low = Infinity;
  for (let i = 0; i < 5 / DT; i++) {
    car.step({ ...neutralInput(), handbrake: true }, DT);
    world.step();
    car.sync();
    if (i === 60) {
      const hit = world.intersectionWithShape(car.body.translation(), car.body.rotation(), new RAPIER.Cuboid(0.95, 0.35, 2.2), undefined, groups(CAR_GROUP, BARRIER_GROUP), undefined, car.body);
      if (hit) bad.push('穿進牆或護欄');
    }
    if (i > 60) grounded = Math.min(grounded, car.wheels.filter((w) => w.grounded).length);
    low = Math.min(low, car.position.y - p.y);
  }
  if (grounded < 4) bad.push(`只有 ${grounded} 輪著地`);
  const tilt = (new Vector3(0, 1, 0).applyQuaternion(car.rotation).angleTo(up) * 180) / Math.PI;
  if (tilt > 2.5) bad.push(`車身傾斜差 ${tilt.toFixed(1)}°`);
  const [dx, dz] = [car.position.x - p.x, car.position.z - p.z];
  const side = dx * -Math.cos(p.yaw) + dz * Math.sin(p.yaw);
  if (Math.hypot(dx, dz) > 0.6) bad.push(`滑動 ${Math.hypot(dx, dz).toFixed(2)} m`);
  if (low < -0.2 || car.position.y - p.y > 1) bad.push(`高度差 ${(car.position.y - p.y).toFixed(2)} m`);
  const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation);
  if ((f.x * Math.sin(p.yaw) + f.z * Math.cos(p.yaw)) / Math.hypot(f.x, f.z) < 0.99) bad.push('方向跑掉');
  if (side - 0.9 < -p.room[0] - 0.05 || side + 0.9 > p.room[1] + 0.05) bad.push(`超出車道（左 ${p.room[0].toFixed(2)}、右 ${p.room[1].toFixed(2)}）`);
  car.dispose();
  return bad;
}

async function onCity(city: City, id: string, p: Landing): Promise<string[]> {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const { bounds: b, tile: T } = city.info;
  const want = new Set<string>();
  for (const dx of [-30, 0, 30]) for (const dz of [-30, 0, 30]) want.add(`${Math.floor((p.x + dx) / CHUNK)},${Math.floor((p.z + dz) / CHUNK)}`);
  for (let j = Math.floor((p.z - 260 - b[1]) / T); j <= Math.floor((p.z + 260 - b[1]) / T); j++)
    for (let i = Math.floor((p.x - 260 - b[0]) / T); i <= Math.floor((p.x + 260 - b[0]) / T); i++) {
      const f = `public/levels/${id}/t/${i}_${j}.json`;
      if (!fs.existsSync(f)) continue;
      for (const c of buildTile(city, i, j, JSON.parse(fs.readFileSync(f, 'utf8')) as CityTileData, owned(city, i, j), 'base').chunks)
        if (want.has(c.key)) world.createCollider(RAPIER.ColliderDesc.trimesh(c.verts, c.idx).setFriction(c.kind === 'wall' ? 0.15 : 0.6).setCollisionGroups(groups(c.kind === 'wall' ? BARRIER_GROUP : ROAD_GROUP, CAR_GROUP)));
    }
  const bad = settle(world, p);
  world.free();
  return bad;
}

beforeAll(async () => {
  await RAPIER.init();
  globalThis.fetch = (async (input: string | URL) => {
    const f = `public/${String(input).replace(/^\.?\//, '')}`;
    return fs.existsSync(f) ? new Response(fs.readFileSync(f), { headers: { 'content-type': f.endsWith('.json') ? 'application/json' : 'application/octet-stream' } }) : new Response(null, { status: 404 });
  }) as typeof fetch;
});

it('經緯度與 TM2 互換、方位角', () => {
  for (const [lat, lng] of [[25.0338, 121.5645], [22.6, 120.28], [24.1374, 121.2756]]) {
    const [a, b] = latLng(...tm2(lat, lng));
    expect(Math.abs(a - lat)).toBeLessThan(1e-8);
    expect(Math.abs(b - lng)).toBeLessThan(1e-8);
  }
  expect(headingOf(1, 0)).toBeCloseTo(90);
  expect(headingOf(0, -1)).toBeCloseTo(0);
  expect(Math.sin(yawOf(90))).toBeCloseTo(1);
  expect(Math.cos(yawOf(180))).toBeCloseTo(1);
  expect(compass(359)).toBe('北');
  expect(compass(225)).toBe('西南');
});

describe.each([...new Set(TOWN.map((t) => t[1]))])('市區出生點：%s', (id) => {
  it('四輪著地、在車道內、方向正確、沒有穿模、5 秒不掉落', { timeout: 180000 }, async () => {
    const city = loadCityForTest(id);
    const { edges, nocar } = JSON.parse(fs.readFileSync(`public/levels/${id}/nocar.json`, 'utf8')) as { edges: number; nocar: number[] };
    // 重新整理路網（bake-city）之後要重跑 tools/build-nocar.py
    expect(edges).toBe(city.edges.length);
    const shut = new Set(nocar);
    const failed: string[] = [];
    let oneway = 0;
    for (const [name, , lat, lng, heading] of TOWN.filter((t) => t[1] === id)) {
      const [e, n] = tm2(lat, lng);
      const [x, z] = [e - city.info.origin.x, city.info.origin.y - n];
      const p = cityLanding(city, x, z, { heading, nocar: shut });
      if (!p) {
        failed.push(`${name}：找不到位置`);
        continue;
      }
      const q = city.nearest(p.x, p.z, p.y, 20)!;
      const bad = await onCity(city, id, p);
      const ed = q.edge;
      // 靠右行駛；單行道照箭頭
      const along = Math.sin(p.yaw) * q.dx + Math.cos(p.yaw) * q.dz;
      const right = ((p.x - q.x) * -q.dz + (p.z - q.z) * q.dx) * Math.sign(along);
      if (Math.abs(along) < 0.97) bad.push('車頭沒有朝著路');
      if (ed.oneway ? along < 0 : right < -0.01) bad.push('逆向');
      if (ed.oneway) oneway++;
      if (shut.has(ed.id) || ed.bridge || ed.tunnel || ed.cls === 0 || ed.cls === 7) bad.push('放在不該放的路上');
      for (const [node, s] of [[ed.a, q.s], [ed.b, ed.length - q.s]]) if (city.links[node].length > 2 && s < JUNCTION - 0.5) bad.push(`離路口只有 ${s.toFixed(1)} m`);
      console.log(`${name}：${p.name}（${ed.oneway ? '單行' : '雙向'}，半寬 ${q.half.toFixed(1)}）往${compass(p.heading)}，離指定點 ${p.distance.toFixed(0)} m${bad.length ? `　✗ ${bad.join('、')}` : ''}`);
      if (bad.length) failed.push(`${name}：${bad.join('、')}`);
    }
    // 單行道：指定反方向也照行車方向；雙向的路就轉過去
    const lane = city.edges.find((e) => e.oneway && e.cls >= 3 && e.cls <= 5 && e.length > 90 && !e.bridge && !e.tunnel && !shut.has(e.id))!;
    const mid = city.at(lane, lane.length / 2);
    for (const flip of [0, 180]) {
      const p = cityLanding(city, mid.x, mid.z, { heading: headingOf(mid.dx, mid.dz) + flip, nocar: shut })!;
      expect(Math.sin(p.yaw) * mid.dx + Math.cos(p.yaw) * mid.dz).toBeGreaterThan(0.9);
      expect(p.oneway).toBe(true);
    }
    expect(failed).toEqual([]);
    // 被車子佔住：沿行車方向往前找
    const free = cityLanding(city, mid.x, mid.z, { nocar: shut })!;
    const next = cityLanding(city, mid.x, mid.z, { nocar: shut, blocked: (p) => Math.hypot(p.x - free.x, p.z - free.z) < 9 })!;
    expect(Math.hypot(next.x - free.x, next.z - free.z)).toBeGreaterThanOrEqual(9);
    expect((next.x - free.x) * mid.dx + (next.z - free.z) * mid.dz).toBeGreaterThan(0);
  });
});

it('台14甲：髮夾彎兩個方向', { timeout: 180000 }, async () => {
  const level = new Level(await loadWulingFull());
  const { road } = level;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  buildRoadCollision(world, road);
  const ground = level.groundGeometries();
  buildGroundCollision(world, ground);
  // 最急的八個彎，彼此至少相隔 1.5 km
  const tight: number[] = [];
  for (const i of road.samples.map((_, k) => k).filter((k) => k > 40 && k < road.segments - 40).sort((a, b) => Math.abs(road.at(b).k) - Math.abs(road.at(a).k)))
    if (tight.length < 8 && tight.every((t) => Math.abs(t - i) > 750)) tight.push(i);
  const failed: string[] = [];
  tight.forEach((i, n) => {
    const s = road.at(i);
    const back = n % 2 === 1;
    const p = roadLanding(road, level.def, s.x, s.z, { heading: headingOf(s.fx, s.fz) + (back ? 180 : 0) })!;
    const bad = settle(world, p);
    if ((Math.sin(p.yaw) * s.fx + Math.cos(p.yaw) * s.fz) * (back ? -1 : 1) < 0.97) bad.push('方向不對');
    const right = (p.x - s.x) * -Math.cos(p.yaw) + (p.z - s.z) * Math.sin(p.yaw);
    if (right < 1) bad.push('逆向');
    console.log(`髮夾彎 ${(s.s / 1000).toFixed(1)} km，半徑 ${(1 / Math.abs(s.k)).toFixed(0)} m，${back ? '下山' : '上山'}${bad.length ? `　✗ ${bad.join('、')}` : ''}`);
    if (bad.length) failed.push(`${s.s}：${bad.join('、')}`);
  });
  world.free();
  expect(tight.length).toBe(8);
  expect(failed).toEqual([]);
});

it('國道服務區的停車場', { timeout: 180000 }, async () => {
  const failed: string[] = [];
  for (const [route, k] of [['n1s', 0], ['n1s', 3], ['n3n', 1], ['n3n', 4]] as const) {
    const services = JSON.parse(fs.readFileSync(`public/levels/highway/${route}.json`, 'utf8')).services as { s: number; name: string }[];
    const v = services[k];
    const at = await legAt(route, v.s);
    const def = await loadLeg(route, at.leg);
    const level = new Level(def);
    const { road } = level;
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = DT;
    buildRoadCollision(world, road);
    const i = road.nearestS(at.s);
    buildGroundCollision(world, lotSurfaces(road, def.lots ?? []));
    const [x, , z] = road.point(i, road.w.edge + 30);
    const p = roadLanding(road, def, x, z)!;
    const bad = settle(world, p);
    const q = road.nearest(p.x, p.z);
    if (q.offset < road.w.edge + 5) bad.push('不在停車場裡');
    // 沒有直接指定時不會放到隧道或橋上
    const out = roadLanding(road, def, ...(([a, , c]) => [a, c] as [number, number])(road.point(i, 3)));
    if (out && Math.abs(road.nearest(out.x, out.z).offset - road.w.spawn) > 0.3) bad.push('主線沒有放在外側車道');
    console.log(`${v.name}${bad.length ? `　✗ ${bad.join('、')}` : ''}`);
    if (bad.length) failed.push(`${v.name}：${bad.join('、')}`);
    world.free();
  }
  expect(failed).toEqual([]);
});
