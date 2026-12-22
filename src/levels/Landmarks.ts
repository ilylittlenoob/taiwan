import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from '../core/math';
import type { Quality } from '../core/quality';
import { weathered } from '../env/atmosphere';
import { ribbon, tint, type Vec3 } from './geometry';
import { panel } from './Props';
import { type RoadPath, type Span } from './RoadPath';
import type { LevelDefinition, Lot } from './types';

export interface Landmarks {
  root: THREE.Group;
  update(dt: number): void;
}

const paint = (geo: THREE.BufferGeometry, c: number) => tint(geo.index ? geo.toNonIndexed() : geo, c);
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: number) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
const merge = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts)!;

/** 停車場的地面（畫面與碰撞共用）：沿路從路緣到 depth 公尺，比路緣高 7 cm。span 以外的部分不建。 */
export function lotSurfaces(road: RoadPath, lots: Lot[], span: Span = road.all): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (const lot of lots) {
    const c = road.nearestS(lot.s);
    const half = Math.round(lot.length / 4);
    const from = Math.max(0, c - half, span.from);
    const to = Math.min(road.segments, c + half, span.to);
    if (to <= from) continue;
    const at = (i: number, d: number): Vec3 => {
      const [x, , z] = road.point(i, lot.side * (road.w.edge + d));
      return [x, road.point(i, lot.side * road.w.edge)[1] + 0.07, z];
    };
    out.push(ribbon(road, (i) => (lot.side > 0 ? [at(i, -0.02), at(i, lot.depth)] : [at(i, lot.depth), at(i, -0.02)]), from, to));
  }
  return out;
}

/** 停車場、建築、石碑、登山口、遊客、機車、單車騎士與施工路段。全是佈景，沒有碰撞。 */
export function buildLandmarks(def: LevelDefinition, road: RoadPath, q: Quality): Landmarks {
  const root = new THREE.Group();
  const solid = weathered(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), 'object');
  const asphalt = weathered(new THREE.MeshStandardMaterial({ color: 0x4d4e52, roughness: 0.92 }), 'object');
  const white = new THREE.MeshStandardMaterial({ color: 0xd8d8d2, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const r = rng(404);

  const crowd: Record<'person' | 'scooter' | 'sedan', THREE.Matrix4[]> = { person: [], scooter: [], sedan: [] };
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = root) => {
    const o = new THREE.Mesh(g, m);
    o.castShadow = o.receiveShadow = true;
    parent.add(o);
    return o;
  };

  for (const lot of def.lots ?? []) {
    const c = road.nearestS(lot.s);
    const half = Math.round(lot.length / 4);
    const [from, to] = [Math.max(0, c - half), Math.min(road.segments, c + half)];
    /** 沿路 i、離路緣 d 公尺的點 */
    const at = (i: number, d: number, lift = 0): Vec3 => {
      const [x, , z] = road.point(i, lot.side * (road.w.edge + d));
      return [x, road.point(i, lot.side * road.w.edge)[1] + 0.02 + lift, z];
    };
    mesh(lotSurfaces(road, [lot])[0], asphalt).castShadow = false;

    /** 面向道路的角度 */
    const facing = (i: number) => {
      const s = road.at(i);
      return Math.atan2(-s.rx * lot.side, -s.rz * lot.side);
    };
    const put = (i: number, d: number, yaw: number, lift = 0.05) => new THREE.Matrix4().makeRotationY(yaw).setPosition(...at(i, d, lift));
    // 停車格與車輛停在外側，靠路這側留給人走
    for (let i = from + 3; i + 2 < to; i += 1.4) {
      const k = Math.round(i);
      const s = road.at(k);
      const line = mesh(new THREE.PlaneGeometry(0.1, 4.6).rotateX(-Math.PI / 2), white);
      line.castShadow = false;
      line.position.set(...at(k, lot.depth - 3, 0.058));
      line.rotation.y = Math.atan2(s.rx, s.rz);
      if (r() < 0.45 * q.props) crowd.sedan.push(put(k, lot.depth - 3, facing(k) + (r() < 0.5 ? Math.PI : 0)));
    }
    const people = Math.round((lot.kind === 'summit' ? 26 : 9) * q.props);
    for (let n = 0; n < people; n++) crowd.person.push(put(Math.round(from + r() * (to - from)), 1 + r() * (lot.depth - 7), r() * 6.28));
    for (let n = 0; n < people / 3; n++) crowd.scooter.push(put(Math.round(from + 2 + n * 0.8), 1.2, facing(from) + 1.2 + r() * 0.2));

    const model = new THREE.Group();
    const place = (i: number, d: number) => {
      model.position.set(...at(i, d, 0.05));
      model.rotation.y = facing(i);
      root.add(model);
    };
    if (lot.kind === 'viewpoint') {
      // 木造觀景平台
      const wood = 0x6b4a2c;
      const parts = [box(12, 0.3, 4.5, 0, 0.3, 0, wood)];
      for (let x = -6; x <= 6; x += 1.5) parts.push(box(0.12, 1.1, 0.12, x, 0.95, -2.2, wood));
      parts.push(box(12, 0.1, 0.12, 0, 1.45, -2.2, wood), box(12, 0.07, 0.08, 0, 0.95, -2.2, wood));
      for (const x of [-6, 6]) parts.push(box(0.12, 0.1, 4.4, x, 1.45, 0, wood), box(0.12, 1.1, 0.12, x, 0.95, 2.1, wood));
      mesh(merge(parts), solid, model);
      const title = panel(2.6, 0.7, (g, w, h) => {
        g.fillStyle = '#4a2d17';
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#f6ecd4';
        g.font = '700 84px "Noto Sans TC","Microsoft JhengHei",sans-serif';
        g.fillText('鳶峰觀景台', w / 2, h / 2 + 4);
      });
      title.position.set(0, 1.2, 2.4);
      model.add(title);
      place(c + 6, lot.depth + 1);
    } else if (lot.kind === 'rest') {
      // 小型休息站：灰牆、綠色斜屋頂
      const roof = (s: number) => paint(new THREE.BoxGeometry(9.4, 0.14, 3.5).rotateX(s * 0.45).translate(0, 3.6, s * 1.45), 0x2f5a3c);
      mesh(
        merge([
          box(8.6, 3, 5, 0, 1.4, 0, 0xb5b0a4), roof(1), roof(-1), box(1.1, 2.1, 0.08, -1.6, 1.05, 2.53, 0x4b3a2a),
          box(1.6, 1, 0.08, 1.4, 1.7, 2.53, 0x2a3a42), box(1.6, 1, 0.08, 3.4, 1.7, 2.53, 0x2a3a42), box(8.6, 0.5, 5.06, 0, 0.25, 0, 0x77736a),
        ]),
        solid,
        model,
      );
      place(c + 4, lot.depth + 3);
    } else if (lot.kind === 'service') {
      // 國道服務區：後方的餐飲大樓、出口端的加油站、入口的站名牌
      const hall = new THREE.Group();
      mesh(
        merge([
          box(46, 0.6, 16, 0, 0.3, 0, 0x8a857a),
          box(44, 6, 14, 0, 3.6, 0, 0xe4e0d6),
          // 玻璃立面與遮陽板
          box(40, 3.4, 0.1, 0, 2.6, 7.05, 0x30434e),
          box(46, 0.4, 3.2, 0, 5.2, 8.4, 0xb8b2a6),
          box(46, 0.8, 15, 0, 7, 0, 0x5e6e64),
          ...[-18, -6, 6, 18].map((x) => box(0.4, 4.6, 0.4, x, 2.9, 9.8, 0xb8b2a6)),
        ]),
        solid,
        hall,
      );
      const title = panel(16, 2, (g, w, h) => {
        g.fillStyle = '#0d6b3a';
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#fff';
        g.font = '700 46px "Noto Sans TC","Microsoft JhengHei",sans-serif';
        g.fillText(lot.name, w / 2, h / 2 + 3);
      });
      title.position.set(0, 6.4, 7.2);
      hall.add(title);
      hall.position.set(...at(c, lot.depth - 9, 0.05));
      hall.rotation.y = facing(c);
      root.add(hall);
      // 加油站：雨棚、四座加油機
      const fuel = new THREE.Group();
      const pumps = [-7.5, -2.5, 2.5, 7.5].flatMap((x) => [box(1, 1.8, 0.6, x, 1, 0, 0xd8dcdc), box(1.02, 0.5, 0.62, x, 1.7, 0, 0x1a5fa8), box(1.6, 0.2, 2.6, x, 0.1, 0, 0x9a968c)]);
      mesh(
        merge([
          box(22, 1, 11, 0, 5.8, 0, 0xf2f2ee),
          box(22.2, 0.5, 11.2, 0, 5.2, 0, 0x1a5fa8),
          ...[-9, 9].flatMap((x) => [-3.5, 3.5].map((z) => box(0.5, 5.2, 0.5, x, 2.6, z, 0xd8d8d2))),
          ...pumps,
        ]),
        solid,
        fuel,
      );
      const fuelSign = panel(6, 1.2, (g, w, h) => {
        g.fillStyle = '#1a5fa8';
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#fff';
        g.font = '700 70px "Noto Sans TC","Microsoft JhengHei",sans-serif';
        g.fillText('加油站', w / 2, h / 2 + 3);
      });
      fuelSign.position.set(0, 5.8, 5.65);
      fuel.add(fuelSign);
      const fi = Math.min(road.segments - 2, c + Math.round(half * 0.62));
      fuel.position.set(...at(fi, 22, 0.05));
      fuel.rotation.y = facing(fi);
      root.add(fuel);
    } else {
      // 武嶺石碑
      const stone = new THREE.DodecahedronGeometry(1, 1).scale(1.25, 1.7, 0.42);
      const p = stone.attributes.position;
      for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * (0.85 + 0.25 * Math.abs(Math.sin(p.getX(i) * 5 + p.getY(i) * 3))));
      stone.computeVertexNormals();
      mesh(merge([paint(stone.translate(0, 1.7, 0), 0x8d8a83), box(3.4, 0.36, 1.5, 0, 0.18, 0, 0x6d6a64)]), solid, model);
      const text = panel(1.5, 2.3, (g, w, h) => {
        g.fillStyle = '#b3261e';
        g.font = '900 300px "Noto Serif TC","Microsoft JhengHei",serif';
        g.fillText('武', w / 2, h * 0.24);
        g.fillText('嶺', w / 2, h * 0.6);
        g.font = '700 116px Arial,sans-serif';
        g.fillText('3275M', w / 2, h * 0.86);
      });
      text.position.set(0, 1.75, 0.5);
      model.add(text);
      place(Math.min(c + 8, road.segments - 14), 2.4);
      model.rotation.y += lot.side * 0.9; // 轉向來車方向，開上來就看得到正面
    }
  }

  // 施工路段：路肩上的三角錐與警示板，不占用車道
  const cones: THREE.Matrix4[] = [];
  if (def.highway)
    for (let i = 520; i + 40 < road.segments; i += 1150) {
      for (let j = 0; j < 14; j++) cones.push(new THREE.Matrix4().setPosition(...road.point(i + j, 4.55, 0)));
      const s = road.at(i);
      const board = panel(1.4, 0.9, (g, w, h) => {
        g.fillStyle = '#f08a12';
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#111';
        g.font = '700 130px "Noto Sans TC","Microsoft JhengHei",sans-serif';
        g.fillText('道路施工', w / 2, h / 2);
      });
      board.position.set(...road.point(i - 2, 4.5, 0.75));
      board.rotation.y = Math.atan2(s.fx, s.fz) + Math.PI;
      root.add(board);
    }

  const colors = [0xc63d2f, 0x2f6fb0, 0xe0b23a, 0x4c8a57, 0xe6e6e0, 0x6a4c93, 0x2b2f36];
  const scatter = (geo: THREE.BufferGeometry, list: THREE.Matrix4[], vary: boolean, range: number) => {
    if (!list.length) return;
    const o = new THREE.InstancedMesh(geo, solid, list.length);
    list.forEach((m, i) => {
      o.setMatrixAt(i, m);
      if (vary) o.setColorAt(i, new THREE.Color(colors[Math.floor(r() * colors.length)]).lerp(new THREE.Color(1, 1, 1), 0.25));
    });
    o.castShadow = o.receiveShadow = true;
    o.userData.range = range;
    root.add(o);
  };
  scatter(person(), crowd.person, true, 420);
  scatter(scooter(), crowd.scooter, true, 420);
  scatter(sedan(), crowd.sedan, true, 700);
  scatter(cone(), cones, false, 350);

  // 單車騎士貼著白線外側慢慢往上騎
  const riders = def.highway ? Math.round(22 * q.props) : 0;
  const bikes = new THREE.InstancedMesh(cyclist(), solid, Math.max(1, riders));
  bikes.count = riders;
  bikes.castShadow = true;
  bikes.frustumCulled = false;
  const pace = Array.from({ length: riders }, (_, i) => ({ s: ((i + r() * 0.8) / riders) * (road.length - 160) + 60, v: 2.2 + r() * 1.6 }));
  pace.forEach((_, i) => bikes.setColorAt(i, new THREE.Color(colors[i % colors.length]).lerp(new THREE.Color(1, 1, 1), 0.15)));
  root.add(bikes);
  const m = new THREE.Matrix4();
  const update = (dt: number) => {
    pace.forEach((b, i) => {
      b.s += b.v * dt;
      if (b.s > road.length - 60) b.s = 40;
      const u = (b.s / road.length) * road.segments;
      const k = Math.floor(u);
      const p = new THREE.Vector3(...road.point(k, 4.35)).lerp(new THREE.Vector3(...road.point(k + 1, 4.35)), u - k);
      const s = road.at(k);
      const pitch = -Math.atan2(road.at(k + 1).y - s.y, 2);
      m.makeRotationFromEuler(new THREE.Euler(pitch, Math.atan2(s.fx, s.fz), 0, 'YXZ')).setPosition(p);
      bikes.setMatrixAt(i, m);
    });
    bikes.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { root, update };
}

const SKIN = 0xd9a883;

/** 白色部分會乘上 instance 顏色，當作衣服或車漆 */
function person(): THREE.BufferGeometry {
  return merge([
    paint(new THREE.CapsuleGeometry(0.19, 0.42, 3, 8).translate(0, 1.12, 0), 0xffffff),
    paint(new THREE.SphereGeometry(0.12, 8, 6).translate(0, 1.6, 0), SKIN),
    box(0.13, 0.8, 0.15, -0.09, 0.42, 0, 0x2b2f3a),
    box(0.13, 0.8, 0.15, 0.09, 0.42, 0, 0x2b2f3a),
    box(0.3, 0.38, 0.14, 0, 1.2, -0.22, 0x5a4636),
  ]);
}

const tyre = (r: number, w: number, y: number, z: number) => paint(new THREE.TorusGeometry(r, w, 6, 16).rotateY(Math.PI / 2).translate(0, y, z), 0x18181a);
const rod = (a: Vec3, b: Vec3, r: number, c: number) => {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  return paint(new THREE.CylinderGeometry(r, r, d.length(), 5).applyQuaternion(q).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), c);
};

function scooter(): THREE.BufferGeometry {
  return merge([
    tyre(0.22, 0.07, 0.28, 0.62), tyre(0.22, 0.07, 0.28, -0.58),
    box(0.32, 0.36, 0.72, 0, 0.55, -0.4, 0xffffff), box(0.3, 0.1, 0.7, 0, 0.78, -0.38, 0x1b1b1d),
    box(0.34, 0.1, 0.5, 0, 0.34, 0.15, 0x2a2a2c), box(0.38, 0.62, 0.1, 0, 0.68, 0.45, 0xffffff),
    rod([-0.3, 1.02, 0.4], [0.3, 1.02, 0.4], 0.02, 0x222222),
  ]);
}

function sedan(): THREE.BufferGeometry {
  const parts = [box(1.7, 0.55, 4.2, 0, 0.55, 0, 0xffffff), box(1.45, 0.5, 2.1, 0, 1.06, -0.15, 0x1a2228), box(1.42, 0.06, 1.8, 0, 1.34, -0.15, 0xffffff), box(1.5, 0.12, 0.05, 0, 0.66, -2.11, 0x9a1410)];
  for (const x of [-0.8, 0.8]) for (const z of [-1.3, 1.3]) parts.push(paint(new THREE.CylinderGeometry(0.31, 0.31, 0.2, 14).rotateZ(Math.PI / 2).translate(x, 0.31, z), 0x17171a));
  return merge(parts);
}

function cone(): THREE.BufferGeometry {
  return merge([
    box(0.36, 0.04, 0.36, 0, 0.02, 0, 0x222222),
    paint(new THREE.ConeGeometry(0.15, 0.7, 10).translate(0, 0.38, 0), 0xf0560a),
    paint(new THREE.CylinderGeometry(0.075, 0.1, 0.13, 10, 1, true).translate(0, 0.42, 0), 0xf4f4f0),
  ]);
}

function cyclist(): THREE.BufferGeometry {
  const frame = 0x23262b;
  return merge([
    tyre(0.33, 0.022, 0.34, 0.5), tyre(0.33, 0.022, 0.34, -0.5),
    rod([0, 0.34, -0.5], [0, 0.9, -0.2], 0.018, frame), rod([0, 0.32, 0], [0, 0.85, 0.35], 0.022, frame), rod([0, 0.85, 0.35], [0, 0.34, 0.5], 0.018, frame),
    rod([0, 0.82, -0.22], [0, 0.84, 0.34], 0.022, frame), rod([-0.2, 0.93, 0.44], [0.2, 0.93, 0.44], 0.016, frame),
    // 騎士：前傾的上身、手臂、腿與安全帽
    paint(new THREE.CapsuleGeometry(0.15, 0.42, 3, 8).rotateX(0.85).translate(0, 1.2, -0.02), 0xffffff),
    paint(new THREE.SphereGeometry(0.105, 8, 6).translate(0, 1.46, 0.3), SKIN), paint(new THREE.SphereGeometry(0.13, 8, 5, 0, 6.3, 0, 1.6).translate(0, 1.49, 0.3), 0xf2f2f2),
    rod([-0.14, 1.32, 0.16], [-0.18, 0.95, 0.42], 0.035, SKIN), rod([0.14, 1.32, 0.16], [0.18, 0.95, 0.42], 0.035, SKIN),
    rod([-0.09, 0.95, -0.2], [-0.1, 0.72, 0.16], 0.065, 0x15161a), rod([-0.1, 0.72, 0.16], [-0.1, 0.25, 0.04], 0.045, SKIN),
    rod([0.09, 0.95, -0.2], [0.1, 0.6, 0.12], 0.065, 0x15161a), rod([0.1, 0.6, 0.12], [0.1, 0.4, -0.12], 0.045, SKIN),
  ]);
}
