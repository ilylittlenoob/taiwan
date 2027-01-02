import RAPIER from '@dimforge/rapier3d-compat';
import type { BufferGeometry } from 'three';
import type { Sites } from './sites';
import { type RoadPath, type Span } from './RoadPath';
import type { EdgePlan, Side } from './roadside';

/** 端點圍籬距離道路盡頭的取樣點數 */
export const END_MARGIN = 3;
export const ROAD_GROUP = 1;
export const BARRIER_GROUP = 2;
export const CAR_GROUP = 4;
/** 車流、電線桿、樹：撞得飛的東西 */
export const DEBRIS_GROUP = 8;
/** 路面、護欄與牆要擋住的對象 */
/** 下車走動的人：不參與碰撞，只給路人查詢 */
export const WALKER_GROUP = 16;
export const SOLID = CAR_GROUP | DEBRIS_GROUP;
/** Rapier 的碰撞群組：高 16 位是自己所屬，低 16 位是可碰對象 */
export const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;

/** 一個長方體碰撞體：中心、半邊長、繞 Y 軸的角度 */
export interface Box {
  center: [number, number, number];
  half: [number, number, number];
  yaw: number;
}

/** 路面碰撞體的三角網格（每個取樣點左右兩個頂點）。關卡掃描也用它比對畫面。 */
export function roadColliderMesh(road: RoadPath, span: Span = road.all): { verts: Float32Array; idx: Uint32Array } {
  const n = road.samples.length;
  const whole = span.from === 0 && span.to === road.segments;
  // 整條環形路最後一段接回第一個點；分段時各段自己的點
  const count = whole ? n : span.to - span.from + 1;
  // 和畫面上的路面一樣每列三點（左緣、中心、右緣），急彎處兩者才會完全一致
  const verts = new Float32Array(count * 9);
  const idx = new Uint32Array((span.to - span.from) * 12);
  for (let k = 0; k < count; k++) for (let j = 0; j < 3; j++) verts.set(road.point(span.from + k, (j - 1) * road.w.edge), k * 9 + j * 3);
  for (let k = 0; k < span.to - span.from; k++) {
    const a = k * 3;
    const c = ((k + 1) % count) * 3;
    idx.set([a, a + 1, c, a + 1, c + 1, c, a + 1, a + 2, c + 1, a + 2, c + 2, c + 1], k * 12);
  }
  return { verts, idx };
}

/** 兩側護欄與端點圍籬的碰撞體。碰撞體比看得到的護欄高，車子不會翻出去。 */
export function barrierBoxes(road: RoadPath, span: Span = road.all, edges?: Record<Side, EdgePlan>): Box[] {
  const boxes: Box[] = [];
  const half = 0.3;
  for (const side of [-1, 1]) {
    for (let i = Math.ceil(span.from / 2) * 2; i < span.to; i += 2) {
      if (edges?.[side as Side].kinds[i] === 'open') continue;
      const off = side * (road.w.rail + half);
      const a = road.point(i, off);
      const b = road.point(Math.min(i + 2, road.segments), off);
      const dx = b[0] - a[0];
      const dz = b[2] - a[2];
      boxes.push({
        center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 1, (a[2] + b[2]) / 2],
        half: [half, 2, Math.hypot(dx, dz) / 2 + 0.1],
        yaw: Math.atan2(dx, dz),
      });
    }
  }
  // 國道中央分隔
  const median = road.w.median;
  if (median)
    for (let i = Math.ceil(span.from / 2) * 2; i < span.to; i += 2) {
      const a = road.point(i, 0);
      const b = road.point(Math.min(i + 2, road.segments), 0);
      const dx = b[0] - a[0];
      const dz = b[2] - a[2];
      boxes.push({ center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.7, (a[2] + b[2]) / 2], half: [median, 1.2, Math.hypot(dx, dz) / 2 + 0.1], yaw: Math.atan2(dx, dz) });
    }
  // 有端點的路：兩端各擋一面牆
  if (!road.closed)
    for (const i of [END_MARGIN, road.samples.length - 1 - END_MARGIN]) {
      if (i < span.from || i > span.to) continue;
      const p = road.at(i);
      boxes.push({ center: [p.x, p.y + 1, p.z], half: [road.w.edge, 2, 0.3], yaw: Math.atan2(p.fx, p.fz) });
    }
  return boxes;
}

/** 路緣坡面等地面的碰撞體：直接用畫面上的同一份網格 */
export function buildGroundCollision(world: RAPIER.World, geometries: BufferGeometry[]): RAPIER.Collider[] {
  const out: RAPIER.Collider[] = [];
  for (const g of geometries) {
    if (!g.index) continue;
    out.push(world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(g.getAttribute('position').array), new Uint32Array(g.index.array))
        .setFriction(0.7)
        .setCollisionGroups(groups(ROAD_GROUP, SOLID)),
    ));
  }
  return out;
}

/** 沿路景點的碰撞：鋪面、階梯、矮牆、欄杆、公廁、停著的車。span：這一段路負責的景點 */
export function buildSiteCollision(world: RAPIER.World, sites: Sites, ground: (x: number, z: number) => number, barriers: Set<number>, span?: Span): RAPIER.Collider[] {
  const out: RAPIER.Collider[] = [];
  for (const s of sites.list) {
    if (span && (s.index < span.from || s.index >= span.to)) continue;
    const { faces, boxes } = sites.solids(s, ground);
    for (const f of faces)
      out.push(world.createCollider(
        RAPIER.ColliderDesc.trimesh(new Float32Array(f.pos), new Uint32Array(f.idx), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.5).setCollisionGroups(groups(ROAD_GROUP, SOLID)),
      ));
    for (const b of boxes) {
      const c = world.createCollider(
        RAPIER.ColliderDesc.cuboid(...b.half).setTranslation(...b.center).setRotation({ x: 0, y: Math.sin(b.yaw / 2), z: 0, w: Math.cos(b.yaw / 2) }).setFriction(0.3).setCollisionGroups(groups(BARRIER_GROUP, SOLID)),
      );
      barriers.add(c.handle);
      out.push(c);
    }
  }
  return out;
}

/** 草地與牧場柵欄的碰撞，一次一塊 */
export function* pastureSteps(world: RAPIER.World, sites: Sites, ground: (x: number, z: number) => number, add: (c: RAPIER.Collider) => void, span?: Span): Generator<void> {
  for (const s of sites.list) {
    if (span && (s.index < span.from || s.index >= span.to)) continue;
    for (const { face, wall } of sites.pasture(s, ground)) {
      add(world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(face.pos), new Uint32Array(face.idx)).setFriction(0.5).setCollisionGroups(groups(wall ? BARRIER_GROUP : ROAD_GROUP, SOLID))));
      yield;
    }
  }
}

/** 建立路面與兩側護欄的碰撞體，回傳護欄的 handle。 */
export function buildRoadCollision(world: RAPIER.World, road: RoadPath, span: Span = road.all, made: RAPIER.Collider[] = [], edges?: Record<Side, EdgePlan>): Set<number> {
  const { verts, idx } = roadColliderMesh(road, span);
  made.push(world.createCollider(
    RAPIER.ColliderDesc.trimesh(verts, idx, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)
      .setFriction(0.5)
      .setCollisionGroups(groups(ROAD_GROUP, SOLID)),
  ));
  const barriers = new Set<number>();
  for (const b of barrierBoxes(road, span, edges)) {
    const c = world.createCollider(
      RAPIER.ColliderDesc.cuboid(...b.half)
        .setTranslation(...b.center)
        .setRotation({ x: 0, y: Math.sin(b.yaw / 2), z: 0, w: Math.cos(b.yaw / 2) })
        .setFriction(0.15)
        .setCollisionGroups(groups(BARRIER_GROUP, SOLID)),
    );
    barriers.add(c.handle);
    made.push(c);
  }
  return barriers;
}
