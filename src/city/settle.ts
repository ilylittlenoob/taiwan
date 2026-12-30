import { clamp } from '../core/math';
import { citySetup } from './landmarks';
import { through, type City, type CityRoads, type Edge } from './CityData';

/**
 * 離線整理路網（tools/bake-city.mjs），遊戲只讀結果：
 * 1. 並行又重疊的路縮窄、往旁邊挪
 * 2. 重疊處的高低關係列成約束一起解：同高的貼齊、上下層至少隔 4.6 m、坡度有上限
 * 3. 路口整成同一個坡面
 */
export function settleRoads(city: City, log: (s: string) => void = () => {}): void {
  // 高低關係用較窄的路面解，定案後再往兩側放寬到不碰別條路為止
  const lean = Float32Array.from(city.edges, (e) => Math.min(e.half, LEAN[e.cls][e.oneway ? 1 : 0]));
  // 陡的山路不放寬：路口的橫坡會讓較寬的路面和岔路錯開。小路的雙孔隧道也不放寬，中間沒有空間
  const full = Float32Array.from(city.edges, (e, i) => {
    let climb = 0;
    for (let k = 1; k < e.s.length; k++) climb += Math.abs(e.p[k * 3 + 2] - e.p[k * 3 - 1]);
    return (!e.bridge && !e.tunnel && climb > e.length * 0.06) || (e.tunnel && e.cls > 4) ? lean[i] : e.half;
  });
  city.index();
  for (const [x, z, dx, dz] of citySetup(city.info.id).shift) shift(city, x, z, dx, dz);
  for (const [x, z, dy] of citySetup(city.info.id).lift ?? []) lift(city, x, z, dy);
  smoothMotorways(city);
  levelShort(city);
  squeeze(city, lean);
  for (let k = 0; k < 1 && spread(city, 1.3); k++) city.index();
  solve(city, 260, false, log);
  // 解完還有高低差的並行路段，再往旁邊挪一次
  for (let k = 0; k < 1 && spread(city, 0.4); k++) city.index();
  joinCrossings(city);
  city.index();
  solve(city, 160, true, () => {});
  joinCrossings(city);
  city.index();
  solve(city, 140, true, log);
  widths(city, full);
  for (const [x, z] of citySetup(city.info.id).flat ?? []) flatten(city, x, z);
  for (let n = 0; n < city.links.length; n++) {
    const e = city.links[n].length ? city.edges[city.links[n][0]] : null;
    if (e) city.node[n * 3 + 2] = e.a === n ? e.p[2] : e.p[e.p.length - 1];
  }
}

/** 解高低關係時各等級的半寬（雙向、單行），順序同 build-city.py 的 CLASSES */
const LEAN = [[11, 6.6], [8, 5], [8, 5.6], [6.5, 4.6], [4.6, 3.6], [3.2, 2.7], [2.3, 2.1], [4.5, 3.2]];

/** 國道的高程是 20 m 網格的地面，橋頭與路堤邊會有假的陡坡：先單獨把坡度壓到 5% 以內，其他路再配合它 */
function smoothMotorways(city: City): void {
  const list = city.edges.filter((e) => e.cls === 0);
  for (const e of list) city.refine(e, 20, 0, e.length);
  for (let round = 0; round < 1500; round++)
    for (const e of list) {
      const p = e.p;
      p[2] = city.node[e.a * 3 + 2];
      p[p.length - 1] = city.node[e.b * 3 + 2];
      for (let i = 0; i < e.s.length - 1; i++) {
        const d = p[i * 3 + 5] - p[i * 3 + 2];
        const x = Math.abs(d) - 0.048 * (e.s[i + 1] - e.s[i]);
        if (x <= 0) continue;
        const c = (Math.sign(d) * x) / 2;
        p[i * 3 + 2] += c;
        p[i * 3 + 5] -= c;
      }
      city.node[e.a * 3 + 2] = p[2];
      city.node[e.b * 3 + 2] = p[p.length - 1];
    }
  // 匝道等相連的路：端點跟著新的節點高度，差額在 60 m 內攤掉
  for (const e of city.edges) {
    const n = e.s.length;
    const [da, db] = [city.node[e.a * 3 + 2] - e.p[2], city.node[e.b * 3 + 2] - e.p[n * 3 - 1]];
    if (Math.abs(da) < 0.01 && Math.abs(db) < 0.01) continue;
    if (e.cls !== 0) city.refine(e, 8, 0, e.length);
    const far = Math.min(60, e.length);
    const s = e.s;
    for (let i = 0; i < s.length; i++) {
      const f = (d: number) => clamp(1 - d / far, 0, 1);
      e.p[i * 3 + 2] += da * f(s[i]) + db * f(e.length - s[i]);
    }
  }
}

/** 分隔島開口、轉角的短路段：兩端高度先拉近，差額沿相連的路 70 m 內攤掉 */
function levelShort(city: City): void {
  const short = city.edges.filter((e) => e.cls !== 0 && e.length < 20 && e.a !== e.b);
  for (const e of short) for (const n of [e.a, e.b]) for (const id of city.links[n]) city.refine(city.edges[id], 10, 0, city.edges[id].length);
  const lift = (node: number, by: number) => {
    city.node[node * 3 + 2] += by;
    for (const id of new Set(city.links[node])) {
      const o = city.edges[id];
      const L = Math.min(70, o.length);
      for (let i = 0; i < o.s.length; i++) {
        const t = o.a === o.b ? 1 : clamp(1 - (o.a === node ? o.s[i] : o.length - o.s[i]) / L, 0, 1);
        o.p[i * 3 + 2] += by * t * t * (3 - 2 * t);
      }
    }
  };
  const free = (n: number) => !city.links[n].some((id) => city.edges[id].cls === 0);
  for (let pass = 0; pass < 12; pass++)
    for (const e of short) {
      const dy = city.node[e.b * 3 + 2] - city.node[e.a * 3 + 2];
      const extra = Math.abs(dy) - 0.03 * e.length;
      if (extra < 0.02) continue;
      const [fa, fb] = [free(e.a), free(e.b)];
      const by = (Math.sign(dy) * extra) / (Number(fa) + Number(fb) || 1);
      if (fa) lift(e.a, by);
      if (fb) lift(e.b, -by);
    }
}

function shift(city: City, x: number, z: number, dx: number, dz: number): void {
  let node = 0;
  let best = Infinity;
  for (let k = 0; k < city.links.length; k++) {
    const d = Math.hypot(city.node[k * 3] - x, city.node[k * 3 + 1] - z);
    if (d < best) [best, node] = [d, k];
  }
  if (best > 5) return bend(city, x, z, dx, dz);
  city.node[node * 3] += dx;
  city.node[node * 3 + 1] += dz;
  for (const id of new Set(city.links[node])) {
    const e = city.edges[id];
    city.refine(e, 5, 0, e.length);
    const n = e.s.length;
    const far = Math.min(30, e.length);
    const from = Array.from(e.s);
    for (let i = 0; i < n; i++) {
      const t = clamp(1 - (e.a === node ? from[i] : e.length - from[i]) / far, 0, 1);
      const k = t * t * (3 - 2 * t);
      e.p[i * 3] += dx * k;
      e.p[i * 3 + 1] += dz * k;
    }
    for (let i = 1; i < n; i++) e.s[i] = e.s[i - 1] + Math.hypot(e.p[i * 3] - e.p[i * 3 - 3], e.p[i * 3 + 1] - e.p[i * 3 - 2]);
    e.length = e.s[n - 1];
  }
  city.index();
}

/** 資料把立體交叉的兩層畫成一樣高：把最近的路段在這一點抬高（負的是降低），前後 60 m 內漸變 */
function lift(city: City, x: number, z: number, dy: number): void {
  const q = city.nearest(x, z, null, 8);
  if (!q) throw new Error(`lift 找不到路段（${x}, ${z}）`);
  const e = q.edge;
  city.refine(e, 5, 0, e.length);
  for (let i = 1; i < e.s.length - 1; i++) e.p[i * 3 + 2] += dy * clamp(1.25 - Math.abs(e.s[i] - q.s) / 48, 0, 1);
  city.index();
}

/** 陡坡上的岔路口：每條路離路口 3 m 內拉平，少掉的高度在 25 m 內補回來，轉進另一條路才沒有台階 */
function flatten(city: City, x: number, z: number): void {
  let n = -1;
  for (let i = 0, best = 8; i < city.links.length; i++) {
    const d = Math.hypot(city.node[i * 3] - x, city.node[i * 3 + 1] - z);
    if (city.links[i].length && d < best) [best, n] = [d, i];
  }
  if (n < 0) throw new Error(`flat 找不到路口（${x}, ${z}）`);
  for (const id of new Set(city.links[n])) {
    const e = city.edges[id];
    const far = Math.min(25, e.length / 2);
    if (far < 6) continue;
    const from = (d: number) => (e.a === n ? d : e.length - d);
    city.refine(e, 1.5, Math.min(from(0), from(far)), Math.max(from(0), from(far)));
    const y = Array.from(e.s, (s) => {
      const d = from(s);
      return city.at(e, d < far ? from(Math.max(0, ((d - 3) * far) / (far - 3))) : s).y;
    });
    y.forEach((v, i) => (e.p[i * 3 + 2] = v));
  }
  city.index();
}

/** 附近沒有節點：把最近的路段在這一點往旁邊推，前後 40 m 內漸變，兩端的節點不動 */
function bend(city: City, x: number, z: number, dx: number, dz: number): void {
  const q = city.nearest(x, z, null, 8);
  if (!q) throw new Error(`shift 找不到路段（${x}, ${z}）`);
  const e = q.edge;
  city.refine(e, 5, 0, e.length);
  const n = e.s.length;
  for (let i = 1; i < n - 1; i++) {
    const end = Math.min(e.s[i], e.length - e.s[i]) / Math.min(20, q.s, e.length - q.s);
    const t = clamp(Math.min(1.3 - Math.abs(e.s[i] - q.s) / 32, end), 0, 1);
    const k = t * t * (3 - 2 * t);
    e.p[i * 3] += dx * k;
    e.p[i * 3 + 1] += dz * k;
  }
  for (let i = 1; i < n; i++) e.s[i] = e.s[i - 1] + Math.hypot(e.p[i * 3] - e.p[i * 3 - 3], e.p[i * 3 + 1] - e.p[i * 3 - 2]);
  e.length = e.s[n - 1];
  city.index();
}

/** 整理後的路網存回 roads.json 的格式 */
export function packRoads(city: City, raw: CityRoads): CityRoads {
  const banks: Record<number, number[]> = {};
  const widths: Record<number, number[]> = {};
  const edges = city.edges.map((e, i) => {
    simplify(e);
    if (e.bank.some((v) => Math.abs(v) > 0.0005)) banks[i] = Array.from(e.bank, (v) => Math.round(v * 1000));
    if (e.w.some((v) => v < e.half - 0.005)) widths[i] = Array.from(e.w, (v) => Math.round(v * 100));
    const r = [...raw.edges[i]] as CityRoads['edges'][number];
    r[5] = Array.from(e.p, (v, k) => Math.round(v * (k % 3 === 2 ? 100 : 10)));
    return r;
  });
  return { ...raw, edges, halves: city.edges.map((e) => Math.round(e.half * 100)), banks, widths };
}

/** 拿掉直線、等坡段中間的點 */
function simplify(e: Edge): void {
  const n = e.s.length;
  const keep = [0];
  for (let a = 0; a < n - 1; ) {
    let b = a + 1;
    for (let c = a + 2; c < n && e.s[c] - e.s[a] < 80; c++) {
      let ok = true;
      for (let k = a + 1; k < c && ok; k++) {
        const t = (e.s[k] - e.s[a]) / (e.s[c] - e.s[a]);
        const off = (q: number) => Math.abs(e.p[k * 3 + q] - e.p[a * 3 + q] - (e.p[c * 3 + q] - e.p[a * 3 + q]) * t);
        ok = off(0) < 0.08 && off(1) < 0.08 && off(2) < 0.02 && Math.abs(e.bank[k] - e.bank[a] - (e.bank[c] - e.bank[a]) * t) < 0.006 && Math.abs(e.w[k] - e.w[a] - (e.w[c] - e.w[a]) * t) < 0.03;
      }
      if (!ok) break;
      b = c;
    }
    keep.push(b);
    a = b;
  }
  if (keep.length === n) return;
  e.p = new Float32Array(keep.flatMap((k) => [e.p[k * 3], e.p[k * 3 + 1], e.p[k * 3 + 2]]));
  e.bank = new Float32Array(keep.map((k) => e.bank[k]));
  e.w = new Float32Array(keep.map((k) => e.w[k]));
  e.s = new Float32Array(keep.map((k) => e.s[k]));
}

/** 各等級的坡度上限；原本就比較陡的山路照原本的，但不超過 STEEP */
const GRADE = [0.05, 0.06, 0.08, 0.1, 0.12, 0.17, 0.2, 0.09];
const STEEP = [0.055, 0.075, 0.12, 0.14, 0.18, 0.22, 0.25, 0.12];
const GAP = 5.2;

/** 重疊處的一個約束：頂點 i 對另一條路的 j～j+1 之間 t 處，h 是那條路在該處的橫坡高差 */
interface Pair { e: Edge; o: Edge; at: number; i: number; j0: number; j1: number; t: number; h: number; sign: number }

function solve(city: City, rounds: number, banked: boolean, log: (s: string) => void): void {
  soften(city);
  // 有重疊的路段先補點
  for (const e of city.edges) {
    let hit = false;
    for (let s = 0; s <= e.length && !hit; s += 6) {
      const p = city.at(e, s);
      // 剛出路口、和相鄰路段重疊的那一小段不算
      const near = (k: number) => Math.hypot(city.node[k * 3] - p.x, city.node[k * 3 + 1] - p.z) < city.span[k] + e.half + 3;
      const [na, nb] = [near(e.a), near(e.b)];
      hit = touching(city, e, p.x, p.z, s).some(({ o }) => o === e || !(na && (o.a === e.a || o.b === e.a)) && !(nb && (o.a === e.b || o.b === e.b)));
    }
    if (hit) city.refine(e, 5, 0, e.length);
  }
  city.index();
  const base: number[] = [];
  let n = city.links.length;
  for (const e of city.edges) {
    base.push(n);
    n += e.s.length - 2;
  }
  const id = (e: Edge, i: number) => (i === 0 ? e.a : i === e.s.length - 1 ? e.b : base[e.id] + i - 1);
  const Y = new Float64Array(n);
  const W = new Float64Array(n).fill(1);
  for (const e of city.edges)
    for (let i = 0; i < e.s.length; i++) {
      const k = id(e, i);
      Y[k] = e.p[i * 3 + 2];
      W[k] = Math.min(W[k], e.cls === 0 ? 0.15 : e.cls === 1 ? 0.4 : 1);
    }
  // 坡度的轉折磨圓：之後的約束都以磨過的高度為準
  const rolls = chains(city, id);
  for (const c of rolls) roll(c, Y, new Set());
  const Y0 = Y.slice();
  // 節點與隔著很短一段路的鄰居：同一個路口
  const near = (node: number) => {
    const out = new Set([node]);
    for (let r = 0; r < 2; r++)
      for (const k of [...out]) for (const q of city.links[k]) {
        const e = city.edges[q];
        if (e.length < 18) out.add(e.a === k ? e.b : e.a);
      }
    return out;
  };
  const pairs: Pair[] = [];
  let [same, over] = [0, 0];
  for (const e of city.edges) {
    const [atA, atB] = [near(e.a), near(e.b)];
    // 每條重疊的路：連續的頂點是一段
    const runs = new Map<number, { i: number; seg: number; t: number; side: number; dot: number }[]>();
    const flush = (o: Edge, run: { i: number; seg: number; t: number; side: number; dot: number }[]) => {
      const dy = run.map((q) => e.p[q.i * 3 + 2] - (o.p[q.seg * 3 + 2] + (o.p[q.seg * 3 + 5] - o.p[q.seg * 3 + 2]) * q.t)).sort((a, b) => a - b);
      const mid = dy[dy.length >> 1];
      const ends = run.some((q) => (q.i === 0 && (atA.has(o.a) || atA.has(o.b))) || (q.i === e.s.length - 1 && (atB.has(o.a) || atB.has(o.b))));
      const low = (q: Edge) => !q.bridge && q.name.includes('地下道');
      // 兩段都在地面上的同一條路（髮夾彎）、國道的兩個方向並排時，不會是上下層
      const flat = (e === o && !e.bridge && Math.abs(mid) < 4) || (e.cls === 0 && o.cls === 0 && Math.abs(mid) < 4.6 && run.every((q) => Math.abs(q.dot) > 0.9));
      let sign = 0;
      if (!ends && !flat && (Math.abs(mid) > 1.6 || low(e) !== low(o))) sign = low(e) ? -1 : low(o) ? 1 : Math.sign(mid);
      // 很短的匝道和它接上的那條路：高度各自漸變到會合，硬分成上下層會在匯入處留下台階
      const swift = !!citySetup(city.info.id).expressway;
      if (swift && sign && e.length < 60 && e !== o && [e.a, e.b].some((k) => k === o.a || k === o.b)) return;
      // 夾在主線中間或旁邊、由同樣的高度往下（往上）分開的匝道：一直並排，不是誰在誰上面。
      // 硬分開的話主線會被抬高、匝道會被壓低，匯入處留下台階；重疊的寬度由 widths 收窄
      const beside = Math.min(Math.abs(dy[0]), Math.abs(dy[dy.length - 1])) < 1.6 && run.every((q) => Math.abs(q.dot) > 0.95 && q.side * run[0].side > 0 && Math.abs(q.side) > 3.6);
      if (swift && sign && beside && !low(e) && !low(o) && e !== o) return;
      // 路口本身的坡面由 joinCrossings 處理，這裡只管並行的岔路
      for (const q of run) {
        if (ends && Math.abs(q.dot) < 0.35) continue;
        // 機車地下道的引道和旁邊的車道只是邊緣碰到：各走各的高度
        if (ends && low(e) !== low(o) && Math.abs(q.side) > e.half + o.half - 0.8) continue;
        // 地下道的洞口附近還沒挖深
        const mouth = (r: Edge, s: number) => low(r) && Math.min(s, r.length - s) < 22;
        if (sign && Math.abs(mid) < 3 && (mouth(e, e.s[q.i]) || mouth(o, o.s[q.seg]))) continue;
        // 前後接續的路：最近點是對方的端點，不是真的重疊
        if (!sign && ((q.seg === 0 && q.t === 0) || (q.seg === o.s.length - 2 && q.t === 1))) continue;
        pairs.push({ e, o, at: q.i, i: id(e, q.i), j0: id(o, q.seg), j1: id(o, q.seg + 1), t: q.t, h: banked ? q.side * (o.bank[q.seg] + (o.bank[q.seg + 1] - o.bank[q.seg]) * q.t) : 0, sign });
        if (sign) over++;
        else same++;
      }
    };
    for (let i = 0; i < e.s.length; i++) {
      const now = new Set<number>();
      for (const q of touching(city, e, e.p[i * 3], e.p[i * 3 + 1], e.s[i])) {
        now.add(q.o.id);
        const d = city.at(e, e.s[i]);
        const l = q.o.s[q.seg + 1] - q.o.s[q.seg] || 1;
        const dot = (d.dx * (q.o.p[q.seg * 3 + 3] - q.o.p[q.seg * 3]) + d.dz * (q.o.p[q.seg * 3 + 4] - q.o.p[q.seg * 3 + 1])) / l;
        const list = runs.get(q.o.id);
        const item = { i, seg: q.seg, t: q.t, side: q.side, dot };
        if (list) list.push(item);
        else runs.set(q.o.id, [item]);
      }
      for (const [o, run] of runs)
        if (!now.has(o)) {
          flush(city.edges[o], run);
          runs.delete(o);
        }
    }
    for (const [o, run] of runs) flush(city.edges[o], run);
  }
  // 相鄰頂點：坡度上限與平順
  const A: number[] = [];
  const B: number[] = [];
  const M: number[] = [];
  for (const e of city.edges)
    for (let i = 0; i < e.s.length - 1; i++) {
      const [a, b] = [id(e, i), id(e, i + 1)];
      const l = Math.max(0.5, e.s[i + 1] - e.s[i]);
      A.push(a);
      B.push(b);
      let g = Math.max(GRADE[e.cls], Math.min(STEEP[e.cls], Math.abs(Y0[a] - Y0[b]) / l));
      // 同一個大路口裡的短路段、髮夾彎要平緩，不然路面內外側會錯開
      if (e.length < 14) g = Math.min(g, 0.05);
      // 連續急彎的頭尾方向可能相同，所以逐點和中間比
      const mid = (e.s[i] + e.s[i + 1]) / 2;
      const c = city.at(e, mid);
      const u = city.at(e, Math.max(0, e.s[i] - 9));
      const v = city.at(e, Math.min(e.length, e.s[i + 1] + 9));
      let turn = u.dx * v.dx + u.dz * v.dz;
      for (const d of [3, 6]) for (const k of [-1, 1]) {
        const q = city.at(e, clamp(mid + k * ((e.s[i + 1] - e.s[i]) / 2 + d), 0, e.length));
        turn = Math.min(turn, q.dx * c.dx + q.dz * c.dz);
      }
      if (turn < 0.75) g = Math.min(g, turn < 0.45 ? 0.04 : 0.08);
      M.push(g * l);
    }
  const sum = new Float64Array(n);
  const deg = new Float64Array(n);
  for (let k = 0; k < A.length; k++) {
    deg[A[k]]++;
    deg[B[k]]++;
  }
  const slope = () => {
    for (let r = 0; r < 2; r++)
      for (let q = 0; q < A.length; q++) {
        const k = r ? A.length - 1 - q : q;
        const [a, b] = [A[k], B[k]];
        const d = Y[b] - Y[a];
        const x = Math.abs(d) - M[k];
        const w = W[a] + W[b];
        if (x <= 0 || !w) continue;
        const c = (Math.sign(d) * x) / w;
        Y[a] += c * W[a];
        Y[b] -= c * W[b];
      }
  };
  const apart = () => {
    let worst = 0;
    for (const p of pairs) {
      const d = Y[p.i] - (Y[p.j0] * (1 - p.t) + Y[p.j1] * p.t + p.h);
      const c = p.sign ? Math.max(0, GAP - d * p.sign) * p.sign : -d;
      if (!c) continue;
      const w = W[p.i] + W[p.j0] * (1 - p.t) ** 2 + W[p.j1] * p.t ** 2;
      if (!w) continue;
      if (Math.abs(c) > worst) worst = Math.abs(c);
      const k = (c / w) * (p.sign ? 0.9 : 0.5);
      Y[p.i] += k * W[p.i];
      Y[p.j0] -= k * W[p.j0] * (1 - p.t);
      Y[p.j1] -= k * W[p.j1] * p.t;
    }
    return worst;
  };
  let worst = 0;
  const held = new Set(pairs.flatMap((p) => [p.i, p.j0, p.j1]));
  for (let round = 0; round < rounds; round++) {
    // 抬高、壓低的地方也要圓順；最後幾輪只收尾，不再動
    if (round && round % 20 === 0 && round < rounds * 0.9) for (const c of rolls) roll(c, Y, held);
    if (round < rounds * 0.7) {
      sum.fill(0);
      for (let k = 0; k < A.length; k++) {
        sum[A[k]] += Y[B[k]] - Y0[B[k]];
        sum[B[k]] += Y[A[k]] - Y0[A[k]];
      }
      for (let k = 0; k < n; k++) {
        const d = Y[k] - Y0[k];
        if (d) Y[k] = Y0[k] + (d + (sum[k] / deg[k] - d) * 0.3 * W[k]) * 0.995;
        else if (sum[k] && W[k]) Y[k] += (sum[k] / deg[k]) * 0.3 * W[k];
      }
    }
    worst = apart();
    slope();
  }
  // 坡度上限、上下層的約束會留下小折角：最後再磨一次，貼齊的地方幾乎不動
  for (let k = 0; k < 3; k++) for (const c of rolls) roll(c, Y, held, 60);
  for (const e of city.edges) for (let i = 0; i < e.s.length; i++) e.p[i * 3 + 2] = Y[id(e, i)];
  for (let k = 0; k < city.links.length; k++) city.node[k * 3 + 2] = Y[k];
  if (banked) {
    // 解不開的地方
    const seen: number[][] = [];
    for (const p of pairs) {
      const d = Y[p.i] - (Y[p.j0] * (1 - p.t) + Y[p.j1] * p.t + p.h);
      const lack = p.sign ? 3 - d * p.sign : Math.abs(d) - 0.35;
      const [x, z] = [p.e.p[p.at * 3], p.e.p[p.at * 3 + 1]];
      if (lack <= 0 || seen.some((q) => Math.hypot(q[0] - x, q[1] - z) < 25)) continue;
      seen.push([x, z]);
      log(`  ${p.sign ? '上下層' : '同高'} 差 ${d.toFixed(2)} m（${x.toFixed(0)}, ${z.toFixed(0)}）${p.e.id} ${p.e.name}${p.e.bridge ? '橋' : ''} c${p.e.cls} — ${p.o.id} ${p.o.name}${p.o.bridge ? '橋' : ''} c${p.o.cls}`);
    }
  }
  let moved = 0;
  for (let k = 0; k < n; k++) if (Math.abs(Y[k] - Y0[k]) > 0.3) moved++;
  log(`約束：同高 ${same}、上下層 ${over}；剩餘誤差最大 ${worst.toFixed(2)} m；移動 ${moved}/${n} 點`);
}

/**
 * 各等級常見的「開很快」（km/h）與豎曲線的曲率上限：這個車速下，路面往下彎的加速度不超過 0.35 g，
 * 再快 1.6 倍輪胎才會離地。
 * cities.json 有填 `expressway` 的城市，快速道路依那個車速設計：220 的話開到 250 也貼著路面，並排的匝道也不會被當成上下層。
 * 沒填的城市（臺北）匝道密、已經依原本的規則逐點調好，不要直接套用。
 */
const FAST = [130, 120, 100, 90, 75, 55, 40, 80];
const curves = (city: City) => FAST.map((v, i) => (0.35 * 9.81) / (((i === 1 && citySetup(city.info.id).expressway) || v) / 3.6) ** 2);

/** 節點上直直接下去的路段：主要的一對，十字路口再加上橫街的那一對 */
export function straights(city: City, node: number): [Edge, Edge][] {
  const main = through(city, node);
  if (!main) return [];
  const rest = [...new Set(city.links[node])].map((k) => city.edges[k]).filter((e) => e.a !== e.b && !main.includes(e));
  const out = rest.map((e) => {
    const p = city.at(e, e.a === node ? Math.min(3, e.length / 2) : Math.max(e.length - 3, e.length / 2));
    return e.a === node ? [p.dx, p.dz] : [-p.dx, -p.dz];
  });
  let best = -0.9;
  let cross: [Edge, Edge] | null = null;
  for (let i = 0; i < rest.length; i++)
    for (let j = i + 1; j < rest.length; j++) {
      const dot = out[i][0] * out[j][0] + out[i][1] * out[j][1];
      if (dot < best) [best, cross] = [dot, [rest[i], rest[j]]];
    }
  return cross ? [main, cross] : [main];
}

/** 前後接續的路段串成一條線 */
function lines(city: City): { e: Edge; forward: boolean }[][] {
  const next = city.links.map((l, n) => (l.length > 1 ? straights(city, n) : []));
  const go = (e: Edge, n: number) => {
    const p = next[n].find((q) => q.includes(e));
    return p ? (p[0] === e ? p[1] : p[0]) : null;
  };
  const used = new Set<Edge>();
  const out: { e: Edge; forward: boolean }[][] = [];
  for (const start of city.edges) {
    if (used.has(start) || start.a === start.b) continue;
    let [e, f] = [start, true];
    const seen = new Set([e]);
    for (;;) {
      const n = f ? e.a : e.b;
      const o = go(e, n);
      if (!o || seen.has(o) || used.has(o)) break;
      seen.add(o);
      [e, f] = [o, o.b === n];
    }
    const line: { e: Edge; forward: boolean }[] = [];
    for (;;) {
      line.push({ e, forward: f });
      used.add(e);
      const n = f ? e.b : e.a;
      const o = go(e, n);
      if (!o || used.has(o)) break;
      [e, f] = [o, o.a === n];
    }
    out.push(line);
  }
  return out;
}

/** 坡度轉折太急的地方，前後約 60 m 的路段每 6 m 補一點，才有圓弧可以做 */
function soften(city: City): void {
  const CURVE = curves(city);
  const dense = new Set<Edge>();
  for (const line of lines(city)) {
    const pts: { e: Edge; s: number; y: number }[] = [];
    let base = 0;
    for (const { e, forward } of line) {
      const n = e.s.length;
      for (let q = pts.length ? 1 : 0; q < n; q++) {
        const i = forward ? q : n - 1 - q;
        pts.push({ e, s: base + (forward ? e.s[i] : e.length - e.s[i]), y: e.p[i * 3 + 2] });
      }
      base += e.length;
    }
    const bad: number[] = [];
    for (let i = 1; i < pts.length - 1; i++) {
      const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
      const [h, k] = [Math.max(0.3, b.s - a.s), Math.max(0.3, c.s - b.s)];
      const turn = Math.abs((c.y - b.y) / k - (b.y - a.y) / h);
      if (turn > Math.min(CURVE[a.e.cls], CURVE[c.e.cls]) * clamp((h + k) / 2, 4, 6)) bad.push(b.s);
    }
    if (!bad.length) continue;
    let at = 0;
    for (const { e } of line) {
      const [from, to] = [at - 60, at + e.length + 60];
      if (bad.some((s) => s > from && s < to)) dense.add(e);
      at += e.length;
    }
  }
  for (const e of dense) city.refine(e, 6, 0, e.length);
  city.index();
}

interface Chain {
  /** 各頂點在解題陣列裡的編號、間距與曲率上限 */
  k: Int32Array;
  h: Float64Array;
  limit: Float64Array;
  /** 貼在橫街路面上的頂點，不可以動 */
  fixed: Uint8Array;
}

function chains(city: City, id: (e: Edge, i: number) => number): Chain[] {
  const CURVE = curves(city);
  const mains = city.links.map((l, n) => (l.length > 1 ? through(city, n) : null));
  return lines(city).flatMap((line) => {
    const k: number[] = [];
    const h: number[] = [];
    const limit: number[] = [];
    const fixed: number[] = [];
    for (const { e, forward } of line) {
      const n = e.s.length;
      // 支線：路口範圍內貼著主要道路的坡面
      const hold = (node: number, d: number) => city.links[node].length > 2 && !mains[node]?.includes(e) && d < Math.min(city.span[node] + 1.2, e.length * 0.7) + 0.1;
      for (let q = k.length ? 1 : 0; q < n; q++) {
        const i = forward ? q : n - 1 - q;
        const s = e.s[i];
        if (k.length) h.push(Math.max(0.3, Math.abs(s - e.s[forward ? i - 1 : i + 1])));
        k.push(id(e, i));
        limit.push(CURVE[e.cls]);
        fixed.push(hold(e.a, s) || hold(e.b, e.length - s) ? 1 : 0);
      }
    }
    return k.length > 2 ? [{ k: Int32Array.from(k), h: Float64Array.from(h), limit: Float64Array.from(limit), fixed: Uint8Array.from(fixed) }] : [];
  });
}

/**
 * 把一條線的縱斷面磨圓：最小化「離原本高度的距離² + μ × 曲率²」，曲率還超過上限的地方把 μ 加大再解一次。
 * 原本就平順的地方 μ 是 0，完全不動。held：和別條路貼齊或錯開的頂點，要抓緊一點。
 */
function roll(c: Chain, Y: Float64Array, held: Set<number>, grip = 3): void {
  const { k, h, limit, fixed } = c;
  const n = k.length;
  const y0 = Float64Array.from(k, (q) => Y[q]);
  const over = (y: Float64Array, i: number) => {
    const [a, b] = [h[i - 1], h[i]];
    const mid = (a + b) / 2;
    return Math.abs((y[i + 1] - y[i]) / b - (y[i] - y[i - 1]) / a) / mid / (Math.min(limit[i - 1], limit[i + 1]) * Math.max(1, 4 / mid));
  };
  const mu = new Float64Array(n);
  let y: Float64Array = y0;
  for (let round = 0; round < 10; round++) {
    const bad: number[] = [];
    for (let i = 1; i < n - 1; i++) if (over(y, i) > 1.05) bad.push(i);
    if (!bad.length) break;
    const level = 300 * 3 ** round;
    // 往兩側逐漸放鬆：一下子放開的話，交界處會出現台階
    const reach = 4 * level ** 0.25;
    const ease = (d: number) => level * (1 - d / reach) ** 4;
    for (const i of bad) {
      for (let q = i, d = 0; q > 0 && d < reach; d += h[--q]) mu[q] = Math.max(mu[q], ease(d));
      for (let q = i, d = 0; q < n - 1 && d < reach; d += h[q++]) mu[q] = Math.max(mu[q], ease(d));
    }
    y = band(y0, h, mu, (i) => (fixed[i] ? 400 : held.has(k[i]) ? grip : 1));
  }
  if (y !== y0) for (let i = 0; i < n; i++) if (Math.abs(y[i] - y0[i]) > 1e-4) Y[k[i]] = y[i];
}

/** 解五對角方程式（LDLᵀ） */
function band(y0: Float64Array, h: Float64Array, mu: Float64Array, weight: (i: number) => number): Float64Array {
  const n = y0.length;
  const [d, e, f, r] = [new Float64Array(n), new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  for (let i = 0; i < n; i++) {
    const w = weight(i) * (((i ? h[i - 1] : h[0]) + (i < n - 1 ? h[i] : h[n - 2])) / 2);
    d[i] = w;
    r[i] = w * y0[i];
  }
  for (let i = 1; i < n - 1; i++) {
    if (!mu[i]) continue;
    const m = (h[i - 1] + h[i]) / 2;
    const [a, c] = [1 / h[i - 1] / m, 1 / h[i] / m];
    const b = -a - c;
    const w = mu[i] * m;
    d[i - 1] += w * a * a;
    d[i] += w * b * b;
    d[i + 1] += w * c * c;
    e[i - 1] += w * a * b;
    e[i] += w * b * c;
    f[i - 1] += w * a * c;
  }
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      const l = e[i - 1] / d[i - 1];
      d[i] -= l * e[i - 1];
      if (i < n - 1) e[i] -= l * f[i - 1];
      r[i] -= l * r[i - 1];
      if (i < n - 1) {
        const q = f[i - 1] / d[i - 1];
        d[i + 1] -= q * f[i - 1];
        r[i + 1] -= q * r[i - 1];
      }
    }
  }
  const y = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) y[i] = (r[i] - (i < n - 1 ? e[i] * y[i + 1] : 0) - (i < n - 2 ? f[i] * y[i + 2] : 0)) / d[i];
  return y;
}

/** 和這一點的路面重疊的其他路段，每條取最近的一處 */
function touching(city: City, e: Edge, x: number, z: number, s: number): { o: Edge; seg: number; t: number; side: number; d: number }[] {
  const own = city.at(e, s).half;
  const best = new Map<number, { o: Edge; seg: number; t: number; side: number; d: number }>();
  const list = city.around(x, z);
  for (let q = 0; q < list.length; q += 2) {
    const o = city.edges[list[q]];
    // 自己繞回來的地方（髮夾彎、迴圈匝道）也算
    if (o === e && Math.min(Math.abs(e.s[list[q + 1]] - s), Math.abs(e.s[list[q + 1] + 1] - s)) < e.half * 2 + 3) continue;
    if (o === e && s > e.s[list[q + 1]] && s < e.s[list[q + 1] + 1]) continue;
    const k = list[q + 1] * 3;
    const p = o.p;
    const dx = p[k + 3] - p[k];
    const dz = p[k + 4] - p[k + 1];
    const l2 = dx * dx + dz * dz || 1;
    const t = clamp(((x - p[k]) * dx + (z - p[k + 1]) * dz) / l2, 0, 1);
    const d = Math.hypot(x - p[k] - dx * t, z - p[k + 1] - dz * t);
    if (d > own + o.w[list[q + 1]] + (o.w[list[q + 1] + 1] - o.w[list[q + 1]]) * t + 0.2 || d >= (best.get(o.id)?.d ?? Infinity)) continue;
    best.set(o.id, { o, seg: list[q + 1], t, side: ((x - p[k]) * -dz + (z - p[k + 1]) * dx) / Math.sqrt(l2), d });
  }
  return [...best.values()];
}

/**
 * 高架橋旁的平面車道、並行的引道：路寬是依等級估的，高度不同的兩條可能重疊，
 * 橋的護欄就會站在旁邊的車道上。這種路段兩邊都縮窄到剛好不重疊。
 */
function squeeze(city: City, lean: Float32Array): void {
  for (const e of city.edges) {
    e.half = lean[e.id];
    e.w.fill(e.half);
  }
  city.index();
  const half = new Map<Edge, number>();
  for (const e of city.edges)
    for (let s = 5; s < e.length; s += 12) {
      const p = city.at(e, s);
      const near = (n: number) => Math.hypot(city.node[n * 3] - p.x, city.node[n * 3 + 1] - p.z) < 60;
      const [na, nb] = [near(e.a), near(e.b)];
      const q = city.nearest(p.x, p.z, null, e.half + 11, (o) => o !== e && !(na && (o.a === e.a || o.b === e.a)) && !(nb && (o.a === e.b || o.b === e.b)));
      if (!q || Math.abs(q.dx * p.dx + q.dz * p.dz) < 0.9 || q.distance < 2) continue;
      const dy = Math.abs(q.y - p.y);
      if (dy < 0.3 || dy > 4.8) continue;
      const f = (q.distance - 0.3) / (e.half + q.edge.half);
      if (f >= 1) continue;
      for (const o of [e, q.edge]) half.set(o, Math.min(half.get(o) ?? o.half, Math.max(o.half * f, Math.min(o.half, o.oneway || o.cls > 5 ? 1.9 : 3))));
    }
  for (const [e, h] of half) e.w.fill((e.half = h));
  city.index();
}

/** 路寬每公尺最多變化多少：車道慢慢收窄，不會突然斷一截 */
const TAPER = 1 / 14;

/**
 * 路寬沿線調整。路寬是估的，並行的路可能重疊，高低不同時橋的護欄就會站在旁邊的車道上：
 * 高度定案後放寬到 full，只有重疊的那一段縮窄，前後慢慢恢復；接續的兩段在節點一樣寬，路面和護欄才接得起來。
 */
function widths(city: City, full: Float32Array): void {
  // 再擠也留這麼寬
  const settled = city.edges.map((e) => Math.min(e.half, e.oneway ? 2.3 : 3));
  for (const e of city.edges) {
    e.half = full[e.id];
    e.w.fill(e.half);
  }
  city.index();
  /** 這一點能有多寬 */
  const room = (e: Edge, s: number): number => {
    const p = city.at(e, s);
    let best = p.half;
    for (const { o, seg, t, d } of touching(city, e, p.x, p.z, s)) {
      if (d < 2) continue;
      const k = seg * 3;
      const joined = o !== e && (o.a === e.a || o.b === e.a || o.a === e.b || o.b === e.b);
      const dy = Math.abs(o.p[k + 2] + (o.p[k + 5] - o.p[k + 2]) * t - p.y);
      // 一樣高的並排車道、剛分開的岔路可以重疊
      if (dy > 4.8 || dy < (joined ? 0.45 : 0.3)) continue;
      best = Math.min(best, Math.max((p.half * (d - 0.5)) / (p.half + o.w[seg] + (o.w[seg + 1] - o.w[seg]) * t), Math.min(p.half, settled[e.id])));
    }
    return best;
  };
  /** 急彎的內側：太寬的話路面會摺疊。各節的寬度上限 */
  const curl = (e: Edge): number[] => {
    const dir = Array.from({ length: e.s.length - 1 }, (_, i) => Math.atan2(e.p[i * 3 + 4] - e.p[i * 3 + 1], e.p[i * 3 + 3] - e.p[i * 3]));
    const bend = [0, ...dir.slice(1).map((d, i) => Math.tan(Math.min(1.4, Math.abs(Math.atan2(Math.sin(d - dir[i]), Math.cos(d - dir[i]))) / 2))), 0];
    return dir.map((_, i) => Math.max(2.2, (0.9 * (e.s[i + 1] - e.s[i])) / (bend[i] + bend[i + 1] + 1e-4)));
  };
  const pairs = city.links.map((ids, n) => (ids.length > 1 ? through(city, n) : null));
  const uneven = new Set<Edge>();
  const tip = (e: Edge, n: number) => e.w[e.a === n ? 0 : e.w.length - 1];
  for (const [n, p] of pairs.entries()) if (p && Math.abs(tip(p[0], n) - tip(p[1], n)) > 0.05) p.forEach((e) => uneven.add(e));
  for (const e of city.edges) for (let s = 3; s < e.length && !uneven.has(e); s += 6) if (room(e, s) < city.at(e, s).half - 0.05) uneven.add(e);
  for (const e of city.edges) if (curl(e).some((v, i) => v < Math.min(e.w[i], e.w[i + 1]))) uneven.add(e);
  for (const e of uneven) city.refine(e, 7, 0, e.length);
  city.index();
  const goal = new Map<Edge, Float32Array>();
  for (const e of uneven) goal.set(e, Float32Array.from(e.s, (s, i) => Math.min(e.w[i], room(e, clamp(s, 1, e.length - 1)))));
  for (const [e, w] of goal) curl(e).forEach((v, i) => [i, i + 1].forEach((k) => (w[k] = Math.min(w[k], v))));
  const ease = (e: Edge) => {
    const w = goal.get(e)!;
    for (let i = 1; i < w.length; i++) w[i] = Math.min(w[i], w[i - 1] + (e.s[i] - e.s[i - 1]) * TAPER);
    for (let i = w.length - 2; i >= 0; i--) w[i] = Math.min(w[i], w[i + 1] + (e.s[i + 1] - e.s[i]) * TAPER);
  };
  for (const e of uneven) ease(e);
  for (let round = 0; round < 30; round++)
    for (const [node, pair] of pairs.entries()) {
      if (!pair) continue;
      const end = (e: Edge) => (goal.get(e) ?? e.w)[e.a === node ? 0 : e.w.length - 1];
      const v = Math.min(end(pair[0]), end(pair[1]));
      for (const e of pair) {
        if (end(e) - v < 0.01) continue;
        if (!goal.has(e)) {
          city.refine(e, 7, 0, e.length);
          goal.set(e, e.w.slice());
        }
        goal.get(e)![e.a === node ? 0 : e.w.length - 1] = v;
        ease(e);
      }
    }
  for (const [e, w] of goal) {
    e.w = w;
    e.half = Math.max(...w);
  }
  city.span.fill(0);
  for (const e of city.edges) {
    city.span[e.a] = Math.max(city.span[e.a], e.w[0]);
    city.span[e.b] = Math.max(city.span[e.b], e.w[e.w.length - 1]);
  }
  city.index();
}

/** 推開之後前後點的順序不可以顛倒（路會折回來）：倒退的點放回前後兩點之間 */
function unfold(p: Float32Array, old: Float32Array): void {
  const n = p.length / 3;
  for (let round = 0; round < 12; round++) {
    let any = false;
    for (let i = 1; i < n; i++) {
      const [ux, uz] = [old[i * 3] - old[i * 3 - 3], old[i * 3 + 1] - old[i * 3 - 2]];
      const [vx, vz] = [p[i * 3] - p[i * 3 - 3], p[i * 3 + 1] - p[i * 3 - 2]];
      if (ux * vx + uz * vz > 0.3 * (ux * ux + uz * uz)) continue;
      any = true;
      for (const k of [i - 1, i]) {
        if (k < 1 || k > n - 2) continue;
        const l = Math.hypot(old[k * 3] - old[k * 3 - 3], old[k * 3 + 1] - old[k * 3 - 2]);
        const t = l / (l + Math.hypot(old[k * 3 + 3] - old[k * 3], old[k * 3 + 4] - old[k * 3 + 1]) || 1);
        for (const c of [0, 1]) p[k * 3 + c] += (p[k * 3 - 3 + c] * (1 - t) + p[k * 3 + 3 + c] * t - p[k * 3 + c]) * 0.9;
      }
    }
    if (!any) return;
  }
}

/** 縮窄後還是重疊、而且一高一低的並行路段：低等級的那條往旁邊挪，最多 5 m；路口的位置不動 */
function spread(city: City, least: number): boolean {
  const moves = new Map<Edge, Float32Array>();
  for (const e of city.edges) {
    const n = e.s.length;
    if (n < 3) continue;
    const push = new Float32Array(n * 2);
    let any = false;
    for (let i = 1; i < n - 1; i++) {
      const [x, z, y] = [e.p[i * 3], e.p[i * 3 + 1], e.p[i * 3 + 2]];
      const p = city.at(e, e.s[i]);
      const q = city.nearest(x, z, null, e.half + 8, (o) => o !== e && (o.cls < e.cls || (o.cls === e.cls && o.id < e.id)));
      if (!q || q.distance < 0.2 || Math.abs(q.dx * p.dx + q.dz * p.dz) < 0.85) continue;
      const dy = Math.abs(q.y - y);
      const lack = e.w[i] + q.half + 0.35 - q.distance;
      if (dy < least || dy > 5 || lack <= 0) continue;
      const k = Math.min(lack, 5) / q.distance;
      push.set([(x - q.x) * k, (z - q.z) * k], i * 2);
      any = true;
    }
    if (any) moves.set(e, push);
  }
  for (const [e, push] of moves) {
    const n = e.s.length;
    // 相鄰的點一起動，彎才順
    for (let round = 0; round < 3; round++)
      for (let i = 1; i < n - 1; i++)
        for (const c of [0, 1]) {
          const near = (push[(i - 1) * 2 + c] + push[(i + 1) * 2 + c]) / 2;
          if (Math.abs(push[i * 2 + c]) < Math.abs(near)) push[i * 2 + c] = near;
        }
    const old = e.p.slice();
    for (let i = 1; i < n - 1; i++) {
      e.p[i * 3] += push[i * 2];
      e.p[i * 3 + 1] += push[i * 2 + 1];
    }
    unfold(e.p, old);
    for (let i = 1; i < n; i++) e.s[i] = e.s[i - 1] + Math.hypot(e.p[i * 3] - e.p[i * 3 - 3], e.p[i * 3 + 1] - e.p[i * 3 - 2]);
    e.length = e.s[n - 1];
  }
  return moves.size > 0;
}

/**
 * 路口：支線在路口範圍內貼著主要道路的坡面，再慢慢接回原本的高度。
 * 不這樣做，陡的小路接到橫街時會在路邊形成台階，車子上不去。
 */
function joinCrossings(city: City): void {
  /** 離開路口的方向與坡度（取 12 m 內） */
  const leave = (e: Edge, node: number): [number, number, number] => {
    const f = e.a === node;
    const d = Math.min(12, e.length);
    const p = city.at(e, f ? d : e.length - d);
    const k = f ? 1 : -1;
    return [p.dx * k, p.dz * k, (p.y - city.node[node * 3 + 2]) / (d || 1)];
  };
  const plan: { e: Edge; node: number; gx: number; gz: number; reach: number }[] = [];
  city.links.forEach((ids, node) => {
    const list = [...new Set(ids)].map((id) => city.edges[id]).filter((e) => e.a !== e.b);
    if (list.length < 2) return;
    const out = list.map((e) => leave(e, node));
    // 主要道路：最直、等級最高的一對
    let best = Infinity;
    let pair: [number, number] = [0, 1];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const straight = -(out[i][0] * out[j][0] + out[i][1] * out[j][1]);
        const cost = (list[i].cls === 7 ? 3 : list[i].cls) + (list[j].cls === 7 ? 3 : list[j].cls) + (1 - straight) * 3;
        if (cost < best) [best, pair] = [cost, [i, j]];
      }
    const [a, b] = pair;
    const straight = -(out[a][0] * out[b][0] + out[a][1] * out[b][1]);
    // 坡面：沿主要道路的平均坡度；主要道路本身在這裡轉彎時當成平的
    let [gx, gz] = [0, 0];
    if (straight > 0.7) {
      const l = Math.hypot(out[a][0] - out[b][0], out[a][1] - out[b][1]) || 1;
      const g = (out[a][2] - out[b][2]) / 2;
      [gx, gz] = [((out[a][0] - out[b][0]) / l) * g, ((out[a][1] - out[b][1]) / l) * g];
    }
    // 只是同一條路的接續：坡度照原本的
    if (list.length === 2 && straight > 0.7) return;
    list.forEach((e) => {
      if (e.cls === 0 || e.gate) return;
      plan.push({ e, node, gx, gz, reach: city.span[node] + 1.2 });
    });
  });
  const EASE = 14;
  for (const { e, node, gx, gz, reach } of plan) {
    const f = e.a === node;
    const R = Math.min(reach, e.length * 0.7);
    const end = Math.min(R + EASE, e.length * 0.95);
    // 在接回原高度的範圍內補點
    const extra = [R * 0.5, R, R + (end - R) * 0.25, (R + end) / 2, R + (end - R) * 0.75, end].map((d) => (f ? d : e.length - d));
    // 太靠近折點的不補：急彎內側的面會翻過來
    const old = Array.from(e.s);
    const bend = old.map((_, i) => {
      if (!i || i === old.length - 1) return 0;
      const [u, v, w] = [i - 1, i, i + 1].map((q) => [e.p[q * 3], e.p[q * 3 + 1]]);
      return Math.abs(Math.sin(Math.atan2(w[1] - v[1], w[0] - v[0]) - Math.atan2(v[1] - u[1], v[0] - u[0])));
    });
    const clear = extra.filter((v, k) => old.every((o, i) => Math.abs(o - v) > 0.4 + bend[i] * e.half * 1.7) && extra.indexOf(v) === k);
    const at = [...old, ...clear].sort((x, y) => x - y);
    const q = new Float32Array(at.length * 3);
    const bank = new Float32Array(at.length);
    const w = new Float32Array(at.length);
    const [nx, nz, ny] = [city.node[node * 3], city.node[node * 3 + 1], city.node[node * 3 + 2]];
    at.forEach((v, i) => {
      const p = city.at(e, v);
      const d = f ? v : e.length - v;
      const t = clamp((d - R) / (end - R || 1), 0, 1);
      const k = t * t * (3 - 2 * t);
      const plane = ny + gx * (p.x - nx) + gz * (p.z - nz);
      q.set([p.x, p.z, plane + (p.y - plane) * k], i * 3);
      bank[i] = p.bank * k + (-p.dz * gx + p.dx * gz) * (1 - k);
      w[i] = p.half;
    });
    e.p = q;
    e.bank = bank;
    e.w = w;
    e.s = new Float32Array(at);
    e.length = at.at(-1)!;
  }
}
