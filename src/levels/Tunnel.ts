import * as THREE from 'three';
import { grain, instanced, ribbon, type Vec3 } from './geometry';
import type { RoadPath } from './RoadPath';
import { portalTop, TUNNEL, tunnelBores } from './tunnelShape';

const WALL = TUNNEL.wall;

/** 混凝土隧道：半圓拱頂、洞口牆與橘色鈉燈。國道兩個方向各一孔。 */
export function buildTunnels(road: RoadPath, spans: [number, number][]): THREE.Group {
  const group = new THREE.Group();
  const tex = grain(180, 50, 71);
  tex.repeat.set(0.3, 0.3);
  const concrete = new THREE.MeshStandardMaterial({ color: 0x8f8c84, map: tex, roughness: 0.95, side: THREE.DoubleSide });
  concrete.userData.textures = [tex];
  const lamp = new THREE.MeshStandardMaterial({ color: 0xff9a3c, emissive: 0xff7a1c, emissiveIntensity: 7 });
  const bores = tunnelBores(road.w);
  const left = Math.min(...bores.map((b) => b.center - b.half)) - TUNNEL.wing;
  const right = Math.max(...bores.map((b) => b.center + b.half)) + TUNNEL.wing;

  const arch = (r: number, c: number): [number, number][] => {
    const pts: [number, number][] = [[c + r, -0.3], [c + r, WALL]];
    for (let i = 1; i < 14; i++) pts.push([c + Math.cos((i / 14) * Math.PI) * r, WALL + Math.sin((i / 14) * Math.PI) * r * TUNNEL.rise]);
    return [...pts, [c - r, WALL], [c - r, -0.3]];
  };
  const lamps: THREE.Matrix4[] = [];
  for (const [a, b] of spans) {
    const [from, to] = [road.nearestS(a), road.nearestS(b)];
    for (const bore of bores) {
      const shell = (r: number) => ribbon(road, (i) => arch(r, bore.center).map(([o, y]): Vec3 => road.point(i, o, y)), from, to);
      for (const r of [bore.half, bore.half + 0.7]) {
        const m = new THREE.Mesh(shell(r), concrete);
        m.castShadow = m.receiveShadow = true;
        group.add(m);
      }
      for (let i = from + 3; i < to; i += 5) {
        const s = road.at(i);
        for (const side of [-1, 1])
          lamps.push(new THREE.Matrix4().makeRotationY(Math.atan2(s.fx, s.fz)).setPosition(...road.point(i, bore.center + side * (bore.half - 0.35), WALL + 1.1)));
      }
    }
    // 洞口牆面
    for (const i of [from, to]) {
      const s = road.at(i);
      const shape = new THREE.Shape([[left, -1], [right, -1], [right, portalTop(road.w)], [left, portalTop(road.w)]].map(([x, y]) => new THREE.Vector2(x, y)));
      // 牆面的 x 是道路的 -offset（車頭朝 +Z 時右方是 -X）
      for (const bore of bores) shape.holes.push(new THREE.Path(arch(bore.half, bore.center).map(([x, y]) => new THREE.Vector2(-x, Math.max(y, -0.9)))));
      const geo = new THREE.ExtrudeGeometry(shape, { depth: TUNNEL.face, bevelEnabled: false });
      const face = new THREE.Mesh(geo, concrete);
      face.position.set(s.x, s.y, s.z);
      face.rotation.y = Math.atan2(s.fx, s.fz);
      face.castShadow = face.receiveShadow = true;
      group.add(face);
    }
    // 少量點光源帶出橘色調；數量固定，不隨距離增減
    for (const t of [0.2, 0.5, 0.8]) {
      const p = new THREE.PointLight(0xff8a35, 60, 26 + Math.abs(bores[0].center) * 2, 1.6);
      p.position.set(...road.point(Math.round(from + (to - from) * t), 0, WALL + 2));
      group.add(p);
    }
  }
  if (lamps.length) {
    const row = instanced(new THREE.BoxGeometry(0.16, 0.12, 1.1), lamp, lamps);
    row.castShadow = false;
    group.add(row);
  }
  return group;
}
