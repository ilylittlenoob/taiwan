import { through, type City, type Edge } from './CityData';

/** 沿著一條路一直直走會經過的路線（給掃描用）：由某個路段出發，兩頭各延伸 reach 公尺，或走到 stop 為止 */
export type Line = { name: string; edges: Set<Edge>; points: [number, number, number][] };

type Step = { e: Edge; forward: boolean };
const next = (city: City, { e, forward }: Step): Step | null => {
  const n = forward ? e.b : e.a;
  const pair = city.links[n].length > 1 ? through(city, n) : null;
  // 直直接下去的優先；沒有的話走最順的一條（匝道匯入、路口）
  let o = pair?.includes(e) ? pair[pair[0] === e ? 1 : 0] : null;
  if (!o) {
    const end = (q: Edge, out: boolean) => {
      const p = city.at(q, q.a === n ? Math.min(3, q.length / 2) : Math.max(q.length - 3, q.length / 2));
      const k = (q.a === n) === out ? 1 : -1;
      return [p.dx * k, p.dz * k];
    };
    const [ix, iz] = end(e, false);
    let best = 0.5;
    for (const id of new Set(city.links[n])) {
      const q = city.edges[id];
      if (q === e || q.a === q.b || (q.oneway && q.a !== n)) continue;
      const [x, z] = end(q, true);
      if (ix * x + iz * z > best) [best, o] = [ix * x + iz * z, q];
    }
  }
  if (!o || (o.oneway && o.a !== n)) return null;
  return { e: o, forward: o.a === n };
};
const back = (city: City, { e, forward }: Step): Step | null => {
  const n = forward ? e.a : e.b;
  const pair = city.links[n].length > 1 ? through(city, n) : null;
  const o = pair?.includes(e) ? pair[pair[0] === e ? 1 : 0] : null;
  if (!o || (o.oneway && o.b !== n)) return null;
  return { e: o, forward: o.b === n };
};

function points(city: City, steps: Step[]): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (const { e, forward } of steps) {
    const n = Math.max(1, Math.ceil(e.length / 6));
    for (let i = 0; i <= n; i++) {
      const p = city.at(e, ((forward ? i : n - i) / n) * e.length);
      const o = out.at(-1);
      if (!o || Math.hypot(p.x - o[0], p.z - o[2]) > 4) out.push([p.x, p.y, p.z]);
    }
  }
  return out;
}

/** 從 start 往前後延伸；keep 是還要不要繼續走 */
function follow(city: City, start: Step, keep: (e: Edge, forward: boolean) => boolean, reach: number): Step[] {
  const steps = [start];
  const seen = new Set([start.e]);
  for (const dir of [next, back]) {
    let left = reach;
    let s: Step | null = start;
    while (left > 0 && (s = dir(city, s)) && !seen.has(s.e)) {
      seen.add(s.e);
      if (dir === next) steps.push(s);
      else steps.unshift(s);
      if (!keep(s.e, s.forward)) left -= s.e.length;
    }
  }
  return steps;
}

/** 每一座橋、高架、匝道：兩個方向（單行道一個）各一條，前後多開 150 m */
export function bridgeLines(city: City): Line[] {
  const out: Line[] = [];
  const done = new Set<string>();
  city.edges.forEach((e) => {
    if ((!e.bridge && e.cls !== 7) || e.cls === 0 || e.length < 8) return;
    for (const forward of e.oneway ? [true] : [true, false]) {
      if (done.has(`${e.id}${forward}`)) continue;
      const steps = follow(city, { e, forward }, (o, f) => (o.bridge || o.cls === 7) && o.cls > 0 && !done.has(`${o.id}${f}`), 150);
      for (const s of steps) done.add(`${s.e.id}${s.forward}`);
      const p = points(city, steps);
      if (p.length > 8) out.push({ name: `${e.name || '橋'}（${p[0][0].toFixed(0)}, ${p[0][2].toFixed(0)}）`, edges: new Set(steps.map((s) => s.e)), points: p });
    }
  });
  return out;
}

/** 快速道路的主線：依名稱與方向，各走到盡頭 */
export function expressways(city: City): Line[] {
  const out: Line[] = [];
  const done = new Set<Edge>();
  for (const e of city.edges) {
    if (e.cls !== 1 || !e.oneway || done.has(e)) continue;
    const steps = follow(city, { e, forward: true }, (o) => o.cls === 1, 60);
    for (const s of steps) done.add(s.e);
    const p = points(city, steps);
    if (p.length > 80) out.push({ name: `${e.name}（${p[0][0].toFixed(0)}, ${p[0][2].toFixed(0)}）`, edges: new Set(steps.map((s) => s.e)), points: p });
  }
  return out;
}
