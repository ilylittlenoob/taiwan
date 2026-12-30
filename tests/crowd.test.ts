import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Crowd, crowdGeometry, crowdPack, someone } from '../src/crowd/Crowd';
import { bakeClips, CLIPS, SEAT, START, type Clip } from '../src/crowd/clips';
import { rng } from '../src/core/math';

const { bones, people } = crowdPack();
const row = bones.length * 12;
/** 某個動作的某一格，把網格的點變形到世界 */
function posed(kind: number, lod: number, clips: Float32Array, line: number): Float32Array {
  const g = crowdGeometry(kind, lod);
  const p = g.attributes.position;
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++)
    for (let k = 0; k < 4; k++) {
      const w = g.attributes.aWeight.getComponent(i, k);
      if (!w) continue;
      const m = line * row + g.attributes.aBone.getComponent(i, k) * 12;
      for (let r = 0; r < 3; r++) out[i * 3 + r] += w * (clips[m + r * 4] * p.getX(i) + clips[m + r * 4 + 1] * p.getY(i) + clips[m + r * 4 + 2] * p.getZ(i) + clips[m + r * 4 + 3]);
    }
  return out;
}
const edge = (a: Float32Array, i: number, j: number) => Math.hypot(a[i * 3] - a[j * 3], a[i * 3 + 1] - a[j * 3 + 1], a[i * 3 + 2] - a[j * 3 + 2]);

describe('路人與騎士', () => {
  people.forEach((who, kind) => {
    const clips = bakeClips(bones, who.joints);
    const line = (c: Clip, i = 0) => START[c] + i;

    it(`${who.id}：每個動作都沒有拉長的面，法線有效`, () => {
      for (const lod of [0, 1, 2]) {
        const g = crowdGeometry(kind, lod);
        const n = g.attributes.normal;
        for (let i = 0; i < n.count; i++) expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeGreaterThan(0.5);
        const rest = g.attributes.position.array as Float32Array;
        const ix = g.index!.array;
        for (const c of ['walk', 'umbrella', 'phone', 'ride', 'pillion', 'fall'] as const) {
          const p = posed(kind, lod, clips, line(c));
          const bad: string[] = [];
          for (let t = 0; t < ix.length; t += 3)
            for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
              const [u, v] = [edge(rest, ix[t + a], ix[t + b]), edge(p, ix[t + a], ix[t + b])];
              if (v > u + 0.16 && v > u * 2) bad.push(`${c} ${u.toFixed(2)}→${v.toFixed(2)} (${[...rest.slice(ix[t + a] * 3, ix[t + a] * 3 + 3)].map((x) => x.toFixed(2))})(${[...rest.slice(ix[t + b] * 3, ix[t + b] * 3 + 3)].map((x) => x.toFixed(2))}) ${g.attributes.aPart.getX(ix[t + a])}`);
            }
          expect(bad.slice(0, 6), `第 ${lod} 級`).toEqual([]);
        }
      }
    });

    it(`${who.id}：走路時腳踩在地上，不陷進去、不滑步`, () => {
      const at = (i: number, b: string) => {
        const k = line('walk', i) * row + bones.indexOf(b) * 12;
        const j = who.joints[bones.indexOf(b)];
        return [0, 1, 2].map((r) => clips[k + r * 4] * j[0] + clips[k + r * 4 + 1] * j[1] + clips[k + r * 4 + 2] * j[2] + clips[k + r * 4 + 3]);
      };
      const crowd = new Crowd(1, { lod: [10, 30], cheap: false });
      for (let i = 0; i < CLIPS.walk; i++) {
        const low = Math.min(...['L', 'R'].map((s) => at(i, `toe1-1.${s}`)[1] - who.joints[bones.indexOf(`toe1-1.${s}`)][1]));
        expect(Math.abs(low)).toBeLessThan(0.05);
      }
      // 踩地的那隻腳往後退的速度＝身體前進的速度
      const [a, b] = [at(3, 'foot.L')[2], at(7, 'foot.L')[2]];
      expect((a - b) / (4 / CLIPS.walk)).toBeCloseTo(crowd.stride[kind], 0);
      crowd.dispose();
    });

    it(`${who.id}：騎車時手在握把上、坐在坐墊上、腳在踏板上`, () => {
      const at = (b: string) => {
        const k = line('ride') * row + bones.indexOf(b) * 12;
        const j = who.joints[bones.indexOf(b)];
        return new THREE.Vector3(...([0, 1, 2].map((r) => clips[k + r * 4] * j[0] + clips[k + r * 4 + 1] * j[1] + clips[k + r * 4 + 2] * j[2] + clips[k + r * 4 + 3]) as [number, number, number]));
      };
      for (const [s, k] of [['L', 1], ['R', -1]] as const) {
        expect(at(`wrist.${s}`).distanceTo(new THREE.Vector3(SEAT.grip.x * k, SEAT.grip.y, SEAT.grip.z))).toBeLessThan(0.13);
        expect(at(`foot.${s}`).y - who.joints[bones.indexOf(`foot.${s}`)][1]).toBeCloseTo(SEAT.sole.y, 1);
      }
    });
  });

  it('同樣的種子每次長得一樣', () => {
    expect(someone(rng(3), true)).toEqual(someone(rng(3), true));
  });
});
