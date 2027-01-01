import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { kmAt, routeAt } from '../src/levels/types';
import { Level } from '../src/levels/Level';
import { decodeGrid, encodeGrid, heightIn, joinPack, PACK, packOf, readGrid, sliceOf, slotOf } from '../src/world/chunks';
import { inflate, readNetwork, route, snap, strong, trace, type Network } from '../src/world/network';
import { legCountOf, loadTripLeg } from '../src/world/trip';

const buffer = (f: string) => {
  const b = fs.readFileSync(f);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer;
};
globalThis.fetch = (async (u: string | URL) => {
  const f = `public/${String(u).replace(/^\.?\//, '')}`;
  return fs.existsSync(f) ? new Response(fs.readFileSync(f), { headers: { 'content-type': f.endsWith('.json') ? 'application/json' : 'application/octet-stream' } }) : new Response(null, { status: 404 });
}) as typeof fetch;

describe('1 km 區塊', () => {
  it('高度壓縮後讀回來誤差在 1/16 m 以內，海面是 NaN', () => {
    const h = Array.from({ length: 51 * 51 }, (_, k) => (k === 7 ? NaN : 1500 + Math.sin(k / 9) * 900 + (k % 51) * 3));
    const g = decodeGrid(encodeGrid(51, h));
    expect(g.h[7]).toBeNaN();
    expect(Math.max(...h.map((v, k) => (k === 7 ? 0 : Math.abs(v - g.h[k]))))).toBeLessThanOrEqual(0.0626);
  });
  it('一包裡只放有的區塊，各自取得出來', () => {
    const pack = joinPack(new Map([[slotOf(278, 2670), new Uint8Array([1, 2, 3])], [slotOf(279, 2675), new Uint8Array([4])]])).buffer as ArrayBuffer;
    expect([...sliceOf(pack, 278, 2670)!]).toEqual([1, 2, 3]);
    expect([...sliceOf(pack, 279, 2675)!]).toEqual([4]);
    expect(sliceOf(pack, 271, 2670)).toBeNull();
  });
  it('武嶺的高度', async () => {
    const [i, j] = [278, 2670];
    const g = (await readGrid(buffer(`public/world/terrain/${packOf(i, j)}.bin`), i, j))!;
    expect(g.n).toBe(51);
    expect(heightIn(g, 65, 235)).toBeGreaterThan(3265);
    expect(heightIn(g, 65, 235)).toBeLessThan(3282);
    expect(PACK).toBe(10);
  });
});

describe('全島單一路網', () => {
  let net: Network;
  let ok: Uint8Array;
  beforeAll(async () => {
    net = readNetwork(await inflate(buffer('public/world/roads/main.bin')));
    ok = strong(net, net.a[snap(net, 302000, 2770000, (e) => net.cls[e] < 4)!.e]);
  });
  const at = (x: number, y: number) => snap(net, x, y, (e) => !!ok[net.a[e]] && !!ok[net.b[e]] && net.cls[e] > 1 && net.cls[e] < 7)!;
  it('台北可以一路開到台東，折線沒有跳躍', () => {
    const t = route(net, at(302150, 2771250), at(265400, 2517000))!;
    expect(t.metres / 1000).toBeGreaterThan(280);
    expect(t.metres / 1000).toBeLessThan(400);
    const p = trace(net, t);
    let [sum, jump] = [0, 0];
    for (let k = 2; k < p.length; k += 2) {
      const d = Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]);
      sum += d;
      jump = Math.max(jump, d);
    }
    expect(Math.abs(sum - t.metres)).toBeLessThan(20);
    expect(jump).toBeLessThan(4000);
  });
  it('單行道不會逆向', () => {
    const t = route(net, at(302150, 2771250), at(217900, 2670000))!;
    for (const l of t.path) if (net.flag[l.e] & 1) expect(l.dir).toBe(1);
  });
});

describe('武嶺 → 宜蘭', () => {
  it('相鄰兩段在換段點的路面位置、高度、方向相同，里程也連續', async () => {
    const count = await legCountOf('lanyang');
    for (const k of [0, 5, count - 2]) {
      const [a, b] = await Promise.all([loadTripLeg('lanyang', k), loadTripLeg('lanyang', k + 1)]);
      const [A, B] = [new Level(a), new Level(b)];
      const p = A.road.at(A.road.nearestS(a.leg!.next!.at));
      const [dx, dz] = [a.origin![0] - b.origin![0], b.origin![1] - a.origin![1]];
      const q = B.road.nearest(p.x + dx, p.z + dz);
      expect(Math.abs(q.offset)).toBeLessThan(0.05);
      expect(Math.abs(q.sample.y - p.y)).toBeLessThan(0.15);
      expect(p.fx * q.sample.fx + p.fz * q.sample.fz).toBeGreaterThan(0.999);
      expect(routeAt(b, q.sample.s)).toBe(routeAt(a, p.s));
      expect(Math.abs(kmAt(a, p.s) - kmAt(b, q.sample.s))).toBeLessThan(0.02);
      // 換過去之後不會馬上又換回來
      expect(q.sample.s).toBeGreaterThan(b.leg!.prev!.at + 150);
    }
  }, 60000);
});
