import RAPIER from '@dimforge/rapier3d-compat';
import { BARRIER_GROUP, CAR_GROUP, groups, ROAD_GROUP } from './RoadCollision';

type P = { x: number; y: number; z: number };
let ray: RAPIER.Ray | null = null;

/** 鏡頭與車子之間：對真正的碰撞體做射線（建築、橋、車庫），不含會動的車。回傳看得到的比例 0~1 */
export function clearSight(world: RAPIER.World | null, a: P, b: P, filter = groups(CAR_GROUP, ROAD_GROUP | BARRIER_GROUP)): number {
  const l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  if (!world || l < 0.05) return 1;
  ray ??= new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
  ray.origin = { x: a.x, y: a.y, z: a.z };
  ray.dir = { x: (b.x - a.x) / l, y: (b.y - a.y) / l, z: (b.z - a.z) / l };
  const hit = world.castRay(ray, l + 0.35, true, RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC, filter);
  return hit ? Math.max(0, Math.min(1, (hit.timeOfImpact - 0.35) / l)) : 1;
}
