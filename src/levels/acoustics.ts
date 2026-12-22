import { clamp } from '../core/math';
import type { RoadPath } from './RoadPath';

type Heights = { sample(x: number, z: number): { height: number } } | null;

/** 量測山壁仰角的距離（公尺） */
const PROBES = [14, 26, 45, 75];

/**
 * 沿路每個取樣點被山壁包圍的程度：0 開闊、1 兩側都是高牆的峽谷。
 * 只有一側是山坡時聲音會散掉，所以取較低的一側為主。
 */
export function enclosure(road: RoadPath, terrain: Heights): Float32Array {
  const out = new Float32Array(road.samples.length);
  if (!terrain) return out;
  const wall = (i: number, side: number) =>
    Math.max(0, ...PROBES.map((d) => {
      const [x, , z] = road.point(i, side * d);
      return (terrain.sample(x, z).height - road.at(i).y) / d;
    }));
  for (let i = 0; i < out.length; i += 6) {
    const [a, b] = [wall(i, -1), wall(i, 1)];
    const v = clamp((Math.min(a, b) * 0.85 + Math.max(a, b) * 0.15 - 0.22) / 0.9, 0, 1);
    for (let j = i; j < Math.min(i + 6, out.length); j++) out[j] = v;
  }
  return out;
}

/** 溪溝：道路往山裡凹進去再繞出來的地方，水從上邊坡流下。 */
export function streams(road: RoadPath, terrain: Heights): [number, number, number][] {
  const out: [number, number, number][] = [];
  if (!terrain) return out;
  let last = -Infinity;
  const { samples } = road;
  for (let i = 10; i < samples.length - 10; i++) {
    const p = samples[i];
    if (Math.abs(p.k) < 0.014 || p.s - last < 260) continue;
    if (Math.abs(samples[i - 1].k) > Math.abs(p.k) || Math.abs(samples[i + 1].k) > Math.abs(p.k)) continue;
    const height = (side: number) => {
      const [x, , z] = road.point(i, side * 16);
      return terrain.sample(x, z).height - p.y;
    };
    const [left, right] = [height(-1), height(1)];
    const up = right > left ? 1 : -1;
    // 曲率中心在下邊坡那側才是溪溝；在山那側則是山脊
    if (Math.max(left, right) < 2.5 || Math.sign(p.k) === up) continue;
    out.push(road.point(i, up * 8, 1));
    last = p.s;
  }
  return out;
}
