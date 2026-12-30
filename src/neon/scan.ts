import { RoadPath } from '../levels/RoadPath';
import type { Issue, ScanResult } from '../levels/scan/scan';
import type { LevelDefinition } from '../levels/types';
import { EAST_END } from './layout';
import type { Mesh } from './mesh';
import { planNeon, type NeonPlan } from './plan';

/** 車道上方要淨空的高度（公尺） */
const CLEAR = 4.6;

/** 「新竹 2087」的靜態檢查：車道淨空、碰撞體壓到車道、看得到卻撞不到的牆、飄在空中的機車 */
export function scanNeon(def: LevelDefinition, plan: NeonPlan = planNeon(2)): ScanResult {
  const t0 = Date.now();
  const road = new RoadPath(def.points, false, def.width);
  const issues: Issue[] = [];
  const { field, solids, barriers } = plan;
  let samples = 0;
  let triangles = 0;
  const add = (type: Issue['type'], severity: Issue['severity'], x: number, y: number, z: number, value: number, detail: string) => {
    if (issues.some((i) => i.type === type && Math.hypot(i.x - x, i.z - z) < 3)) return;
    issues.push({ type, severity, s: road.nearest(x, z).sample.s, length: 0, x, y, z, value, unit: 'm', detail: `（${x.toFixed(1)}, ${z.toFixed(1)}）${detail}` });
  };
  // 封閉的路口之後開不過去，不算車道
  const lane = (x: number, z: number) => field.distance(x, z) < -0.2 && x < EAST_END - 1 && !barriers.some((b) => (x - b.x) * Math.sin(b.yaw) + (z - b.z) * Math.cos(b.yaw) < 1.5 && Math.hypot(x - b.x, z - b.z) < 60);
  // 依 4 m 的格子找附近的碰撞體
  const grid = new Map<string, typeof solids>();
  for (const b of solids) {
    const r = Math.hypot(b.hx, b.hz) + 0.5;
    for (let i = Math.floor((b.x - r) / 4); i <= (b.x + r) / 4; i++) for (let j = Math.floor((b.z - r) / 4); j <= (b.z + r) / 4; j++) {
      const k = `${i},${j}`;
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(b);
    }
  }
  const solid = (x: number, y: number, z: number, pad: number) => (grid.get(`${Math.floor(x / 4)},${Math.floor(z / 4)}`) ?? []).some((b) => {
    const [dx, dz, c, s] = [x - b.x, z - b.z, Math.cos(b.yaw), Math.sin(b.yaw)];
    return Math.abs(dx * c - dz * s) < b.hx + pad && Math.abs(dx * s + dz * c) < b.hz + pad && Math.abs(y - b.y) < b.hy + pad;
  });

  /** 沿三角形表面每 0.4 m 取一點 */
  const walk = (m: Mesh, visit: (x: number, y: number, z: number) => void) => {
    const { position: p, index } = m.arrays;
    for (let t = 0; t < index.length; t += 3) {
      triangles++;
      const v = [0, 1, 2].map((k) => index[t + k] * 3);
      if (Math.min(...v.map((i) => p[i + 1])) > CLEAR) continue;
      const at = (i: number, c: number) => p[v[i] + c];
      const len = (a: number, b: number) => Math.hypot(at(a, 0) - at(b, 0), at(a, 1) - at(b, 1), at(a, 2) - at(b, 2));
      const n = Math.max(1, Math.ceil(Math.max(len(0, 1), len(1, 2), len(2, 0)) / 0.4));
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
        const [a, b] = [i / n, j / n];
        const c = 1 - a - b;
        const q = [0, 1, 2].map((k) => at(0, k) * a + at(1, k) * b + at(2, k) * c);
        if (q[1] > CLEAR) continue;
        samples++;
        visit(q[0], q[1], q[2]);
      }
    }
  };
  for (const k of plan.chunks.values()) {
    for (const m of [k.wall, k.fine, k.glass, k.sign, k.glow]) walk(m, (x, y, z) => {
      if (y > 0.1 && lane(x, z)) add('intrude', 'red', x, y, z, y, `離地 ${y.toFixed(2)} m 有東西擋在車道上`);
    });
    walk(k.wall, (x, y, z) => {
      if (y < 0.5 || y > 1.2) return;
      const d = field.distance(x, z);
      if (d > 0 && d < 3 && !solid(x, y, z, 0.4)) add('collision', 'yellow', x, y, z, d, '看得到的牆沒有碰撞體');
    });
  }
  for (const b of solids) {
    const [c, s] = [Math.cos(b.yaw), Math.sin(b.yaw)];
    if (b.y - b.hy > CLEAR) continue;
    for (const u of [-1, 0, 1]) for (const v of [-1, 0, 1]) {
      const [x, z] = [b.x + u * b.hx * c + v * b.hz * s, b.z - u * b.hx * s + v * b.hz * c];
      samples++;
      if (lane(x, z)) add('intrude', 'red', x, b.y, z, b.y, '碰撞體壓到車道');
    }
  }
  for (const s of plan.scooters) if (field.distance(s.x, s.z) < 0.3 || Math.abs(s.y - 0.15) > 0.05) add('float', 'red', s.x, s.y, s.z, s.y, '機車沒有停在人行道上');
  return {
    level: def.id, name: def.name, length: road.length, issues: issues.sort((a, b) => a.s - b.s),
    path: road.samples.filter((_, i) => i % 4 === 0).map((p) => [p.x, p.z, p.y, p.s]),
    stats: { samples, triangles, props: solids.length, ms: Date.now() - t0 },
  };
}
