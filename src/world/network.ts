/**
 * 全島單一路網（純計算）：導航、地圖、交通與掃描共用同一份。由 tools/world/build-roads.py 產生（public/world/roads/main.bin）。
 * 座標是 TWD97 TM2（EPSG:3826），公尺，用 64 位元存；畫面才減去浮動原點。
 */
export interface Network {
  edges: number;
  nodes: number;
  names: string[];
  /** 起點、終點節點 */
  a: Uint32Array;
  b: Uint32Array;
  /** 等級：0 國道、1 快速道路、2 省道、3 縣道、4 鄉道、7 匝道 */
  cls: Uint8Array;
  /** 1 單行、2 橋、4 隧道 */
  flag: Uint8Array;
  name: Uint32Array;
  /** 編號（名字表的索引）：國1、台14甲… */
  ref: Uint32Array;
  /** 各路段第一個點在 xy 的位置；長度 edges + 1 */
  first: Uint32Array;
  /** x、y 交錯（東、北） */
  xy: Float64Array;
  length: Float64Array;
  /** 節點 → 路段：links[at[n] .. at[n+1]] */
  at: Uint32Array;
  links: Uint32Array;
}

export async function inflate(data: ArrayBuffer | Uint8Array): Promise<ArrayBuffer> {
  return new Response(new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
}

/** raw：解壓縮之後的內容 */
export function readNetwork(raw: ArrayBuffer): Network {
  const size = new DataView(raw).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, size))) as { edges: number; nodes: number; points: number; names: string[] };
  let p = 4 + size;
  const take = <T>(type: { new (b: ArrayBuffer, o: number, n: number): T; BYTES_PER_ELEMENT: number }, n: number): T => {
    const v = new type(raw, p, n);
    p += n * type.BYTES_PER_ELEMENT;
    return v;
  };
  const { edges, nodes, points, names } = head;
  const [a, b, name, ref, count] = [0, 0, 0, 0, 0].map(() => take(Uint32Array, edges));
  const start = take(Int32Array, edges * 2);
  const dx = take(Int32Array, points);
  const dy = take(Int32Array, points);
  const cls = take(Uint8Array, edges);
  const flag = take(Uint8Array, edges);
  const first = new Uint32Array(edges + 1);
  const xy = new Float64Array(points * 2);
  const length = new Float64Array(edges);
  const at = new Uint32Array(nodes + 1);
  for (let e = 0, k = 0; e < edges; e++) {
    first[e] = k;
    let x = start[e * 2];
    let y = start[e * 2 + 1];
    for (let i = 0; i < count[e]; i++, k++) {
      x += dx[k];
      y += dy[k];
      xy[k * 2] = x / 10;
      xy[k * 2 + 1] = y / 10;
      if (i) length[e] += Math.hypot(dx[k], dy[k]) / 10;
    }
    first[e + 1] = k;
    at[a[e] + 1]++;
    at[b[e] + 1]++;
  }
  for (let n = 0; n < nodes; n++) at[n + 1] += at[n];
  const fill = at.slice();
  const links = new Uint32Array(edges * 2);
  for (let e = 0; e < edges; e++) {
    links[fill[a[e]]++] = e;
    links[fill[b[e]]++] = e;
  }
  return { edges, nodes, names, a, b, cls, flag, name, ref, first, xy, length, at, links };
}

/** 各等級大約的車速（公尺／秒），算路線用 */
const SPEED = [27, 21, 14, 12, 10, 8, 5, 12];

/** 路上的一點：路段、離路段起點的里程、離查詢點多遠 */
export interface Snap {
  e: number;
  s: number;
  d: number;
}
export interface Leg {
  e: number;
  dir: 1 | -1;
  /** 走路段的哪一部分（離路段起點的里程）；依行進方向 */
  from: number;
  to: number;
}
export interface Trip {
  path: Leg[];
  metres: number;
  seconds: number;
}

/** 去得了也回得來的節點：由 hub 順著、逆著單行方向都到得了。地點只能對到這些路上，不然會停在出不去的單行道 */
export function strong(net: Network, hub: number): Uint8Array {
  const reach = (back: boolean) => {
    const seen = new Uint8Array(net.nodes);
    const stack = [hub];
    seen[hub] = 1;
    while (stack.length) {
      const n = stack.pop()!;
      for (let i = net.at[n]; i < net.at[n + 1]; i++) {
        const e = net.links[i];
        const out = net.a[e] === n;
        if (net.flag[e] & 1 && out === back) continue;
        const m = out ? net.b[e] : net.a[e];
        if (!seen[m]) {
          seen[m] = 1;
          stack.push(m);
        }
      }
    }
    return seen;
  };
  const go = reach(false);
  const back = reach(true);
  return go.map((v, n) => v & back[n]);
}

/** (x, y) 最近的路。only：只找符合的路段 */
export function snap(net: Network, x: number, y: number, only?: (e: number) => boolean): Snap | null {
  let best: Snap | null = null;
  for (let e = 0; e < net.edges; e++) {
    if (only && !only(e)) continue;
    let s = 0;
    for (let k = net.first[e] + 1; k < net.first[e + 1]; k++) {
      const ax = net.xy[k * 2 - 2];
      const ay = net.xy[k * 2 - 1];
      const dx = net.xy[k * 2] - ax;
      const dy = net.xy[k * 2 + 1] - ay;
      const l = Math.hypot(dx, dy);
      const t = l ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (l * l))) : 0;
      const d = Math.hypot(ax + dx * t - x, ay + dy * t - y);
      if (!best || d < best.d) best = { e, s: s + l * t, d };
      s += l;
    }
  }
  return best;
}

/** 由路上一點到另一點最快的路。avoid 回傳 true 的路段不走 */
export function route(net: Network, from: Snap, to: Snap, avoid?: (e: number) => boolean): Trip | null {
  const pace = (e: number) => 1 / SPEED[net.cls[e]];
  const twoWay = (e: number) => !(net.flag[e] & 1);
  if (from.e === to.e && (to.s >= from.s || twoWay(from.e))) {
    const metres = Math.abs(to.s - from.s);
    return { path: [{ e: from.e, dir: to.s >= from.s ? 1 : -1, from: from.s, to: to.s }], metres, seconds: metres * pace(from.e) };
  }
  const cost = new Float64Array(net.nodes).fill(Infinity);
  const via = new Int32Array(net.nodes).fill(-1);
  const done = new Uint8Array(net.nodes);
  // 二元堆積
  const heap: number[] = [];
  const keys: number[] = [];
  const swap = (i: number, j: number) => {
    [heap[i], heap[j]] = [heap[j], heap[i]];
    [keys[i], keys[j]] = [keys[j], keys[i]];
  };
  const push = (n: number, k: number, e: number) => {
    if (k >= cost[n]) return;
    cost[n] = k;
    via[n] = e;
    let i = heap.push(n) - 1;
    keys.push(k);
    while (i && keys[(i - 1) >> 1] > keys[i]) {
      swap(i, (i - 1) >> 1);
      i = (i - 1) >> 1;
    }
  };
  const pop = (): number => {
    const top = heap[0];
    swap(0, heap.length - 1);
    heap.pop();
    keys.pop();
    for (let i = 0; ; ) {
      let m = i;
      for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && keys[c] < keys[m]) m = c;
      if (m === i) break;
      swap(i, m);
      i = m;
    }
    return top;
  };
  const A = net.a[from.e];
  const B = net.b[from.e];
  push(B, (net.length[from.e] - from.s) * pace(from.e), from.e);
  if (twoWay(from.e)) push(A, from.s * pace(from.e), from.e);
  // 終點的路段由哪一端進去
  const ends: [number, number][] = [[net.a[to.e], to.s * pace(to.e)]];
  if (twoWay(to.e)) ends.push([net.b[to.e], (net.length[to.e] - to.s) * pace(to.e)]);
  let goal = Infinity;
  let last = -1;
  while (heap.length) {
    const key = keys[0];
    const n = pop();
    if (key >= goal) break;
    if (done[n]) continue;
    done[n] = 1;
    for (const [m, c] of ends) if (m === n && cost[n] + c < goal) [goal, last] = [cost[n] + c, n];
    for (let i = net.at[n]; i < net.at[n + 1]; i++) {
      const e = net.links[i];
      const out = net.a[e] === n;
      if ((!out && net.flag[e] & 1) || avoid?.(e)) continue;
      push(out ? net.b[e] : net.a[e], cost[n] + net.length[e] * pace(e) + 1, e);
    }
  }
  if (last < 0) return null;
  const path: Leg[] = [{ e: to.e, dir: last === net.a[to.e] ? 1 : -1, from: last === net.a[to.e] ? 0 : net.length[to.e], to: to.s }];
  for (let n = last; ; ) {
    const e = via[n];
    const dir = net.b[e] === n ? 1 : -1;
    const prev = dir > 0 ? net.a[e] : net.b[e];
    // 起點的路段只走一部分；繞一圈又經過同一段時 prev 已經有更低的成本
    const start = e === from.e && Math.abs(cost[n] - (dir > 0 ? net.length[e] - from.s : from.s) * pace(e)) < 1e-6;
    path.push({ e, dir, from: start ? from.s : dir > 0 ? 0 : net.length[e], to: dir > 0 ? net.length[e] : 0 });
    if (start) break;
    n = prev;
  }
  path.reverse();
  return { path, metres: path.reduce((m, l) => m + Math.abs(l.to - l.from), 0), seconds: goal };
}

/** 一趟路線的折線（x、y 交錯） */
export function trace(net: Network, trip: Trip): number[] {
  const out: number[] = [];
  const add = (x: number, y: number) => {
    if (!out.length || Math.hypot(out[out.length - 2] - x, out[out.length - 1] - y) > 0.05) out.push(x, y);
  };
  for (const { e, from, to } of trip.path) {
    const [lo, hi] = [Math.min(from, to), Math.max(from, to)];
    const part: [number, number][] = [];
    let s = 0;
    for (let k = net.first[e] + 1; k < net.first[e + 1]; k++) {
      const [ax, ay, bx, by] = net.xy.subarray(k * 2 - 2, k * 2 + 2);
      const l = Math.hypot(bx - ax, by - ay) || 1e-9;
      const [u, v] = [Math.max(0, (lo - s) / l), Math.min(1, (hi - s) / l)];
      if (u <= v) part.push([ax + (bx - ax) * u, ay + (by - ay) * u], [ax + (bx - ax) * v, ay + (by - ay) * v]);
      s += l;
    }
    for (const [x, y] of to >= from ? part : part.reverse()) add(x, y);
  }
  return out;
}
