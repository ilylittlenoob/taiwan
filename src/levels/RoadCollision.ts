import RAPIER from '@dimforge/rapier3d-compat';
import { ROAD, type RoadPath } from './RoadPath';

/** 端點圍籬距離道路盡頭的取樣點數 */
export const END_MARGIN = 3;
export const ROAD_GROUP = 1;
export const BARRIER_GROUP = 2;
export const CAR_GROUP = 4;
/** Rapier 的碰撞群組：高 16 位是自己所屬，低 16 位是可碰對象 */
export const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;

/** 建立路面與兩側護欄的碰撞體，回傳護欄的 handle。 */
export function buildRoadCollision(world: RAPIER.World, road: RoadPath): Set<number> {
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
  world.createCollider(
    RAPIER.ColliderDesc.trimesh(verts, idx, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)
      .setFriction(0.5)
      .setCollisionGroups(groups(ROAD_GROUP, CAR_GROUP)),
  );

  const barriers = new Set<number>();
  const half = 0.3;
  for (const side of [-1, 1]) {
    for (let i = 0; i < road.segments; i += 2) {
      const off = side * (ROAD.rail + half);
      const a = road.point(i, off);
      const b = road.point(Math.min(i + 2, road.segments), off);
      const dx = b[0] - a[0];
      const dz = b[2] - a[2];
      const yaw = Math.atan2(dx, dz);
      // 碰撞體比看得到的護欄高，車子不會翻出去
      const c = world.createCollider(
        RAPIER.ColliderDesc.cuboid(half, 2, Math.hypot(dx, dz) / 2 + 0.1)
          .setTranslation((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 1, (a[2] + b[2]) / 2)
          .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
          .setFriction(0.15)
          .setCollisionGroups(groups(BARRIER_GROUP, CAR_GROUP)),
      );
      barriers.add(c.handle);
    }
  }
  // 有端點的路：兩端各擋一面牆
  if (!road.closed)
    for (const i of [END_MARGIN, n - 1 - END_MARGIN]) {
      const p = road.at(i);
      const yaw = Math.atan2(p.fx, p.fz);
      const c = world.createCollider(
        RAPIER.ColliderDesc.cuboid(ROAD.edge, 2, 0.3)
          .setTranslation(p.x, p.y + 1, p.z)
          .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
          .setFriction(0.15)
          .setCollisionGroups(groups(BARRIER_GROUP, CAR_GROUP)),
      );
      barriers.add(c.handle);
    }
  return barriers;
}
