import * as THREE from 'three';
import { weathered } from '../env/atmosphere';
import type { Corridor } from './Corridor';
import { ribbon } from './geometry';
import type { Span } from './RoadPath';

/** 國道高架橋：箱型梁與橋墩。位置由 TerrainField.deck 決定，純由道路資料算出。 */

/** 橋墩間距（取樣點數，取樣約 2 m） */
const PIER_EVERY = 16;
/** 梁深 */
const GIRDER = 1.8;

export interface BridgeKit {
  concrete: THREE.Material;
  shapes: { column: THREE.BufferGeometry; cap: THREE.BufferGeometry };
  dispose(): void;
}

export function bridgeKit(): BridgeKit {
  const concrete = weathered(new THREE.MeshStandardMaterial({ color: 0xa9a69d, roughness: 0.9, side: THREE.DoubleSide }), 'object');
  // 單位高度的柱子，底部在 0；帽梁單位寬度
  const column = new THREE.BoxGeometry(2.2, 1, 1.6).translate(0, 0.5, 0);
  const cap = new THREE.BoxGeometry(1, 1.3, 2.2).translate(0, -0.65, 0);
  const kit: BridgeKit = {
    concrete,
    shapes: { column, cap },
    dispose: () => {
      concrete.dispose();
      column.dispose();
      cap.dispose();
    },
  };
  for (const o of [concrete, column, cap]) o.userData.shared = true;
  return kit;
}

/** 橋墩位置：[取樣點, 地面高度, 橋面高度] */
export function pierPlan(corridor: Corridor, span: Span): { i: number; ground: number; deck: number; x: number; z: number }[] {
  const { road, field } = corridor;
  const out = [];
  for (let i = Math.ceil(span.from / PIER_EVERY) * PIER_EVERY; i < span.to; i += PIER_EVERY) {
    if (!field.deck[i]) continue;
    const p = road.at(i);
    const heights = [-1, -0.5, 0, 0.5, 1].map((k) => corridor.height(...xz(road.point(i, k * road.w.rail * 0.5))));
    const ground = Math.min(...heights);
    const deck = p.y - GIRDER;
    // 帽梁下方要留空間（河岸、橋台附近不立墩）
    if (deck - Math.max(...heights) < 3) continue;
    out.push({ i, ground, deck, x: p.x, z: p.z });
  }
  return out;
}
const xz = (p: [number, number, number]): [number, number] => [p[0], p[2]];

/** 一段路上的高架橋：箱型梁（兩側與底面）、帽梁與每個方向一支柱子 */
export function bridgeSection(corridor: Corridor, kit: BridgeKit, span: Span): THREE.Group | null {
  const { road, field } = corridor;
  const group = new THREE.Group();
  const e = road.w.edge;
  // 連續的橋段
  for (let i = span.from; i < span.to; ) {
    if (!field.deck[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < span.to && field.deck[j]) j++;
    const to = Math.min(j, road.segments);
    if (to > i) {
      const geo = ribbon(road, (k) => [road.point(k, e, -0.05), road.point(k, e - 0.4, -GIRDER), road.point(k, -e + 0.4, -GIRDER), road.point(k, -e, -0.05)], i, to);
      const mesh = new THREE.Mesh(geo, kit.concrete);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    i = j;
  }
  const piers = pierPlan(corridor, span);
  if (piers.length) {
    const cols: THREE.Matrix4[] = [];
    const caps: THREE.Matrix4[] = [];
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (const p of piers) {
      const s = road.at(p.i);
      q.setFromAxisAngle(up, Math.atan2(s.fx, s.fz));
      for (const side of [-1, 1]) {
        const [x, , z] = road.point(p.i, side * road.w.rail * 0.5);
        cols.push(new THREE.Matrix4().compose(new THREE.Vector3(x, p.ground - 1, z), q, new THREE.Vector3(1, p.deck - p.ground + 1 - 1.2, 1)));
      }
      caps.push(new THREE.Matrix4().compose(new THREE.Vector3(s.x, p.deck, s.z), q, new THREE.Vector3(e * 2 - 2, 1, 1)));
    }
    for (const [geo, list] of [[kit.shapes.column, cols], [kit.shapes.cap, caps]] as const) {
      const mesh = new THREE.InstancedMesh(geo, kit.concrete, list.length);
      list.forEach((m, k) => mesh.setMatrixAt(k, m));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
  }
  return group.children.length ? group : null;
}
