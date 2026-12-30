import type { Mesh } from './tile';

/** 頂點色是 sRGB，轉成線性（16 位元，暗部才不會斷階） */
const TABLE = Uint16Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return Math.round((c < 0.04045 ? c * 0.0773993808 : (c * 0.9478672986 + 0.0521327014) ** 2.4) * 65535);
});

/** 頂點很多，換算顏色與外接球要好幾毫秒，在背景程式先做 */
export function prepareMesh(m: Mesh): Mesh {
  m.linear = Uint16Array.from(m.color, (v) => TABLE[v]);
  const p = m.position;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) {
    const k = i % 3;
    if (p[i] < lo[k]) lo[k] = p[i];
    if (p[i] > hi[k]) hi[k] = p[i];
  }
  const c = lo.map((v, k) => (v + hi[k]) / 2);
  let far = 0;
  for (let i = 0; i < p.length; i += 3) far = Math.max(far, (p[i] - c[0]) ** 2 + (p[i + 1] - c[1]) ** 2 + (p[i + 2] - c[2]) ** 2);
  m.ball = Float32Array.of(c[0], c[1], c[2], Math.sqrt(far) * 1.0001);
  return m;
}
