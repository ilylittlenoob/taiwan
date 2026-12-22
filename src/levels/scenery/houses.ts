import { rng } from '../../core/math';
import { FLOOR, frame, K, MeshBuilder, raise, rgb, SHEETS, WALLS, type Mesh, type Shape } from '../../city/tile';
import type { Corridor } from '../Corridor';
import type { Span } from '../RoadPath';
import type { Outline, Scenery } from './data';

/** 路旁 200 m 內的完整建築：外牆、屋頂，以及台灣屋頂常見的鐵皮加蓋、水塔、樓梯間。純計算，地形 worker 也用。 */

/** 每棟建築離哪個取樣點最近（同一段路負責建）；太靠近路面、匝道或停車場的不蓋 */
function owners(scenery: Scenery, corridor: Corridor): Int32Array {
  const { road } = corridor;
  const BIN = 250;
  const bins = new Map<string, number[]>();
  for (let i = 0; i < road.samples.length; i += 5) {
    const p = road.samples[i];
    const key = `${Math.floor(p.x / BIN)},${Math.floor(p.z / BIN)}`;
    (bins.get(key) ?? bins.set(key, []).get(key)!).push(i);
  }
  return Int32Array.from(scenery.outlines, ({ ring }) => {
    const [x, z] = middle(ring);
    let owner = -1;
    let best = 330 ** 2;
    const [ci, cj] = [Math.floor(x / BIN), Math.floor(z / BIN)];
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++)
        for (const i of bins.get(`${ci + di},${cj + dj}`) ?? []) {
          const p = road.samples[i];
          const d = (p.x - x) ** 2 + (p.z - z) ** 2;
          if (d < best) [best, owner] = [d, i];
        }
    return owner;
  });
}
const memo = new WeakMap<Scenery, Int32Array>();
const middle = (ring: [number, number][]): [number, number] => {
  const s = ring.reduce((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]);
  return [s[0] / ring.length, s[1] / ring.length];
};

/** 建築離路緣至少這麼遠 */
export const MARGIN = 7;

/** 一段路旁的建築外形 */
export function shapesAlong(scenery: Scenery, corridor: Corridor, span: Span): Shape[] {
  let own = memo.get(scenery);
  if (!own) memo.set(scenery, (own = owners(scenery, corridor)));
  const out: Shape[] = [];
  own.forEach((owner, k) => {
    if (owner < span.from || owner >= span.to) return;
    const s = shape(scenery.outlines[k], corridor);
    if (s) out.push(s);
  });
  return out;
}

function shape(b: Outline, corridor: Corridor): Shape | null {
  const { field, road } = corridor;
  let [lo, hi] = [Infinity, -Infinity];
  const { ring, kind, levels } = b;
  for (let k = 0; k < ring.length; k++) {
    const [a, c] = [ring[k], ring[(k + 1) % ring.length]];
    const n = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 8));
    for (let q = 0; q < n; q++) {
      const [x, z] = [a[0] + ((c[0] - a[0]) * q) / n, a[1] + ((c[1] - a[1]) * q) / n];
      const g = field.sample(x, z);
      if (g.distance < road.w.edge + MARGIN || g.flat > 0.01) return null;
      const y = g.distance < 80 ? corridor.height(x, z) : g.height;
      [lo, hi] = [Math.min(lo, y), Math.max(hi, y)];
    }
  }
  const [cx, cz] = middle(ring);
  const r = rng(Math.round(cx * 13 + cz * 7));
  const pal = WALLS[kind];
  const tone = 0.92 + r() * 0.14;
  const color = rgb(pal[Math.floor(r() * pal.length)]).map((v) => Math.min(255, v * tone)) as Shape['color'];
  return { kind, levels, ring, base: lo - 1.5, top: Math.min(hi, lo + 3) + levels * FLOOR[kind], color, r };
}

export function houseMesh(scenery: Scenery, corridor: Corridor, span: Span): Mesh | undefined {
  const m = new MeshBuilder('facade');
  for (const s of shapesAlong(scenery, corridor, span)) {
    raise(s, m);
    rooftop(s, m);
  }
  return m.build();
}

const GREY: [number, number, number] = [150, 147, 140];
/** 頂樓：樓梯間、水塔、鐵皮加蓋 */
function rooftop(s: Shape, m: MeshBuilder): void {
  if (s.kind === K.Tin || s.kind === K.Shed || s.kind === K.Temple) return;
  const f = frame(s.ring);
  if (f.hl < 3 || f.hw < 2.5) return;
  const { r } = s;
  const inside = (u: number, v: number): [number, number] => [f.x + f.dx * u * f.hl - f.dz * v * f.hw, f.z + f.dz * u * f.hl + f.dx * v * f.hw];
  const tall = s.kind === K.Tower || s.kind === K.Office;
  // 樓梯間或電梯機房
  const [sx, sz] = inside((r() - 0.5) * 0.7, (r() - 0.5) * 0.3);
  const w = Math.min(f.hw * 0.6, tall ? 3.4 : 1.8);
  m.box(sx, sz, f.dx, f.dz, Math.min(f.hl * 0.4, w * 1.5), w, s.top - 0.1, s.top + (tall ? 5.5 : 2.8), s.color);
  if (!tall && s.levels > 1 && r() < 0.4) {
    // 鐵皮加蓋：半個屋頂
    const [x, z] = inside(r() < 0.5 ? 0.45 : -0.45, 0);
    m.box(x, z, f.dx, f.dz, f.hl * 0.48, f.hw * 0.86, s.top - 0.1, s.top + 2.7, r() < 0.5 ? [170, 176, 178] : rgb(SHEETS[Math.floor(r() * SHEETS.length)]));
  } else
    for (let k = Math.min(6, Math.ceil(f.hl / 9)); k--; ) {
      if (r() < 0.3) continue;
      const [x, z] = inside((r() - 0.5) * 1.5, r() < 0.5 ? 0.6 : -0.6);
      m.box(x, z, f.dx, f.dz, 0.75, 0.75, s.top, s.top + 1.1, GREY);
      m.box(x, z, f.dx, f.dz, 0.7, 0.7, s.top + 1.1, s.top + 2.9, r() < 0.6 ? [205, 210, 212] : [48, 92, 150]);
    }
}
