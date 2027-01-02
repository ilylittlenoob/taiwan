import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from '../core/math';
import type { Quality } from '../core/quality';
import { bicycle, crankset, CYCLE } from '../crowd/bicycle';
import { weathered } from '../env/atmosphere';
import type { PassColor } from '../traffic/passLight';
import { grain, tint } from './geometry';
import { panel } from './Props';
import type { RoadPath } from './RoadPath';
import { Flock, planFlock } from './Flock';
import { Lodges } from './Lodges';
import { CURB, edges, type Path, type Run, type Sites, type Spot, type Surface, type Tone, type Vec } from './sites';
import { rockDetail } from './surfaceTextures';
import type { LevelDefinition } from './types';
import { dressWuling, metric, type Skin, SKIN, stoneRail } from './WulingModels';

/**
 * 沿路景點的畫面：鋪面、擋土牆、欄杆、階梯是實際的輪廓與高度。武嶺亭與平台的矮牆、欄杆、地坪在 WulingModels.ts；
 * 公廁、告示牌與其他景點還是簡單的量體。
 */
export interface SiteModels {
  root: THREE.Group;
  /** 可替換的掛載點（例如 sign-3275）：y = 0 是平台面，+Z 是正面 */
  mounts: Map<string, THREE.Group>;
  /** 停著的車、遊客 */
  cars: THREE.Matrix4[];
  people: Person[];
  /** 會走動的羊（陰影每幀更新） */
  flock: THREE.Group | null;
  /** snow 0~1：雪季管制點只在有雪或結冰時出現；night 0~1：民宿的燈 */
  update(snow: number, light: (dir: 1 | -1) => PassColor, night: number): void;
  /** 每幀：依鏡頭位置載入民宿、羊群走動 */
  move(dt: number, eye: THREE.Vector3): void;
}

/** 遊客：phone 指定拿手機拍照（true）或站著（false），沒寫就隨機 */
export type Person = THREE.Matrix4 & { phone?: boolean; rider?: boolean };

const FONT = '"Noto Sans TC","Microsoft JhengHei",sans-serif';
const COLORS = { green: 0x18f070, yellow: 0xffb010, red: 0xff2414 } as const;
const DARK = 0x3a3d40;
/** 有自己一組模型檔的景點（public/models/<景點>.glb），其他的房子在 qingjing.glb */
const MODELED = new Set(['cuifeng', 'yuanfeng']);

export function buildSites(sites: Sites, road: RoadPath, def: LevelDefinition, ground: (x: number, z: number) => number, q: Quality): SiteModels {
  const root = new THREE.Group();
  const mounts = new Map<string, THREE.Group>();
  const cars: THREE.Matrix4[] = [];
  const people: Person[] = [];
  const posts: THREE.Matrix4[] = [];
  const r = rng(3275);
  const rock = q.road ? rockDetail() : null;
  const stone = weathered(new THREE.MeshStandardMaterial({ color: rock ? 0xa09d94 : 0x8f8c84, roughness: 0.95, side: THREE.DoubleSide }), 'object', rock ? { rock } : {});
  if (rock) stone.userData.textures = [rock];
  const asphalt = weathered(new THREE.MeshStandardMaterial({ color: 0x4d4e52, roughness: 0.92 }), 'object');
  const floor = weathered(new THREE.MeshStandardMaterial({ color: 0xa5a39c, roughness: 0.85 }), 'object');
  // 民宿門前的碎石地
  const pebbles = grain(228, 130, 61);
  const gravel = weathered(new THREE.MeshStandardMaterial({ color: 0x9c8f78, map: pebbles, roughness: 0.96 }), 'object');
  const wood = weathered(new THREE.MeshStandardMaterial({ color: 0x7b5a3b, roughness: 0.9 }), 'object');
  // 鳶峰：紅色壓花地坪、木紋混凝土露台、咖啡色欄杆
  const tones: Record<Tone, THREE.Material> = {
    brick: weathered(new THREE.MeshStandardMaterial({ color: 0x9c6450, map: pebbles, roughness: 0.9 }), 'object'),
    plank: weathered(new THREE.MeshStandardMaterial({ color: 0x8b7468, map: pebbles, roughness: 0.9 }), 'object'),
  };
  const paint = weathered(new THREE.MeshStandardMaterial({ color: 0xe2e2dc, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 'object');
  const solid = weathered(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }), 'object');
  const add = (g: THREE.BufferGeometry, m: THREE.Material, cast = true) => {
    const o = new THREE.Mesh(g, m);
    o.receiveShadow = true;
    o.castShadow = cast;
    root.add(o);
    return o;
  };
  /** 先用素色，模型檔載入後換上同名的貼圖（dressWuling） */
  const skinned = new Map<Skin, THREE.MeshStandardMaterial>();
  const clad = (g: THREE.BufferGeometry, skin: Skin, cast = true) => {
    const { color, roughness } = SKIN[skin];
    let m = skinned.get(skin);
    if (!m) skinned.set(skin, (m = weathered(new THREE.MeshStandardMaterial({ color, roughness, metalness: skin === 'steel' ? 0.25 : 0 }), 'object')));
    const o = add(g, m, cast);
    o.userData.skin = skin;
    return o;
  };
  const mesh = (s: Surface, y?: (x: number, z: number) => number) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3));
    g.setIndex(s.idx);
    g.computeVertexNormals();
    if (y) {
      // 出入口的鋪面和主體是分開的兩片：法線由高度算，接縫才看不出來
      const n = g.attributes.normal;
      for (let i = 0; i < n.count; i++) {
        const [x, z] = [s.pos[i * 3], s.pos[i * 3 + 2]];
        const [u, v] = [y(x - 0.5, z) - y(x + 0.5, z), y(x, z - 0.5) - y(x, z + 0.5)];
        const l = Math.hypot(u, 1, v);
        n.setXYZ(i, u / l, 1 / l, v / l);
      }
    }
    return g;
  };
  /** 各景點的房子，鍵是模型檔名 */
  const homes = new Map<string, Map<string, THREE.Group>>();
  const house = (set: string, id: string, g: THREE.Group) => (homes.get(set) ?? homes.set(set, new Map()).get(set)!).set(id, g);
  const herd = sites.list.flatMap((s) => s.meadows.flatMap((m) => planFlock(s, m, (x, z) => Math.hypot(ground(x + 1, z) - ground(x - 1, z), ground(x, z + 1) - ground(x, z - 1)) / 2)));
  const flock = herd.length ? new Flock(herd, ground, q) : null;
  const parts: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, color: number, at: THREE.Matrix4) => {
    const g = tint(new THREE.BoxGeometry(w, h, d).toNonIndexed(), color).applyMatrix4(at);
    g.deleteAttribute('uv');
    parts.push(g);
  };
  /** 從 a 到 b 的長條，中心比兩端高 lift */
  const M = new THREE.Matrix4();
  const beam = (a: Vec, b: Vec, lift: number, w: number, h: number, color: number, pad = 0.02) => {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const l = d.length();
    M.makeRotationFromEuler(new THREE.Euler(-Math.asin(d.y / l), Math.atan2(d.x, d.z), 0, 'YXZ')).setPosition((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + lift, (a[2] + b[2]) / 2);
    box(w, h, l + pad, color, M);
  };
  const put = (x: number, y: number, z: number, yaw: number) => new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);

  for (const site of sites.list) {
    for (const p of site.pads) {
      const fancy = p.kind === 'platform';
      if (fancy) {
        // 地坪的切縫對齊平台最長的一邊
        const [a, b] = p.poly.map((v, i) => [v, p.poly[(i + 1) % p.poly.length]]).sort((u, v) => Math.hypot(v[1][0] - v[0][0], v[1][1] - v[0][1]) - Math.hypot(u[1][0] - u[0][0], u[1][1] - u[0][1]))[0];
        clad(metric(mesh(sites.surface(p)), SKIN.paving.size, Math.atan2(b[0] - a[0], b[1] - a[1]), a), 'paving', false).userData.site = p.id;
      } else if (p.tone || site.blocks.some((b) => b.lodge && b.id === p.id)) {
        const g = mesh(sites.surface(p, p.tone && 'pad'), p.y);
        // 紅磚色的停車場：接到馬路的那一段還是柏油
        if (p.tone && p.entries.length) {
          const way = add(mesh(sites.surface(p, 'entry'), p.y).translate(0, -0.02, 0), asphalt, false); // 和紅磚重疊的地方藏在底下
          way.userData.site = p.id;
        }
        g.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position.count }, (_, i) => [g.attributes.position.getX(i) / 2.4, g.attributes.position.getZ(i) / 2.4]).flat(), 2));
        add(g, p.tone ? tones[p.tone] : gravel, false).userData.site = p.id;
      } else add(mesh(sites.surface(p), p.y), p.kind === 'parking' ? asphalt : p.kind === 'deck' ? wood : floor, false).userData.site = p.id;
      // 擋土牆：由鋪面邊緣往下到地面
      const walls: number[] = [];
      for (const w of sites.rims(p, ground)) {
        const [a, b] = [w.a, w.b];
        walls.push(...a, b[0], w.foot, b[2], ...b, ...a, a[0], w.foot, a[2], b[0], w.foot, b[2]);
        if (w.low && !p.raised) beam(a, b, CURB.height / 2, CURB.half * 2, CURB.height, 0x96938a, 0.1);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(walls, 3));
      g.computeVertexNormals();
      if (fancy) clad(metric(g, SKIN.rubble.size), 'rubble');
      else add(g, p.kind === 'deck' && !p.tone ? wood : stone);
    }
    // 停車格：兩側與底端的白線
    const lines: number[] = [];
    for (const b of site.bays) {
      const y = (x: number, z: number) => (sites.at(x, z, 1)?.y ?? 0) + 0.02;
      const [s, c] = [Math.sin(b.yaw), Math.cos(b.yaw)];
      const at = (u: number, v: number): Vec => {
        const [x, z] = [b.x + u * c + v * s, b.z - u * s + v * c];
        return [x, y(x, z), z];
      };
      const strip = (u0: number, v0: number, u1: number, v1: number) => {
        const n = Math.ceil(Math.hypot(u1 - u0, v1 - v0));
        for (let k = 0; k < n; k++) {
          const [lx, lz] = [Math.abs(u1 - u0) > Math.abs(v1 - v0) ? 0 : 0.05, Math.abs(u1 - u0) > Math.abs(v1 - v0) ? 0.05 : 0];
          const q0 = [u0 + ((u1 - u0) * k) / n, v0 + ((v1 - v0) * k) / n];
          const q1 = [u0 + ((u1 - u0) * (k + 1)) / n, v0 + ((v1 - v0) * (k + 1)) / n];
          const [A, B, C, D] = [at(q0[0] - lx, q0[1] - lz), at(q1[0] - lx, q1[1] + lz), at(q1[0] + lx, q1[1] + lz), at(q0[0] + lx, q0[1] - lz)];
          lines.push(...A, ...B, ...C, ...A, ...C, ...D);
        }
      };
      strip(-1.25, -2.5, -1.25, 2.5);
      strip(1.25, -2.5, 1.25, 2.5);
      if (b.taken) {
        const [f, k] = [at(0, 1.4), at(0, -1.4)];
        const [l, m] = [at(0.8, 0), at(-0.8, 0)];
        const fz = new THREE.Vector3(f[0] - k[0], f[1] - k[1], f[2] - k[2]).normalize();
        const fx = new THREE.Vector3(l[0] - m[0], l[1] - m[1], l[2] - m[2]).normalize();
        const up = new THREE.Vector3().crossVectors(fz, fx).normalize();
        fx.crossVectors(up, fz);
        cars.push(new THREE.Matrix4().makeBasis(fx, up, fz).setPosition(b.x, at(0, 0)[1] - 0.02, b.z));
      }
    }
    if (lines.length) {
      const g = new THREE.BufferGeometry();
      // 朝上的三角形
      for (let i = 0; i < lines.length; i += 9) {
        const n = (lines[i + 5] - lines[i + 2]) * (lines[i + 6] - lines[i]) - (lines[i + 3] - lines[i]) * (lines[i + 8] - lines[i + 2]);
        if (n < 0) for (let k = 0; k < 3; k++) [lines[i + 3 + k], lines[i + 6 + k]] = [lines[i + 6 + k], lines[i + 3 + k]];
      }
      g.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
      g.computeVertexNormals();
      add(g, paint, false);
    }
    for (const t of site.stairs) {
      if (t.ramp) {
        // 架高的木棧坡道：板子、兩側的樑、每隔 30 公分一條防滑條
        for (let i = 1; i < t.line.length; i++) beam(t.line[i - 1], t.line[i], -0.13, t.width + 0.1, 0.24, 0x7a5c4c, 0.1);
        for (const [x, y, z] of t.line.slice(1, -1)) box(t.width + 0.1, 0.24, t.width * 0.3, 0x7a5c4c, put(x, y - 0.131, z, 0));
        for (const s of t.steps) box(t.width - 0.3, 0.012, 0.05, 0xb9b3a8, put(s.x, s.y - 0.5 * 0.165 + 0.006, s.z, s.yaw));
        for (let i = 1; i < t.line.length; i++)
          for (const u of [0.1, 0.5, 0.9]) {
            const [x, y, z] = [0, 1, 2].map((k) => t.line[i - 1][k] + (t.line[i][k] - t.line[i - 1][k]) * u);
            const foot = ground(x, z) - 0.5;
            if (y - 0.25 > foot) box(0.22, y - 0.25 - foot, 0.22, 0x8f8c84, put(x, (y - 0.25 + foot) / 2, z, 0));
          }
        continue;
      }
      const steps: THREE.BufferGeometry[] = [];
      // 轉折處的外側：一根角柱填滿兩段之間的三角形
      for (const [x, y, z] of t.line.slice(1, -1)) {
        const foot = ground(x, z) - 0.8;
        const post = tint(new THREE.CylinderGeometry(t.width / 2, t.width / 2, y - 0.06 - foot, 20).toNonIndexed(), 0x9c9a93).translate(x, (y - 0.06 + foot) / 2, z);
        post.deleteAttribute('uv');
        post.deleteAttribute('color');
        steps.push(metric(post, SKIN.concrete.size));
      }
      for (const s of t.steps) {
        const foot = Math.min(ground(s.x, s.z), s.y - 0.3) - 0.5;
        steps.push(metric(new THREE.BoxGeometry(t.width, s.y - foot, s.depth + 0.06).toNonIndexed().applyMatrix4(put(s.x, (s.y + foot) / 2, s.z, s.yaw)), SKIN.concrete.size));
      }
      clad(mergeGeometries(steps)!, 'concrete');
    }
    for (const f of site.rails) {
      if (f.hedge) {
        hedges(f.runs, solid).forEach((o) => root.add(o));
        continue;
      }
      if (f.stone) {
        const w = stoneRail(f.runs);
        for (const k of f.bare ? (['rubble', 'concrete'] as const) : (['rubble', 'concrete', 'steel'] as const)) clad(w[k], k);
        if (!f.bare) posts.push(...w.posts);
        continue;
      }
      if (f.bars) {
        bars(f.runs);
        continue;
      }
      for (const { a, b } of f.runs) {
        const color = f.wood ? 0x6b4a2c : DARK;
        const w = f.wood ? 0.09 : 0.05;
        for (const h of [0.4, 0.75, 1.1]) beam(a, b, h, w, w, color);
        box(w * 1.3, 1.12, w * 1.3, color, put(a[0], a[1] + 0.56, a[2], Math.atan2(b[0] - a[0], b[2] - a[2])));
      }
    }
    if (site.paths.length) clad(metric(trails(site.paths), SKIN.concrete.size), 'concrete').castShadow = false;
    for (const b of site.blocks) {
      if (b.lodge) {
        const g = new THREE.Group();
        g.position.set(...b.lodge);
        g.rotation.y = b.yaw;
        g.name = b.id;
        house(MODELED.has(site.id) ? site.id : 'qingjing', b.id, g);
        root.add(g);
        continue;
      }
      if (b.hidden) continue;
      const [x, y, z] = b.at;
      const [w, h, d] = b.size;
      box(w, h + b.foot, d, 0xb8b2a4, put(x, y + (h - b.foot) / 2, z, b.yaw));
      box(w + 0.9, 0.22, d + 0.9, 0x4a5a50, put(x, y + h + 0.1, z, b.yaw));
      const t = sign(1.6, 0.5, [b.name], '#1d4f8f', '#fff');
      // 牌子掛在離路較近的長邊
      const n = road.nearest(x, z).sample;
      const face = [0, Math.PI / 2, Math.PI, -Math.PI / 2].map((k) => b.yaw + k).sort((p, o) => Math.sin(o) * (n.x - x) + Math.cos(o) * (n.z - z) - Math.sin(p) * (n.x - x) - Math.cos(p) * (n.z - z))[0];
      const half = Math.abs(Math.sin(face - b.yaw)) > 0.5 ? w / 2 : d / 2;
      t.position.set(x + Math.sin(face) * (half + 0.06), y + h - 0.6, z + Math.cos(face) * (half + 0.06));
      t.rotation.y = face;
      root.add(t);
    }
    for (const s of site.spots)
      if (s.kind === 'model') {
        const g = new THREE.Group();
        g.position.set(...s.at);
        g.rotation.y = s.yaw;
        house(site.id, s.id, g);
        root.add(g);
      } else spot(s);
    // 遊客：平台上與停車場靠路的一側
    for (const p of site.pads) {
      if (p.kind === 'yard') continue;
      const want = Math.round((p.kind === 'platform' ? 12 : 8) * q.props);
      for (let n = 0, tries = 0; n < want && tries < 200; tries++) {
        const [x, z] = [p.box[0] + r() * (p.box[2] - p.box[0]), p.box[1] + r() * (p.box[3] - p.box[1])];
        const hit = sites.at(x, z);
        if (hit?.pad !== p || !clearOf(x, z, site.bays) || site.spots.some((o) => Math.hypot(o.at[0] - x, o.at[2] - z) < (o.kind === 'mount' ? 3.4 : 1.3))) continue;
        // 離邊緣至少半公尺
        if ([[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]].some(([u, v]) => sites.at(x + u, z + v)?.pad !== p)) continue;
        people.push(put(x, hit.y, z, r() * 6.28));
        n++;
      }
    }
  }

  /** 咖啡色的鐵欄杆：方柱、扁平的扶手、細直條 */
  function bars(runs: Run[]): void {
    const brown = 0x4a3026;
    for (const { a, b } of runs) {
      const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
      const yaw = Math.atan2(b[0] - a[0], b[2] - a[2]);
      beam(a, b, 1.1, 0.11, 0.05, brown);
      beam(a, b, 0.14, 0.04, 0.05, brown);
      const n = Math.max(1, Math.round(l / (q.props > 0.6 ? 0.14 : 0.28)));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        box(k ? 0.018 : 0.07, k ? 0.96 : 1.1, k ? 0.018 : 0.07, brown, put(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + (k ? 0.62 : 0.55), a[2] + (b[2] - a[2]) * t, yaw));
      }
    }
  }

  /** 馬路中間的槽化線：黃色外框與斜線 */
  function island(mid: number): void {
    const per = road.length / road.segments;
    const n = Math.round(9 / per);
    const half = (k: number) => 0.62 * (1 - (k / n) ** 2);
    const pos: number[] = [];
    const quad = (a: Vec, b: Vec, c: Vec, d: Vec) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    const at = (k: number, o: number) => road.point(mid + k, o, 0.018);
    for (let k = -n; k < n; k++) {
      const [w0, w1] = [half(k), half(k + 1)];
      for (const e of [1, -1]) {
        const c = [at(k, e * w0 - 0.06), at(k, e * w0 + 0.06), at(k + 1, e * w1 + 0.06), at(k + 1, e * w1 - 0.06)];
        quad(c[0], c[1], c[2], c[3]);
      }
      const w = Math.min(w0, w1) - 0.1;
      if (w > 0.15) {
        const [p, r0] = [at(k, -w), at(k + 1, w)];
        const f = road.at(mid + k);
        quad(p, [p[0] + f.fx * 0.16, p[1], p[2] + f.fz * 0.16], [r0[0] + f.fx * 0.16, r0[1], r0[2] + f.fz * 0.16], r0);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    // 每個三角形都要朝上
    const P = g.attributes.position.array;
    for (let t = 0; t < P.length; t += 9) {
      const up = (P[t + 5] - P[t + 2]) * (P[t + 6] - P[t]) - (P[t + 3] - P[t]) * (P[t + 8] - P[t + 2]);
      if (up < 0) for (let j = 0; j < 3; j++) [P[t + 3 + j], P[t + 6 + j]] = [P[t + 6 + j], P[t + 3 + j]];
    }
    g.computeVertexNormals();
    add(g, weathered(new THREE.MeshStandardMaterial({ color: 0xe0a41c, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 'paint'), false);
  }

  function spot(s: Spot): void {
    const [x, y, z] = s.at;
    const at = (u: number, h: number, v: number) => put(x + u * Math.cos(s.yaw) + v * Math.sin(s.yaw), y + h, z - u * Math.sin(s.yaw) + v * Math.cos(s.yaw), s.yaw);
    if (s.kind === 'gate') {
      // 傘棚：柱子直立，地面上的東西順著路的坡度（斜切，不是傾斜）
      const g = new THREE.Group();
      const i = road.nearest(x, z).index;
      const [a, b] = [road.at(i - 4), road.at(i + 4)];
      const run = Math.hypot(b.x - a.x, b.z - a.z);
      const grade = (((b.y - a.y) / run) * (Math.sin(s.yaw) * (b.x - a.x) + Math.cos(s.yaw) * (b.z - a.z))) / run;
      g.matrixAutoUpdate = false;
      g.position.set(x, y, z);
      g.matrix.copy(put(x, y, z, s.yaw)).multiply(new THREE.Matrix4().set(1, 0, 0, 0, 0, 1, grade, 0, 0, 0, 1, 0, 0, 0, 0, 1));
      house('cuifeng', s.id, g);
      root.add(g);
      island(i);
      return;
    }
    if (s.kind === 'mount') {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.y = s.yaw;
      g.name = s.id;
      mounts.set(s.id, g);
      root.add(g);
      // 正面：兩個人在牌前合照、一個人拍，後面的人沿著平台排隊
      const line: [number, number, number, boolean][] = [[-0.95, 0.85, 0.15, false], [0.95, 0.9, -0.15, false], [0.1, 2.75, Math.PI, true]];
      for (let n = 0; n < 6; n++) line.push([1.9 + n * 0.72, 2.0 + 0.16 * Math.sin(n * 2.3), -Math.PI / 2 + 0.5 * Math.sin(n * 1.7), n % 4 === 3]);
      for (const [u, v, yaw, phone] of line.slice(0, Math.round(line.length * Math.min(1, q.props)))) {
        const m = at(u, 0, v);
        const [px, pz] = [m.elements[12], m.elements[14]];
        if (sites.at(px, pz)?.pad.kind !== 'platform') continue;
        people.push(Object.assign(put(px, y, pz, s.yaw + yaw), { phone }));
      }
    } else if (s.kind === 'camera') {
      box(0.11, 4.2, 0.11, 0x8c9296, at(0, 2.1, 0));
      box(0.09, 0.09, 0.7, 0x8c9296, at(0, 4.15, 0.3));
      box(0.17, 0.17, 0.36, 0xe8e8e4, at(0, 4.02, 0.62));
      box(0.34, 0.45, 0.2, 0xd8d8d2, at(0, 1.5, -0.14));
    } else if (s.kind === 'cabinet') box(0.8, 1.3, 0.4, 0x8a9a8c, at(0, 0.65, 0));
    else if (s.kind === 'bikes') {
      // 四台公路車插在停放架上，騎士站在旁邊喘口氣、拍照
      const [frame, crank] = [bicycle(q.props > 0.7), crankset(q.props > 0.7)];
      const metal = weathered(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.25 }), 'object');
      const colors = [0xb3202a, 0xe8e6df, 0x1d4f8f, 0x2f7d6b].map((c) => new THREE.Color(c));
      const [bikes, cranks] = [frame, crank].map((g) => new THREE.InstancedMesh(g, metal, colors.length));
      colors.forEach((c, n) => {
        const m = at(-1.2 + n * 0.8, 0, 0.05).multiply(new THREE.Matrix4().makeRotationZ(n % 2 ? 0.1 : -0.08));
        bikes.setMatrixAt(n, m);
        bikes.setColorAt(n, c);
        cranks.setMatrixAt(n, new THREE.Matrix4().makeRotationX(1 + n * 1.7).setPosition(...CYCLE.crank).premultiply(m));
      });
      for (const o of [bikes, cranks]) {
        o.castShadow = o.receiveShadow = true;
        root.add(o);
      }
      // 停放架：兩根橫桿、每台前輪兩側的立桿
      for (const h of [0.08, 0.42]) box(3.5, 0.04, 0.04, 0x8c9296, at(0, h, -0.42));
      for (let n = 0; n < 4; n++) for (const u of [-0.06, 0.06]) box(0.025, 0.42, 0.025, 0x8c9296, at(-1.2 + n * 0.8 + u, 0.21, -0.42));
      for (const [u, v, yaw, phone] of [[-1.7, 1.9, 0.9, false], [-0.5, 2.3, -1.4, false], [1.3, 2.1, 0.2, true]] as const) {
        const m = at(u, 0, v);
        const [px, pz] = [m.elements[12], m.elements[14]];
        const on = sites.at(px, pz);
        if (on) people.push(Object.assign(put(px, on.y, pz, s.yaw + yaw), { phone, rider: true }));
      }
    } else if (s.kind === 'bench') {
      box(1.8, 0.07, 0.46, 0x7b5a3b, at(0, 0.42, 0));
      for (const u of [-0.7, 0.7]) box(0.1, 0.4, 0.4, 0x6a6762, at(u, 0.2, 0));
    } else {
      const t = TEXT[s.name] ? guide(TEXT[s.name]) : sign(1.4, 0.9, [s.name], '#4a2d17', '#f6ecd4');
      t.position.set(x + 0.05 * Math.sin(s.yaw), y + 1.25, z + 0.05 * Math.cos(s.yaw));
      t.rotation.y = s.yaw;
      root.add(t);
      box(1.46, 0.96, 0.04, 0x4a3422, at(0, 1.25, 0.02));
      for (const u of [-0.55, 0.55]) box(0.08, 1.6, 0.08, 0x5a4028, at(u, 0.8, 0));
    }
  }

  // 隘口的管制紅綠燈：各立在來車的右側路肩
  const lamps: { dir: 1 | -1; color: keyof typeof COLORS; mat: THREE.MeshBasicMaterial }[] = [];
  if (def.gates)
    for (const [k, dir] of [[0, 1], [1, -1]] as const) {
      const i = road.nearestS(def.gates[k] + dir * 3);
      const p = road.at(i);
      const [x, y, z] = road.point(i, dir * (road.w.rail + 0.35));
      const yaw = Math.atan2(-p.fx * dir, -p.fz * dir);
      const at = (u: number, h: number, v: number) => put(x + u * Math.cos(yaw) + v * Math.sin(yaw), y + h, z - u * Math.sin(yaw) + v * Math.cos(yaw), yaw);
      box(0.14, 3.9, 0.14, 0x8c9296, at(0, 1.75, -0.12));
      box(0.42, 1.2, 0.2, 0x1c2422, at(0, 3.1, 0));
      (['red', 'yellow', 'green'] as const).forEach((color, n) => {
        const mat = new THREE.MeshBasicMaterial({ color: 0x141614, toneMapped: false });
        const o = new THREE.Mesh(new THREE.CircleGeometry(0.15, 20), mat);
        o.applyMatrix4(at(0, 3.47 - n * 0.37, 0.11));
        root.add(o);
        lamps.push({ dir, color, mat });
      });
      const t = sign(1.1, 0.5, ['壅塞時管制'], '#f0c020', '#111');
      t.applyMatrix4(at(0, 2.05, 0.02));
      root.add(t);
      // 停止線
      const line = new THREE.BufferGeometry();
      const j = road.nearestS(def.gates[k]);
      const [o0, o1] = [dir * 0.25, dir * road.w.lane];
      const L = [road.point(j, o0, 0.014), road.point(j, o1, 0.014)];
      const f = road.at(j);
      const e = (v: Vec, d: number): Vec => [v[0] + f.fx * d, v[1], v[2] + f.fz * d];
      const c = [e(L[0], -0.2), e(L[1], -0.2), e(L[1], 0.2), e(L[0], 0.2)];
      line.setAttribute('position', new THREE.Float32BufferAttribute((dir > 0 ? [0, 3, 2, 0, 2, 1] : [0, 1, 2, 0, 2, 3]).flatMap((n) => c[n]), 3));
      line.computeVertexNormals();
      if (line.attributes.normal.getY(0) < 0) line.attributes.position.array.reverse();
      line.computeVertexNormals();
      add(line, paint, false);
    }

  // 雪季管制點：收在路肩的柵欄與告示，有雪才出現
  const winter = new THREE.Group();
  if (def.closure) {
    const i = road.nearestS(def.closure.s);
    const p = road.at(i);
    const { dir } = def.closure;
    const yaw = Math.atan2(-p.fx * dir, -p.fz * dir);
    // 翠峰的拒馬已經在管制點的模型裡；有雪時在外側多擺一排交通錐
    if (def.island !== undefined) {
      for (const side of [1, -1])
        for (let k = -3; k <= 3; k++) {
          const [x, y, z] = road.point(i + k * 3, side * 4.15);
          const cone = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.72, 12), new THREE.MeshStandardMaterial({ color: 0xe2541b, roughness: 0.6 }));
          cone.position.set(x, y + 0.36, z);
          cone.castShadow = true;
          winter.add(cone);
        }
    } else for (const side of [1, -1]) {
      // 柵欄平常收起來：沿著路邊放，不擋車道
      const [x, y, z] = road.point(i, side * (road.w.rail - 0.35));
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.9, 3), new THREE.MeshStandardMaterial({ color: 0xd8401c, roughness: 0.6 }));
      bar.position.set(x + p.fx * 2, y + 0.5, z + p.fz * 2);
      bar.rotation.y = yaw;
      bar.castShadow = true;
      winter.add(bar);
    }
    const [x, y, z] = road.point(i, dir * (road.w.rail + 0.1));
    const t = sign(1.9, 1.3, ['雪季管制', def.closure.text, '加掛雪鏈通行'], '#b3261e', '#fff');
    t.position.set(x, y + 2, z);
    t.rotation.y = yaw;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.2, 0.1), new THREE.MeshStandardMaterial({ color: 0x8c9296, roughness: 0.5 }));
    post.position.set(x - Math.sin(yaw) * 0.06, y + 0.95, z - Math.cos(yaw) * 0.06);
    winter.add(t, post);
    winter.visible = false;
    root.add(winter);
  }

  if (parts.length) add(mergeGeometries(parts)!, solid);
  const stele = mounts.get('sign-3275');
  if (stele) void dressWuling(root, stele, posts, q).catch((e) => console.error('武嶺亭載入失敗', e));
  if (flock) root.add(flock.root);
  const lodges = [...homes].map(([set, list]) => new Lodges(set, root, list, set === 'qingjing' ? flock : null, q));
  if (flock && !homes.has('qingjing')) lodges.push(new Lodges('qingjing', root, new Map(), flock, q));
  let shown = '';
  let dark = 0;
  return {
    root, mounts, cars, people,
    flock: flock?.root ?? null,
    move: (dt, eye) => {
      for (const l of lodges) l.update(eye, dark);
      flock?.update(dt, eye);
    },
    update: (snow, light, night) => {
      dark = night;
      winter.visible = snow > 0.08;
      const now = `${light(1)} ${light(-1)}`;
      if (now === shown) return;
      shown = now;
      for (const l of lamps) l.mat.color.setHex(light(l.dir) === l.color ? COLORS[l.color] : 0x141614);
    },
  };
}

/** 牧場的木柵欄：一段是一根立柱加三根橫木，順著坡面斜切，立柱保持直立 */
function hedges(runs: Run[], material: THREE.Material): THREE.InstancedMesh[] {
  const shape = mergeGeometries([
    ...[0.34, 0.68, 1.02].map((h, k) => tint(new THREE.BoxGeometry(0.045, 0.11, 1.03).toNonIndexed(), [0x77603f, 0x7d6746, 0x806a4a][k]).translate(0.05, h, 0.5)),
    tint(new THREE.CylinderGeometry(0.06, 0.065, 1.55, 7).toNonIndexed(), 0x6b5436).translate(0, 0.42, 0),
  ])!;
  shape.deleteAttribute('uv');
  const out: THREE.InstancedMesh[] = [];
  const M = new THREE.Matrix4();
  for (let i = 0; i < runs.length; i += 60) {
    const part = runs.slice(i, i + 60);
    const o = new THREE.InstancedMesh(shape, material, part.length);
    part.forEach(({ a, b }, n) => {
      const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const l = Math.hypot(d.x, d.z) || 1;
      o.setMatrixAt(n, M.makeBasis(new THREE.Vector3(d.z / l, 0, -d.x / l), new THREE.Vector3(0, 1, 0), d).setPosition(...a));
    });
    o.castShadow = o.receiveShadow = true;
    o.userData.range = 420;
    out.push(o);
  }
  return out;
}

/** 草地上的步道：石板路面，陡的一段是一階一階；兩側往下埋，坡地上才不會懸空 */
function trails(paths: Path[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const quad = (a: Vec, b: Vec, c: Vec, d: Vec) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  const low = (v: Vec, y: number): Vec => [v[0], y, v[2]];
  for (const p of paths)
    for (let i = 1; i < p.line.length; i++) {
      const [lb, lf, rf, rb] = edges(p, i);
      const foot = Math.min(lb[1], lf[1], rb[1], rf[1]) - 0.5;
      const n = p.steep[i - 1] ? Math.max(1, Math.round(Math.abs(lf[1] - lb[1]) / 0.16)) : 0;
      if (!n) {
        quad(lb, lf, rf, rb);
        quad(lb, low(lb, foot), low(lf, foot), lf);
        quad(rf, low(rf, foot), low(rb, foot), rb);
        continue;
      }
      // 踏面取高的那一端，斜坡的碰撞面在底下
      const mix = (a: Vec, b: Vec, t: number, y: number): Vec => [a[0] + (b[0] - a[0]) * t, y, a[2] + (b[2] - a[2]) * t];
      const up = lf[1] > lb[1];
      for (let k = 0; k < n; k++) {
        const [t0, t1] = [k / n, (k + 1) / n];
        const t = up ? t1 : t0;
        const [y, w] = [lb[1] + (lf[1] - lb[1]) * t, rb[1] + (rf[1] - rb[1]) * t];
        const drop = Math.abs(lf[1] - lb[1]) / n + 0.02;
        const [a, b, c, d] = [mix(lb, lf, t0, y), mix(lb, lf, t1, y), mix(rb, rf, t1, w), mix(rb, rf, t0, w)];
        quad(a, b, c, d);
        if (up) quad(a, d, low(d, w - drop), low(a, y - drop));
        else quad(c, b, low(b, y - drop), low(c, w - drop));
        quad(a, low(a, foot), low(b, foot), b);
        quad(c, low(c, foot), low(d, foot), d);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const clearOf = (x: number, z: number, bays: { x: number; z: number }[]) => !bays.some((b) => Math.hypot(b.x - x, b.z - z) < 2.9);

/** 解說牌的內容：標題、內文 */
const TEXT: Record<string, [string, string]> = {
  解說牌: ['武嶺 3,275 公尺', '台灣公路的最高點，位在合歡主峰與合歡東峰之間的鞍部。東邊是奇萊連峰，西邊的雲海常在清晨與傍晚出現。冬季有寒流與水氣時會下雪，路面容易結冰。高山空氣稀薄，請放慢腳步、注意保暖。'],
  地圖解說牌: ['台14甲線 沿線景點', '往霧社：昆陽 2.2 公里、鳶峰 7 公里、翠峰 14 公里。往大禹嶺：松雪樓、合歡山遊客中心、石門山、小風口、合歡北峰登山口。冬季積雪時請加掛雪鏈，並依現場管制通行。'],
};

function guide([title, body]: [string, string]): THREE.Group {
  return panel(1.4, 0.9, (g, W, H) => {
    g.fillStyle = '#efe7d2';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#3d5a45';
    g.fillRect(0, 0, W, H * 0.24);
    // 底部的山稜線
    for (const [k, c] of [[0.1, '#b9c4ae'], [0.05, '#8fa18c']] as const) {
      g.fillStyle = c;
      g.beginPath();
      g.moveTo(0, H);
      for (let i = 0; i <= 40; i++) g.lineTo((i / 40) * W, H * (1 - k - 0.07 * Math.abs(Math.sin(i * 0.37 + k * 40)) - 0.03 * Math.sin(i * 1.3)));
      g.lineTo(W, H);
      g.fill();
    }
    g.fillStyle = '#fff';
    g.font = `700 ${Math.round(H * 0.13)}px ${FONT}`;
    g.fillText(title, W / 2, H * 0.125, W * 0.92);
    g.fillStyle = '#2b2a26';
    const size = Math.round(H * 0.072);
    g.font = `500 ${size}px ${FONT}`;
    const per = Math.floor((W * 0.9) / size);
    for (let i = 0; i * per < body.length; i++) {
      g.textAlign = 'left';
      g.fillText(body.slice(i * per, (i + 1) * per), W * 0.05, H * 0.33 + i * size * 1.45);
    }
  });
}

function sign(w: number, h: number, lines: string[], back: string, ink: string): THREE.Group {
  return panel(w, h, (g, W, H) => {
    g.fillStyle = back;
    g.fillRect(0, 0, W, H);
    g.fillStyle = ink;
    const size = Math.min((H / lines.length) * 0.62, (W * 0.9) / Math.max(...lines.map((l) => l.length)));
    g.font = `700 ${Math.round(size)}px ${FONT}`;
    lines.forEach((l, i) => g.fillText(l, W / 2, ((i + 0.5) / lines.length) * H + 4, W * 0.94));
  });
}
