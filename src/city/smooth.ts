import type { CityRoads, RawEdge } from './CityData';

/** 圓弧偏離原本轉折點最多幾公尺、切點離轉折點最多幾公尺 */
const OFF = 1.3;
const REACH = 22;
/** 小於這個角度（弧度）的轉折看不出來，不處理 */
const BEND = 0.07;

type P = [number, number, number];
const lerp = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const gap = (a: P, b: P) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** b 點的轉折換成圓弧（含兩端切點）；太直時回傳 null。room：前後最多可以用掉幾公尺 */
export function fillet(a: P, b: P, c: P, room: [number, number]): P[] | null {
  const [la, lc] = [gap(a, b), gap(b, c)];
  if (la < 0.3 || lc < 0.3) return null;
  const [ux, uz, vx, vz] = [(b[0] - a[0]) / la, (b[1] - a[1]) / la, (c[0] - b[0]) / lc, (c[1] - b[1]) / lc];
  const turn = Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz);
  const angle = Math.abs(turn);
  if (angle < BEND || angle > 2.6) return null;
  const t = Math.min(OFF / Math.tan(angle / 4), REACH, room[0], room[1]);
  if (t < 0.6) return null;
  const [p, q] = [lerp(b, a, t / la), lerp(b, c, t / lc)];
  const r = t / Math.tan(angle / 2);
  const k = Math.sign(turn);
  const [cx, cz] = [p[0] - uz * k * r, p[1] + ux * k * r];
  // 每 9° 一點，但點不要比 1.2 m 密；偶數段，正中間才會有一點
  const n = 2 * Math.max(1, Math.min(Math.ceil(angle / 0.16 / 2), Math.floor((r * angle) / 1.2 / 2)));
  return Array.from({ length: n + 1 }, (_, i): P => {
    if (i === 0) return p;
    if (i === n) return q;
    const w = (turn * i) / n;
    const [dx, dz] = [p[0] - cx, p[1] - cz];
    return [cx + dx * Math.cos(w) - dz * Math.sin(w), cz + dx * Math.sin(w) + dz * Math.cos(w), p[2] + ((q[2] - p[2]) * i) / n];
  });
}

/**
 * 地圖的路是折線，直接鋪出來每個轉折都是尖角。把平面街道的轉折換成圓弧（只給 tools/bake-city.mjs 用）。
 * 路口（三條以上）的位置不動；只有兩條路相接的點當成路中間的轉折處理。國道、匝道、橋、隧道維持原樣。
 */
export function smoothStreets(roads: CityRoads): number {
  const ok = (e: RawEdge) => e[2] >= 1 && e[2] <= 6 && !(e[3] & 6) && !e[6];
  const links: number[][] = Array.from({ length: roads.nodes }, () => []);
  roads.edges.forEach((e, i) => { links[e[0]].push(i); links[e[1]].push(i); });
  const lines = roads.edges.map((e) => Array.from({ length: e[5].length / 3 }, (_, k): P => [e[5][k * 3] / 10, e[5][k * 3 + 1] / 10, e[5][k * 3 + 2]]));
  let count = 0;
  /** 相接點換成圓弧後，各路段頭尾要換掉的點 */
  const ends = new Map<string, P[]>();
  /** 頭或尾那一段最多用掉多少：另一端也是轉折時各分一半 */
  const half = (pts: P[], i: number, j: number) => gap(pts[i], pts[j]) * 0.48;
  links.forEach((l, node) => {
    if (l.length !== 2 || l[0] === l[1] || roads.signals.includes(node) || !l.every((i) => ok(roads.edges[i]))) return;
    const [m, n] = l;
    // 都改成離開這一點的方向
    const out = (i: number) => (roads.edges[i][0] === node ? lines[i] : [...lines[i]].reverse());
    const [p, q] = [out(m), out(n)];
    const arc = fillet(p[1], p[0], q[1], [half(p, 0, 1), half(q, 0, 1)]);
    if (!arc) return;
    count++;
    const mid = (arc.length - 1) / 2;
    const side = (i: number) => `${i}:${roads.edges[i][0] === node ? 0 : 1}`;
    ends.set(side(m), arc.slice(0, mid + 1).reverse());
    ends.set(side(n), arc.slice(mid));
  });
  roads.edges.forEach((e, i) => {
    if (!ok(e)) return;
    const p = lines[i];
    const body: P[] = [];
    for (let k = 1; k < p.length - 1; k++) {
      const arc = fillet(p[k - 1], p[k], p[k + 1], [half(p, k, k - 1), half(p, k, k + 1)]);
      if (arc) count++;
      body.push(...(arc ?? [p[k]]));
    }
    const [head, tail] = [ends.get(`${i}:0`) ?? [p[0]], ends.get(`${i}:1`) ?? [p.at(-1)!]];
    e[5] = [...head, ...body, ...[...tail].reverse()].flatMap(([x, z, y]) => [x * 10, z * 10, y]);
  });
  return count;
}
