import * as THREE from 'three';
import { rng as mulberry32 } from '../../core/math';
import { bodyBase, type CarSpec } from '../cars';
import { derive, fitment, WIDE } from './derive';
import { mountParts } from './mount';
import { FIELDS, randomBuild, valueOf, type ZeroBuild } from './parts';

/**
 * 改裝車的穿模檢查（npm run scan-cars 的一部分）：
 * 1. 每兩類零件的每一種搭配，三角形不可互相穿過（所以任何組合都成立）
 * 2. 亂數 500 種組合：輪胎與輪圈依尺寸、ET、外傾角、車高、打滿方向、壓縮 3 cm，不可碰到車身、零件與卡鉗
 */
export interface ZeroIssue {
  part: string;
  detail: string;
}

/** 刻意貼在一起的接合處：寬體的翻邊貼著保桿，另外檢查有沒有從外面穿出來 */
const JOINED = new Set(['flare|front', 'flare|rear', 'flare|skirt']);
const PART = /^part_([a-z]+)_(\d+)/;

interface Piece {
  slot: string;
  n: number;
  /** 三角形頂點，每 9 個數一個 */
  tri: Float32Array;
  box: THREE.Box3;
}

function pieces(root: THREE.Object3D): { parts: Piece[]; body: Float32Array; calipers: Float32Array } {
  root.updateMatrixWorld(true);
  root.traverse((o) => { o.matrixWorldAutoUpdate = true; });
  root.updateMatrixWorld(true);
  const raw = new Map<string, number[]>();
  const v = new THREE.Vector3();
  root.traverse((o) => {
    // 內襯在鈑件裡面看不到，內裝另外檢查
    if (!(o instanceof THREE.Mesh) || o.name === 'ground_glow' || /^(ext_|p_)?liner/.test(o.name)) return;
    let key = 'body';
    for (let p: THREE.Object3D | null = o; p; p = p.parent) {
      const m = PART.exec(p.name);
      if (m) key = `${m[1]}|${m[2]}`;
      else if (/^caliper_/.test(p.name)) key = 'caliper';
      else if (/^wheel_|^rim$/.test(p.name)) key = 'wheel';
      else continue;
      break;
    }
    const out = raw.get(key) ?? raw.set(key, []).get(key)!;
    const at = o.geometry.attributes.position;
    const index = o.geometry.index;
    for (let i = 0; i < (index?.count ?? at.count); i++) {
      v.fromBufferAttribute(at, index ? index.getX(i) : i).applyMatrix4(o.matrixWorld);
      out.push(v.x, v.y, v.z);
    }
  });
  const parts: Piece[] = [];
  for (const [key, list] of raw) {
    const [slot, n] = key.split('|');
    if (!n) continue;
    const tri = new Float32Array(list);
    parts.push({ slot, n: Number(n), tri, box: new THREE.Box3().setFromArray(tri) });
  }
  return { parts, body: new Float32Array(raw.get('body') ?? []), calipers: new Float32Array(raw.get('caliper') ?? []) };
}

/** 線段有沒有穿過三角形 */
function pierce(a: Float32Array, i: number, j: number, b: Float32Array, k: number): boolean {
  const [ox, oy, oz] = [a[i], a[i + 1], a[i + 2]];
  const [dx, dy, dz] = [a[j] - ox, a[j + 1] - oy, a[j + 2] - oz];
  const [e1x, e1y, e1z] = [b[k + 3] - b[k], b[k + 4] - b[k + 1], b[k + 5] - b[k + 2]];
  const [e2x, e2y, e2z] = [b[k + 6] - b[k], b[k + 7] - b[k + 1], b[k + 8] - b[k + 2]];
  const [px, py, pz] = [dy * e2z - dz * e2y, dz * e2x - dx * e2z, dx * e2y - dy * e2x];
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-14) return false;
  const [tx, ty, tz] = [ox - b[k], oy - b[k + 1], oz - b[k + 2]];
  const u = (tx * px + ty * py + tz * pz) / det;
  if (u < 0 || u > 1) return false;
  const [qx, qy, qz] = [ty * e1z - tz * e1y, tz * e1x - tx * e1z, tx * e1y - ty * e1x];
  const w = (dx * qx + dy * qy + dz * qz) / det;
  if (w < 0 || u + w > 1) return false;
  const t = (e2x * qx + e2y * qy + e2z * qz) / det;
  return t >= 0 && t <= 1;
}

const CELL = 0.05;
/** 兩個零件第一個互相穿過的地方；沒有就是 null */
function meet(a: Piece, b: Piece): THREE.Vector3 | null {
  const zone = a.box.clone().intersect(b.box);
  if (zone.isEmpty()) return null;
  const grid = new Map<number, number[]>();
  const id = (x: number, y: number, z: number) => (x + 64) * 65536 + (y + 64) * 256 + (z + 64);
  const cells = (t: Float32Array, i: number, each: (k: number) => void) => {
    const lo = [0, 1, 2].map((c) => Math.min(t[i + c], t[i + 3 + c], t[i + 6 + c]));
    const hi = [0, 1, 2].map((c) => Math.max(t[i + c], t[i + 3 + c], t[i + 6 + c]));
    if (hi[0] < zone.min.x || lo[0] > zone.max.x || hi[1] < zone.min.y || lo[1] > zone.max.y || hi[2] < zone.min.z || lo[2] > zone.max.z) return;
    const from = [Math.max(lo[0], zone.min.x), Math.max(lo[1], zone.min.y), Math.max(lo[2], zone.min.z)].map((n) => Math.floor(n / CELL));
    const to = [Math.min(hi[0], zone.max.x), Math.min(hi[1], zone.max.y), Math.min(hi[2], zone.max.z)].map((n) => Math.floor(n / CELL));
    for (let x = from[0]; x <= to[0]; x++) for (let y = from[1]; y <= to[1]; y++) for (let z = from[2]; z <= to[2]; z++) each(id(x, y, z));
  };
  for (let i = 0; i < b.tri.length; i += 9) cells(b.tri, i, (k) => { const c = grid.get(k); if (c) c.push(i); else grid.set(k, [i]); });
  let hit: THREE.Vector3 | null = null;
  for (let i = 0; i < a.tri.length && !hit; i += 9)
    cells(a.tri, i, (k) => {
      if (hit) return;
      for (const j of grid.get(k) ?? [])
        for (const [p, q] of [[0, 3], [3, 6], [6, 0]])
          if (pierce(a.tri, i + p, i + q, b.tri, j) || pierce(b.tri, j + p, j + q, a.tri, i)) {
            hit = new THREE.Vector3(a.tri[i], a.tri[i + 1], a.tri[i + 2]);
            return;
          }
    });
  return hit;
}

/** 寬體外面不可以露出保桿：從側面看，寬體的每個點都要在最外面 */
function bursts(flare: Piece, other: Piece): number {
  const grid = new Map<string, number[]>();
  const t = other.tri;
  for (let i = 0; i < t.length; i += 9) {
    const [y0, y1] = [Math.min(t[i + 1], t[i + 4], t[i + 7]), Math.max(t[i + 1], t[i + 4], t[i + 7])];
    const [z0, z1] = [Math.min(t[i + 2], t[i + 5], t[i + 8]), Math.max(t[i + 2], t[i + 5], t[i + 8])];
    for (let y = Math.floor(y0 / CELL); y <= Math.floor(y1 / CELL); y++)
      for (let z = Math.floor(z0 / CELL); z <= Math.floor(z1 / CELL); z++) {
        const k = `${y},${z}`;
        const c = grid.get(k);
        if (c) c.push(i);
        else grid.set(k, [i]);
      }
  }
  let worst = 0;
  const f = flare.tri;
  const ray = new Float32Array(6);
  // 每個三角形的中心；朝外的那一面才算
  for (let i = 0; i < f.length; i += 9) {
    const [x, y, z] = [0, 1, 2].map((c) => (f[i + c] + f[i + 3 + c] + f[i + 6 + c]) / 3);
    // 輪拱邊緣往裡折的那一圈在鈑件後面，本來就看不到
    if (Math.hypot(y - 0.335, Math.abs(z) - 1.29) < 0.413) continue;
    const s = Math.sign(x);
    const nx = (f[i + 4] - f[i + 1]) * (f[i + 8] - f[i + 2]) - (f[i + 5] - f[i + 2]) * (f[i + 7] - f[i + 1]);
    if (nx * s <= 1e-7) continue;
    for (const d of [0.004, 0.02]) {
      ray.set([x + s * d, y, z, s * 1.4, y, z]);
      for (const j of grid.get(`${Math.floor(y / CELL)},${Math.floor(z / CELL)}`) ?? []) if (pierce(ray, 0, 3, t, j)) worst = Math.max(worst, d);
    }
  }
  return worst;
}

/** 每兩類零件的所有搭配 */
export function checkPairs(root: THREE.Object3D): ZeroIssue[] {
  const { parts } = pieces(root);
  const out: ZeroIssue[] = [];
  for (let i = 0; i < parts.length; i++)
    for (let j = i + 1; j < parts.length; j++) {
      const [a, b] = [parts[i], parts[j]].sort((p, q) => (p.slot < q.slot ? -1 : 1));
      if (a.slot === b.slot || a.slot === 'rim' || b.slot === 'rim' || !a.box.intersectsBox(b.box)) continue;
      const name = `${a.slot} ${a.n} × ${b.slot} ${b.n}`;
      if (JOINED.has(`${a.slot}|${b.slot}`)) {
        // 1 號是原廠的輪拱壓條：一圈細管半埋在鈑件邊緣，和其他車款相同
        const d = a.n === 1 ? 0 : bursts(a, b);
        if (d) out.push({ part: name, detail: `從寬體外面穿出 ${(d * 1000).toFixed(0)} mm 以上` });
        continue;
      }
      const at = meet(a, b);
      if (at) out.push({ part: name, detail: `互相穿過，在 (${at.toArray().map((n) => n.toFixed(2)).join(', ')})` });
    }
  return out;
}

/** 表面取樣：大三角形切細，只留輪子附近的點 */
function near(tri: Float32Array, car: CarSpec): Float32Array {
  const out: number[] = [];
  const reach = car.wheelRadius + 0.1;
  for (let i = 0; i < tri.length; i += 9) {
    const long = Math.max(...[[0, 3], [3, 6], [6, 0]].map(([p, q]) => Math.hypot(tri[i + p] - tri[i + q], tri[i + p + 1] - tri[i + q + 1], tri[i + p + 2] - tri[i + q + 2])));
    const k = Math.min(40, Math.max(1, Math.ceil(long / 0.03)));
    for (let a = 0; a <= k; a++)
      for (let b = 0; a + b <= k; b++) {
        const [u, v] = [a / k, b / k];
        const p = [0, 1, 2].map((c) => tri[i + c] * (1 - u - v) + tri[i + 3 + c] * u + tri[i + 6 + c] * v);
        if (Math.abs(p[0]) > 0.4 && Math.hypot(p[1] - car.wheelRadius, Math.abs(p[2]) - car.wheelBase / 2) < reach) out.push(...p);
      }
  }
  return new Float32Array(out);
}

/** 亂數組合：輪子在各種姿態下碰不碰得到 */
export function checkWheels(root: THREE.Object3D, count: number, seed = 2087, builds?: ZeroBuild[]): { issues: ZeroIssue[]; tested: number } {
  const base = derive(Object.fromEntries(FIELDS.map((f) => [f.key, f.def])));
  const { parts, body, calipers } = pieces(root);
  const fixed = near(body, base);
  const cache = new Map<string, Float32Array>();
  const shell = (slot: string, n: number) => {
    const key = `${slot}|${n}`;
    let p = cache.get(key);
    if (!p) cache.set(key, (p = near(parts.find((q) => q.slot === slot && q.n === n)?.tri ?? new Float32Array(), base)));
    return p;
  };
  const rand = mulberry32(seed);
  const issues: ZeroIssue[] = [];
  const list = builds ?? Array.from({ length: count }, () => randomBuild(rand));
  for (const [i, b] of list.entries()) {
    const car = derive(b);
    const fit = fitment(b);
    const ride = valueOf(b, 'ride') / 1000;
    const R = car.wheelRadius;
    const rim = (valueOf(b, 'rimSize') * 0.0254) / 2;
    const sets: [string, Float32Array][] = [['車身', fixed], ...['front', 'rear', 'skirt', 'flare'].map((s): [string, Float32Array] => [s, shell(s, b[s] + 1)])];
    const name = `組合 ${i + 1}`;
    // 輪子不可超出輪拱
    const outer = fit.half + fit.width / 2;
    if (outer > 0.912 + WIDE[b.flare] + 0.001) issues.push({ part: name, detail: `輪胎超出輪拱 ${((outer - 0.912 - WIDE[b.flare]) * 1000).toFixed(0)} mm` });
    for (const front of [true, false]) {
      const camber = (valueOf(b, front ? 'camberF' : 'camberR') * Math.PI) / 180;
      const [cc, sc] = [Math.cos(camber), Math.sin(camber)];
      for (const side of [1, -1])
        for (const turn of front ? [0, car.steer.max / 2, car.steer.max, -car.steer.max / 2, -car.steer.max] : [0]) {
          const [ct, st] = [Math.cos(turn * side), Math.sin(turn * side)];
          let worst = 0;
          let what = '';
          for (const [label, pts] of sets)
            for (let k = 0; k < pts.length; k += 3) {
              if (pts[k] * side < 0 || pts[k + 2] > 0 !== front) continue;
              // 換到輪子的座標（左右對稱，一律當成左側）；車身比輪子低 ride、壓縮 3 cm
              const dx = pts[k] * side - fit.half;
              const dy = pts[k + 1] + ride - (R + 0.03);
              const dz = pts[k + 2] - ((front ? 1 : -1) * car.wheelBase) / 2;
              const x1 = dx * ct - dz * st;
              const z1 = dx * st + dz * ct;
              // 上緣往車內倒 camber
              const x2 = x1 * cc - dy * sc;
              const y2 = x1 * sc + dy * cc;
              if (Math.abs(x2) > fit.width / 2 - 0.01) continue;
              const depth = R - Math.hypot(y2, z1);
              if (depth > worst) [worst, what] = [depth, label];
            }
          if (worst > 0.008) {
            issues.push({ part: name, detail: `${front ? '前' : '後'}輪（打 ${((turn * 180) / Math.PI).toFixed(0)}°）插進${what} ${(worst * 100).toFixed(1)} cm；車高 ${ride * 1000}、ET ${valueOf(b, 'et')}、寬 ${(fit.width * 1000).toFixed(0)}` });
            break;
          }
        }
    }
    // 卡鉗要放得進輪圈裡：內筒半徑，以及輻條背面
    const source = parts.find((q) => q.slot === 'rim' && q.n === b.rim + 1);
    if (source && !rimFits(source.tri, calipers, rim / 0.235, car.wheelWidth / 0.245, base)) issues.push({ part: name, detail: `輪框 ${b.rim + 1}（${valueOf(b, 'rimSize')} 吋、${(fit.width * 1000).toFixed(0)} mm）碰到卡鉗` });
  }
  return { issues, tested: list.length };
}

const fits = new Map<string, boolean>();
/** 輪圈轉一圈的包絡（半徑 × 軸向的格子）和卡鉗有沒有重疊 */
function rimFits(rim: Float32Array, calipers: Float32Array, kr: number, kx: number, car: CarSpec): boolean {
  const key = `${rim.length}|${calipers.length}|${kr.toFixed(4)}|${kx.toFixed(4)}`;
  const known = fits.get(key);
  if (known !== undefined) return known;
  // 左前的卡鉗：各半徑最外側的 x
  const face = new Map<number, number>();
  let far = 0;
  for (let i = 0; i < calipers.length; i += 3) {
    if (calipers[i] < 0 || calipers[i + 2] < 0) continue;
    const r = Math.hypot(calipers[i + 1] - car.wheelRadius, calipers[i + 2] - car.wheelBase / 2);
    const x = calipers[i] - car.track / 2;
    far = Math.max(far, r);
    face.set(Math.round(r / 0.01), Math.max(face.get(Math.round(r / 0.01)) ?? -1, x));
  }
  const inner = -0.055;
  let ok = true;
  for (let i = 0; i < rim.length && ok; i += 9) {
    for (let u = 0; u <= 4 && ok; u++)
      for (let v = 0; u + v <= 4; v++) {
        const at = (c: number) => (rim[i + c] * (4 - u - v) + rim[i + 3 + c] * u + rim[i + 6 + c] * v) / 4;
        const x = at(0) * kx;
        const r = Math.hypot(at(1), at(2)) * kr;
        const limit = face.get(Math.round(r / 0.01));
        if (limit !== undefined && x > inner && x < limit - 0.0005 && r < far) { ok = false; break; }
      }
  }
  fits.set(key, ok);
  return ok;
}

/** 依改裝內容整理好、拿掉看不到的零件，給一般的穿模檢查用 */
export function dressed(model: THREE.Object3D, b: ZeroBuild): { car: CarSpec; model: THREE.Object3D } {
  const car = derive(b);
  const copy = model.clone(true);
  copy.getObjectByName('glb_body')!.position.y = bodyBase(car);
  mountParts(copy, car);
  const hidden: THREE.Object3D[] = [];
  copy.traverse((o) => { if (!o.visible && PART.test(o.name)) hidden.push(o); });
  for (const o of hidden) o.removeFromParent();
  return { car, model: copy };
}
