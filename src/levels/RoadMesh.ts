import * as THREE from 'three';
import type { Quality } from '../core/quality';
import { rng } from '../core/math';
import { DECALS, planDecals } from './decals';
import { grain, instanced, ribbon, type Vec3 } from './geometry';
import { asphaltCracks, asphaltGrain, decalAtlas, gutterTexture, rockDetail } from './surfaceTextures';
import { ROAD, type RoadPath } from './RoadPath';
import { weathered } from '../env/atmosphere';
import { runs, type EdgePlan, type Side } from './roadside';

/** 水泥護欄（紐澤西式）斷面 */
const CONCRETE_PROFILE: [number, number][] = [
  [0, 0],
  [0.05, 0.12],
  [0.17, 0.32],
  [0.22, 0.85],
  [0.4, 0.85],
  [0.45, 0],
];

/** W 型鋼板護欄斷面：[離護欄內緣的距離, 高度] */
const RAIL_PROFILE: [number, number][] = [
  [0.07, 0.42],
  [0, 0.47],
  [0, 0.53],
  [0.07, 0.58],
  [0.07, 0.62],
  [0, 0.67],
  [0, 0.73],
  [0.07, 0.78],
];

/** 路面的幾何：每個取樣點三個頂點（左緣、中心、右緣） */
export const roadSurface = (road: RoadPath) => ribbon(road, (i) => [-ROAD.edge, 0, ROAD.edge].map((o) => road.point(i, o)));

/** 路面、標線，以及依 edges 配置的護欄與駁坎。 */
export function buildRoadMesh(
  road: RoadPath,
  edges: Record<Side, EdgePlan>,
  ice: Float32Array,
  ditch: boolean,
  q: Quality,
): THREE.Group {
  const group = new THREE.Group();
  const add = (g: THREE.BufferGeometry, m: THREE.Material, cast = false) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    mesh.castShadow = cast;
    group.add(mesh);
  };

  let asphalt: THREE.Material;
  if (q.road) {
    const textures = { grain: asphaltGrain(), cracks: asphaltCracks() };
    textures.grain.anisotropy = textures.cracks.anisotropy = q.anisotropy;
    asphalt = weathered(new THREE.MeshStandardMaterial(), 'road', { asphalt: { ...textures, parallax: q.road > 1 } });
    asphalt.userData.textures = Object.values(textures);
  } else {
    const grainTex = grain(190, 90, 7);
    grainTex.repeat.set(0.5, 0.5);
    asphalt = weathered(new THREE.MeshStandardMaterial({ color: 0x55565a, map: grainTex, bumpMap: grainTex, bumpScale: 0.6, roughness: 0.88 }), 'road');
  }
  const surface = roadSurface(road);
  const frost = new Float32Array(surface.attributes.position.count);
  for (let i = 0; i < frost.length; i++) frost[i] = ice[road.wrap(Math.floor(i / 3))];
  surface.setAttribute('ice', new THREE.BufferAttribute(frost, 1));
  add(surface, asphalt);
  group.children[0].userData.timer = '路面';
  if (q.road) group.add(buildDecals(road, q), ...buildLitter(road));

  // 標線：中央黃色雙實線、兩側白色邊線
  const paint = (color: number) =>
    weathered(
      new THREE.MeshStandardMaterial({ color, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      'paint',
      { beads: q.road > 0 },
    );
  const line = (center: number, width: number, mat: THREE.Material) =>
    // 熱熔標線有幾公釐厚，兩側是斜邊
    add(ribbon(road, (i) => [[-0.5, 0.002], [-0.42, 0.012], [0.42, 0.012], [0.5, 0.002]].map(([o, h]) => road.point(i, center + width * o, h))), mat);
  const yellow = paint(0xe8a818);
  const white = paint(0xe8e8e2);
  for (const side of [-1, 1]) {
    line(side * 0.11, 0.1, yellow);
    line(side * ROAD.lane, 0.15, white);
  }

  const steel = weathered(
    new THREE.MeshStandardMaterial({ color: 0xe9ebe8, metalness: 0.2, roughness: 0.45, side: THREE.DoubleSide }),
    'object',
  );
  const stoneTex = grain(170, 120, 51, 64);
  stoneTex.repeat.set(0.35, 0.35);
  const rockMap = q.road ? rockDetail() : null;
  const stone = rockMap ? weathered(new THREE.MeshStandardMaterial({ color: 0xa09d94, roughness: 0.95, side: THREE.DoubleSide }), 'object', { rock: rockMap }) : weathered(
    new THREE.MeshStandardMaterial({ color: 0x8b8a84, map: stoneTex, bumpMap: stoneTex, bumpScale: 1.2, roughness: 0.95, side: THREE.DoubleSide }),
    'object',
  );
  if (rockMap) stone.userData.textures = [rockMap];
  const gutter = new THREE.MeshStandardMaterial({ map: gutterTexture(), roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

  const parts = edgeGeometries(road, edges, ditch);
  for (const g of parts.gutters) add(g, gutter);
  for (const g of parts.walls) add(g, stone, true);
  for (const g of parts.concrete) add(g, stone, true);
  for (const g of parts.rails) add(g, steel, true);
  const { posts, reflectors } = parts;
  group.add(
    instanced(new THREE.BoxGeometry(0.12, 1.2, 0.1), steel, posts),
    instanced(
      new THREE.BoxGeometry(0.08, 0.12, 0.03),
      new THREE.MeshStandardMaterial({ color: 0xff7a10, emissive: 0xff5a00, emissiveIntensity: 0.6 }),
      reflectors,
    ),
  );
  return group;
}

export interface EdgeGeometries {
  /** 駁坎（山側石牆）、水泥護欄、排水溝、鋼板護欄 */
  walls: THREE.BufferGeometry[];
  concrete: THREE.BufferGeometry[];
  gutters: THREE.BufferGeometry[];
  rails: THREE.BufferGeometry[];
  /** 護欄支柱與反光片的位置（支柱高 1.2 m，中心在路面上 0.2 m） */
  posts: THREE.Matrix4[];
  reflectors: THREE.Matrix4[];
}

/** 路邊設施的幾何（不含材質）。畫面與關卡掃描共用。 */
export function edgeGeometries(road: RoadPath, edges: Record<Side, EdgePlan>, ditch: boolean): EdgeGeometries {
  const out: EdgeGeometries = { walls: [], concrete: [], gutters: [], rails: [], posts: [], reflectors: [] };
  const { posts, reflectors } = out;
  for (const side of [-1, 1] as Side[]) {
    const ordered = (pts: Vec3[]) => (side > 0 ? pts : pts.reverse());
    for (const run of runs(edges[side].kinds)) {
      const to = Math.min(run.to + 1, road.segments);
      if (to <= run.from) continue;
      if (run.kind === 'wall') {
        // 起訖處漸低，收進坡面
        const h = (i: number) => Math.max(0.12, edges[side].wall[i]);
        // 山側的排水溝
        if (ditch)
          out.gutters.push(ribbon(road, (i) => ordered([road.point(i, side * (ROAD.rail - 0.62), 0.014), road.point(i, side * (ROAD.rail - 0.08), 0.014)]), run.from, to));
        out.walls.push(
          ribbon(
            road,
            (i) =>
              ordered([
                road.point(i, side * ROAD.rail, -0.05),
                road.point(i, side * (ROAD.rail + 0.06 + h(i) * 0.09), h(i)),
                road.point(i, side * (ROAD.rail + 0.6), h(i)),
              ]),
            run.from,
            to,
          ),
        );
        continue;
      }
      if (run.kind === 'concrete') {
        out.concrete.push(ribbon(road, (i) => ordered(CONCRETE_PROFILE.map(([d, y]) => road.point(i, side * (ROAD.rail + d), y))), run.from, to));
        continue;
      }
      out.rails.push(ribbon(road, (i) => RAIL_PROFILE.map(([d, h]) => road.point(i, side * (ROAD.rail + d), h)), run.from, to));
      for (let i = run.from; i <= run.to; i += 2) {
        const p = road.at(i);
        const at = (off: number, lift: number) =>
          new THREE.Matrix4()
            .makeRotationY(Math.atan2(p.fx, p.fz))
            .setPosition(...road.point(i, side * off, lift));
        posts.push(at(ROAD.rail + 0.14, 0.2));
        if ((i - run.from) % 4 === 0) reflectors.push(at(ROAD.rail + 0.1, 0.86));
      }
    }
  }
  return out;
}

/** 貼在路面上的痕跡：依里程與橫向位置鋪出的小塊面，合併成一個網格 */
function buildDecals(road: RoadPath, q: Quality): THREE.Mesh {
  const pos: number[] = [];
  const uv: number[] = [];
  const gloss: number[] = [];
  const idx: number[] = [];
  const at = (s: number, offset: number): Vec3 => {
    const t = (s / road.length) * road.segments;
    const i = Math.floor(t);
    const [a, b] = [road.point(i, offset, 0.004), road.point(i + 1, offset, 0.004)];
    return a.map((v, k) => v + (b[k] - v) * (t - i)) as Vec3;
  };
  for (const d of planDecals(road)) {
    const { cell, gloss: shine } = DECALS[d.kind];
    const rows = Math.max(1, Math.ceil(d.length));
    const base = pos.length / 3;
    for (let r = 0; r <= rows; r++) {
      const t = r / rows;
      const middle = d.from + (d.to - d.from) * t * t;
      for (const side of [0, 1]) {
        pos.push(...at(d.s + d.length * t, middle + (side - 0.5) * d.width));
        uv.push(((cell % 4) + (d.flip ? 1 - side : side)) / 4, 1 - (Math.floor(cell / 4) + t) / 2);
        gloss.push(shine);
      }
      if (r < rows) idx.push(base + r * 2, base + r * 2 + 1, base + r * 2 + 2, base + r * 2 + 1, base + r * 2 + 3, base + r * 2 + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('gloss', new THREE.Float32BufferAttribute(gloss, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  const map = decalAtlas();
  map.anisotropy = q.anisotropy;
  const mat = weathered(
    new THREE.MeshStandardMaterial({
      map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      // 保留畫面 alpha 裡的反射程度
      blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    }),
    'decal',
  );
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  mesh.renderOrder = -1;
  mesh.userData.timer = '路面貼花';
  return mesh;
}

/** 路邊的落葉與碎石，每 100 m 一組，近處才畫 */
function buildLitter(road: RoadPath): THREE.InstancedMesh[] {
  const r = rng(515);
  const out: THREE.InstancedMesh[] = [];
  const leaf = new THREE.BufferGeometry();
  leaf.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.5, 0.26, 0.09, 0, 0, 0.02, 0.5, -0.26, 0.09, 0], 3));
  leaf.setIndex([0, 2, 1, 0, 3, 2]);
  leaf.computeVertexNormals();
  const pebble = new THREE.DodecahedronGeometry(0.5, 0);
  const leafMat = weathered(new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide }), 'object');
  const stoneMat = weathered(new THREE.MeshStandardMaterial({ color: 0x8c867c, roughness: 1, flatShading: true }), 'object');
  const m = new THREE.Matrix4();
  const turn = new THREE.Euler();
  const rot = new THREE.Quaternion();
  const tone = new THREE.Color();
  for (let start = 0; start < road.segments; start += 50)
    for (const [geo, mat, count, lo, hi] of [[leaf, leafMat, 420, 0.05, 0.11], [pebble, stoneMat, 260, 0.015, 0.06]] as const) {
      const mesh = new THREE.InstancedMesh(geo, mat, count);
      for (let i = 0; i < count; i++) {
        // 越靠路緣越多，車道上只有零星幾片
        const off = (r() < 0.5 ? -1 : 1) * (ROAD.rail - 0.05 - r() ** 3 * 3.2);
        const size = lo + r() * (hi - lo);
        const [x, y, z] = road.point(start + Math.floor(r() * 50), off, geo === leaf ? 0.012 : size * 0.3);
        rot.setFromEuler(turn.set((r() - 0.5) * 0.4, r() * 6.28, (r() - 0.5) * 0.4));
        m.compose(new THREE.Vector3(x + (r() - 0.5) * 2 * road.at(start).fx, y, z + (r() - 0.5) * 2 * road.at(start).fz), rot, new THREE.Vector3(size, size, size));
        mesh.setMatrixAt(i, m);
        if (geo === leaf) mesh.setColorAt(i, tone.setHSL(0.06 + r() * 0.08, 0.45 + r() * 0.25, 0.16 + r() * 0.2));
      }
      mesh.receiveShadow = true;
      mesh.userData.range = 45;
      mesh.userData.timer = '落葉碎石';
      out.push(mesh);
    }
  return out;
}

/** 沒有地形的關卡：平地，加上往下斜到地面的路堤。 */
/** 沒有地形的關卡：路堤兩側的坡面（不含材質）。地面是 y = 0 的平面。 */
export function embankmentGeometries(road: RoadPath): THREE.BufferGeometry[] {
  return ([-1, 1] as Side[]).map((side) =>
    ribbon(road, (i) => {
      const top = road.point(i, side * ROAD.edge, -0.02);
      const p = road.at(i);
      const run = (top[1] + 0.4) * 1.1; // 髮夾彎內側空間有限，坡面不能太寬
      const bottom: Vec3 = [top[0] + p.rx * side * run, -0.4, top[2] + p.rz * side * run];
      return side > 0 ? [top, bottom] : [bottom, top];
    }),
  );
}

export function buildFlatGround(road: RoadPath): THREE.Group {
  const group = new THREE.Group();
  const dirtTex = grain(200, 70, 21);
  dirtTex.repeat.set(0.25, 0.25);
  const slope = weathered(new THREE.MeshStandardMaterial({ color: 0x5d6b3a, map: dirtTex, roughness: 1 }), 'ground');
  for (const g of embankmentGeometries(road)) {
    const mesh = new THREE.Mesh(g, slope);
    mesh.receiveShadow = mesh.castShadow = true;
    group.add(mesh);
  }

  const groundTex = grain(205, 60, 33);
  groundTex.repeat.set(1200, 1200);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2),
    weathered(new THREE.MeshStandardMaterial({ color: 0x66763f, map: groundTex, roughness: 1 }), 'ground'),
  );
  ground.receiveShadow = true;
  group.add(ground);
  return group;
}
