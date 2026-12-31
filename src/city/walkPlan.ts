import { type City, type CityRoads, type CityTileData, type Edge } from './CityData';
import { clamp } from '../core/math';
import { dropAt, railRuns, shapeOf } from './tile';
import { bendShape, elbow, elbowStart, folded, rim, spoke } from './walks';

/**
 * 決定哪些街道有人行道、多寬（只給 tools/build-walks.mjs 用）。
 * 路寬不動：人行道用的是路緣到房子之間的空地，量到多寬就做多寬，各等級的街道有上限。
 * 沒有的地方：橋與引道、隧道、快速道路、巷弄、郊外的路（附近沒有房子）、兩條車道中間的分隔島。
 */
const CAP = [0, 0, 3, 2.8, 2.4, 1.8, 0, 0];
const MIN = 0.9;
/** 每隔多遠量一次 */
const STEP = 2;
/** 量到離路緣多遠 */
const LOOK = 14;
/** 寬度沿線最多這樣變（每公尺） */
const RATE = 0.12;

interface Line { e: Edge; k: 1 | -1; s: number[]; raw: number[]; from: number; to: number; lo: number; hi: number }
interface Joint { node: number; kind: 0 | 1 | 2; a: [Line, 0 | 1]; b: [Line, 0 | 1]; c: number }

/**
 * 由路緣 (x, z) 往外 max 公尺內，第一次碰到別條路是多遠；沒有是 Infinity。
 * 接在同一個節點的路，端點外面的圓弧少算 0.3 m（不然直直接過去的地方會斷掉）
 */
function lane(city: City, e: Edge, x: number, y: number, z: number, ux: number, uz: number, max: number): number {
  const list = city.around(x, z);
  // 先留下搆得到的路段
  const near: number[][] = [];
  for (let q = 0; q < list.length; q += 2) {
    const o = city.edges[list[q]];
    if (o === e) continue;
    const i = list[q + 1];
    const k = i * 3;
    const { p } = o;
    const [dx, dz] = [p[k + 3] - p[k], p[k + 4] - p[k + 1]];
    const l2 = dx * dx + dz * dz || 1;
    const t = clamp(((x - p[k]) * dx + (z - p[k + 1]) * dz) / l2, 0, 1);
    if (Math.hypot(x - p[k] - dx * t, z - p[k + 1] - dz * t) > o.half + 0.3 + max) continue;
    const tip = (n: number) => n === e.a || n === e.b;
    near.push([p[k], p[k + 1], p[k + 2], dx, dz, p[k + 5] - p[k + 2], l2, o.w[i], o.w[i + 1] - o.w[i], tip(o.a) || tip(o.b) ? 0 : 0.3, !i && tip(o.a) ? 1 : 0, i === o.s.length - 2 && tip(o.b) ? 1 : 0]);
  }
  if (near.length)
    for (let d = 0.2; d < max; d += 0.4)
      for (const [px, pz, py, dx, dz, dy, l2, w, dw, more, first, last] of near) {
        const [ax, az] = [x + ux * d - px, z + uz * d - pz];
        const raw = (ax * dx + az * dz) / l2;
        const t = raw < 0 ? 0 : raw > 1 ? 1 : raw;
        const r = w + dw * t + ((raw < 0 && first) || (raw > 1 && last) ? -0.3 : more);
        if ((ax - dx * t) ** 2 + (az - dz * t) ** 2 < r * r && Math.abs(py + dy * t - y) < 1.5) return d;
      }
  return Infinity;
}

export function planWalks(city: City, tile: (i: number, j: number) => CityTileData | null, note: (s: string) => void): NonNullable<CityRoads['walks']> {
  // 房子的牆：20 m 一格
  const BIN = 20;
  const walls = new Map<number, number[]>();
  const spikes: number[] = [];
  const key = (x: number, z: number) => (Math.floor(x / BIN) + 4000) * 8192 + Math.floor(z / BIN) + 4000;
  const T = city.info.tile;
  const [bx, bz, cx, cz] = city.info.bounds;
  let houses = 0;
  for (let j = 0; j < (cz - bz) / T; j++)
    for (let i = 0; i < (cx - bx) / T; i++) {
      const data = tile(i, j);
      if (!data) continue;
      for (const b of data.b) {
        const s = shapeOf(city, b, bx + i * T, bz + j * T);
        if (!s) continue;
        houses++;
        for (const [q, a] of s.ring.entries()) {
          spikes.push(a[0], a[1]);
          const c = s.ring[(q + 1) % s.ring.length];
          const seen = new Set<number>();
          const n = Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 5) + 1;
          for (let r = 0; r <= n; r++) seen.add(key(a[0] + ((c[0] - a[0]) * r) / n, a[1] + ((c[1] - a[1]) * r) / n));
          for (const id of seen) walls.get(id)?.push(a[0], a[1], c[0], c[1], NaN) ?? walls.set(id, [a[0], a[1], c[0], c[1], NaN]);
        }
      }
    }
  note(`房子 ${houses} 棟`);
  // 橋、引道、擋土牆的護欄也是牆
  for (const e of city.edges) {
    if (e.tunnel) continue;
    for (const k of [1, -1])
      for (const [a, b] of railRuns(city, e, k)) {
        const n = Math.max(1, Math.ceil((b - a) / 6));
        let last = rim(city, e, k, a, 0);
        for (let q = 1; q <= n; q++) {
          const now = rim(city, e, k, a + ((b - a) * q) / n, 0);
          for (const id of new Set([0, 0.5, 1].map((t) => key(last[0] + (now[0] - last[0]) * t, last[2] + (now[2] - last[2]) * t)))) {
            const v = [last[0], last[2], now[0], now[2], (last[1] + now[1]) / 2];
            walls.get(id)?.push(...v) ?? walls.set(id, v);
          }
          last = now;
        }
      }
  }
  note('護欄');
  /** 從 (x, z) 往 (ux, uz) 走多遠會碰到牆 */
  const wall = (x: number, z: number, ux: number, uz: number, max: number, y = NaN): number => {
    let best = max;
    const done = new Set<number>();
    for (let d = 0; d <= max + 2; d += 2) {
      for (const [ox, oz] of [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]]) {
        const id = key(x + ux * d + ox, z + uz * d + oz);
        if (done.has(id)) continue;
        done.add(id);
        const w = walls.get(id);
        if (!w) continue;
        for (let q = 0; q < w.length; q += 5) {
          // 護欄：高低差太多的是上下層
          if (Math.abs(w[q + 4] - y) > 2.6) continue;
          // 牆角也要算：前後各留 0.3 m
          const [ax, az, dx, dz] = [w[q] - x, w[q + 1] - z, w[q + 2] - w[q], w[q + 3] - w[q + 1]];
          const l = Math.hypot(dx, dz) || 1;
          const det = dx * uz - dz * ux;
          if (Math.abs(det) < 1e-6 * l) continue;
          // 交點：牆上的比例 t、射線上的距離 d
          const t = (az * ux - ax * uz) / det;
          const d = (az * dx - ax * dz) / det;
          if (t >= -0.3 / l && t <= 1 + 0.3 / l && d >= -0.2 && d < best) best = d;
        }
      }
      if (best < d) break;
    }
    return best;
  };
  const lines = new Map<string, Line>();
  for (const e of city.edges) {
    if (!CAP[e.cls] || e.bridge || e.tunnel || e.a === e.b || e.length < 8) continue;
    for (const k of [1, -1] as const) {
      const n = Math.max(2, Math.ceil(e.length / STEP));
      const s = Array.from({ length: n + 1 }, (_, i) => (i / n) * e.length);
      let rails: [number, number][] | null = null;
      let near = 0;
      const raw = s.map((at) => {
        const [x, y, z] = rim(city, e, k, at, 0);
        const [x1, , z1] = rim(city, e, k, at, 1);
        const m = Math.hypot(x1 - x, z1 - z);
        // 太急的彎，斜接會拉得很長
        if (m > 1.35) return 0;
        const [ux, uz] = [(x1 - x) / m, (z1 - z) / m];
        // 前後半步也看：突出的牆角很窄，只看取樣點會漏掉
        let house = wall(x, z, ux, uz, LOOK, y);
        for (const d of [-1, -0.5, 0.5, 1]) house = Math.min(house, wall(x - uz * d, z + ux * d, ux, uz, house, y));
        let free = Math.min(CAP[e.cls], house - 0.04);
        if (house < LOOK) near++;
        // 房子之前先碰到別的車道：中間是分隔島，不是人行道
        if (free < MIN) return 0;
        const other = lane(city, e, x, y, z, ux, uz, Math.min(house, LOOK));
        if (other < LOOK) free = other < 9 ? 0 : Math.min(free, other - 0.5);
        if (free < MIN) return 0;
        rails ??= railRuns(city, e, k);
        if (rails.some(([a, b]) => at > a - 3 && at < b + 3)) return 0;
        for (let d = 0.4; free >= MIN && d <= free + 0.2; d += 0.6) {
          const [px, pz] = [x + ux * d, z + uz * d];
          // 急彎的內側：同一條路折回來
          const own = city.nearest(px, pz, y, 14, (o) => o === e, 1.5);
          if (own && own.distance < own.half - 0.1) free = d - 0.6;
          const over = city.nearest(px, pz, null, 14, (o) => o !== e && (o.bridge || o.tunnel));
          if ((over && over.distance < over.half + 0.6 && over.y - y < 4.2 && over.y - y > -4) || city.pads.some((p) => Math.hypot((p.x0 + p.x1) / 2 - px, (p.z0 + p.z1) / 2 - pz) < Math.hypot(p.x1 - p.x0, p.z1 - p.z0) / 2 + p.half + 1)) free = d - 0.6;
        }
        if (free >= MIN && dropAt(city, e, x, y, z, ux, uz) > 0.8) free = 0;
        return free;
      });
      if (near < s.length * 0.25) continue;
      if (raw.some((v) => v >= MIN)) lines.set(`${e.id},${k}`, { e, k, s, raw, from: 0, to: e.length, lo: 9, hi: 9 });
    }
  }
  // 又尖又細的牆角會從取樣點中間漏掉：每個牆角再對一次
  for (let q = 0; q < spikes.length; q += 2) {
    const [x, z] = [spikes[q], spikes[q + 1]];
    const n = city.nearest(x, z, null, 14, (e) => lines.has(`${e.id},1`) || lines.has(`${e.id},-1`));
    if (!n || n.distance > n.half + 3.2) continue;
    const l = lines.get(`${n.edge.id},${(x - n.x) * -n.dz + (z - n.z) * n.dx > 0 ? 1 : -1}`);
    l?.s.forEach((s, i) => {
      if (Math.abs(s - n.s) < STEP * 1.05) l.raw[i] = Math.min(l.raw[i], Math.max(0, n.distance - n.half - 0.05));
    });
  }
  note(`量完 ${lines.size} 側`);
  // ── 路口 ──
  /** 端點附近 a～b 公尺內最窄的寬度 */
  const narrow = (l: Line, end: 0 | 1, a: number, b: number) => {
    let v = 9;
    l.s.forEach((s, i) => {
      const u = end ? l.e.length - s : s;
      if (u >= a - STEP && u <= b) v = Math.min(v, l.raw[i]);
    });
    return v;
  };
  const trim = (l: Line, end: 0 | 1, u: number, w = 9) => {
    if (end) [l.to, l.hi] = [Math.min(l.to, l.e.length - u), Math.min(l.hi, w)];
    else [l.from, l.lo] = [Math.max(l.from, u), Math.min(l.lo, w)];
  };
  const joints: Joint[] = [];
  city.links.forEach((links, node) => {
    const out = links.map((id) => city.edges[id]).filter((e) => e.a !== e.b).map((e) => ({ e, end: (e.a === node ? 0 : 1) as 0 | 1, ...spoke(city, node, e) })).sort((p, q) => Math.atan2(p.dz, p.dx) - Math.atan2(q.dz, q.dx));
    if (out.length < 2) return;
    // 由節點往外看：p 的右側面向下一條路 q 的左側
    const right = (p: (typeof out)[number]) => lines.get(`${p.e.id},${p.end ? -1 : 1}`);
    const left = (p: (typeof out)[number]) => lines.get(`${p.e.id},${p.end ? 1 : -1}`);
    const gaps = out.map((p, i) => {
      const q = out[(i + 1) % out.length];
      return { p, q, gap: (Math.atan2(q.dz, q.dx) - Math.atan2(p.dz, p.dx) + Math.PI * 2) % (Math.PI * 2) };
    });
    const open: { l: Line; end: 0 | 1; dir: 'r' | 'l'; i: number }[] = [];
    gaps.forEach(({ p, q, gap }, i) => {
      const [a, b] = [right(p), left(q)];
      const flat = gap > 2.5 && gap < 3.8;
      const f = flat ? null : elbow(city, node, p, q);
      if (a && b && flat) {
        // 一寬一窄：窄的那邊要讓開寬的路端點的圓弧，斜斜接過去
        const [big, small] = [Math.max(p.w, q.w), Math.min(p.w, q.w)];
        const skew = big - small > 0.25 ? Math.min(9, Math.sqrt(big * big - small * small) + 0.3) : 0;
        const w = Math.min(narrow(a, p.end, skew + STEP, skew + 6), narrow(b, q.end, skew + STEP, skew + 6));
        if (w >= MIN) {
          trim(a, p.end, skew, w);
          trim(b, q.end, skew, w);
          joints.push({ node, kind: 1, a: [a, p.end], b: [b, q.end], c: 0 });
          return;
        }
      }
      const room = (e: Edge, s: number) => s + 5 < e.length * 0.8;
      if (a && b && f && room(p.e, f.s) && room(q.e, f.t)) {
        const wp = narrow(a, p.end, f.s + 1.5, f.s + 7);
        const wq = narrow(b, q.end, f.t + 1.5, f.t + 7);
        const w = Math.min(wp, wq) / f.sin;
        const c = clamp((w - 0.62) / 0.3, 0.8, Math.min(4.5, p.e.half * 1.2, q.e.half * 1.2));
        const m = elbowStart(c, wp, wq, f.sin);
        // 轉角的房子不可以壓在人行道上
        const [x, z] = f.at(0.5, 0.5);
        const [x1, z1] = f.at(wq / f.sin, wp / f.sin);
        const d = Math.hypot(x1 - x, z1 - z);
        const y = city.node[node * 3 + 2];
        const mid = Math.max(...[a, b].map((l) => Math.abs(rim(city, l.e, l.k, l === a ? (p.end ? l.e.length - f.s - m : f.s + m) : q.end ? l.e.length - f.t - m : f.t + m, 0)[1] - y)));
        if (wp >= MIN && wq >= MIN && mid < 0.7 && gap < 2.5 && gap > 0.6 && wall(x, z, (x1 - x) / d, (z1 - z) / d, d) >= d - 0.12 && !city.covered(x1, z1, y, p.e, -0.2) && !city.covered(x1, z1, y, q.e, -0.2)) {
          trim(a, p.end, f.s + m, wp);
          trim(b, q.end, f.t + m, wq);
          joints.push({ node, kind: 0, a: [a, p.end], b: [b, q.end], c });
          return;
        }
      }
      // 接不起來：各自在轉角前結束
      const stop = (s: number) => Math.max(s + 1.6, 1.6);
      if (a) {
        trim(a, p.end, stop(f?.s ?? 0));
        open.push({ l: a, end: p.end, dir: 'r', i });
      }
      if (b) {
        trim(b, q.end, stop(f?.t ?? 0));
        open.push({ l: b, end: q.end, dir: 'l', i: (i + 1) % out.length });
      }
    });
    // 走過巷口：p 與 r 是同一條街的前後兩段，中間夾著一條巷子
    for (const u of open)
      for (const v of open) {
        if (u.dir !== 'r' || v.dir !== 'l' || (u.i + 2) % out.length !== v.i || out.length < 3) continue;
        const [p, x, r] = [out[u.i], out[(u.i + 1) % out.length], out[v.i]];
        if (p.dx * r.dx + p.dz * r.dz > -0.9 || x.e.cls < 5 || x.e.cls > 6 || x.e.bridge || x.e.half > 5.2) continue;
        joints.push({ node, kind: 2, a: [u.l, u.end], b: [v.l, v.end], c: 0 });
      }
  });
  // ── 定案：寬度磨順、切成一段一段 ──
  const runs: number[][] = [];
  const ids = new Map<string, number>();
  let total = 0;
  for (const l of lines.values()) {
    const { s, raw } = l;
    if (l.to - l.from < 4) continue;
    const at = [l.from, ...s.filter((v) => v > l.from + 0.3 && v < l.to - 0.3), l.to];
    const w = at.map((v) => {
      let m = 9;
      s.forEach((u, i) => { if (Math.abs(u - v) <= STEP * 1.1) m = Math.min(m, raw[i]); });
      return m;
    });
    // 接到路口的端點由接的那一段決定
    if (l.lo < 9) w[0] = l.lo;
    if (l.hi < 9) w[w.length - 1] = l.hi;
    let i = 0;
    while (i < at.length) {
      if (w[i] < MIN) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < at.length && w[j + 1] >= MIN) j++;
      const [a, b] = [i, j];
      i = j + 1;
      const inner = a === 0 ? 0 : 1;
      if (at[b] - at[a] < (inner || b < at.length - 1 ? 8 : 3)) continue;
      const v = w.slice(a, b + 1).map((x) => Math.round(x * 5) / 5 > x ? Math.floor(x * 10) / 10 : Math.round(x * 5) / 5);
      if (a === 0) v[0] = w[0];
      if (b === at.length - 1) v[v.length - 1] = w[b];
      for (let q = 1; q < v.length; q++) v[q] = Math.min(v[q], v[q - 1] + RATE * (at[a + q] - at[a + q - 1]));
      for (let q = v.length - 2; q >= 0; q--) v[q] = Math.min(v[q], v[q + 1] + RATE * (at[a + q + 1] - at[a + q]));
      // 拿掉直線中間的點
      const keep = v.map((_, q) => q).filter((q) => !q || q === v.length - 1 || Math.abs(v[q] - (v[q - 1] + ((v[q + 1] - v[q - 1]) * (at[a + q] - at[a + q - 1])) / (at[a + q + 1] - at[a + q - 1]))) > 0.02);
      const id = runs.push([l.e.id, l.k, ...keep.flatMap((q) => [Math.round(at[a + q] * 100), Math.round(v[q] * 100)])]) - 1;
      total += at[b] - at[a];
      if (a === 0) ids.set(`${l.e.id},${l.k},0`, id);
      if (b === at.length - 1) ids.set(`${l.e.id},${l.k},1`, id);
    }
  }
  const bends: number[][] = [];
  const count = [0, 0, 0];
  for (const { node, kind, a: [a, i], b: [b, j], c } of joints) {
    const [u, v] = [ids.get(`${a.e.id},${a.k},${i}`), ids.get(`${b.e.id},${b.k},${j}`)];
    if (u === undefined || v === undefined) continue;
    bends.push([node, kind, u, i, v, j, Math.round(c * 100)]);
    count[kind]++;
  }
  const hist = [0, 0, 0, 0, 0];
  for (const [, , ...at] of runs) hist[Math.min(4, Math.floor(((at[1] + at[at.length - 1]) / 2 - 90) / 45))] += at[at.length - 2] - at[0];
  note(`寬度 0.9／1.35／1.8／2.25／2.7 m 以上：${hist.map((v) => (v / 1e5).toFixed(0)).join('／')} km`);
  note(`人行道 ${runs.length} 段 ${(total / 1000).toFixed(0)} km，轉角 ${count[0]}、相連 ${count[1]}、巷口 ${count[2]}`);
  city.pave({ runs, bends });
  const good = [...city.bends.values()].flat();
  const bad = new Set(good.filter((b) => b.kind < 2 && folded(bendShape(city, b))).map((b) => `${b.node},${runs.findIndex(([id, k, s]) => id === b.a.run.e.id && k === b.a.run.k && Math.abs(s / 100 - b.a.run.at[0]) < 0.01)},${b.a.end}`));
  city.pave(undefined);
  note(`折疊的轉角拿掉 ${bad.size} 個`);
  return { runs, bends: bends.filter(([node, , u, i]) => !bad.has(`${node},${u},${i}`)) };
}
