import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { VehicleKind } from './Traffic';

/**
 * 路上 AI 車的外型：台灣國道常見的車款（名稱虛構）。
 * 車身用一串橫切面（站）組成，頭、尾、車底都封口，法線朝外。分成兩個網格：
 * paint（車身色由 instance color 給）與 trim（玻璃、格柵、輪胎、鋁圈、車牌，顏色固定）。
 * 車燈是獨立的方塊（lampMounts），嵌進車身、露出 2 cm，不會和車身共平面。
 * 改外型後跑 npm run scan-cars（檢查在 modelCheck.ts）。
 */

export type ModelId = 'hatch' | 'sedan' | 'taxi' | 'crossover' | 'suv' | 'truck' | 'semi' | 'bus';

/** 一個橫切面：t 由車尾 0 到車頭 1；bottom 車底、belt 腰線、roof 車頂；glass 這一站到下一站的側面是車窗；w 寬度比例 */
type Station = [t: number, bottom: number, belt: number, roof: number, glass: 0 | 1, w: number];

export interface ModelSpec {
  kind: VehicleKind;
  /** 虛構名稱與參考的車型種類（只給說明用） */
  name: string;
  length: number;
  width: number;
  height: number;
  /** 在同一種車（kind）裡的比例 */
  share: number;
  /** 固定車色（計程車），沒有就隨機 */
  paint?: number;
  /** 尾燈、頭燈的中心高度（大型車；小客車由頭尾的腰線決定） */
  tail?: number;
  head?: number;
  /** 車頂寬度比例（窗框往內收） */
  roofWidth?: number;
  wheel?: number;
  axles?: [number, number];
  stations?: Station[];
}

export const MODELS: Record<ModelId, ModelSpec> = {
  // 小型掀背（像 Yaris）：短車頭、高車頂、近乎直立的車尾
  hatch: {
    kind: 'car', name: 'Kaze Lito', length: 4.15, width: 1.73, height: 1.5, share: 0.32, wheel: 0.31, axles: [0.2, 0.8],
    stations: [
      [0.0, 0.42, 0.86, 0.88, 0, 0.92], [0.015, 0.33, 0.86, 1.2, 1, 0.95], [0.06, 0.3, 0.9, 1.42, 1, 0.98], [0.14, 0.3, 0.92, 1.49, 1, 1],
      [0.5, 0.3, 0.92, 1.5, 1, 1], [0.6, 0.3, 0.9, 1.4, 0, 1], [0.71, 0.3, 0.85, 0.9, 0, 0.99], [0.85, 0.3, 0.8, 0.8, 0, 0.97],
      [0.96, 0.32, 0.72, 0.72, 0, 0.92], [1.0, 0.36, 0.68, 0.68, 0, 0.86],
    ],
  },
  // 三廂房車（像 Altis）：長車頭、斜後窗、短行李箱
  sedan: {
    kind: 'car', name: 'Kaze Arca', length: 4.63, width: 1.78, height: 1.45, share: 0.5, wheel: 0.32, axles: [0.21, 0.79],
    stations: [
      [0.0, 0.42, 0.86, 0.88, 0, 0.92], [0.03, 0.32, 0.88, 0.9, 0, 0.96], [0.1, 0.3, 0.92, 0.95, 0, 0.99], [0.2, 0.3, 0.93, 1.3, 1, 1],
      [0.29, 0.3, 0.93, 1.44, 1, 1], [0.48, 0.3, 0.92, 1.45, 1, 1], [0.58, 0.3, 0.9, 1.36, 0, 1], [0.68, 0.3, 0.86, 0.9, 0, 0.99],
      [0.84, 0.3, 0.8, 0.8, 0, 0.97], [0.96, 0.32, 0.72, 0.72, 0, 0.92], [1.0, 0.36, 0.68, 0.68, 0, 0.86],
    ],
  },
  // 計程車：同一款房車，黃色，車頂有標誌燈
  taxi: { kind: 'car', name: 'Kaze Arca（計程車）', length: 4.63, width: 1.78, height: 1.45, share: 0.18, paint: 0xf2c21b },
  // 跨界休旅（像 Corolla Cross）：車身較高、黑色輪拱與下護板
  crossover: {
    kind: 'suv', name: 'Kaze Arca Cross', length: 4.46, width: 1.83, height: 1.62, share: 0.6, wheel: 0.35, axles: [0.2, 0.8], roofWidth: 0.8,
    stations: [
      [0.0, 0.48, 0.98, 1.0, 0, 0.92], [0.02, 0.38, 0.98, 1.3, 1, 0.95], [0.08, 0.36, 1.02, 1.56, 1, 0.98], [0.16, 0.36, 1.03, 1.61, 1, 1],
      [0.52, 0.36, 1.02, 1.62, 1, 1], [0.62, 0.36, 1.0, 1.5, 0, 1], [0.72, 0.36, 0.96, 1.0, 0, 0.99], [0.86, 0.36, 0.92, 0.92, 0, 0.97],
      [0.96, 0.38, 0.84, 0.84, 0, 0.93], [1.0, 0.42, 0.8, 0.8, 0, 0.88],
    ],
  },
  // 中型休旅（像 RAV4、CR-V）：方正、車頂長
  suv: {
    kind: 'suv', name: 'Raijin Terra', length: 4.6, width: 1.86, height: 1.7, share: 0.4, wheel: 0.36, axles: [0.19, 0.8], roofWidth: 0.84,
    stations: [
      [0.0, 0.5, 1.02, 1.04, 0, 0.94], [0.02, 0.4, 1.02, 1.5, 1, 0.97], [0.06, 0.38, 1.05, 1.66, 1, 0.99], [0.12, 0.38, 1.06, 1.7, 1, 1],
      [0.56, 0.38, 1.05, 1.7, 1, 1], [0.64, 0.38, 1.03, 1.58, 0, 1], [0.73, 0.38, 1.0, 1.04, 0, 1], [0.88, 0.38, 0.97, 0.97, 0, 0.98],
      [0.97, 0.4, 0.9, 0.9, 0, 0.95], [1.0, 0.44, 0.86, 0.86, 0, 0.91],
    ],
  },
  truck: { kind: 'truck', name: '3.5 噸貨車', length: 8.5, width: 2.45, height: 3.3, share: 1, tail: 0.85, head: 0.85 },
  semi: { kind: 'semi', name: '聯結車', length: 16.5, width: 2.5, height: 4.0, share: 1, tail: 0.85, head: 0.85 },
  bus: { kind: 'bus', name: '國道客運', length: 12.2, width: 2.5, height: 3.6, share: 1, tail: 0.85, head: 0.85 },
};

export const MODEL_LIST = Object.keys(MODELS) as ModelId[];

/** 依亂數 r（0~1）在同一種車裡挑車款 */
export function pickModel(kind: VehicleKind, r: number): ModelId {
  let acc = 0;
  let last: ModelId = 'sedan';
  for (const id of MODEL_LIST) {
    const m = MODELS[id];
    if (m.kind !== kind) continue;
    acc += m.share;
    last = id;
    if (r < acc) return id;
  }
  return last;
}

// 深淺：PAINT 是車身色（放進 paint 網格），其他是固定顏色的零件（trim）
const PAINT = 1;
const GLASS = 0.07;
const BLACK = 0.05;
const TRIM = 0.14;
const RIM = 0.55;
const LENS = 0.75;
const PLATE = 0.9;

type P3 = [number, number, number];

class Builder {
  readonly pos: number[] = [];
  /** 每個三角形的深淺 */
  readonly shade: number[] = [];
  tri(a: P3, b: P3, c: P3, shade: number): void {
    this.pos.push(...a, ...b, ...c);
    this.shade.push(shade);
  }
  quad(a: P3, b: P3, c: P3, d: P3, shade: number): void {
    this.tri(a, b, c, shade);
    this.tri(a, c, d, shade);
  }
  box(w: number, h: number, d: number, x: number, y: number, z: number, shade: number): void {
    this.geometry(new THREE.BoxGeometry(w, h, d).translate(x, y, z), shade);
  }
  geometry(src: THREE.BufferGeometry, shade: number): void {
    const g = src.index ? src.toNonIndexed() : src;
    const p = g.attributes.position.array;
    for (let i = 0; i < p.length; i++) this.pos.push(p[i]);
    for (let i = 0; i < p.length; i += 9) this.shade.push(shade);
    g.dispose();
    src.dispose();
  }
  wheel(x: number, z: number, r: number, w: number): void {
    this.geometry(new THREE.CylinderGeometry(r, r, w, 18).rotateZ(Math.PI / 2).translate(x, r, z), BLACK);
    // 鋁圈：比輪胎外側凸出 1 cm
    this.geometry(new THREE.CylinderGeometry(r * 0.62, r * 0.62, 0.06, 14).rotateZ(Math.PI / 2).translate(x + Math.sign(x) * (w / 2 - 0.02), r, z), RIM);
  }
  /** 輪拱：半圓（inner 為 0）或半圓環，外側面在 |x| = out，往車內厚 depth */
  arch(side: number, out: number, z: number, y: number, inner: number, outer: number, depth: number, shade: number): void {
    const s = new THREE.Shape();
    s.absarc(0, 0, outer, 0, Math.PI, false);
    if (inner > 0) s.absarc(0, 0, inner, Math.PI, 0, true);
    s.closePath();
    // 擠出方向 +Z 轉成 +X
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 12 }).rotateY(Math.PI / 2);
    this.geometry(g.translate(side > 0 ? out - depth : -out, y, z), shade);
  }
}

/** 小客車：由橫切面組成車身（車頭朝 +Z，底部 y = 0） */
function carBody(spec: ModelSpec, st: Station[], base: ModelSpec, b: Builder): void {
  const L = spec.length;
  const hw = spec.width / 2 - 0.02;
  const rw = base.roofWidth ?? 0.76;
  // 每站一圈點：由右下（-X）沿車身繞到左下（+X）
  const rings = st.map(([t, bottom, belt, roof, , w]) => {
    const z = (t - 0.5) * L;
    const x = hw * w;
    const house = roof > belt + 0.05;
    const top = house ? roof : belt + 0.04;
    const xr = house ? x * rw : x * 0.82;
    const half: [number, number][] = [
      [x * 0.94, bottom],
      [x, bottom + 0.12],
      [x, belt - 0.06],
      [x * 0.985, belt],
      [xr, house ? roof - 0.05 : belt + 0.025],
      [xr * 0.8, top - 0.005],
      [0, top + 0.012],
    ];
    const pts: P3[] = [...half.map(([px, py]): P3 => [-px, py, z]), ...half.slice(0, -1).reverse().map(([px, py]): P3 => [px, py, z])];
    return { pts, house, bottom, top, z };
  });
  const n = rings[0].pts.length;
  const mid = (n - 1) / 2;
  for (let i = 0; i < rings.length - 1; i++) {
    const A = rings[i];
    const B = rings[i + 1];
    const glass = st[i][4] === 1;
    for (let j = 0; j < n - 1; j++) {
      // 第幾個帶：0 下緣、1~2 車身、3 側窗、4 窗框到車頂、5 車頂
      const band = j < mid ? j : n - 2 - j;
      let shade = PAINT;
      if (band === 0) shade = spec.kind === 'suv' ? TRIM : PAINT;
      else if (band === 3) shade = glass && A.house && B.house ? GLASS : PAINT;
      else if (band >= 4) {
        // 擋風玻璃、後窗：前後高度差大的地方
        const slope = Math.abs(B.top - A.top) / Math.max(0.01, B.z - A.z);
        shade = slope > 0.55 && (A.house || B.house) ? GLASS : PAINT;
      }
      // 外側面朝外（逆時針）
      b.quad(A.pts[j], B.pts[j], B.pts[j + 1], A.pts[j + 1], shade);
    }
    // 車底
    b.quad(A.pts[n - 1], B.pts[n - 1], B.pts[0], A.pts[0], BLACK);
  }
  // 頭尾封口（含下緣）。這一圈點從車尾看是逆時針、從車頭看是順時針，兩端的頂點順序相反
  for (const front of [false, true]) {
    const ring = rings[front ? rings.length - 1 : 0];
    const c: P3 = [0, (ring.bottom + ring.top) / 2, ring.z];
    for (let j = 0; j < n; j++) {
      const a = ring.pts[j];
      const d = ring.pts[(j + 1) % n];
      if (front) b.tri(c, d, a, PAINT);
      else b.tri(c, a, d, PAINT);
    }
  }
  // 車頭：格柵、頭燈燈殼、下進氣口、牌照
  const nose = st[st.length - 1];
  const zf = L / 2;
  b.box(spec.width * 0.36, 0.12, 0.05, 0, nose[2] - 0.08, zf, BLACK);
  b.box(spec.width * 0.6, 0.07, 0.05, 0, nose[1] + 0.05, zf, BLACK);
  b.box(0.38, 0.1, 0.05, 0, nose[1] + 0.12, zf + 0.012, PLATE);
  // 車尾：牌照板與牌照、保險桿下護板
  const rear = st[0];
  b.box(0.6, 0.18, 0.04, 0, rear[2] - 0.2, -zf, TRIM);
  b.box(0.38, 0.13, 0.05, 0, rear[2] - 0.2, -zf - 0.008, PLATE);
  b.box(spec.width * 0.78, 0.1, 0.08, 0, rear[1] + 0.06, -zf, BLACK);
  // 後照鏡
  const cowl = st.find((s) => s[3] > s[2] + 0.05 && s[0] > 0.5);
  const zm = ((cowl ? cowl[0] : 0.6) - 0.5) * L - 0.05;
  for (const k of [-1, 1]) b.box(0.2, 0.1, 0.12, k * (hw + 0.05), (cowl ? cowl[2] : 0.9) + 0.06, zm, PAINT);
  // 輪胎、輪拱內的黑色間隙；休旅車再加黑色輪拱飾條
  const r = base.wheel ?? 0.32;
  for (const t of base.axles ?? [0.2, 0.8]) {
    const z = (t - 0.5) * L;
    for (const k of [-1, 1]) {
      b.wheel(k * (hw - 0.09), z, r, 0.21);
      b.arch(k, hw + 0.004, z, r, 0, r * 1.12, 0.12, BLACK);
      if (spec.kind === 'suv') b.arch(k, hw + 0.018, z, r, r * 1.1, r * 1.3, 0.1, TRIM);
    }
  }
  if (spec.paint !== undefined) {
    // 計程車頂燈與車門上的字（深色帶）
    b.box(0.5, 0.2, 0.22, 0, Math.max(...st.map((s) => s[3])) + 0.06, -0.15, PAINT);
    for (const k of [-1, 1]) b.box(0.02, 0.08, 1.2, k * (hw + 0.002), 0.72, -0.1, BLACK);
  }
}

function heavyBody(spec: ModelSpec, b: Builder): void {
  const L = spec.length;
  const W = spec.width;
  const H = spec.height;
  if (spec.kind === 'bus') {
    // 客運：整片車窗、前擋大玻璃、行李艙門
    b.box(W, H - 0.45, L, 0, 0.45 + (H - 0.45) / 2, 0, PAINT);
    b.box(W + 0.02, 1.05, L * 0.82, 0, H - 1.25, -L * 0.06, GLASS);
    b.box(W - 0.2, 1.4, 0.04, 0, H - 1.2, L / 2, GLASS);
    for (const k of [-1, 1]) for (let i = 0; i < 3; i++) b.box(0.02, 0.6, 1.8, k * (W / 2), 0.95, -L / 2 + 2.2 + i * 2.4, TRIM);
    // 車尾：後窗、引擎散熱格柵、保險桿、牌照
    b.box(W - 0.5, 0.8, 0.04, 0, H - 1.05, -L / 2, GLASS);
    for (let i = 0; i < 4; i++) b.box(W - 1.1, 0.07, 0.04, 0, 1.4 + i * 0.13, -L / 2, TRIM);
    b.box(W - 0.02, 0.2, 0.12, 0, 0.6, -L / 2, BLACK);
    b.box(W - 0.02, 0.2, 0.12, 0, 0.6, L / 2, BLACK);
    b.box(0.44, 0.17, 0.05, 0, 0.98, -L / 2, PLATE);
    for (const z of [L * 0.3, -L * 0.28]) for (const k of [-1, 1]) b.wheel(k * (W / 2 - 0.16), z, 0.5, 0.35);
    return;
  }
  // 貨車、聯結車：車頭（擋風玻璃、車窗、水箱罩）＋貨廂
  const cab = 2.3;
  const zc = L / 2 - cab / 2;
  b.box(W, 2.2, cab, 0, 0.55 + 1.1, zc, PAINT);
  b.box(W - 0.12, 0.85, 0.04, 0, 2.25, L / 2, GLASS);
  for (const k of [-1, 1]) b.box(0.04, 0.7, 0.9, k * (W / 2), 2.25, zc + 0.5, GLASS);
  b.box(W - 0.5, 0.5, 0.04, 0, 1.2, L / 2, TRIM);
  b.box(W + 0.02, 0.2, 0.25, 0, 0.62, L / 2 - 0.1, TRIM);
  const boxLen = L - cab - 0.4;
  b.box(W, H - 1.0, boxLen, 0, 1.0 + (H - 1.0) / 2, -L / 2 + boxLen / 2, 0.92);
  b.box(W - 0.3, 0.25, L - 0.6, 0, 0.78, 0, BLACK);
  // 車尾：對開廂門的門縫與門桿、尾燈橫樑、防捲入保險桿、牌照
  const zr = -L / 2;
  b.box(0.03, H - 1.2, 0.02, 0, 1.0 + (H - 1.0) / 2, zr, TRIM);
  for (const k of [-1, 1]) for (const x of [0.35, 0.85]) b.box(0.04, H - 1.25, 0.06, k * x, 1.0 + (H - 1.0) / 2, zr, RIM);
  b.box(W - 0.06, 0.24, 0.42, 0, 0.84, zr + 0.23, TRIM);
  b.box(W - 0.2, 0.12, 0.1, 0, 0.5, zr + 0.12, RIM);
  for (const k of [-1, 1]) b.box(0.08, 0.3, 0.08, k * 0.7, 0.62, zr + 0.13, BLACK);
  b.box(0.44, 0.16, 0.05, 0, 0.84, zr + 0.01, PLATE);
  const axles = spec.kind === 'semi' ? [L / 2 - 1.2, zr + 1.5, zr + 2.8, zr + 4.1, L / 2 - 4] : [L / 2 - 1.2, zr + 1.6];
  for (const z of axles) for (const k of [-1, 1]) b.wheel(k * (W / 2 - 0.16), z, 0.5, 0.35);
}

/** 一側車燈的方塊：中心（x 為正的那一側，另一側鏡射）與尺寸，車身座標 */
export interface Lamp {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
}
export interface LampMounts {
  tail: Lamp;
  head: Lamp;
}

/** 沿 Z 軸看過去，(x, y) 處最外側的車身表面；dir 1 是車頭、-1 是車尾。沒有車身時回傳 null */
export function surfaceZ(pos: ArrayLike<number>, x: number, y: number, dir: 1 | -1): number | null {
  let best: number | null = null;
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], bx = pos[i + 3], by = pos[i + 4], cx = pos[i + 6], cy = pos[i + 7];
    const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(det) < 1e-9) continue;
    const u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / det;
    const v = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / det;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const z = pos[i + 2] + u * (pos[i + 5] - pos[i + 2]) + v * (pos[i + 8] - pos[i + 2]);
    if (best === null || dir * z > dir * best) best = z;
  }
  return best;
}

/** 車燈露出車身表面的距離 */
export const LAMP_PROUD = 0.02;

/** 把車燈貼到車身表面：最外側露出 LAMP_PROUD，內側埋進車身 */
function mountLamp(pos: number[], x: number, y: number, w: number, h: number, dir: 1 | -1): Lamp {
  let outer = -Infinity;
  let inner = Infinity;
  for (const i of [-0.5, 0, 0.5])
    for (const j of [-0.5, 0, 0.5]) {
      const z = surfaceZ(pos, x + i * w, y + j * h, dir);
      if (z === null) continue;
      outer = Math.max(outer, dir * z);
      inner = Math.min(inner, dir * z);
    }
  const front = outer + LAMP_PROUD;
  const back = inner - 0.03;
  return { x, y, w, h, d: front - back, z: (dir * (front + back)) / 2 };
}

export interface ModelGeometry {
  /** 車身色（instance color） */
  paint: THREE.BufferGeometry;
  /** 固定顏色的零件 */
  trim: THREE.BufferGeometry;
  lamps: LampMounts;
}

/** 車款外型（底部在 y = 0，車頭朝 +Z） */
export function modelGeometry(id: ModelId): ModelGeometry {
  const spec = MODELS[id];
  const b = new Builder();
  let tail: Lamp;
  let head: Lamp;
  if (spec.kind === 'car' || spec.kind === 'suv') {
    const base = spec.stations ? spec : MODELS.sedan;
    const st = base.stations!;
    carBody(spec, st, base, b);
    const hw = spec.width / 2 - 0.02;
    const rear = st[0];
    const nose = st[st.length - 1];
    tail = mountLamp(b.pos, hw * rear[5] - 0.17, rear[2] - 0.13, 0.3, 0.14, -1);
    head = mountLamp(b.pos, hw * nose[5] - 0.17, nose[2] - 0.08, 0.3, 0.09, 1);
  } else {
    heavyBody(spec, b);
    tail = mountLamp(b.pos, spec.width / 2 - 0.27, spec.tail!, 0.36, 0.14, -1);
    head = mountLamp(b.pos, spec.width / 2 - 0.27, spec.head!, 0.34, 0.14, 1);
  }
  // 白天的頭燈燈殼（夜間亮起的燈再凸出一點蓋在外面）
  for (const k of [-1, 1]) b.box(head.w, head.h, head.d, k * head.x, head.y, head.z - 0.01, LENS);
  // 小折角平滑、大折角保持銳利
  const all = new THREE.BufferGeometry();
  all.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  const creased = toCreasedNormals(all, 0.6);
  const normal = creased.attributes.normal.array;
  const part = (paint: boolean): THREE.BufferGeometry => {
    const p: number[] = [];
    const n: number[] = [];
    const c: number[] = [];
    b.shade.forEach((shade, t) => {
      if ((shade > 0.91) !== paint) return;
      for (let i = t * 9; i < t * 9 + 9; i++) {
        p.push(b.pos[i]);
        n.push(normal[i]);
        c.push(shade);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    return g;
  };
  const out = { paint: part(true), trim: part(false), lamps: { tail, head } };
  if (creased !== all) creased.dispose();
  all.dispose();
  return out;
}
