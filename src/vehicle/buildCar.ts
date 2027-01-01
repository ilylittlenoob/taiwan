import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clamp, lerp, smoothstep } from '../core/math';
import { bodyBase, groundOf, type CarSpec, type Interior, type Shape } from './cars';
import { dialTexture, dropletNormal, sidewallTexture, textTexture, treadNormal } from './textures';

/**
 * 車身產生器：依 CarSpec.shape 的比例與特徵零件組出一台車，車頭朝 +Z。
 *
 * 節點與材質依名稱提供給 CarVisual 使用，換成 .glb 時沿用同樣的名稱即可（缺少的會略過）：
 *   節點：wheel_FL wheel_FR wheel_RL wheel_RR headlight_L headlight_R（升降式才需要）
 *         steering_wheel spoiler exhaust exhaust_2 wiper_0 wiper_1 needle_rpm needle_speed
 *         caliper_FL caliper_FR caliper_RL caliper_RR
 *   材質：paint_upper paint_lower glass tail_light reverse_light headlight_lens brake_disc gauge
 *
 * 建模時 y = 0 為地面，最後整體下移到車身座標。
 */

type P3 = [number, number, number];
type P2 = [number, number];

/** 頭燈翻起的角度 */
export const HEADLIGHT_OPEN = 0.75;

/** 折線或單調三次曲線（不會過衝） */
function profile(pts: P2[], smooth: boolean): (x: number) => number {
  const n = pts.length;
  const slope = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / (p[0] - pts[i][0]));
  const m = pts.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n - 1) return slope[n - 2];
    const [a, b] = [slope[i - 1], slope[i]];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (x) => {
    if (x <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < n; i++) {
      if (x > pts[i][0]) continue;
      const h = pts[i][0] - pts[i - 1][0];
      const t = (x - pts[i - 1][0]) / h;
      if (!smooth) return lerp(pts[i - 1][1], pts[i][1], t);
      const t2 = t * t;
      const t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * pts[i - 1][1] + (t3 - 2 * t2 + t) * h * m[i - 1] + (3 * t2 - 2 * t3) * pts[i][1] + (t3 - t2) * h * m[i];
    }
    return pts[n - 1][1];
  };
}

/** 頭燈光源在車身座標中的位置（左右對稱） */
export function lampPosition(car: CarSpec): { x: number; y: number; z: number } {
  const s = car.shape;
  const ground = bodyBase(car);
  if (car.lamp) return { x: car.lamp[0], y: ground + car.lamp[1], z: car.lamp[2] };
  if (s.popup) return { x: s.popup.x, y: ground + profile(s.belt, s.smooth)(s.popup.z) + 0.13, z: s.popup.z + s.popup.d + 0.08 };
  const l = s.lamps ?? { x: [0.4, 0.7], y: [0.6, 0.7] };
  return { x: (l.x[0] + l.x[1]) / 2, y: ground + (l.y[0] + l.y[1]) / 2, z: s.front + 0.03 };
}

/** 駕駛的眼睛位置（車身座標），車內視角使用 */
export function eyePosition(car: CarSpec): { x: number; y: number; z: number } {
  if (car.eye) return { x: car.eye[0], y: bodyBase(car) + car.eye[1], z: car.eye[2] };
  const s = car.shape;
  const belt = profile(s.belt, s.smooth)(s.cowl);
  const roof = Math.max(...s.roof.map((p) => p[1]));
  return { x: 0.36, y: groundOf(car) + Math.min(belt + 0.24, roof - 0.13), z: s.cowl - 0.76 };
}

/** 車內視角的眼睛高度：個子矮的角色也要看得到路，不低於這台車設計的高度（等於幫他墊高座椅） */
export const eyeLevel = (car: CarSpec, y: number): number => Math.max(y, eyePosition(car).y + 0.01);

/** 引擎蓋視角的鏡頭：擋風玻璃底部前面、引擎蓋上方；看後方時在車頂後緣上方。車室高的車（玄武）也不會跑進車廂 */
export function hoodPosition(car: CarSpec): { front: [number, number, number]; back: [number, number, number] } {
  const s = car.shape;
  const ground = bodyBase(car);
  const roof = Math.max(...s.roof.map((p) => p[1]));
  return { front: [0, ground + profile(s.belt, s.smooth)(s.cowl) + 0.24, s.cowl + 0.05], back: [0, ground + roof + 0.14, s.roofRear] };
}

/** 轉速表的最大刻度：紅線之後約 1000 轉 */
export const tachoMax = (car: CarSpec) => car.cabin?.tacho ?? Math.ceil((car.engine.redline + 900) / 1000) * 1000;
/** 時速表的最大刻度 */
export const speedoMax = 240;

function grid(nu: number, nv: number, f: (u: number, v: number) => P3, uv: (u: number, v: number, p: P3) => P2 = (_u, _v, p) => [p[0] + p[2], p[1]]) {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i <= nu; i++) {
      const p = f(i / nu, j / nv);
      pos.push(...p);
      uvs.push(...uv(i / nu, j / nv, p));
      if (i < nu && j < nv) {
        const a = j * (nu + 1) + i;
        idx.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

interface RimPoint {
  x: number;
  z: number;
  /** 加上車頭車尾弧度之前的 z，用來查腰線高度 */
  z0: number;
  nx: number;
  nz: number;
  s: number;
}

/** 由外型參數導出的曲面函式 */
function surfaces(car: CarSpec) {
  const s: Shape = car.shape;
  const axle = car.wheelBase / 2;
  const wheelY = car.wheelRadius;
  const beltY = profile(s.belt, s.smooth);
  const roofY = profile(s.roof, s.smooth);
  const low = beltY(s.cowl);
  const high = Math.max(...s.roof.map((p) => p[1]));
  const cabinX = (y: number) => lerp(s.cabin[0], s.cabin[1], clamp((y - low) / (high - low), 0, 1));

  const bump = (z: number, at: number) => Math.exp(-(((z - at) / 0.42) ** 2));
  const widthAt = (z: number) =>
    s.halfWidth - s.taperFront * smoothstep(axle, s.front, z) - s.taperRear * smoothstep(-axle, s.rear, z) +
    (s.flare ? s.flare[0] * bump(z, axle) + s.flare[1] * bump(z, -axle) : 0);
  /** 側面往下與往上的內縮（負值） */
  const tuck = (y: number) => (y < s.split ? -s.tuck[0] * ((s.split - y) / 0.33) ** 2 : -s.tuck[1] * ((y - s.split) / 0.4) ** 2);
  /** 含四角圓弧的半寬，inset 為整圈往內縮的量 */
  const planX = (z: number, inset = 0) => {
    const c = Math.max(0.02, s.corner - inset);
    const d = Math.max(0, z - (s.front - s.corner), s.rear + s.corner - z);
    return widthAt(z) - inset - c + Math.sqrt(Math.max(0, c * c - d * d));
  };
  /** 車頭與車尾在俯視圖上的弧度 */
  const bow = (x: number, z: number) =>
    z - s.bow[0] * (x / s.halfWidth) ** 2 * smoothstep(s.front - 0.7, s.front, z) + s.bow[1] * (x / s.halfWidth) ** 2 * smoothstep(s.rear + 0.6, s.rear, z);
  const sillY = (z: number) => {
    const base = s.sill + 0.05 * smoothstep(s.front - 0.5, s.front, z) + 0.09 * smoothstep(s.rear + 0.5, s.rear, z);
    const d = Math.abs(Math.abs(z) - axle);
    return d < s.arch ? Math.max(base, wheelY + Math.sqrt(s.arch * s.arch - d * d)) : base;
  };
  const edgeX = (z: number) => planX(z, -tuck(beltY(z)));
  /** 拱度在車頭車尾邊緣收平，才能和側面接起來 */
  /** 葉子板隆起：離中心 45% 以外拱起，到側面上緣收回 0；靠近擋風玻璃、後窗前收平 */
  const fender = (x: number, z: number) => {
    if (!s.fenders) return 0;
    const k = clamp((Math.abs(x) / Math.max(0.1, edgeX(z)) - 0.45) / 0.55, 0, 1);
    const across = Math.sin(Math.PI * k) ** 0.8;
    const fz = s.fenders[0] * smoothstep(s.cowl, s.cowl + 0.45, z) * smoothstep(s.front - 0.02, s.front - 0.4, z);
    const rz = s.fenders[1] * smoothstep(s.hatchEnd, s.hatchEnd - 0.35, z) * smoothstep(s.rear + 0.02, s.rear + 0.35, z);
    return across * (z > 0 ? fz : rz);
  };
  const deckY = (x: number, z: number, crown = s.hoodCrown) =>
    beltY(z) + crown * smoothstep(s.front - 0.03, s.front - 0.45, z) * smoothstep(s.rear + 0.03, s.rear + 0.3, z) * (1 - clamp(Math.abs(x) / Math.max(0.1, edgeX(z)), 0, 1) ** 4) + fender(x, z);
  return { axle, wheelY, beltY, roofY, cabinX, widthAt, tuck, planX, bow, sillY, edgeX, deckY };
}
type Surfaces = ReturnType<typeof surfaces>;

/** 車身俯視輪廓，從車尾中央沿 +X 側繞一圈 */
function outline(s: Shape, f: Surfaces): RimPoint[] {
  const { front, rear, corner, arch } = s;
  const half: P2[] = [];
  const flat = f.widthAt(rear) - corner;
  for (let i = 0; i <= 12; i++) half.push([(flat * i) / 12, rear]);
  const zs = new Set<number>();
  for (let i = 1; i < 14; i++) zs.add(rear + corner * (1 - Math.cos((i / 14) * (Math.PI / 2))));
  for (let z = rear + corner; z <= front - corner; z += 0.035) zs.add(z);
  for (const a of [-f.axle, f.axle]) for (const e of [-arch - 0.001, -arch + 0.002, arch - 0.002, arch + 0.001]) zs.add(a + e);
  for (let i = 13; i > 0; i--) zs.add(front - corner * (1 - Math.cos((i / 14) * (Math.PI / 2))));
  for (const z of [...zs].sort((a, b) => a - b)) half.push([f.planX(z), z]);
  const nose = f.widthAt(front) - corner;
  for (let i = 12; i >= 0; i--) half.push([(nose * i) / 12, front]);

  const loop = [...half, ...half.slice(1, -1).reverse().map(([x, z]): P2 => [-x, z])].map(([x, z]) => ({ x, z: f.bow(x, z), z0: z }));
  let len = 0;
  return loop.map((p, i) => {
    const a = loop[(i - 1 + loop.length) % loop.length];
    const b = loop[(i + 1) % loop.length];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    if (i) len += Math.hypot(p.x - a.x, p.z - a.z);
    return { ...p, nx: (b.z - a.z) / l, nz: -(b.x - a.x) / l, s: len };
  });
}

type Pick = (p: RimPoint) => boolean;

/** 沿輪廓掃出一條帶狀面。pick 選取範圍；省略則繞一整圈。 */
function belt(loop: RimPoint[], rows: number, at: (p: RimPoint, v: number) => { off: number; y: number }, pick?: Pick) {
  let pts = [...loop, loop[0]];
  if (pick) {
    const start = loop.findIndex((p, i) => pick(p) && !pick(loop[(i - 1 + loop.length) % loop.length]));
    if (start < 0) return new THREE.BufferGeometry();
    pts = [];
    for (let i = start; pick(loop[i % loop.length]); i++) pts.push(loop[i % loop.length]);
  }
  return grid(
    Math.max(1, pts.length - 1),
    rows,
    (u, v) => {
      const p = pts[Math.round(u * (pts.length - 1))];
      const { off, y } = at(p, v);
      return [p.x + p.nx * off, y, p.z + p.nz * off];
    },
    (u, _v, q) => [pts[Math.round(u * (pts.length - 1))].s, q[1]],
  );
}

function tyreGeometry(r: number, width: number, rim: number): THREE.BufferGeometry {
  const w = width / 2;
  const pts = [
    [rim, -w * 0.82], [rim + 0.02, -w * 0.97], [r - 0.045, -w * 1.02], [r - 0.012, -w * 0.94], [r, -w * 0.76],
    [r, w * 0.76], [r - 0.012, w * 0.94], [r - 0.045, w * 1.02], [rim + 0.02, w * 0.97], [rim, w * 0.82],
  ].map(([a, b]) => new THREE.Vector2(a, b));
  const g = new THREE.LatheGeometry(pts, 48);
  // 貼圖的 v 改用胎寬位置，胎面落在 0.3~0.7
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const tread = Math.hypot(p.getX(i), p.getZ(i)) > r - 0.002;
    uv.setXY(i, uv.getX(i) * 22, tread ? 0.5 + (p.getY(i) / (w * 0.76)) * 0.2 : p.getY(i) > 0 ? 0.85 : 0.15);
  }
  return g.rotateZ(Math.PI / 2);
}

/** 鋁圈：圓盤上挖出與輻條數相同的梯形孔 */
function spokeGeometry(rim: number, count: number): THREE.BufferGeometry {
  const k = rim / 0.186;
  const s = new THREE.Shape().absarc(0, 0, 0.172 * k, 0, Math.PI * 2);
  const half = Math.PI / count;
  const outer = half - 0.02 / (0.15 * k) - 0.02;
  const inner = Math.max(0.05, half - 0.3 + 0.04 * (count - 5) * 0.4);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const hole = new THREE.Path();
    const pt = (r: number, d: number): P2 => [Math.cos(a + d) * r, Math.sin(a + d) * r];
    hole.moveTo(...pt(0.066 * k, -inner));
    hole.lineTo(...pt(0.152 * k, -outer));
    hole.absarc(0, 0, 0.152 * k, a - outer, a + outer);
    hole.lineTo(...pt(0.066 * k, inner));
    hole.closePath();
    s.holes.push(hole);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.028, bevelEnabled: true, bevelSize: 0.005, bevelThickness: 0.008, bevelSegments: 2, curveSegments: 12 });
  // 中心往內凹，做出深盤的感覺
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) - 0.03 * smoothstep(0.17 * k, 0.05, Math.hypot(p.getX(i), p.getY(i))));
  g.computeVertexNormals();
  return g.rotateY(Math.PI / 2); // 外側朝 +X
}

function materials() {
  const drops = dropletNormal();
  drops.repeat.set(5, 5);
  const named = <T extends THREE.Material>(name: string, m: T): T => {
    m.name = name;
    return m;
  };
  const paint = (name: string) =>
    named(name, new THREE.MeshPhysicalMaterial({
      color: 0xffffff, metalness: 0, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.04, side: THREE.DoubleSide,
      clearcoatNormalMap: drops, clearcoatNormalScale: new THREE.Vector2(0, 0),
    }));
  const std = (name: string, o: THREE.MeshStandardMaterialParameters) => named(name, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, ...o }));
  return {
    upper: paint('paint_upper'),
    lower: paint('paint_lower'),
    glass: named('glass', new THREE.MeshPhysicalMaterial({
      color: 0x18211e, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.42, envMapIntensity: 1.6,
      side: THREE.DoubleSide, depthWrite: false, normalMap: drops, normalScale: new THREE.Vector2(0, 0),
    })),
    black: std('trim', { color: 0x111214, roughness: 0.6 }),
    gloss: std('trim_gloss', { color: 0x08090a, roughness: 0.14 }),
    dark: std('interior', { color: 0x1b1c1f, roughness: 0.9 }),
    cloth: std('seat', { color: 0x3a3d45, roughness: 1 }),
    chrome: std('chrome', { color: 0xd8dbde, metalness: 1, roughness: 0.22 }),
    amber: std('indicator', { color: 0xe06a08, emissive: 0xff6a00, emissiveIntensity: 0.15, roughness: 0.3 }),
    tail: std('tail_light', { color: 0x7c0a0a, emissive: 0xff0402, emissiveIntensity: 0.25, roughness: 0.25 }),
    reverse: std('reverse_light', { color: 0xdddddd, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.3 }),
    lens: std('headlight_lens', { color: 0xe8eef0, emissive: 0xfff0d2, emissiveIntensity: 0, roughness: 0.12, metalness: 0.3 }),
    drl: std('drl', { color: 0xf4f6ff, emissive: 0xeef2ff, emissiveIntensity: 1.6, roughness: 0.2 }),
    grille: std('grille', { color: 0x1e2022, roughness: 0.5, metalness: 0.4 }),
    carbon: std('carbon', { color: 0x16171a, roughness: 0.28, metalness: 0.2 }),
  };
}

/** 只有坐進車內才看得到的零件 */
export const CABIN_PARTS = new Set(['gauge_face', 'gauge_ring', 'needle', 'needle_hub', 'vent', 'unit_screen', 'unit_frame', 'knob', 'console', 'headliner', 'switch', 'pedal', 'visor', 'speaker', 'glovebox', 'paddle', 'shift_plate', 'door_trim', 'door_pull', 'mirror_inner', 'mirror_inner_glass', 'mirror_inner_stem', 'steering_mark', 'seat_slot', 'headrest_post', 'interior_strip', 'binnacle', 'steering_column']);
/** 貼近看才分得出來的外部零件，畫質較低時不畫 */
export const FINE_PARTS = new Set(['tyre_text', 'brake_hat', 'caliper', 'antenna']);

export function buildCar(car: CarSpec): THREE.Group {
  const s = car.shape;
  const f = surfaces(car);
  const { axle, wheelY, beltY, roofY, cabinX, widthAt, tuck, planX, bow, sillY, edgeX, deckY } = f;
  const { front, rear, cowl, hatchEnd, roofFront, roofRear, split, arch } = s;
  const m = materials();
  const top = s.roofPaint === 'black' ? m.gloss : m.upper;

  const root = new THREE.Group();
  const body = new THREE.Group();
  body.position.y = groundOf(car);
  root.add(body);

  const add = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = body) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    parent.add(mesh);
    return mesh;
  };
  const box = (name: string, size: P3, at: P3, mat: THREE.Material, parent?: THREE.Object3D) =>
    add(name, new THREE.BoxGeometry(...size).translate(...at), mat, parent);

  // ── 車身外殼 ─────────────────────────────
  const loop = outline(s, f);
  const wall = (lo: (z: number) => number, hi: (z: number) => number) =>
    belt(loop, 10, (p, v) => {
      const y = lerp(lo(p.z0), hi(p.z0), v);
      return { off: tuck(y), y };
    });
  const mid = (z: number) => Math.max(split, sillY(z));
  add('body_lower', wall(sillY, mid), m.lower);
  add('body_upper', wall(mid, beltY), m.upper);
  // 上緣往內折一圈，補滿側面與引擎蓋、行李箱之間的縫
  add('body_rim', belt(loop, 2, (p, v) => ({ off: tuck(beltY(p.z0)) - v * 0.05, y: beltY(p.z0) - v * 0.004 }), (p) => p.z0 > cowl + 0.02 || p.z0 < hatchEnd), m.upper);

  /** 凸出的飾條或保險桿：斷面為圓角矩形，上緣不超過腰線 */
  const moulding = (y0: number, y1: number, depth: number, pick?: Pick, round = 0.02) => {
    const section: P2[] = [[-0.01, y0], [depth - round, y0], [depth, y0 + round], [depth, y1 - round], [depth - round, y1], [-0.01, y1]];
    return belt(loop, section.length - 1, (p, v) => {
      const [off, y] = section[Math.round(v * (section.length - 1))];
      const yy = Math.min(y, beltY(p.z0) - 0.012);
      return { off: tuck(yy) + off, y: yy };
    }, pick);
  };
  const nose = (x0: number, x1: number, side: number): Pick => (p) => p.z0 > front - 0.5 && p.x * side >= x0 && p.x * side <= x1;
  const stern = (x0: number, x1: number, side: number): Pick => (p) => p.z0 < rear + 0.5 && p.x * side >= x0 && p.x * side <= x1;
  const across = (end: 1 | -1, half: number): Pick => (p) => (end > 0 ? p.z0 > Math.max(front - 0.5, axle + arch + 0.02) : p.z0 < Math.min(rear + 0.5, -axle - arch - 0.02)) && Math.abs(p.x) < half;
  /** 把零件貼在車頭或車尾表面，面朝外 */
  const mount = (mesh: THREE.Mesh, end: 1 | -1, x: number, y: number, out: number) => {
    let best = loop[0];
    for (const p of loop) if (p.z0 * end > 0 && p.x * x >= 0 && Math.abs(p.x - x) + Math.abs(p.z0 - (end > 0 ? front : rear)) < Math.abs(best.x - x) + Math.abs(best.z0 - (end > 0 ? front : rear))) best = p;
    const off = tuck(y) + out;
    mesh.position.set(best.x + best.nx * off, y, best.z + best.nz * off);
    mesh.rotation.y = Math.atan2(best.nx, best.nz);
  };

  const inset = (z: number) => -tuck(beltY(z));
  const deck = (z0: number, z1: number, crown: number) =>
    grid(24, 28, (u, v) => {
      const z = lerp(z0, z1, v);
      const x = (u * 2 - 1) * edgeX(z);
      // 端點的位置往內縮，但高度取真正邊緣的高度，才會和側面上緣齊平
      const end = z1 > 0 ? inset(front) * v : -inset(rear) * (1 - v);
      return [x, deckY(x, z + end, crown), bow(x, z)];
    });
  add('hood', deck(cowl, front - inset(front), s.hoodCrown), m.upper);
  // 擋風玻璃下的蓋板：補滿引擎蓋弧形後緣與防火牆之間的空隙，車內才不會看到引擎室
  add('cowl_panel', grid(24, 1, (u, v) => {
    const x = (u * 2 - 1) * edgeX(cowl) * 0.97;
    return v < 0.5 ? [x, beltY(cowl) - 0.05, cowl - 0.02] : [x, deckY(x, cowl) - 0.004, bow(x, cowl) + 0.012];
  }), Object.assign(m.dark.clone(), { side: THREE.DoubleSide, name: 'cowl' }));
  add('rear_deck', deck(rear + inset(rear), hatchEnd, s.hoodCrown * 0.6), m.upper);
  for (const k of [-1, 1])
    add('shoulder', grid(2, 40, (u, v) => {
      const z = lerp(hatchEnd, cowl, v);
      return [k * lerp(edgeX(z), s.cabin[0] - 0.015, u), beltY(z) + u * 0.006, z];
    }), m.upper);

  /** 貼在引擎蓋上的一片 */
  const deckPatch = (x: number, z: number, w: number, d: number, out: number) =>
    grid(8, 6, (u, v) => {
      const px = x + (u - 0.5) * w;
      const pz = z + (v - 0.5) * d;
      return [px, deckY(px, pz) + out, pz];
    });
  for (const h of s.hoodVents ?? []) {
    add('hood_vent', deckPatch(h.x, h.z, h.w, h.d, 0.004), m.black);
    for (let i = 0; i < 4; i++) add('hood_louver', deckPatch(h.x, h.z + (i / 3 - 0.5) * (h.d - 0.03), h.w, 0.012, 0.011), m.upper);
  }

  // 輪拱、腰線、車門
  for (const k of [-1, 1]) {
    for (const z of [-axle, axle]) {
      const lip = new THREE.TorusGeometry(arch + 0.004, 0.014, 8, 28, Math.PI).rotateY(Math.PI / 2);
      add('arch_lip', lip.translate(k * (widthAt(z) - 0.018), wheelY, z), s.bumper.black ? m.black : m.lower);
      const liner = new THREE.CylinderGeometry(arch + 0.004, arch + 0.004, 0.34, 24, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(Math.PI / 2);
      add('wheel_well', liner.translate(k * (widthAt(z) - 0.19), wheelY, z), m.black);
    }
    const strip = (name: string, y0: number, y1: number, out: number, mat: THREE.Material) =>
      add(name, grid(16, 1, (u, v) => {
        const z = lerp(-axle + arch, axle - arch, u);
        const y = lerp(y0, y1, v);
        return [k * (planX(z) + tuck(y) + out), y, z];
      }), mat);
    if (s.waistline) strip('waistline', split - 0.007, split + 0.007, 0.004, m.chrome);
    if (s.skirts) {
      add('side_skirt', moulding(s.sill - 0.03, s.sill + 0.05, 0.03, (p) => p.x * k > 0 && Math.abs(p.z0) < axle - arch + 0.02, 0.01), m.black);
    }
    for (const z of s.doors)
      add('door_gap', grid(1, 12, (u, v) => {
        const y = lerp(s.sill + 0.05, beltY(z), v);
        return [k * (planX(z) + tuck(y) + 0.0015), y, z + (u - 0.5) * 0.009];
      }), m.black);
    for (const z of s.doors.slice(1)) {
      const y = beltY(z) - 0.1;
      const h = box('door_handle', [0.02, 0.03, 0.14], [0, 0, 0], s.smooth ? m.upper : m.black);
      h.position.set(k * (planX(z + 0.14) + tuck(y) + 0.006), y, z + 0.14);
    }
    if (s.decal) {
      const decal = new THREE.Mesh(
        new THREE.PlaneGeometry(0.62, 0.075),
        new THREE.MeshStandardMaterial({ map: textTexture(s.decal, { w: 512, h: 64, color: '#e9e9e4', font: 'italic 800 54px "Arial Narrow", Arial, sans-serif' }), transparent: true, roughness: 0.5 }),
      );
      decal.name = 'side_decal';
      decal.position.set(k * (planX(0) + 0.011), 0.4, 0);
      decal.rotation.y = (k * Math.PI) / 2;
      body.add(decal);
    }
  }

  // ── 車頭 ────────────────────────────────
  const { bumper } = s;
  const bumperMat = bumper.black ? m.black : m.upper;
  add('front_bumper', moulding(...bumper.front, bumper.depth, across(1, 9)), bumperMat);
  add('front_lip', moulding(s.sill - 0.01, s.sill + (s.splitter ? 0.022 : 0.03), bumper.depth + (s.splitter ? 0.055 : -0.012), across(1, 9), 0.008), m.black);
  for (const o of s.graphics ? [] : s.mouths) {
    const overlap = o.y[0] < bumper.front[1] && o.y[1] > bumper.front[0];
    const out = (overlap ? bumper.depth : 0) + 0.004;
    const c = (o.y[0] + o.y[1]) / 2;
    const h = (o.y[1] - o.y[0]) / 2;
    const opening = (y0: number, y1: number, extra: number, w: number) =>
      belt(loop, 6, (p, v) => {
        const k = Math.pow(Math.max(0, 1 - Math.abs(p.x / o.w) ** (o.oval ? 2 : 7)), o.oval ? 0.5 : 0.3);
        const y = c + lerp(y0, y1, v) * h * k;
        return { off: tuck(y) + out + extra, y };
      }, across(1, w));
    add('air_intake', opening(-1, 1, 0, o.w), m.black);
    if (o.mesh) for (let i = -1; i <= 1; i++) add('grille_bar', opening(i * 0.5 - 0.05, i * 0.5 + 0.05, 0.004, o.w * 0.97), s.smooth ? m.gloss : m.chrome);
  }

  if (s.popup) {
    // 升降式頭燈：樞軸在後緣，繞 X 軸轉負角度翻起
    const { x, z, w, d } = s.popup;
    for (const k of [-1, 1]) {
      const hinge = new THREE.Group();
      hinge.position.set(k * x, deckY(x, z) + 0.007, z);
      hinge.rotation.set(Math.atan2(deckY(x, z) - deckY(x, z + d), d), 0, Math.atan2(deckY(x + 0.08, z) - deckY(x - 0.08, z), 0.16) * k);
      const pivot = new THREE.Group();
      pivot.name = k > 0 ? 'headlight_L' : 'headlight_R';
      hinge.add(pivot);
      body.add(hinge);
      box('headlight_lid', [w, 0.012, d], [0, 0.004, d / 2], m.upper, pivot);
      // 楔形燈殼：翻起後燈面剛好朝前
      const depth = 0.16;
      const wedge = new THREE.Shape([
        new THREE.Vector2(0, 0),
        new THREE.Vector2(d, 0),
        new THREE.Vector2(d - Math.sin(HEADLIGHT_OPEN) * depth, -Math.cos(HEADLIGHT_OPEN) * depth),
      ]);
      add('headlight_pod', new THREE.ExtrudeGeometry(wedge, { depth: w - 0.02, bevelEnabled: false }).translate(0, 0, -(w - 0.02) / 2).rotateY(-Math.PI / 2), m.black, pivot);
      const face = new THREE.Group();
      face.position.set(0, -Math.cos(HEADLIGHT_OPEN) * 0.078, d - Math.sin(HEADLIGHT_OPEN) * 0.078);
      face.rotation.x = HEADLIGHT_OPEN;
      pivot.add(face);
      box('headlight_bezel', [w - 0.03, 0.14, 0.012], [0, 0, 0], m.chrome, face);
      if (s.smooth) add('headlight_lens', new THREE.CylinderGeometry(0.06, 0.06, 0.016, 24).rotateX(Math.PI / 2).translate(0, 0, 0.005), m.lens, face);
      else box('headlight_lens', [w - 0.07, 0.11, 0.014], [0, 0, 0.005], m.lens, face);
      const line = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w + 0.012, 0.001, d + 0.012)), new THREE.LineBasicMaterial({ color: 0x18181a }));
      line.position.set(0, 0.002, d / 2);
      hinge.add(line);
    }
    for (const k of [-1, 1]) mount(add('indicator', new THREE.BoxGeometry(0.17, 0.05, 0.02), m.amber), 1, k * s.halfWidth * 0.66, bumper.front[0] - (s.smooth ? -0.06 : 0.045), s.smooth ? bumper.depth : 0.004);
  } else if (s.lamps && !s.graphics) {
    const { x, y } = s.lamps;
    const r = Math.min(0.058, (y[1] - y[0]) * 0.42);
    for (const k of [-1, 1]) {
      add('headlight_housing', moulding(y[0], y[1], 0.012, nose(x[0], x[1], k), 0.006), m.gloss);
      for (const t of [0.22, 0.52]) {
        const px = k * lerp(x[0], x[1], t);
        mount(add('headlight_ring', new THREE.TorusGeometry(r, 0.008, 8, 24), m.chrome), 1, px, (y[0] + y[1]) / 2, 0.016);
        mount(add('headlight_lens', new THREE.CylinderGeometry(r * 0.9, r * 0.9, 0.012, 24).rotateX(Math.PI / 2), m.lens), 1, px, (y[0] + y[1]) / 2, 0.014);
      }
      mount(add('indicator', new THREE.BoxGeometry(0.05, (y[1] - y[0]) * 0.6, 0.012), m.amber), 1, k * lerp(x[0], x[1], 0.82), (y[0] + y[1]) / 2, 0.012);
    }
  }

  // ── 車尾 ────────────────────────────────
  add('rear_bumper', moulding(...bumper.rear, bumper.depth, across(-1, 9)), bumperMat);
  const t = s.tail;
  const ty = (t.y[0] + t.y[1]) / 2;
  if (s.graphics) buildGraphics(s, m, loop, f, add);
  else if (t.style === 'bar') {
    add('tail_frame', moulding(t.y[0] - 0.015, t.y[1] + 0.015, 0.006, across(-1, t.x[1] + 0.03), 0.003), m.black);
    if (t.x[0] === 0) add('tail_lamp', moulding(...t.y, 0.03, across(-1, t.x[1]), 0.004), m.tail);
  }
  for (const k of s.graphics ? [] : [-1, 1]) {
    if (t.style === 'rounds') {
      add('tail_frame', moulding(t.y[0] - 0.012, t.y[1] + 0.012, 0.008, stern(t.x[0] - 0.03, t.x[1], k), 0.004), m.gloss);
      const r = (t.y[1] - t.y[0]) / 2;
      (t.xs ?? []).forEach((x, i) => {
        // 最內側的圓燈是倒車燈
        mount(add('tail_lamp', new THREE.CylinderGeometry(r, r, 0.03, 28).rotateX(Math.PI / 2), i ? m.tail : m.reverse), -1, k * x, ty, 0.012);
        mount(add('tail_ring', new THREE.TorusGeometry(r, 0.006, 8, 28), m.black), -1, k * x, ty, 0.028);
      });
    } else {
      if (t.style === 'blocks') add('tail_frame', moulding(t.y[0] - 0.012, t.y[1] + 0.012, 0.01, stern(t.x[0] - 0.015, t.x[1] + 0.015, k), 0.004), m.gloss);
      if (t.x[0] > 0) add('tail_lamp', moulding(...t.y, 0.022, stern(t.x[0], t.x[1], k), 0.006), m.tail);
      mount(add('reverse_lamp', new THREE.BoxGeometry(0.1, (t.y[1] - t.y[0]) * 0.36, 0.014), m.reverse), -1, k * lerp(t.x[0], t.x[1], t.x[0] ? 0.25 : 0.5), ty, t.x[0] ? 0.024 : 0.032);
      if (!t.x[0]) for (const x of [0.25, 0.47]) mount(add('tail_divider', new THREE.BoxGeometry(0.01, t.y[1] - t.y[0], 0.014), m.black), -1, k * x, ty, 0.028);
    }
  }
  const number = `${car.name.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase()}T-0${car.order}86`;
  for (const [name, y, z] of [['rear_plate', s.plate.rear, rear - 0.012 - (s.plate.rear < bumper.rear[1] ? bumper.depth : 0)], ['front_plate', s.plate.front, front + bumper.depth + 0.012]] as const) {
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.34, 0.12),
      new THREE.MeshStandardMaterial({ map: textTexture(number, { w: 512, h: 180, color: '#14181c', bg: '#f0f0ea', font: '800 112px Arial, sans-serif' }), roughness: 0.5, side: THREE.DoubleSide }),
    );
    plate.name = name;
    plate.position.set(0, y, z);
    if (z < 0) plate.rotation.y = Math.PI;
    body.add(plate);
  }
  const steel = new THREE.MeshStandardMaterial({ color: 0x9a9ea2, metalness: 1, roughness: 0.35, side: THREE.DoubleSide });
  s.exhausts.forEach((x, i) => {
    const r = s.smooth ? 0.045 : 0.032;
    const z = bow(x, rear);
    add('tailpipe', new THREE.CylinderGeometry(r, r, 0.2, 18, 1, true).rotateX(Math.PI / 2).translate(x, 0.25, z + 0.02), steel);
    const tip = new THREE.Object3D();
    tip.name = i ? `exhaust_${i + 1}` : 'exhaust';
    tip.position.set(x, 0.25, z - 0.09);
    body.add(tip);
  });

  if (s.wing) body.add(buildWing(s, m, f, add, box));

  // ── 座艙 ────────────────────────────────
  /** 座艙側面的一塊：四角的 z，以及離腰線、車頂線的距離 */
  const sidePatch = (k: number, bottom: P2, up: P2, low: number, high: number, out = 0) =>
    grid(12, 8, (u, v) => {
      const z = lerp(lerp(bottom[0], bottom[1], u), lerp(up[0], up[1], u), v);
      const y = lerp(beltY(z) + low, Math.max(roofY(z) - high, beltY(z) + low), v);
      return [k * (cabinX(y) + out), y, z];
    });
  /** 前擋與後擋玻璃：t 沿輪廓由下往上 */
  const screen = (z0: number, z1: number, gap: number, t0: number, t1: number, bulge: number, out = 0) =>
    grid(14, 10, (u, v) => {
      const z = lerp(z0, z1, lerp(t0, t1, v));
      const y = roofY(z) + out;
      const x = (u * 2 - 1) * (cabinX(y) - gap);
      return [x, y, z + bulge * (1 - x ** 2 / 0.5)];
    });
  const post = (k: number, z0: number, z1: number, gap: number, bulge: number, mat: THREE.Material) =>
    add('pillar', grid(2, 12, (u, v) => {
      const z = lerp(z0, z1, v);
      const y = roofY(z) + 0.001;
      const x = cabinX(y) - gap * u;
      return [k * x, y, z + bulge * (1 - x ** 2 / 0.5)];
    }), mat);
  add('windshield', screen(cowl, roofFront, 0.035, 0.03, 0.95, 0.05), m.glass);
  add('windshield_frame', screen(cowl, roofFront, 0, 0, 0.04, 0.05, 0.002), m.black);
  for (const k of [-1, 1]) post(k, cowl, roofFront, 0.04, 0.05, s.open ? m.upper : m.black);

  if (s.open) {
    add('windshield_frame', screen(cowl, roofFront, 0, 0.94, 1.03, 0.05, 0.004), m.upper);
    // 收起的軟頂與防滾架
    const y = beltY(hatchEnd);
    add('soft_top', new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(s.cabin[0] - 0.02, 0.09, 0.2).translate(0, y, hatchEnd - 0.02), m.dark);
    for (const k of [-1, 1]) add('roll_bar', new THREE.TorusGeometry(0.17, 0.018, 10, 24, Math.PI).translate(k * 0.35, y + 0.03, hatchEnd + 0.13), m.black);
  } else {
    const w = s.windows;
    const last = w[w.length - 1];
    for (const k of [-1, 1]) {
      w.forEach(([bf, br, tf, tr], i) => {
        add('door_window', sidePatch(k, [bf, br], [tf, tr], 0.014, 0.045, -0.004), m.glass);
        const next = w[i + 1];
        if (next) add('b_pillar', sidePatch(k, [br, next[0]], [tr, next[2]], 0, 0, 0.002), m.black);
      });
      add('c_pillar', sidePatch(k, [last[1], hatchEnd], [last[3], hatchEnd], 0, 0), s.roofPaint === 'black' ? m.gloss : m.upper);
      add('window_frame', grid(40, 1, (u, v) => {
        // 車窗上緣的黑色窗框，前端一路接到 A 柱
        const z = lerp(cowl, last[3] - 0.02, u);
        const y = Math.max(beltY(z), roofY(z) - (1 - v) * 0.052);
        return [k * (cabinX(y) + 0.002), y, z];
      }), m.black);
      add('window_frame', grid(30, 1, (u, v) => {
        const z = lerp(cowl, last[1], u);
        const y = beltY(z) - 0.002 + v * 0.018;
        return [k * (cabinX(y) + 0.003), y, z];
      }), m.black);
      post(k, hatchEnd, roofRear, 0.065, -0.03, top);
    }
    add('hatch_glass', screen(hatchEnd, roofRear, 0.06, 0.1, 0.93, -0.03), m.glass);
    add('hatch_frame', screen(hatchEnd, roofRear, 0, 0, 0.1, -0.03, 0.001), m.upper);
    add('hatch_frame', screen(hatchEnd, roofRear, 0, 0.93, 1, -0.03, 0.001), m.black);
    const roof = (z0: number, z1: number, x0: number, x1: number, out: number) =>
      grid(14, 18, (u, v) => {
        const z = lerp(z0, z1, v);
        const k = lerp(x0, x1, u);
        const y = roofY(z);
        const x = k * cabinX(y);
        // 前後緣跟著玻璃的弧度走
        const edge = (0.05 * smoothstep(roofFront - 0.33, roofFront, z) - 0.03 * smoothstep(roofRear + 0.36, roofRear, z)) * (1 - x ** 2 / 0.5);
        return [x, y + out + 0.012 * (1 - k ** 4) * smoothstep(roofFront, roofFront - 0.13, z) * smoothstep(roofRear, roofRear + 0.16, z), z + edge];
      });
    add('roof', roof(roofRear, roofFront, -1, 1, 0), top);
    if (s.roofPaint === 'ttop') {
      // 可拆式硬頂：整片深色面板與四周的接縫
      add('targa_seam', roof(roofFront - 0.52, roofFront - 0.06, -0.97, 0.97, 0.003), m.black);
      add('targa_panel', roof(roofFront - 0.5, roofFront - 0.08, -0.93, 0.93, 0.006), m.gloss);
    }
  }

  const beltAt = beltY(cowl);
  // 後照鏡：從車門上緣（A 柱底）伸出，鏡面朝後
  const mirror = s.mirror ?? { z: cowl - 0.2, style: s.smooth ? 'aero' : 'classic' };
  for (const k of [-1, 1]) {
    const mz = mirror.z;
    const by = beltY(mz);
    const side = planX(mz) + tuck(by);
    const reach = mirror.style === 'stalk' ? 0.17 : 0.13;
    const my = by + (mirror.y ?? 0.085);
    const g = new THREE.Group();
    g.position.set(k * (side + reach), my, mz);
    g.rotation.y = k * -0.08; // 略朝向駕駛
    body.add(g);
    const shell = mirror.style === 'classic' ? m.black : m.upper;
    if (mirror.style === 'classic') {
      add('mirror', new RoundedBoxGeometry(0.16, 0.095, 0.07, 2, 0.015), shell, g);
      add('mirror_stem', new THREE.BoxGeometry(reach - 0.06, 0.035, 0.06).translate((-k * (reach - 0.02)) / 2 - k * 0.02, -0.035, 0.005), m.black, g);
    } else {
      // 水滴形外殼：前面圓、後面平
      add('mirror', new THREE.SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(0.09, 0.052, 0.07).translate(0, 0, -0.022), shell, g);
      add('mirror', new THREE.CylinderGeometry(1, 1, 0.012, 24).rotateX(Math.PI / 2).scale(0.09, 0.052, 1).translate(0, 0, -0.028), m.black, g);
      if (mirror.style === 'stalk')
        for (const dz of [-0.01, 0.025]) add('mirror_stem', new THREE.CylinderGeometry(0.008, 0.01, reach - 0.04, 8).rotateZ(Math.PI / 2).translate((-k * (reach - 0.04)) / 2 - k * 0.03, -0.035, dz), m.black, g);
      else {
        // 車門上的三角底座與短支臂
        add('mirror_stem', new RoundedBoxGeometry(reach - 0.04, 0.03, 0.07, 2, 0.012).translate((-k * (reach - 0.04)) / 2 - k * 0.025, -0.04, 0.01), shell, g);
        add('mirror_base', new THREE.BoxGeometry(0.02, 0.06, 0.16).translate(-k * (reach - 0.005), -0.07, 0.02), m.black, g);
      }
    }
    add('mirror_glass', new THREE.PlaneGeometry(0.15, 0.08).rotateY(Math.PI).translate(0, 0, mirror.style === 'classic' ? -0.036 : -0.035), m.chrome, g);
  }

  // 雨刷：軸心在玻璃下緣，繞玻璃的法線擺動
  const lean = Math.atan2(roofFront - cowl, roofY(roofFront) - beltAt);
  [0.56, -0.06].forEach((x, i) => {
    const pivot = new THREE.Group();
    pivot.name = `wiper_${i}`;
    pivot.position.set(x, beltAt + 0.025, cowl + 0.055);
    pivot.rotation.x = lean;
    box('wiper_arm', [0.3, 0.008, 0.01], [-0.15, 0, 0.012], m.black, pivot);
    box('wiper_blade', [0.46, 0.014, 0.012], [-0.27, 0.004, 0.004], m.black, pivot);
    body.add(pivot);
  });
  // 天線：後葉子板上的伸縮桿
  add('antenna', new THREE.CylinderGeometry(0.0018, 0.003, 0.62, 6).translate(0, 0.31, 0).rotateX(-0.35), m.chrome).position.set(-(s.halfWidth - 0.14), beltY(-axle - 0.1) + 0.004, -axle - 0.1);
  if (!s.open)
    add('headliner', grid(8, 10, (u, v) => {
      const z = lerp(roofRear + 0.02, roofFront - 0.02, v);
      const y = roofY(z) - 0.022;
      return [(u * 2 - 1) * (cabinX(y) - 0.012), y, z];
    }), m.dark);

  buildInterior(car, m, body, add, box, beltAt, beltY, roofY, cabinX);
  buildWheels(car, m, root, add);

  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const seeThrough = o.material === m.glass || o.name === 'side_decal';
    // 小零件的影子看不出來，每一級陰影都畫卻很花時間
    o.castShadow = !seeThrough && !CABIN_PARTS.has(o.name) && !FINE_PARTS.has(o.name) && o.name !== 'lug_nut';
    o.receiveShadow = !seeThrough;
    if (o.material === m.glass) o.renderOrder = 30; // 在雲海之後畫
  });
  return root;
}

type Mats = ReturnType<typeof materials>;
type Add = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, parent?: THREE.Object3D) => THREE.Mesh;
type Box = (name: string, size: P3, at: P3, mat: THREE.Material, parent?: THREE.Object3D) => THREE.Mesh;

function buildWing(s: Shape, m: Mats, f: Surfaces, add: Add, box: Box): THREE.Group {
  const wing = s.wing!;
  const g = new THREE.Group();
  g.name = 'spoiler';
  /** 沿車寬掃出的翼面；lift 為各位置的抬升 */
  const blade = (chord: number, thick: number, lift: (k: number) => number, mat: THREE.Material) =>
    add('spoiler_wing', grid(36, 14, (u, v) => {
      const k = u * 2 - 1;
      const a = v * Math.PI * 2;
      const c = Math.cos(a);
      return [(k * wing.w) / 2, wing.y + lift(k) + Math.sin(a) * thick * (0.7 + 0.3 * c) - c * chord * 0.06, wing.z + (c * chord) / 2 - 0.05 * k * k];
    }), mat, g);
  if (wing.style === 'hoop') {
    blade(0.2, 0.017, (k) => (wing.h ?? 0.25) * Math.pow(Math.max(0, 1 - Math.abs(k) ** 7), 0.8), m.upper);
    for (const k of [-1, 1]) box('spoiler_foot', [0.07, 0.1, 0.24], [k * (wing.w / 2 - 0.03), f.beltY(wing.z) - 0.02, wing.z - 0.02], m.upper, g);
  } else if (wing.style === 'high') {
    blade(0.24, 0.016, () => 0, m.upper);
    for (const k of [-1, 1]) {
      box('spoiler_plate', [0.014, 0.13, 0.27], [(k * wing.w) / 2, wing.y - 0.01, wing.z - 0.05], m.gloss, g);
      const foot = f.beltY(wing.z);
      box('spoiler_stand', [0.022, wing.y - foot, 0.13], [k * wing.w * 0.33, (wing.y + foot) / 2, wing.z + 0.01], m.upper, g);
    }
  } else {
    blade(0.2, 0.014, () => 0, s.roofPaint === 'black' ? m.gloss : m.upper);
    const foot = Math.max(f.beltY(wing.z), wing.y - 0.12);
    if (wing.y < f.beltY(wing.z) + 0.2) for (const k of [-1, 1]) box('spoiler_stand', [0.03, wing.y - foot + 0.03, 0.1], [k * wing.w * 0.4, (wing.y + foot) / 2, wing.z + 0.01], m.upper, g);
  }
  return g;
}

/** 沒有指定內裝時依年代推測 */
function interiorOf(car: CarSpec): Interior {
  if (car.shape.interior) return car.shape.interior;
  const retro = !car.shape.smooth || !!car.shape.popup;
  return { dash: retro ? 'retro' : 'modern', color: 0x1b1c1f, seat: 0x3a3d45, trim: 0x2a2b2e, seats: retro ? 'cloth' : 'sport', wheel: retro ? 'four' : 'three', shifter: 'manual' };
}

function buildInterior(car: CarSpec, m: Mats, body: THREE.Group, add: Add, box: Box, beltAt: number, beltY: (z: number) => number, roofY: (z: number) => number, cabinX: (y: number) => number): void {
  const s = car.shape;
  const style = interiorOf(car);
  const dy = beltAt - 0.875;
  const dz = s.cowl - 0.6;
  const half = s.cabin[0] - 0.02;
  const back = Math.max(s.open ? s.hatchEnd + 0.03 : s.hatchEnd, s.rear + s.corner + 0.12);
  const length = s.cowl - back;
  // 內裝顏色
  m.dark.color.setHex(style.color);
  m.cloth.color.setHex(style.seat);
  // 飾板：新車是金屬、跑車是碳纖維；trim 是點綴色（方向盤標記、座椅中間）
  const accent = style.dash === 'race' ? m.carbon : Object.assign(new THREE.MeshStandardMaterial({ color: style.dash === 'modern' ? 0x5a5c60 : 0x2c2d30, roughness: 0.4, metalness: style.dash === 'modern' ? 0.7 : 0.1, side: THREE.DoubleSide }), { name: 'interior_trim' });
  const highlight = Object.assign(new THREE.MeshStandardMaterial({ color: style.trim, roughness: 0.6, side: THREE.DoubleSide }), { name: 'interior_highlight' });
  const soft = Object.assign(new THREE.MeshStandardMaterial({ color: new THREE.Color(style.color).multiplyScalar(1.25), roughness: 0.95, side: THREE.DoubleSide }), { name: 'interior_soft' });
  const rbox = (name: string, size: P3, at: P3, mat: THREE.Material, r = 0.02, parent: THREE.Object3D = body) => {
    const mesh = add(name, new RoundedBoxGeometry(size[0], size[1], size[2], 2, Math.min(r, Math.min(...size) / 2 - 0.001)), mat, parent);
    mesh.position.set(...at);
    return mesh;
  };

  box('floor', [half * 1.95, 0.03, length], [0, 0.24, (s.cowl + back) / 2], m.dark);
  box('chassis', [0.94, 0.2, s.front - s.rear - 0.4], [0, 0.29, (s.front + s.rear) / 2], m.dark);
  box('firewall', [half * 2, beltAt - 0.27, 0.03], [0, (beltAt + 0.23) / 2, s.cowl], m.dark);
  if (s.open) box('bulkhead', [half * 2, beltAt - 0.27, 0.03], [0, (beltAt + 0.23) / 2, back], m.dark);
  else box('cargo_floor', [half * 1.85, 0.03, 0.75], [0, 0.72 + dy, Math.min(back + 0.36, s.cowl - 1.6)], m.dark);

  // ── 儀表板：斷面由面向駕駛的下緣、上緣，往前接到擋風玻璃底 ──
  const top = 0.885 + dy;
  const section: P2[] =
    style.dash === 'retro'
      ? [[0.26, 0.66], [0.25, 0.8], [0.27, top - dy], [0.5, top - dy + 0.005], [0.62, top - dy]]
      : [[0.3, 0.64], [0.25, 0.76], [0.26, 0.84], [0.32, top - dy], [0.5, top - dy + 0.01], [0.62, top - dy - 0.005]];
  const dash = grid(24, section.length - 1, (u, v) => {
    const x = (u * 2 - 1) * half * 0.985;
    const [z, y] = section[Math.round(v * (section.length - 1))];
    // 兩端往後收，貼到車門
    const curl = style.dash === 'modern' ? 0.03 * Math.abs(u * 2 - 1) ** 3 : 0;
    return [x, y + dy, z + dz - curl];
  });
  add('dashboard', dash, m.dark);
  add('dashboard', grid(24, 1, (u, v) => [(u * 2 - 1) * half * 0.985, top - 0.004, lerp(0.62, s.cowl - dz + 0.02, v) + dz]), m.dark);
  // 飾條：橫貫儀表板（新車是金屬或碳纖維，跑車是麂皮色）
  if (style.dash !== 'retro')
    add('interior_strip', grid(24, 1, (u, v) => [(u * 2 - 1) * half * 0.96, 0.775 + dy + v * 0.035, 0.252 + dz - v * 0.004]), accent);
  // 手套箱縫
  box('glovebox', [0.36, 0.004, 0.004], [-0.42, 0.7 + dy, 0.262 + dz], m.black);

  // 儀表罩：新車圓弧、老車方形
  if (style.dash === 'retro') {
    box('binnacle', [0.34, 0.02, 0.17], [0.36, 0.98 + dy, 0.31 + dz], m.dark);
    box('binnacle', [0.34, 0.15, 0.02], [0.36, 0.905 + dy, 0.26 + dz], m.black);
    for (const k of [-1, 1]) box('binnacle', [0.02, 0.1, 0.12], [0.36 + k * 0.17, 0.93 + dy, 0.31 + dz], m.dark);
  } else {
    const hood = add('binnacle', new THREE.CylinderGeometry(0.13, 0.13, 0.17, 24, 1, true, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2).scale(1.25, 0.55, 1), m.dark);
    hood.position.set(0.36, 0.9 + dy, 0.33 + dz);
    box('binnacle', [0.3, 0.14, 0.02], [0.36, 0.905 + dy, 0.26 + dz], m.black);
  }
  // 儀表：面向駕駛，指針由 CarVisual 轉動
  const cluster = new THREE.Group();
  cluster.position.set(0.36, 0.905 + dy, 0.244 + dz);
  cluster.rotation.y = Math.PI;
  const dials = [
    { name: 'needle_speed', x: -0.062, map: dialTexture({ max: speedoMax, step: 20, label: 'km/h' }) },
    { name: 'needle_rpm', x: 0.062, map: dialTexture({ max: tachoMax(car), step: 1000, divide: 1000, label: 'x1000 rpm', red: car.engine.redline }) },
  ];
  const pointer = Object.assign(new THREE.MeshStandardMaterial({ color: 0xff5a1c, emissive: 0xff4a10, emissiveIntensity: 0.9 }), { name: 'gauge_needle' });
  for (const d of dials) {
    const face = add('gauge_face', new THREE.CircleGeometry(0.054, 40), Object.assign(new THREE.MeshStandardMaterial({ map: d.map, emissive: 0xffffff, emissiveMap: d.map, emissiveIntensity: 0.35, roughness: 0.6 }), { name: 'gauge' }), cluster);
    face.position.set(d.x, 0, 0);
    add('gauge_ring', new THREE.TorusGeometry(0.055, 0.003, 8, 40), style.dash === 'retro' ? m.gloss : m.chrome, cluster).position.set(d.x, 0, 0.002);
    const needle = new THREE.Group();
    needle.name = d.name;
    needle.position.set(d.x, 0, 0.004);
    add('needle', new THREE.BoxGeometry(0.0026, 0.05, 0.001).translate(0, 0.019, 0), pointer, needle);
    add('needle_hub', new THREE.CylinderGeometry(0.006, 0.006, 0.004, 14).rotateX(Math.PI / 2), m.black, needle);
    cluster.add(needle);
  }
  body.add(cluster);

  // ── 中控台：上段出風口與車機，下段斜面接到排檔通道 ──
  const stack = grid(4, 6, (u, v) => {
    const x = (u * 2 - 1) * 0.15;
    const y = lerp(0.8, 0.5, v) + dy;
    const z = lerp(0.25, 0.08, v * v) + dz;
    return [x, y, z];
  });
  add('console', stack, m.dark);
  box('console', [0.3, 0.3, 0.2], [0, 0.6 + dy * 0.7, 0.36 + dz], m.dark);
  // 出風口：老車長方、新車與跑車圓形
  const vents: [number, number][] = [[-0.075, 0.8], [0.075, 0.8], [-0.62 * (half / 0.7), 0.81], [0.66 * (half / 0.7), 0.81]];
  for (const [x, y] of vents) {
    if (style.dash === 'retro') box('vent', [0.1, 0.045, 0.006], [x, y + dy, 0.252 + dz], m.black);
    else {
      add('vent', new THREE.TorusGeometry(0.03, 0.006, 8, 20), accent).position.set(x, y + dy, 0.249 + dz);
      add('vent', new THREE.CircleGeometry(0.03, 20).rotateY(Math.PI), m.black).position.set(x, y + dy, 0.252 + dz);
    }
  }
  // 車機：懸浮式螢幕，略微轉向駕駛座。畫面由 CarVisual.setScreen 接上；
  // 位置要讓 16:9 車內視角看得到整個螢幕、又不和方向盤重疊（網址影片會貼在上面，畫在方向盤前面）
  const unit = new THREE.Group();
  unit.position.set(0, 0.93 + dy, 0.255 + dz);
  unit.rotation.set(0, Math.PI, 0);
  add('unit_frame', new RoundedBoxGeometry(0.262, 0.158, 0.012, 3, 0.005), m.gloss, unit).position.z = -0.0075;
  add('unit_screen', new THREE.PlaneGeometry(0.25, 0.1465), Object.assign(new THREE.MeshStandardMaterial({ color: 0x050607, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.25 }), { name: 'unit_screen' }), unit);
  body.add(unit);
  // 空調旋鈕與按鍵
  for (const x of [-0.08, 0, 0.08]) add('knob', new THREE.CylinderGeometry(0.016, 0.018, 0.02, 16).rotateX(Math.PI / 2).translate(x, 0.66 + dy, 0.205 + dz), style.dash === 'retro' ? m.black : accent);
  for (let i = 0; i < 6; i++) box('switch', [0.03, 0.012, 0.01], [-0.1 + i * 0.04, 0.715 + dy, 0.225 + dz], m.black);
  // 排檔通道：從中控台延伸到兩座椅之間，扶手箱在後面
  rbox('tunnel', [0.24, 0.18, 0.62], [0, 0.4 + dy * 0.5, -0.12 + dz], m.dark, 0.04);
  rbox('armrest', [0.2, 0.09, 0.26], [0, 0.53 + dy * 0.5, -0.36 + dz], soft, 0.035);
  if (style.shifter === 'manual') {
    add('shift_boot', new THREE.ConeGeometry(0.05, 0.08, 16, 1, true).translate(0, 0.53 + dy * 0.5, 0.05 + dz), soft);
    box('shifter', [0.016, 0.16, 0.016], [0, 0.6 + dy * 0.5, 0.05 + dz], m.chrome);
    add('shift_knob', new THREE.SphereGeometry(0.028, 16, 12).translate(0, 0.69 + dy * 0.5, 0.05 + dz), style.dash === 'race' ? accent : m.gloss);
    // 手煞車
    const lever = rbox('handbrake', [0.035, 0.03, 0.24], [0.07, 0.52 + dy * 0.5, -0.12 + dz], m.black, 0.012);
    lever.rotation.x = -0.25;
  } else {
    rbox('shifter', [0.06, 0.07, 0.11], [0, 0.52 + dy * 0.5, 0.0 + dz], m.gloss, 0.02);
    box('shift_plate', [0.11, 0.004, 0.16], [0, 0.49 + dy * 0.5, 0.0 + dz], accent);
  }

  // ── 車門內板：扶手、拉把、喇叭 ──
  for (const k of [-1, 1]) {
    box('door_card', [0.03, beltAt - 0.28, length], [k * half, (beltAt + 0.26) / 2, (s.cowl + back) / 2], m.dark);
    const z0 = s.cowl - 0.15;
    const zl = Math.min(1.05, s.cowl - back - 0.1);
    rbox('door_trim', [0.05, 0.05, zl * 0.6], [k * (half - 0.03), beltAt - 0.17, z0 - zl * 0.45], soft, 0.02);
    rbox('door_trim', [0.02, 0.04, zl * 0.85], [k * (half - 0.018), beltAt - 0.05, z0 - zl * 0.45], style.dash === 'retro' ? m.dark : accent, 0.01);
    box('door_pull', [0.012, 0.025, 0.1], [k * (half - 0.03), beltAt - 0.1, z0 - 0.15], m.chrome);
    add('speaker', new THREE.CircleGeometry(0.065, 20).rotateY((k * -Math.PI) / 2), m.black).position.set(k * (half - 0.017), 0.42 + dy * 0.5, z0 - 0.2);
  }

  // ── 座椅 ──
  const seatY = 0.42 + dy * 0.6;
  for (const k of [-1, 1]) {
    const seat = new THREE.Group();
    seat.position.set(k * 0.35, seatY, -0.18 + dz);
    body.add(seat);
    const bucket = style.seats === 'bucket';
    const bolster = style.seats === 'cloth' ? 0.03 : bucket ? 0.09 : 0.06;
    rbox('seat_base', [0.48, 0.12, 0.5], [0, 0, 0], m.cloth, 0.04, seat);
    for (const side of [-1, 1]) rbox('seat_bolster', [0.07, 0.06 + bolster, 0.46], [side * 0.21, 0.04 + bolster / 2, 0], m.cloth, 0.03, seat);
    const rest = new THREE.Group();
    rest.position.set(0, 0.04, -0.24);
    rest.rotation.x = -0.28;
    seat.add(rest);
    rbox('seat_back', [0.48, 0.6, 0.12], [0, 0.3, 0], m.cloth, 0.04, rest);
    for (const side of [-1, 1]) {
      const b = rbox('seat_bolster', [0.08, 0.42, 0.08 + bolster], [side * 0.21, 0.24, 0.02 + bolster / 2], m.cloth, 0.03, rest);
      b.rotation.y = side * -0.18;
    }
    if (bucket) {
      // 一體式頭枕與安全帶孔
      rbox('seat_back', [0.36, 0.22, 0.12], [0, 0.68, 0], m.cloth, 0.05, rest);
      for (const side of [-1, 1]) box('seat_slot', [0.05, 0.1, 0.13], [side * 0.08, 0.66, 0], m.black, rest);
    } else {
      rbox('headrest', [0.26, 0.17, 0.1], [0, 0.72, 0.01], m.cloth, 0.04, rest);
      for (const side of [-1, 1]) box('headrest_post', [0.012, 0.08, 0.012], [side * 0.07, 0.62, 0.01], m.chrome, rest);
    }
    // 座椅中間的分色布面
    if (style.seats !== 'cloth') add('seat_insert', new THREE.PlaneGeometry(0.26, 0.4).translate(0, 0.3, 0.061), highlight, rest);
  }
  if (!s.open) {
    const rz = Math.max(s.roofRear - 0.12, s.cowl - 1.66);
    const ry = Math.min(0.6 + dy, beltY(-1) - 0.2);
    if (style.cage) box('rear_shelf', [1.2, 0.03, 0.4], [0, 0.45 + dy * 0.5, rz], m.carbon);
    else {
      rbox('rear_seat', [1.1, 0.4, 0.14], [0, ry, rz], m.cloth, 0.04);
      rbox('rear_seat', [1.1, 0.1, 0.38], [0, ry - 0.2, rz + 0.22], m.cloth, 0.04);
    }
  }
  // 踏板
  const pedals = style.shifter === 'manual' ? [0.24, 0.36, 0.46] : [0.32, 0.45];
  pedals.forEach((x, i) => box('pedal', [i === pedals.length - 1 ? 0.05 : 0.06, 0.09, 0.012], [x, 0.36 + dy * 0.4, 0.5 + dz], m.chrome));

  // ── 方向盤（台灣為左駕，駕駛座在 +X 側）──
  const column = new THREE.Group();
  column.position.set(0.36, 0.84 + dy, 0.16 + dz);
  column.rotation.x = 0.42;
  const wheel = new THREE.Group();
  wheel.name = 'steering_wheel';
  const R = 0.175;
  if (style.wheel === 'flat') {
    // 平底賽車方向盤：上 3/4 是圓弧，底部拉直
    const path = new THREE.CurvePath<THREE.Vector3>();
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
      const a = -Math.PI / 2 + 0.75 + (i / 40) * (Math.PI * 2 - 1.5);
      pts.push(new THREE.Vector3(Math.cos(a) * R, Math.max(Math.sin(a) * R, -R * 0.78), 0));
    }
    pts.push(pts[0].clone());
    path.add(new THREE.CatmullRomCurve3(pts, false));
    add('steering_rim', new THREE.TubeGeometry(path.curves[0], 80, 0.015, 10, false), m.black, wheel);
  } else add('steering_rim', new THREE.TorusGeometry(R, style.dash === 'retro' ? 0.013 : 0.016, 10, 40), m.black, wheel);
  // 十二點鐘方向的標記（跑車）
  if (style.dash !== 'retro') add('steering_mark', new THREE.TorusGeometry(R, 0.0165, 10, 4, 0.1).rotateZ(Math.PI / 2 - 0.05), highlight, wheel);
  const spokes = style.wheel === 'four' ? [Math.PI / 4, (3 * Math.PI) / 4, -Math.PI / 4, (-3 * Math.PI) / 4] : [0, Math.PI, -Math.PI / 2];
  for (const a of spokes) add('steering_spoke', new THREE.BoxGeometry(0.15, 0.03, 0.012).translate(0.09, 0, 0).rotateZ(a), style.dash === 'retro' ? m.gloss : accent, wheel);
  if (style.dash === 'retro') add('steering_hub', new THREE.CylinderGeometry(0.045, 0.045, 0.03, 18).rotateX(Math.PI / 2), m.black, wheel);
  else rbox('steering_hub', [0.12, 0.09, 0.05], [0, -0.005, -0.01], m.black, 0.025, wheel);
  // 換檔撥片
  if (style.shifter === 'auto' || style.dash === 'race')
    for (const k of [-1, 1]) box('paddle', [0.05, 0.09, 0.006], [k * 0.12, 0.03, 0.035], m.carbon, wheel);
  column.add(wheel);
  rbox('steering_column', [0.07, 0.07, 0.24], [0, 0, 0.13], m.dark, 0.03, column);
  body.add(column);

  // ── 車頂：遮陽板、車內後視鏡、防滾籠 ──
  if (!s.open) {
    const zv = s.roofFront - 0.12;
    const yv = roofY(zv) - 0.04;
    for (const k of [-1, 1]) {
      const visor = rbox('visor', [0.36, 0.012, 0.16], [k * 0.33, yv, zv - 0.05], soft, 0.006);
      visor.rotation.x = 0.12;
    }
    const zm = s.roofFront - 0.06;
    rbox('mirror_inner', [0.24, 0.06, 0.025], [0, roofY(zm) - 0.1, zm - 0.02], m.black, 0.012);
    box('mirror_inner_glass', [0.22, 0.045, 0.003], [0, roofY(zm) - 0.1, zm - 0.034], m.chrome);
    box('mirror_inner_stem', [0.02, 0.06, 0.02], [0, roofY(zm) - 0.05, zm - 0.01], m.black);
  }
  if (style.cage && !s.open) {
    // 主環在座椅後方，兩條斜撐接到後輪拱
    const tube = (a: THREE.Vector3, b: THREE.Vector3) => {
      const len = a.distanceTo(b);
      const mesh = add('roll_cage', new THREE.CylinderGeometry(0.02, 0.02, len, 10), accent);
      mesh.position.copy(a).add(b).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    };
    const zc = -0.62 + dz;
    const yTop = roofY(zc) - 0.06;
    const xw = cabinX(yTop) - 0.06;
    const xb = half - 0.05;
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    for (const k of [-1, 1]) {
      tube(V(k * xb, 0.3, zc), V(k * xw, yTop, zc));
      tube(V(k * xw, yTop, zc), V(k * xb * 0.9, 0.35, zc - 0.7));
    }
    tube(V(-xw, yTop, zc), V(xw, yTop, zc));
    tube(V(-xb, 0.3, zc), V(xw, yTop, zc));
  }
}

function buildWheels(car: CarSpec, m: Mats, root: THREE.Group, add: Add): void {
  const { rim } = car.shape;
  const k = rim.radius / 0.186;
  const w = car.wheelWidth / 2;
  const std = (name: string, o: THREE.MeshStandardMaterialParameters) => Object.assign(new THREE.MeshStandardMaterial(o), { name });
  const rubber = std('tyre', { color: 0x1a1a1c, roughness: 0.9, normalMap: treadNormal(), normalScale: new THREE.Vector2(1.2, 1.2), side: THREE.DoubleSide });
  const alloy = std('wheel_alloy', { color: rim.color, metalness: 0.95, roughness: 0.34 });
  const lip = std('wheel_lip', { color: 0xe4e7ea, metalness: 1, roughness: 0.14, side: THREE.DoubleSide });
  const tyre = tyreGeometry(car.wheelRadius, car.wheelWidth, rim.radius);
  const spokes = spokeGeometry(rim.radius, rim.spokes);
  const barrel = new THREE.LatheGeometry(
    [[0.19, -w * 0.8], [0.168, -w * 0.7], [0.168, w * 0.35], [0.172, w * 0.45], [0.178, w * 0.86], [0.192, w * 0.93]].map(([a, b]) => new THREE.Vector2(a * k, b)),
    40,
  ).rotateZ(-Math.PI / 2);
  const disc = new THREE.CylinderGeometry(0.135 * k, 0.135 * k, 0.022, 40).rotateZ(Math.PI / 2);
  // 重煞後的紅光由 CarVisual 控制，前輪吃重所以分開
  const discs = [0, 1].map((i) => std(i ? 'brake_disc_rear' : 'brake_disc', { color: 0x9b9ea1, metalness: 0.9, roughness: 0.38, emissive: 0xff2a04, emissiveIntensity: 0 }));
  const hat = new THREE.CylinderGeometry(0.066 * k, 0.066 * k, 0.034, 24).rotateZ(Math.PI / 2);
  const caliperPaint = std('caliper', { color: car.drive.awd || car.engine.turbos ? 0xb3161b : 0x3a3d40, roughness: 0.45, metalness: 0.3 });
  const caliper = new THREE.TorusGeometry(0.118 * k, 0.03, 10, 14, 1.15).scale(1, 1, 1.25).rotateY(Math.PI / 2);
  const lettering = std('tyre_text', { color: 0x3c3c3f, roughness: 0.75, transparent: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  lettering.alphaMap = lettering.bumpMap = sidewallTexture('YAMAJI RS-1');
  lettering.bumpScale = 3;
  // 胎壁外側的凸字環，貼著胎壁的弧度
  const [r0, r1] = [rim.radius + 0.026, car.wheelRadius - 0.05];
  const ring = new THREE.LatheGeometry(
    [r0, lerp(r0, r1, 0.5), r1].map((r, i) => new THREE.Vector2(r, w * (0.978 + i * 0.022) + 0.0015)), 64,
  );
  for (let i = 0; i < ring.attributes.uv.count; i++) ring.attributes.uv.setX(i, -ring.attributes.uv.getX(i) * 2);
  ring.rotateZ(-Math.PI / 2);
  for (const [name, side] of [['wheel_FL', 1], ['wheel_FR', -1], ['wheel_RL', 1], ['wheel_RR', -1]] as const) {
    const node = new THREE.Group();
    node.name = name;
    const inner = new THREE.Group();
    if (side < 0) inner.rotation.y = Math.PI; // 輪圈正面朝外
    add('tyre', tyre, rubber, inner);
    add('rim_barrel', barrel, lip, inner);
    add('rim_spokes', spokes, alloy, inner).position.x = w * 0.42;
    add('tyre_text', ring, lettering, inner);
    const rearWheel = name.startsWith('wheel_R');
    add('brake_disc', disc, discs[rearWheel ? 1 : 0], inner).position.x = -0.01;
    add('brake_hat', hat, m.black, inner).position.x = 0.002;
    // 卡鉗不跟著輪子轉；前輪在後方、後輪在前方
    const holder = new THREE.Group();
    holder.name = name.replace('wheel', 'caliper');
    const clamp = add('caliper', caliper, caliperPaint, holder);
    clamp.rotation.x = rearWheel ? 0.55 : Math.PI + 0.55;
    clamp.position.x = side * -0.008;
    root.add(holder);
    add('center_cap', new THREE.CylinderGeometry(0.028, 0.032, 0.03, 18).rotateZ(-Math.PI / 2), m.black, inner).position.x = w * 0.42 + 0.01;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.39;
      add('lug_nut', new THREE.CylinderGeometry(0.008, 0.008, 0.02, 6).rotateZ(Math.PI / 2), m.chrome, inner).position.set(w * 0.42 + 0.012, Math.cos(a) * 0.05, Math.sin(a) * 0.05);
    }
    node.add(inner);
    root.add(node);
  }
}

/** 多邊形轉角改成圓角（二次曲線取樣） */
function rounded(pts: P2[], r: number): P2[] {
  if (r <= 0) return pts;
  const out: P2[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const a = pts[(i - 1 + n) % n];
    const b = pts[(i + 1) % n];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]);
    const lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ra = Math.min(r, la * 0.45) / la;
    const rb = Math.min(r, lb * 0.45) / lb;
    const s: P2 = [p[0] + (a[0] - p[0]) * ra, p[1] + (a[1] - p[1]) * ra];
    const e: P2 = [p[0] + (b[0] - p[0]) * rb, p[1] + (b[1] - p[1]) * rb];
    for (let k = 0; k <= 5; k++) {
      const t = k / 5;
      out.push([(1 - t) ** 2 * s[0] + 2 * (1 - t) * t * p[0] + t * t * e[0], (1 - t) ** 2 * s[1] + 2 * (1 - t) * t * p[1] + t * t * e[1]]);
    }
  }
  return out;
}

/** 平面多邊形三角化後細分（邊長 < max），再用 map 貼到曲面上 */
function wrapPolygon(pts: P2[], map: (a: number, b: number) => P3, max = 0.03): THREE.BufferGeometry {
  const contour = pts.map(([a, b]) => new THREE.Vector2(a, b));
  if (THREE.ShapeUtils.isClockWise(contour)) contour.reverse();
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const verts: P2[] = [];
  const keys = new Map<string, number>();
  const vert = (p: P2) => {
    const key = `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
    let i = keys.get(key);
    if (i === undefined) {
      i = verts.length;
      keys.set(key, i);
      verts.push(p);
    }
    return i;
  };
  const idx: number[] = [];
  const split = (a: P2, b: P2, c: P2, depth: number) => {
    const len = Math.max(Math.hypot(a[0] - b[0], a[1] - b[1]), Math.hypot(b[0] - c[0], b[1] - c[1]), Math.hypot(c[0] - a[0], c[1] - a[1]));
    if (len < max || depth > 6) {
      idx.push(vert(a), vert(b), vert(c));
      return;
    }
    const mid = (p: P2, q: P2): P2 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const [ab, bc, ca] = [mid(a, b), mid(b, c), mid(c, a)];
    split(a, ab, ca, depth + 1);
    split(ab, b, bc, depth + 1);
    split(ca, bc, c, depth + 1);
    split(ab, bc, ca, depth + 1);
  };
  const v2 = contour.map((v): P2 => [v.x, v.y]);
  for (const [a, b, c] of tris) split(v2[a], v2[b], v2[c], 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts.flatMap(([a, b]) => map(a, b)), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(verts.flat(), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 車頭、車尾的展開圖：u（從中央沿輪廓的距離，正為 +X 側）→ 輪廓上的點 */
function chart(loop: RimPoint[], end: 1 | -1): (u: number) => RimPoint {
  const total = loop[loop.length - 1].s + Math.hypot(loop[0].x - loop[loop.length - 1].x, loop[0].z - loop[loop.length - 1].z);
  let centre = 0;
  if (end > 0) {
    let best = Infinity;
    loop.forEach((p) => {
      if (p.z0 > 0 && Math.abs(p.x) + (p.z0 > 0 ? 0 : 9) < best) {
        best = Math.abs(p.x);
        centre = p.s;
      }
    });
  }
  // 依 u 排序的點
  const pts = loop
    .map((p) => {
      let d = p.s - centre;
      if (d > total / 2) d -= total;
      if (d < -total / 2) d += total;
      return { u: end > 0 ? -d : d, p };
    })
    .filter((q) => Math.abs(q.u) < total * 0.35)
    .sort((a, b) => a.u - b.u);
  return (u) => {
    let lo = 0;
    let hi = pts.length - 1;
    if (u <= pts[0].u) return pts[0].p;
    if (u >= pts[hi].u) return pts[hi].p;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].u < u) lo = mid;
      else hi = mid;
    }
    const a = pts[lo];
    const b = pts[hi];
    const t = (u - a.u) / Math.max(1e-6, b.u - a.u);
    const nx = lerp(a.p.nx, b.p.nx, t);
    const nz = lerp(a.p.nz, b.p.nz, t);
    const l = Math.hypot(nx, nz) || 1;
    return { x: lerp(a.p.x, b.p.x, t), z: lerp(a.p.z, b.p.z, t), z0: lerp(a.p.z0, b.p.z0, t), nx: nx / l, nz: nz / l, s: 0 };
  };
}

/** 依 Shape.graphics 畫出燈、水箱罩、進氣口等 */
function buildGraphics(s: Shape, m: Mats, loop: RimPoint[], f: Surfaces, add: Add): void {
  const front = chart(loop, 1);
  const rear = chart(loop, -1);
  const mats: Record<string, THREE.Material> = {
    lens: m.lens, tail: m.tail, reverse: m.reverse, amber: m.amber, drl: m.drl, black: m.black, gloss: m.gloss,
    chrome: m.chrome, paint: m.upper, grille: m.grille, carbon: m.carbon,
  };
  const NAMES: Record<string, string> = { lens: 'headlight_lens', tail: 'tail_lamp', reverse: 'reverse_lamp', amber: 'indicator', drl: 'drl' };
  for (const g of s.graphics ?? []) {
    const out = g.out ?? 0.004;
    let pts: P2[] = g.pts ?? [];
    if (g.circle) {
      const [cu, cy, r] = g.circle;
      pts = Array.from({ length: 32 }, (_, i): P2 => [cu + Math.cos((i / 32) * Math.PI * 2) * r, cy + Math.sin((i / 32) * Math.PI * 2) * r]);
    }
    pts = rounded(pts, g.round ?? 0);
    const copies = g.mirror === false ? [1] : [1, -1];
    for (const k of copies) {
      const local = pts.map(([a, b]): P2 => [a * k, b]);
      let map: (a: number, b: number) => P3;
      if (g.on === 'front' || g.on === 'rear') {
        const at = g.on === 'front' ? front : rear;
        const bump = g.on === 'front' ? s.bumper.front : s.bumper.rear;
        map = (u, y) => {
          const p = at(u);
          // 保險桿凸出的範圍要多推出去
          const extra = y > bump[0] && y < bump[1] ? s.bumper.depth : 0;
          const off = f.tuck(y) + out + extra;
          return [p.x + p.nx * off, Math.min(y, f.beltY(p.z0) - 0.004), p.z + p.nz * off];
        };
      } else map = (x, z) => [x, f.deckY(x, z) + out, f.bow(x, z)];
      const mesh = add(NAMES[g.mat] ?? `graphic_${g.mat}`, wrapPolygon(local, map), mats[g.mat]);
      mesh.renderOrder = 1;
    }
  }
}
