import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, fbm, rng } from '../core/math';
import type { Quality } from '../core/quality';
import { ATMO, weathered } from '../env/atmosphere';
import { buildFirs, type FirModels } from './firs';
import { tint } from './geometry';
import type { RoadPath, Span } from './RoadPath';
import { rockDetail } from './surfaceTextures';
import { Land, type Scenery } from './scenery/data';
import { farmAt, forestAt } from './TerrainMesh';
import type { TerrainField } from './TerrainField';
import type { LevelDefinition } from './types';

/** 每段 100 m 一組，鏡頭外或太遠的整組略過 */
const CHUNK = 50;

/** 植物的散布規則（純計算，地形 worker 也用） */
export interface PlantRule {
  /** 對應的模型 */
  model: 'bambooGrass' | 'fir' | 'farFir' | 'rhododendron' | 'rock' | 'broadleaf' | 'pine' | 'betel' | 'bamboo' | 'tea' | 'orchard' | 'banana' | 'cane' | 'cedar';
  /** F3 面板的計時名稱 */
  timer: string;
  /** 每段嘗試的數量 */
  tries: number;
  /** 離中心線的範圍；power 越大越集中在路邊 */
  from: number;
  to: number;
  power: number;
  size: [number, number];
  /** 顯示距離 */
  range: number;
  cast: boolean;
  /** 生長的海拔範圍（邊界用雜訊錯開 ±80 m）；省略則不限 */
  alt?: [number, number];
  /** 排成一行一行（茶園、果園）：行距與株距 */
  rows?: [number, number];
  accept(x: number, z: number, altitude: number, slope: number, roll: number): boolean;
}

/** 大小 1 時枝葉往外伸多遠（公尺），要和下面的模型一致；種的時候枝葉不可伸進路面 */
const REACH: Record<PlantRule['model'], number> = {
  bambooGrass: 0.8, fir: 2.6, farFir: 2.6, rhododendron: 1.2, rock: 1, broadleaf: 4, pine: 2.9, betel: 2.8, bamboo: 5, tea: 0.8, orchard: 1.8, banana: 2.3, cane: 1.2, cedar: 2.4,
};

type PlantQuality = Pick<Quality, 'grass' | 'props' | 'detailedTrees'>;

/** 冷杉、箭竹、杜鵑與岩石，低海拔還有闊葉林、檳榔、竹林、松林、茶園與果園，依海拔、坡度與雜訊散布。 */
export function plantRules(def: LevelDefinition, road: RoadPath, q: PlantQuality): PlantRule[] {
  const base = def.baseAltitude ?? 0;
  const firs = q.detailedTrees;
  const rules: PlantRule[] = [
    {
      model: 'bambooGrass', timer: '草叢', tries: Math.round(1500 * q.grass),
      from: 7, to: 34, power: 1.7, size: [0.75, 1.5], range: 230, cast: false, alt: [2450, 9000],
      accept: (x, z, alt, slope, roll) => slope > 0.72 && fbm(x * 0.05, z * 0.05) > 0.36 && roll > forestAt(alt, x, z) * 0.75,
    },
    {
      model: 'fir', timer: '冷杉', tries: Math.round(190 * q.props),
      from: 11, to: 210, power: 1.15, size: [0.7, 1.5], range: firs ? 5000 : 1400 * q.props + 200, cast: true, alt: [2380, 9000],
      // 森林線以上仍有零星幾棵
      accept: (x, z, alt, slope, roll) => slope > 0.5 && roll < forestAt(alt, x, z) * 0.95 + 0.006,
    },
    {
      model: 'rhododendron', timer: '杜鵑', tries: Math.round(60 * q.props),
      from: 8.5, to: 70, power: 1.4, size: [0.6, 1.5], range: 420, cast: true, alt: [2550, 9000],
      accept: (x, z, alt, slope, roll) => slope > 0.62 && fbm(x * 0.03 + 31, z * 0.03) > 0.55 && roll > forestAt(alt, x, z) * 0.8,
    },
    {
      model: 'rock', timer: '岩石', tries: Math.round(70 * q.props),
      from: 7.5, to: 90, power: 1.3, size: [0.25, 1.9], range: 500, cast: true,
      // 陡坡上的碎石較密，草坡上只有零星露頭
      accept: (_x, _z, _alt, slope, roll) => roll < (slope < 0.75 ? 0.75 : 0.1),
    },
  ];
  // impostor 很便宜，遠處山坡也種上樹
  if (firs)
    rules.push({
      model: 'farFir', timer: '遠方冷杉', tries: 420,
      from: 210, to: 900, power: 1.2, size: [0.8, 1.5], range: 5000, cast: false, alt: [2380, 9000],
      accept: (x, z, alt, slope, roll) => slope > 0.45 && roll < forestAt(alt, x, z) * 0.95 + 0.004,
    });
  // 低海拔：霧社到翠峰
  rules.push(
    {
      model: 'broadleaf', timer: '闊葉林', tries: Math.round(170 * q.props),
      from: 9, to: 240, power: 1.15, size: [0.7, 1.4], range: 1600 * q.props + 300, cast: true, alt: [0, 2300],
      accept: (x, z, _alt, slope, roll) => slope > 0.45 && farmAt(x, z) < 0.5 && roll < 0.9,
    },
    {
      model: 'pine', timer: '松林', tries: Math.round(130 * q.props),
      from: 10, to: 240, power: 1.15, size: [0.75, 1.35], range: 1800 * q.props + 300, cast: true, alt: [1850, 2650],
      accept: (x, z, _alt, slope, roll) => slope > 0.5 && farmAt(x, z) < 0.5 && roll < 0.85,
    },
    {
      model: 'betel', timer: '檳榔', tries: Math.round(60 * q.props),
      from: 9, to: 160, power: 1.3, size: [0.85, 1.2], range: 900, cast: true, alt: [0, 1450],
      accept: (x, z, _alt, slope, roll) => slope > 0.7 && fbm(x * 0.01 - 40, z * 0.01) > 0.55 && roll < 0.8,
    },
    {
      model: 'bamboo', timer: '竹林', tries: Math.round(55 * q.props),
      from: 8, to: 120, power: 1.4, size: [0.8, 1.3], range: 700, cast: true, alt: [0, 1850],
      accept: (x, z, _alt, slope, roll) => slope > 0.5 && fbm(x * 0.02 + 70, z * 0.02) > 0.58 && roll < 0.9,
    },
    {
      model: 'tea', timer: '茶園', tries: Math.round(700 * q.grass), rows: [1.7, 1.1],
      from: 9, to: 110, power: 1, size: [0.9, 1.1], range: 320, cast: false, alt: [1150, 1900],
      accept: (x, z, _alt, slope) => slope > 0.85 && farmAt(x, z) > 0.5 && fbm(x * 0.01 + 5, z * 0.01) < 0.5,
    },
    {
      model: 'orchard', timer: '果園', tries: Math.round(90 * q.props), rows: [5, 4.5],
      from: 9, to: 140, power: 1, size: [0.85, 1.15], range: 700, cast: true, alt: [1150, 2150],
      accept: (x, z, _alt, slope) => slope > 0.82 && farmAt(x, z) > 0.5 && fbm(x * 0.01 + 5, z * 0.01) >= 0.5 && fbm(x * 0.01 + 5, z * 0.01) < 0.62,
    },
  );
  // 霧林帶：高大筆直的柳杉與檜木，底下是闊葉樹。只種在常起霧的路段（加在最後，其他植物的亂數才不會變）
  const misty = (def.fogs ?? []).filter((f) => f.always);
  if (misty.length)
    rules.push(
      {
        model: 'cedar', timer: '柳杉', tries: Math.round(620 * q.props),
        from: 8.5, to: 170, power: 1.3, size: [0.7, 1.35], range: 1500 * q.props + 300, cast: true, alt: [2180, 2560],
        accept: (x, z, _alt, slope, roll) => slope > 0.4 && roll < 0.95 && fbm(x * 0.012 + 90, z * 0.012) > 0.3,
      },
      // 林下的箭竹與灌木
      {
        model: 'bambooGrass', timer: '草叢', tries: Math.round(1100 * q.grass),
        from: 7, to: 36, power: 1.6, size: [0.7, 1.4], range: 200, cast: false, alt: [2180, 2450],
        accept: (x, z, _alt, slope) => slope > 0.55 && fbm(x * 0.05, z * 0.05) > 0.3,
      },
      {
        model: 'rhododendron', timer: '灌木', tries: Math.round(120 * q.props),
        from: 8, to: 60, power: 1.4, size: [0.6, 1.5], range: 350, cast: true, alt: [2180, 2550],
        accept: (_x, _z, _alt, slope, roll) => slope > 0.5 && roll < 0.9,
      },
    );
  // 這個關卡海拔範圍用不到的植物不建
  let [lo, hi] = [Infinity, -Infinity];
  for (const p of road.samples) [lo, hi] = [Math.min(lo, p.y + base), Math.max(hi, p.y + base)];
  const kept = rules.filter((k) => k.tries && (!k.alt || (k.alt[1] > lo - 400 && k.alt[0] < hi + 600)));
  if (!def.motorway) return kept;
  // 國道：平地的闊葉樹、竹叢、檳榔，沒有高山植物；路比山路寬，全部往外移，近路處稀疏一些
  const wide = road.w.edge - 5.6 + 4;
  if (def.scenery) return planted(def.scenery, q, wide);
  return kept
    .filter((k) => k.model === 'broadleaf' || k.model === 'bamboo' || k.model === 'betel' || k.model === 'rock')
    .map((k) => ({
      ...k,
      from: k.from + wide,
      to: k.to + wide,
      tries: k.model === 'rock' ? Math.round(k.tries * 0.15) : k.model === 'broadleaf' ? Math.round(k.tries * 0.8) : k.tries,
      // 平地也要種：山路的規則只種在坡上
      accept: (x: number, z: number, alt: number, slope: number, roll: number) => (k.model === 'rock' ? roll < 0.2 : slope > 0.4 && k.accept(x, z, alt, 1, roll)),
    }));
}

/** 有土地使用資料的國道：樹林、果園、香蕉、甘蔗種在真正的地方，田裡和水上不長樹 */
function planted(land: Scenery, q: PlantQuality, wide: number): PlantRule[] {
  const on = (x: number, z: number, odds: Partial<Record<Land, number>>, roll: number) => roll < (odds[land.at(x, z)] ?? 0);
  const p = q.props;
  const base = { power: 1, cast: true } as const;
  return [
    { ...base, model: 'broadleaf', timer: '闊葉林', tries: Math.round(300 * p), from: 9 + wide, to: 330, size: [0.7, 1.4], range: 1700 * p + 300, power: 1.1,
      accept: (x, z, _a, slope, roll) => slope > 0.4 && on(x, z, { [Land.Forest]: 1, [Land.Park]: 0.4, [Land.Scrub]: 0.25, [Land.Verge]: 0.3, [Land.Grass]: 0.2, [Land.Cemetery]: 0.12, [Land.Town]: 0.06, [Land.Industry]: 0.05 }, roll) },
    { ...base, model: 'bamboo', timer: '竹林', tries: Math.round(60 * p), from: 12 + wide, to: 180, size: [0.8, 1.3], range: 800,
      accept: (x, z, _a, slope, roll) => slope > 0.4 && fbm(x * 0.02 + 70, z * 0.02) > 0.5 && on(x, z, { [Land.Forest]: 0.9, [Land.Scrub]: 0.3, [Land.Orchard]: 0.05 }, roll) },
    { ...base, model: 'betel', timer: '檳榔', tries: Math.round(90 * p), from: 12 + wide, to: 220, size: [0.85, 1.2], range: 900,
      accept: (x, z, _a, slope, roll) => slope > 0.6 && fbm(x * 0.01 - 40, z * 0.01) > 0.52 && on(x, z, { [Land.Orchard]: 0.9, [Land.Forest]: 0.25, [Land.Scrub]: 0.1, [Land.Verge]: 0.03 }, roll) },
    { ...base, model: 'orchard', timer: '果園', tries: Math.round(150 * p), rows: [4.5, 4], from: 12 + wide, to: 170, size: [0.85, 1.2], range: 600,
      accept: (x, z, _a, slope, roll) => slope > 0.7 && fbm(x * 0.01 - 40, z * 0.01) <= 0.52 && on(x, z, { [Land.Orchard]: 1 }, roll) },
    { ...base, model: 'banana', timer: '香蕉園', tries: Math.round(1500 * p), rows: [3.4, 3.2], from: 11 + wide, to: 95, size: [0.85, 1.2], range: 420,
      accept: (x, z, _a, slope, roll) => slope > 0.8 && on(x, z, { [Land.Banana]: 1, [Land.Town]: 0.008, [Land.Orchard]: 0.03 }, roll) },
    { ...base, model: 'cane', timer: '甘蔗田', tries: Math.round(1900 * p), rows: [2.1, 1.9], from: 11 + wide, to: 75, size: [1, 1.25], range: 300, cast: false,
      accept: (x, z, _a, slope, roll) => slope > 0.8 && on(x, z, { [Land.Cane]: 1 }, roll) },
  ];
}

/** 一組植物：第幾條規則、從哪個取樣點開始的 100 m、每棵的矩陣 */
export interface PlantBatch {
  rule: number;
  matrices: Float32Array;
  center: [number, number, number];
}

/** 一段路兩側植物的位置。每 100 m 一組，各組各自的亂數，分段算出來和整條一起算相同。 */
export function placePlants(rules: PlantRule[], road: RoadPath, field: TerrainField, base: number, span: Span): PlantBatch[] {
  const out: PlantBatch[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const rot = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  rules.forEach((k, kindIndex) => {
    for (let start = Math.ceil(span.from / CHUNK) * CHUNK; start < span.to; start += CHUNK) {
      const r = rng(1234 + kindIndex * 7919 + start);
      const list: number[] = [];
      const center: [number, number, number] = [0, 0, 0];
      for (let t = 0; t < k.tries; t++) {
        const side = r() < 0.5 ? -1 : 1;
        const off = k.from + r() ** k.power * (k.to - k.from);
        const roll = r();
        const spin = r() * 6.28;
        const size = k.size[0] + r() ** 2 * (k.size[1] - k.size[0]);
        let [x, , z] = road.point(Math.floor(start + r() * CHUNK), side * off);
        if (k.rows) {
          // 沿等高線一行一行種：行的方向由坡向決定
          const a = Math.atan2(field.sample(x, z + 3).height - field.sample(x, z - 3).height, field.sample(x + 3, z).height - field.sample(x - 3, z).height);
          const [c, s] = [Math.cos(a), Math.sin(a)];
          const u = Math.round((x * c + z * s) / k.rows[0]) * k.rows[0];
          const v = Math.round((-x * s + z * c) / k.rows[1]) * k.rows[1];
          [x, z] = [u * c - v * s, u * s + v * c];
        }
        const g = field.sample(x, z);
        // 內側急彎會把點推到另一段路上；停車場也不種
        if (g.distance < Math.max(k.from - 0.5, road.w.rail + REACH[k.model] * size) || g.flat > 0.02 || field.sites?.meadow(x, z)) continue;
        const altitude = g.height + base;
        if (k.alt) {
          const wobble = (fbm(x * 0.004 + kindIndex, z * 0.004, 2) - 0.5) * 160;
          if (altitude + wobble < k.alt[0] || altitude + wobble > k.alt[1]) continue;
        }
        const slope = 2 / Math.hypot(field.sample(x + 2, z).height - g.height, field.sample(x, z + 2).height - g.height, 2);
        if (!k.accept(x, z, altitude, slope, roll)) continue;
        // 10.5 m 以內的坡面是內插的，略微埋深避免懸空
        const sink = g.distance < 10.5 ? 0.25 : k.from > 100 ? 0.8 : 0.05;
        m.compose(pos.set(x, g.height - sink, z), rot.setFromAxisAngle(up, spin), scale.set(size, size * (0.85 + roll * 0.3), size));
        list.push(...m.elements);
        center[0] += x;
        center[1] += g.height - sink;
        center[2] += z;
      }
      const n = list.length / 16;
      if (n) out.push({ rule: kindIndex, matrices: Float32Array.from(list), center: [center[0] / n, center[1] / n, center[2] / n] });
    }
  });
  return out;
}

interface Visual {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** 陰影專用的材質（impostor） */
  depth?: THREE.Material;
  /** 近距離改用的高精度模型 */
  near?: { geometry: THREE.BufferGeometry; material: THREE.Material; within: number };
}

/** 各段共用的植物規則、模型與材質 */
export interface VegetationKit {
  rules: PlantRule[];
  visuals: Visual[];
  road: RoadPath;
  field: TerrainField;
  base: number;
  dispose(): void;
}

export function buildVegetation(def: LevelDefinition, road: RoadPath, field: TerrainField, q: Quality, gl: THREE.WebGLRenderer): { root: THREE.Group; dispose(): void } {
  const kit = vegetationKit(def, road, field, q, gl);
  return { root: vegetationSection(kit, road.all), dispose: kit.dispose };
}

export function vegetationKit(def: LevelDefinition, road: RoadPath, field: TerrainField, q: Quality, gl: THREE.WebGLRenderer): VegetationKit {
  const rules = plantRules(def, road, q);
  const used = new Set(rules.map((r) => r.model));
  const mat = (kind: 'grass' | 'tree' | 'object', side: THREE.Side = THREE.FrontSide, range = 0) =>
    weathered(new THREE.MeshStandardMaterial({ vertexColors: true, side, roughness: 1, flatShading: kind === 'object' }), kind, { range });
  const firs: FirModels | null = q.detailedTrees && used.has('fir') ? buildFirs(gl) : null;
  let boulder: Visual['near'];
  if (q.terrainDetail && used.has('rock')) {
    const rockMap = rockDetail();
    const material = weathered(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), 'object', { rock: rockMap });
    material.userData.textures = [rockMap];
    boulder = { geometry: boulderGeometry(), material, within: 90 };
  }
  const flowers = ATMO[16] > 0.5;
  let low: THREE.Material | null = null;
  const lowMat = () => (low ??= mat('tree'));
  const make: Record<PlantRule['model'], () => Visual> = {
    bambooGrass: () => ({ geometry: bambooGrass(), material: mat('grass', THREE.DoubleSide, 230) }),
    fir: () => ({ geometry: firs?.far.geometry ?? fir(), material: firs?.far.material ?? mat('tree'), depth: firs?.far.depth, near: firs ? { ...firs.near, within: 120 } : undefined }),
    farFir: () => ({ geometry: firs!.far.geometry, material: firs!.far.material }),
    rhododendron: () => ({ geometry: rhododendron(flowers), material: mat('tree') }),
    rock: () => ({ geometry: rock(), material: mat('object'), near: boulder }),
    broadleaf: () => ({ geometry: broadleaf(), material: lowMat() }),
    pine: () => ({ geometry: pine(), material: lowMat() }),
    betel: () => ({ geometry: betel(), material: lowMat() }),
    bamboo: () => ({ geometry: bamboo(), material: lowMat() }),
    tea: () => ({ geometry: teaBush(), material: lowMat() }),
    orchard: () => ({ geometry: orchardTree(), material: lowMat() }),
    banana: () => ({ geometry: banana(), material: lowMat() }),
    cedar: () => ({ geometry: cedar(), material: lowMat() }),
    cane: () => ({ geometry: cane(), material: lowMat() }),
  };
  const visuals = rules.map((r) => make[r.model]());
  for (const v of visuals) {
    v.geometry.userData.shared = v.material.userData.shared = true;
    if (v.near) v.near.geometry.userData.shared = v.near.material.userData.shared = true;
  }
  return {
    rules,
    visuals,
    road,
    field,
    base: def.baseAltitude ?? 0,
    dispose: () => {
      firs?.dispose();
      for (const v of visuals) {
        v.geometry.dispose();
        v.material.dispose();
        v.near?.geometry.dispose();
        v.near?.material.dispose();
      }
    },
  };
}

/** 一段路兩側的植物；batches 可以由 worker 先算好 */
export function vegetationSection(kit: VegetationKit, span: Span, batches = placePlants(kit.rules, kit.road, kit.field, kit.base, span)): THREE.Group {
  const group = new THREE.Group();
  for (const b of batches) {
    const k = kit.rules[b.rule];
    const v = kit.visuals[b.rule];
    const center = new THREE.Vector3(...b.center);
    const count = b.matrices.length / 16;
    const make = (geometry: THREE.BufferGeometry, material: THREE.Material, from: number, range: number) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.instanceMatrix.array.set(b.matrices);
      mesh.receiveShadow = true;
      mesh.castShadow = k.cast;
      Object.assign(mesh.userData, { from, range, center, timer: k.timer });
      group.add(mesh);
      return mesh;
    };
    const mesh = make(v.geometry, v.material, v.near?.within ?? 0, k.range);
    if (v.depth) mesh.customDepthMaterial = v.depth;
    if (v.near) make(v.near.geometry, v.near.material, 0, v.near.within);
  }
  return group;
}

const merged = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;

/** 闊葉樹：樹幹加幾團樹冠，約 9 m */
function broadleaf(): THREE.BufferGeometry {
  const r = rng(41);
  const parts = [tint(new THREE.CylinderGeometry(0.16, 0.28, 4.4, 6, 1, true).translate(0, 2, 0), 0x4a3a2a)];
  for (let i = 0; i < 6; i++) {
    const s = 1.5 + r() * 1.2;
    const blob = new THREE.IcosahedronGeometry(s, 1).scale(1, 0.8, 1).translate((r() - 0.5) * 2.6, 5.2 + r() * 2.6, (r() - 0.5) * 2.6);
    parts.push(tint(blob, new THREE.Color(0.05 + r() * 0.03, 0.1 + r() * 0.05, 0.035)));
  }
  return merged(parts);
}

/** 華山松：高瘦的樹幹，頂部不規則的扁平枝葉 */
function pine(): THREE.BufferGeometry {
  const r = rng(43);
  const parts = [tint(new THREE.CylinderGeometry(0.12, 0.26, 12, 6, 1, true).translate(0, 6, 0), 0x51402e)];
  for (let i = 0; i < 7; i++) {
    const y = 6.5 + i * 1.05;
    const s = 2.3 - i * 0.22 + r() * 0.5;
    const pad = new THREE.IcosahedronGeometry(1, 1).scale(s, 0.55, s * (0.7 + r() * 0.4)).translate((r() - 0.5) * 1.4, y, (r() - 0.5) * 1.4);
    parts.push(tint(pad, new THREE.Color(0.025, 0.06 + r() * 0.02, 0.035)));
  }
  return merged(parts);
}

/** 柳杉：筆直的紅褐色樹幹，往下垂的枝葉一層一層疊成窄窄的圓錐，約 21 m。枝梢亮、裡面暗 */
function cedar(): THREE.BufferGeometry {
  const r = rng(61);
  const parts = [tint(new THREE.CylinderGeometry(0.1, 0.42, 19, 7, 1, true).translate(0, 9.5, 0), 0x3c281e)];
  const TIERS = 13;
  const N = 11;
  for (let i = 0; i < TIERS; i++) {
    const t = i / (TIERS - 1);
    const out = 2.3 * (1 - t) ** 0.8 + 0.3;
    const y = 4.4 + i * 1.28;
    const spin = r() * 6.28;
    const pos: number[] = [];
    const col: number[] = [];
    // 一圈枝條：每枝往外伸再垂下來，枝與枝之間凹進去
    const ring = Array.from({ length: N * 2 }, (_, k) => {
      const a = spin + (k / (N * 2)) * Math.PI * 2;
      const l = out * (k % 2 ? 0.5 : 0.82 + r() * 0.36);
      return [Math.cos(a) * l, y - l * 0.42 - (k % 2 ? 0 : r() * 0.5), Math.sin(a) * l];
    });
    for (let k = 0; k < N * 2; k++) {
      const [p, q] = [ring[k], ring[(k + 1) % (N * 2)]];
      pos.push(0, y + 1.5, 0, ...q, ...p);
      const shade = 0.8 + r() * 0.4;
      for (const c of [0.35, k % 2 ? 1.1 : 0.55, k % 2 ? 0.55 : 1.1]) col.push(0.034 * c * shade, 0.082 * c * shade, 0.032 * c * shade);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    // 法線朝外上方，一層看起來是一團而不是一片片的紙
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.flatMap((_, j) => {
      if (j % 3) return [];
      const n = new THREE.Vector3(pos[j], 0.9 + (pos[j + 1] - y) * 0.3, pos[j + 2]).normalize();
      return [n.x, n.y, n.z];
    }), 3));
    parts.push(g);
  }
  for (const g of parts) for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
  return merged(parts);
}

/** 檳榔：細長的灰色樹幹，頂端一圈下垂的羽狀葉 */
function betel(): THREE.BufferGeometry {
  const r = rng(47);
  const parts = [tint(new THREE.CylinderGeometry(0.09, 0.12, 11, 6, 1, true).translate(0, 5.5, 0), 0x8a8478), tint(new THREE.CylinderGeometry(0.13, 0.11, 1.3, 6).translate(0, 11.4, 0), 0x4f7a2a)];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + r() * 0.3;
    const frond = new THREE.PlaneGeometry(0.7, 3.2, 1, 4);
    const p = frond.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const t = (p.getY(k) + 1.6) / 3.2;
      p.setZ(k, -t * t * 1.4); // 葉尖下垂
    }
    frond.translate(0, 1.6, 0).rotateX(-0.9).rotateY(a).translate(0, 12, 0);
    parts.push(tint(frond, new THREE.Color(0.09, 0.2 + r() * 0.05, 0.05)));
  }
  return merged(parts);
}

/** 竹林：一叢往外彎的細竹 */
function bamboo(): THREE.BufferGeometry {
  const r = rng(53);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 11; i++) {
    const a = r() * Math.PI * 2;
    const lean = 0.12 + r() * 0.2;
    const h = 7 + r() * 4;
    const stalk = new THREE.CylinderGeometry(0.035, 0.06, h, 5, 4, true).translate(0, h / 2, 0);
    const p = stalk.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const t = p.getY(k) / h;
      p.setX(k, p.getX(k) + Math.cos(a) * (t * t * h * lean + 0.4));
      p.setZ(k, p.getZ(k) + Math.sin(a) * (t * t * h * lean + 0.4));
    }
    parts.push(tint(stalk, new THREE.Color(0.2, 0.26, 0.1)));
    const top = new THREE.IcosahedronGeometry(1.1, 0).scale(1.3, 0.7, 1.3).translate(Math.cos(a) * (h * lean + 0.4), h * 0.92, Math.sin(a) * (h * lean + 0.4));
    parts.push(tint(top, new THREE.Color(0.11, 0.2 + r() * 0.04, 0.06)));
  }
  return merged(parts);
}

/** 茶樹：修剪成圓弧的矮叢，一行一行排列 */
function teaBush(): THREE.BufferGeometry {
  return merged([tint(new THREE.SphereGeometry(0.75, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.85, 0.62), new THREE.Color(0.05, 0.13, 0.035))]);
}

/** 果樹（水蜜桃、蘋果）：矮樹幹，枝葉往外撐開 */
function orchardTree(): THREE.BufferGeometry {
  const r = rng(59);
  const parts = [tint(new THREE.CylinderGeometry(0.08, 0.13, 1.4, 5, 1, true).translate(0, 0.6, 0), 0x4b3a2b)];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    parts.push(tint(new THREE.IcosahedronGeometry(0.95, 1).scale(1, 0.65, 1).translate(Math.cos(a) * 0.8, 1.9 + r() * 0.3, Math.sin(a) * 0.8), new THREE.Color(0.08, 0.15 + r() * 0.04, 0.05)));
  }
  return merged(parts);
}

/** 香蕉：粗短的假莖，頂端大片下垂的葉子 */
function banana(): THREE.BufferGeometry {
  const r = rng(61);
  const parts = [tint(new THREE.CylinderGeometry(0.1, 0.16, 2.3, 6, 1, true).translate(0, 1.1, 0), 0x7c7a3e)];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + r() * 0.5;
    const leaf = new THREE.PlaneGeometry(0.62, 2.3, 1, 4);
    const p = leaf.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const t = (p.getY(k) + 1.15) / 2.3;
      p.setZ(k, -t * t * 1.1);
      p.setX(k, p.getX(k) * (0.35 + 1.3 * Math.sin(Math.min(1, t * 0.9 + 0.1) * Math.PI) ** 0.6));
    }
    leaf.translate(0, 1.15, 0).rotateX(-0.55 - r() * 0.35).rotateY(a).translate(0, 2.1, 0);
    parts.push(tint(leaf, new THREE.Color(0.08 + r() * 0.04, 0.21 + r() * 0.05, 0.035)));
  }
  return merged(parts);
}

/** 甘蔗：一叢密密的長葉，約 2.8 m */
function cane(): THREE.BufferGeometry {
  const r = rng(67);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 14; i++) {
    const a = r() * Math.PI * 2;
    const h = 2.1 + r() * 0.9;
    const leaf = new THREE.PlaneGeometry(0.2, h, 1, 3);
    const p = leaf.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const t = (p.getY(k) + h / 2) / h;
      p.setZ(k, t * t * (0.3 + r() * 0.05));
      p.setX(k, p.getX(k) * (1.3 - t));
    }
    leaf.translate((r() - 0.5) * 0.3, h / 2, 0).rotateY(a).translate((r() - 0.5) * 1.6, 0, (r() - 0.5) * 1.6);
    parts.push(tint(leaf, new THREE.Color(0.12 + r() * 0.07, 0.21 + r() * 0.05, 0.045)));
  }
  return merged(parts);
}

/** 玉山箭竹：一叢細葉，根部暗、葉尖亮 */
function bambooGrass(): THREE.BufferGeometry {
  const r = rng(8);
  const pos: number[] = [];
  const normal: number[] = [];
  const col: number[] = [];
  for (let i = 0; i < 16; i++) {
    const a = r() * Math.PI * 2;
    const lean = 0.12 + r() * 0.38;
    const h = 0.4 + r() * 0.4;
    const [dx, dz] = [Math.cos(a), Math.sin(a)];
    const root = r() * 0.32;
    const [bx, bz] = [dx * root, dz * root];
    const w = 0.028 + r() * 0.02;
    pos.push(bx - dz * w, -0.2, bz + dx * w, bx + dz * w, -0.2, bz - dx * w, bx + dx * lean, h, bz + dz * lean);
    for (let k = 0; k < 3; k++) normal.push(0, 1, 0); // 法線朝上，受光與地面一致
    const t = r();
    col.push(0.075, 0.125, 0.032, 0.075, 0.125, 0.032, 0.22 + t * 0.12, 0.34 + t * 0.05, 0.09);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** 台灣冷杉：尖塔形，枝葉一層層往上縮 */
function fir(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [tint(new THREE.CylinderGeometry(0.1, 0.2, 2.4, 5, 1, true).translate(0, 1, 0), 0x3b2c20)];
  const tiers = 6;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const cone = new THREE.ConeGeometry(1.75 * (1 - t * 0.78), 2.5 - t * 0.7, 7, 1, true).rotateY(i * 0.7);
    parts.push(tint(cone.translate(0, 1.9 + t * 6.6, 0), new THREE.Color(0.018, 0.045, 0.026).lerp(new THREE.Color(0.05, 0.1, 0.05), t)));
  }
  return mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
}

/** 高山杜鵑：半球形灌叢，花期時開滿粉白色的花 */
function rhododendron(bloom: boolean): THREE.BufferGeometry {
  const r = rng(19);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const s = 0.4 + r() * 0.35;
    const blob = new THREE.IcosahedronGeometry(s, 1).scale(1, 0.72, 1);
    parts.push(tint(blob.translate((r() - 0.5) * 0.9, 0.25 + r() * 0.15, (r() - 0.5) * 0.9), new THREE.Color(0.04, 0.085 + r() * 0.03, 0.03)));
  }
  if (bloom)
    for (let i = 0; i < 34; i++) {
      const a = r() * Math.PI * 2;
      const e = 0.25 + r() * 1.2;
      const d = 0.72;
      const f = new THREE.OctahedronGeometry(0.075, 0).translate(Math.cos(a) * Math.cos(e) * d, 0.28 + Math.sin(e) * 0.48, Math.sin(a) * Math.cos(e) * d);
      parts.push(tint(f, new THREE.Color(0.85, 0.36 + r() * 0.35, 0.55 + r() * 0.2)));
    }
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
}

/** 高精度岩塊：用隨機平面切出稜角，再加上細碎起伏 */
function boulderGeometry(): THREE.BufferGeometry {
  const r = rng(88);
  const soft = new THREE.IcosahedronGeometry(0.72, 9);
  soft.deleteAttribute('uv');
  soft.deleteAttribute('normal');
  const g = mergeVertices(soft);
  const cuts = Array.from({ length: 15 }, () => ({ n: new THREE.Vector3(r() - 0.5, r() - 0.35, r() - 0.5).normalize(), d: 0.4 + r() * 0.22 }));
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    for (const c of cuts) {
      const over = v.dot(c.n) - c.d;
      if (over > 0) v.addScaledVector(c.n, -over * 0.94);
    }
    const rough = 1 + (fbm(v.x * 7 + 9, v.y * 7 + v.z * 5 + 3, 4) - 0.5) * 0.16;
    p.setXYZ(i, v.x * rough * 1.45, clamp(v.y * rough * 1.05, -0.25, 1), v.z * rough * 1.25);
  }
  g.computeVertexNormals();
  return tint(g, new THREE.Color(0.34, 0.33, 0.3));
}

/** 灰色岩塊 */
function rock(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(0.7, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = 0.7 + 0.6 * fbm(p.getX(i) * 1.9 + 7, p.getY(i) * 1.9 + p.getZ(i) * 2.3 + 3, 2);
    p.setXYZ(i, p.getX(i) * k * 1.2, clamp(p.getY(i) * k * 0.8, -0.25, 1), p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return tint(g, new THREE.Color(0.24, 0.235, 0.22));
}
