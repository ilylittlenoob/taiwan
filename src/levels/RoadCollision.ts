import RAPIER from '@dimforge/rapier3d-compat';
import type { BufferGeometry } from 'three';
import { ROAD, type RoadPath } from './RoadPath';

/** 端點圍籬距離道路盡頭的取樣點數 */
export const END_MARGIN = 3;
export const ROAD_GROUP = 1;
export const BARRIER_GROUP = 2;
export const CAR_GROUP = 4;
/** Rapier 的碰撞群組：高 16 位是自己所屬，低 16 位是可碰對象 */
export const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;

/** 一個長方體碰撞體：中心、半邊長、繞 Y 軸的角度 */
export interface Box {
  center: [number, number, number];
  half: [number, number, number];
  yaw: number;
}

/** 路面碰撞體的三角網格（每個取樣點左右兩個頂點）。關卡掃描也用它比對畫面。 */
export function roadColliderMesh(road: RoadPath): { verts: Float32Array; idx: Uint32Array } {
  const n = road.samples.length;
  const verts = new Float32Array(n * 6);
  const idx = new Uint32Array(road.segments * 6);
  for (let i = 0; i < n; i++) {
    verts.set(road.point(i, -ROAD.edge), i * 6);
    verts.set(road.point(i, ROAD.edge), i * 6 + 3);
    if (i >= road.segments) continue;
    const a = i * 2;
    const c = ((i + 1) % n) * 2;
    idx.set([a, a + 1, c, a + 1, c + 1, c], i * 6);
  }
  return { verts, idx };
}

/** 兩側護欄與端點圍籬的碰撞體。碰撞體比看得到的護欄高，車子不會翻出去。 */
export function barrierBoxes(road: RoadPath): Box[] {
  const boxes: Box[] = [];
  const half = 0.3;
  for (const side of [-1, 1]) {
    for (let i = 0; i < road.segments; i += 2) {
      const off = side * (ROAD.rail + half);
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
  // 有端點的路：兩端各擋一面牆
  if (!road.closed)
    for (const i of [END_MARGIN, road.samples.length - 1 - END_MARGIN]) {
      const p = road.at(i);
      boxes.push({ center: [p.x, p.y + 1, p.z], half: [ROAD.edge, 2, 0.3], yaw: Math.atan2(p.fx, p.fz) });
    }
  return boxes;
}

/** 路緣坡面等地面的碰撞體：直接用畫面上的同一份網格 */
export function buildGroundCollision(world: RAPIER.World, geometries: BufferGeometry[]): void {
  for (const g of geometries) {
    if (!g.index) continue;
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(g.getAttribute('position').array), new Uint32Array(g.index.array))
        .setFriction(0.7)
        .setCollisionGroups(groups(ROAD_GROUP, CAR_GROUP)),
    );
  }
}

/** 建立路面與兩側護欄的碰撞體，回傳護欄的 handle。 */
export function buildRoadCollision(world: RAPIER.World, road: RoadPath): Set<number> {
  const { verts, idx } = roadColliderMesh(road);
  world.createCollider(
    RAPIER.ColliderDesc.trimesh(verts, idx, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)
      .setFriction(0.5)
      .setCollisionGroups(groups(ROAD_GROUP, CAR_GROUP)),
  );
  const barriers = new Set<number>();
  for (const b of barrierBoxes(road)) {
    const c = world.createCollider(
      RAPIER.ColliderDesc.cuboid(...b.half)
        .setTranslation(...b.center)
        .setRotation({ x: 0, y: Math.sin(b.yaw / 2), z: 0, w: Math.cos(b.yaw / 2) })
        .setFriction(0.15)
        .setCollisionGroups(groups(BARRIER_GROUP, CAR_GROUP)),
    );
    barriers.add(c.handle);
  }
  return barriers;
}
