import * as THREE from 'three';
import type { VehicleKind } from './Traffic';

/**
 * 路上 AI 車的外型：台灣國道常見的車款（名稱虛構）。
 * 車身用一串橫切面（站）組成，車窗、格柵、輪胎用頂點色畫深色，車身色由 instance color 給。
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
  /** 尾燈、頭燈高度 */
  tail: number;
  head: number;
  /** 車頂寬度比例（窗框往內收） */
  roofWidth?: number;
  wheel?: number;
  axles?: [number, number];
  stations?: Station[];
}

export const MODELS: Record<ModelId, ModelSpec> = {
  // 小型掀背（像 Yaris）：短車頭、高車頂、近乎直立的車尾
  hatch: {
    kind: 'car', name: 'Kaze Lito', length: 4.15, width: 1.73, height: 1.5, share: 0.32, tail: 0.95, head: 0.72, wheel: 0.31, axles: [0.2, 0.8],
    stations: [
      [0.0, 0.42, 0.78, 0.8, 0, 0.9], [0.015, 0.33, 0.86, 1.2, 1, 0.95], [0.06, 0.3, 0.9, 1.42, 1, 0.98], [0.14, 0.3, 0.92, 1.49, 1, 1],
      [0.5, 0.3, 0.92, 1.5, 1, 1], [0.6, 0.3, 0.9, 1.4, 0, 1], [0.71, 0.3, 0.85, 0.9, 0, 0.99], [0.85, 0.3, 0.8, 0.8, 0, 0.97],
      [0.96, 0.32, 0.72, 0.72, 0, 0.92], [1.0, 0.4, 0.62, 0.62, 0, 0.84],
    ],
  },
  // 三廂房車（像 Altis）：長車頭、斜後窗、短行李箱
  sedan: {
    kind: 'car', name: 'Kaze Arca', length: 4.63, width: 1.78, height: 1.45, share: 0.5, tail: 0.88, head: 0.7, wheel: 0.32, axles: [0.21, 0.79],
    stations: [
      [0.0, 0.42, 0.8, 0.82, 0, 0.9], [0.03, 0.32, 0.88, 0.9, 0, 0.96], [0.1, 0.3, 0.92, 0.95, 0, 0.99], [0.2, 0.3, 0.93, 1.3, 1, 1],
      [0.29, 0.3, 0.93, 1.44, 1, 1], [0.48, 0.3, 0.92, 1.45, 1, 1], [0.58, 0.3, 0.9, 1.36, 0, 1], [0.68, 0.3, 0.86, 0.9, 0, 0.99],
      [0.84, 0.3, 0.8, 0.8, 0, 0.97], [0.96, 0.32, 0.72, 0.72, 0, 0.92], [1.0, 0.4, 0.62, 0.62, 0, 0.84],
    ],
  },
  // 計程車：同一款房車，黃色，車頂有標誌燈
  taxi: { kind: 'car', name: 'Kaze Arca（計程車）', length: 4.63, width: 1.78, height: 1.45, share: 0.18, paint: 0xf2c21b, tail: 0.88, head: 0.7 },
  // 跨界休旅（像 Corolla Cross）：車身較高、黑色輪拱與下護板
  crossover: {
    kind: 'suv', name: 'Kaze Arca Cross', length: 4.46, width: 1.83, height: 1.62, share: 0.6, tail: 1.0, head: 0.82, wheel: 0.35, axles: [0.2, 0.8], roofWidth: 0.8,
    stations: [
      [0.0, 0.48, 0.88, 0.9, 0, 0.9], [0.02, 0.38, 0.98, 1.3, 1, 0.95], [0.08, 0.36, 1.02, 1.56, 1, 0.98], [0.16, 0.36, 1.03, 1.61, 1, 1],
      [0.52, 0.36, 1.02, 1.62, 1, 1], [0.62, 0.36, 1.0, 1.5, 0, 1], [0.72, 0.36, 0.96, 1.0, 0, 0.99], [0.86, 0.36, 0.92, 0.92, 0, 0.97],
      [0.96, 0.38, 0.84, 0.84, 0, 0.93], [1.0, 0.46, 0.74, 0.74, 0, 0.86],
    ],
  },
  // 中型休旅（像 RAV4、CR-V）：方正、車頂長
  suv: {
    kind: 'suv', name: 'Raijin Terra', length: 4.6, width: 1.86, height: 1.7, share: 0.4, tail: 1.05, head: 0.88, wheel: 0.36, axles: [0.19, 0.8], roofWidth: 0.84,
    stations: [
      [0.0, 0.5, 0.92, 0.94, 0, 0.92], [0.02, 0.4, 1.02, 1.5, 1, 0.97], [0.06, 0.38, 1.05, 1.66, 1, 0.99], [0.12, 0.38, 1.06, 1.7, 1, 1],
      [0.56, 0.38, 1.05, 1.7, 1, 1], [0.64, 0.38, 1.03, 1.58, 0, 1], [0.73, 0.38, 1.0, 1.04, 0, 1], [0.88, 0.38, 0.97, 0.97, 0, 0.98],
      [0.97, 0.4, 0.9, 0.9, 0, 0.95], [1.0, 0.48, 0.8, 0.8, 0, 0.9],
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

// 頂點色：1 是車身（乘上 instance color），其他是深色零件
const GLASS = 0.07;
const BLACK = 0.05;
const TRIM = 0.14;

class Builder {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, shade: number): void {
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let i = 0; i < 9; i++) this.col.push(shade);
  }
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, shade: number): void {
    this.tri(a, b, c, shade);
    this.tri(a, c, d, shade);
  }
  box(w: number, h: number, d: number, x: number, y: number, z: number, shade: number): void {
    const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();
    this.geometry(g, shade);
  }
  geometry(g: THREE.BufferGeometry, shade: number): void {
    const p = g.attributes.position.array;
    for (let i = 0; i < p.length; i++) this.pos.push(p[i]);
    for (let i = 0; i < p.length; i++) this.col.push(shade);
    g.dispose();
  }
  wheel(x: number, z: number, r: number, w: number): void {
    const tire = new THREE.CylinderGeometry(r, r, w, 18).rotateZ(Math.PI / 2).translate(x, r, z).toNonIndexed();
    this.geometry(tire, BLACK);
    // 鋁圈：外側一片淺色圓盤
    const rim = new THREE.CircleGeometry(r * 0.62, 14).rotateY((Math.sign(x) * Math.PI) / 2).translate(x + Math.sign(x) * (w / 2 + 0.003), r, z).toNonIndexed();
    this.geometry(rim, 0.55);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    return g;
  }
}

/** 小客車：由橫切面組成車身（車頭朝 +Z，底部 y = 0） */
function carBody(spec: ModelSpec, base: ModelSpec, b: Builder): void {
  const st = base.stations!;
  const L = spec.length;
  const hw = spec.width / 2 - 0.02;
  const rw = base.roofWidth ?? 0.76;
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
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
    const pts = [...half.map(([px, py]) => V(-px, py, z)), ...half.slice(0, -1).reverse().map(([px, py]) => V(px, py, z))];
    return { pts, house, belt, bottom, top };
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
      let shade = 1;
      if (band === 0) shade = spec.kind === 'suv' ? TRIM : 1;
      else if (band === 3) shade = glass && A.house && B.house ? GLASS : 1;
      else if (band >= 4) {
        // 擋風玻璃、後窗：前後高度差大的地方
        const slope = Math.abs(B.top - A.top) / Math.max(0.01, Math.abs(B.pts[0].z - A.pts[0].z));
        shade = slope > 0.55 && (A.house || B.house) ? GLASS : 1;
      }
      // 外側面朝外（逆時針）
      b.quad(A.pts[j], B.pts[j], B.pts[j + 1], A.pts[j + 1], shade);
    }
  }
  // 頭尾封口：下半是格柵（車頭）或保險桿
  for (const [ring, front] of [[rings[0], false], [rings[rings.length - 1], true]] as const) {
    const c = V(0, (ring.bottom + ring.top) / 2, ring.pts[0].z);
    for (let j = 0; j < n - 1; j++) {
      const a = ring.pts[j];
      const d = ring.pts[j + 1];
      const y = (a.y + d.y + c.y) / 3;
      const shade = front && y < ring.belt - 0.08 && y > ring.bottom + 0.05 ? TRIM : 1;
      if (front) b.tri(a, d, c, shade);
      else b.tri(a, c, d, shade);
    }
  }
  // 車頭的格柵與車尾的牌照、保險桿下緣
  const zf = L / 2;
  const st0 = st[st.length - 1];
  b.box(spec.width * 0.42, 0.16, 0.04, 0, st0[1] + 0.1, zf - 0.01, BLACK);
  b.box(0.52, 0.12, 0.02, 0, st[0][2] - 0.22, -L / 2 - 0.005, 0.9);
  // 後照鏡
  const cowl = st.find((s) => s[3] > s[2] + 0.05 && s[0] > 0.5);
  const zm = ((cowl ? cowl[0] : 0.6) - 0.5) * L - 0.05;
  for (const k of [-1, 1]) b.box(0.18, 0.1, 0.12, k * (hw + 0.06), (cowl ? cowl[2] : 0.9) + 0.06, zm, 1);
  // 輪胎（輪拱用黑色塊填住車身與輪胎之間）
  const r = base.wheel ?? 0.32;
  const [ra, fa] = base.axles ?? [0.2, 0.8];
  for (const t of [ra, fa]) {
    const z = (t - 0.5) * L;
    for (const k of [-1, 1]) {
      b.wheel(k * (hw - 0.1), z, r, 0.21);
      if (spec.kind === 'suv') b.box(0.03, 0.12, r * 2.3, k * (hw + 0.004), r + r * 0.78, z, TRIM);
    }
  }
  if (spec.paint !== undefined) {
    // 計程車頂燈與車門上的字（深色帶）
    const zr = -0.15;
    b.box(0.5, 0.16, 0.22, 0, st.reduce((m, s) => Math.max(m, s[3]), 0) + 0.08, zr, 1);
    for (const k of [-1, 1]) b.box(0.004, 0.08, 1.2, k * (hw + 0.002), 0.72, -0.1, BLACK);
  }
}

function heavyBody(spec: ModelSpec, b: Builder): void {
  const L = spec.length;
  const W = spec.width;
  if (spec.kind === 'bus') {
    // 客運：整片車窗、前擋大玻璃、行李艙門
    b.box(W, spec.height - 0.45, L, 0, 0.45 + (spec.height - 0.45) / 2, 0, 1);
    b.box(W + 0.02, 1.05, L * 0.82, 0, spec.height - 1.25, -L * 0.06, GLASS);
    b.box(W - 0.2, 1.4, 0.03, 0, spec.height - 1.2, L / 2 + 0.01, GLASS);
    for (const k of [-1, 1]) for (let i = 0; i < 3; i++) b.box(0.01, 0.6, 1.8, k * (W / 2 + 0.005), 0.95, -L / 2 + 2.2 + i * 2.4, TRIM);
    for (const z of [L * 0.3, -L * 0.28]) for (const k of [-1, 1]) b.wheel(k * (W / 2 - 0.25), z, 0.5, 0.35);
    return;
  }
  // 貨車、聯結車：車頭（擋風玻璃、車窗、水箱罩）＋貨廂
  const cab = 2.3;
  const zc = L / 2 - cab / 2;
  b.box(W, 2.2, cab, 0, 0.55 + 1.1, zc, 1);
  b.box(W - 0.12, 0.85, 0.03, 0, 2.25, L / 2 + 0.01, GLASS);
  for (const k of [-1, 1]) b.box(0.03, 0.7, 0.9, k * (W / 2 + 0.01), 2.25, zc + 0.5, GLASS);
  b.box(W - 0.5, 0.5, 0.03, 0, 1.15, L / 2 + 0.012, TRIM);
  b.box(W + 0.02, 0.2, 0.25, 0, 0.62, L / 2 - 0.1, TRIM);
  const boxLen = L - cab - 0.4;
  b.box(W, spec.height - 1.0, boxLen, 0, 1.0 + (spec.height - 1.0) / 2, -L / 2 + boxLen / 2, 0.92);
  b.box(W - 0.3, 0.25, L - 0.6, 0, 0.75, 0, BLACK);
  const axles = spec.kind === 'semi' ? [L / 2 - 1.2, -L / 2 + 1.5, -L / 2 + 2.8, -L / 2 + 4.1, L / 2 - 4] : [L / 2 - 1.2, -L / 2 + 1.6];
  for (const z of axles) for (const k of [-1, 1]) b.wheel(k * (W / 2 - 0.25), z, 0.5, 0.35);
}

/** 車款外型（底部在 y = 0，車頭朝 +Z） */
export function modelGeometry(id: ModelId): THREE.BufferGeometry {
  const spec = MODELS[id];
  const b = new Builder();
  if (spec.kind === 'car' || spec.kind === 'suv') carBody(spec, spec.stations ? spec : MODELS.sedan, b);
  else heavyBody(spec, b);
  return b.build();
}
