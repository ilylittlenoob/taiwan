import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { tint } from '../levels/geometry';

type P = readonly [number, number, number];
/** 腳踏車的尺寸（公尺，車頭朝 +z、輪胎底在 y = 0）；騎車的動作（clips.ts）讀同一份 */
export const CYCLE = {
  wheel: 0.335,
  front: [0, 0.335, 0.58] as P,
  rear: [0, 0.335, -0.41] as P,
  crank: [0, 0.275, 0] as P,
  /** 曲柄長度、踏板離中線 */
  arm: 0.168,
  pedal: 0.115,
  saddle: [0, 0.93, -0.215] as P,
  /** 把手的握把（煞車握把上緣），左邊 */
  hood: [0.205, 0.955, 0.545] as P,
};

const DARK = 0x17181b;
const METAL = 0xb9bcc0;
const V = (p: P) => new THREE.Vector3(...p);
const paint = (g: THREE.BufferGeometry, c: number) => tint(g.index ? g.toNonIndexed() : g, c);
const tube = (points: P[], r: number, c: number, sides: number, steps = points.length > 2 ? points.length * 4 : 1) =>
  paint(new THREE.TubeGeometry(points.length > 2 ? new THREE.CatmullRomCurve3(points.map(V), false, 'catmullrom', 0.35) : new THREE.LineCurve3(V(points[0]), V(points[1])), steps, r, sides), c);

/** 公路車：車架是白的（乘上每一台的顏色），其他是固定顏色。fine 時有輪輻、煞車線與較圓的管子 */
export function bicycle(fine: boolean): THREE.BufferGeometry {
  const s = fine ? 10 : 5;
  const { crank, front, rear, saddle, hood, wheel } = CYCLE;
  const head: [P, P] = [[0, 0.845, 0.355], [0, 0.735, 0.395]];
  const seat: P = [0, 0.79, -0.165];
  const out: THREE.BufferGeometry[] = [
    // 車架：上管、下管、立管、後下叉、後上叉、前叉
    tube([head[0], seat], 0.0165, 0xffffff, s), tube([head[1], crank], 0.022, 0xffffff, s), tube([crank, seat], 0.0165, 0xffffff, s),
    tube([head[0], head[1]], 0.0225, 0xffffff, s), tube([seat, saddle], 0.0135, DARK, s),
    // 把手：龍頭、橫管
    tube([[0, 0.845, 0.355], [0, 0.905, 0.335]], 0.0165, DARK, s), tube([[0, 0.9, 0.337], [0, 0.93, 0.44]], 0.016, DARK, s),
    tube([[-0.2, 0.93, 0.44], [0.2, 0.93, 0.44]], 0.0135, DARK, s),
  ];
  // 坐墊：前窄後寬
  const pad = new THREE.SphereGeometry(1, fine ? 14 : 8, fine ? 8 : 5);
  const p = pad.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    p.setXYZ(i, p.getX(i) * (0.022 + 0.05 * THREE.MathUtils.smoothstep(-z, -0.35, 0.75)), Math.min(p.getY(i), 0.45) * 0.036, z * 0.135);
  }
  pad.computeVertexNormals();
  out.push(paint(pad.translate(saddle[0], saddle[1] + 0.005, saddle[2]), DARK));
  for (const k of [1, -1]) {
    const x = (q: P, d: number): P => [q[0] + d * k, q[1], q[2]];
    out.push(
      tube([x(crank, 0.03), x(rear, 0.062)], 0.009, 0xffffff, s), tube([x(seat, 0.018), x(rear, 0.062)], 0.0075, 0xffffff, s),
      tube([x(head[1], 0.02), [0.05 * k, 0.6, 0.45], x(front, 0.052)], 0.0115, 0xffffff, s, 6),
      // 彎把：往前、往下、往後收，上面是煞車握把
      tube([[0.2 * k, 0.93, 0.44], [0.205 * k, 0.932, 0.5], [0.207 * k, 0.88, 0.54], [0.21 * k, 0.815, 0.5], [0.212 * k, 0.8, 0.425]], 0.0145, DARK, s, fine ? 18 : 8),
      tube([[0.205 * k, 0.935, 0.495], [0.205 * k, 0.957, 0.55], [0.205 * k, 0.99, 0.578]], 0.0165, DARK, s, 5),
      tube([[hood[0] * k, 0.955, 0.575], [hood[0] * k, 0.88, 0.585], [hood[0] * k, 0.83, 0.56]], 0.006, METAL, 5, 6),
    );
  }
  for (const [h, w] of [[front, 0.05], [rear, 0.06]] as const) {
    out.push(paint(new THREE.TorusGeometry(wheel - 0.013, 0.013, fine ? 8 : 5, fine ? 40 : 18).rotateY(Math.PI / 2).translate(...h), DARK));
    out.push(paint(new THREE.TorusGeometry(wheel - 0.043, 0.017, fine ? 6 : 4, fine ? 40 : 18).rotateY(Math.PI / 2).scale(0.75, 1, 1).translate(...h), 0x2a2c30));
    out.push(paint(new THREE.CylinderGeometry(0.017, 0.017, w * 2, fine ? 10 : 6).rotateZ(Math.PI / 2).translate(...h), METAL));
    if (fine)
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * Math.PI * 2;
        const b = a + (i % 2 ? 0.5 : -0.5);
        const side = i % 4 < 2 ? 0.025 : -0.025;
        out.push(tube([[side, h[1] + Math.cos(b) * 0.018, h[2] + Math.sin(b) * 0.018], [0, h[1] + Math.cos(a) * 0.285, h[2] + Math.sin(a) * 0.285]], 0.0012, METAL, 3));
      }
  }
  // 飛輪與鏈條（右側）
  out.push(paint(new THREE.CylinderGeometry(0.046, 0.034, 0.03, fine ? 16 : 8).rotateZ(-Math.PI / 2).translate(-0.04, rear[1], rear[2]), METAL));
  for (const y of [0.052, -0.05]) out.push(tube([[-0.045, crank[1] + y * 1.7, crank[2]], [-0.045, rear[1] + y * 0.8, rear[2]]], 0.0035, 0x55585c, 4));
  return merge(out);
}

/** 曲柄、大盤與踏板：原點在五通，跟著踩踏轉（踏板另外保持水平太細，不處理） */
export function crankset(fine: boolean): THREE.BufferGeometry {
  const { arm, pedal } = CYCLE;
  const s = fine ? 8 : 5;
  const out = [
    paint(new THREE.TorusGeometry(0.086, 0.006, 5, fine ? 28 : 12).rotateY(Math.PI / 2).translate(-0.045, 0, 0), 0x3a3d42),
    paint(new THREE.CylinderGeometry(0.02, 0.02, 0.15, s).rotateZ(Math.PI / 2), DARK),
  ];
  for (let i = 0; i < 4; i++) out.push(tube([[-0.045, 0, 0], [-0.045, Math.cos((i * Math.PI) / 2) * 0.084, Math.sin((i * Math.PI) / 2) * 0.084]], 0.006, DARK, 4));
  for (const k of [1, -1]) {
    // 左腳在 t = 0 時踩在最前面
    out.push(tube([[0.068 * k, 0, 0], [0.074 * k, 0, arm * k]], 0.0095, DARK, s));
    out.push(paint(new THREE.BoxGeometry(0.085, 0.016, 0.062).translate(pedal * k + 0.01 * k, 0, arm * k), DARK));
  }
  return merge(out);
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  for (const g of parts) g.deleteAttribute('uv');
  const g = mergeGeometries(parts)!;
  for (const o of parts) o.dispose();
  return g;
}
