import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { snowAt } from '../src/env/presets';
import { kmAt, passFog, routeAt } from '../src/levels/types';
import { Level } from '../src/levels/Level';
import { decodeGrid, encodeGrid, heightIn, joinPack, PACK, packOf, readGrid, sliceOf, slotOf } from '../src/world/chunks';
import { inflate, readNetwork, route, snap, strong, trace, type Network } from '../src/world/network';
import { legCountOf, loadTripLeg, TRIP_MODES } from '../src/world/trip';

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

  it('積雪只在高山：平地沒有，中間連續變化；埡口的霧往兩邊散開', async () => {
    const { env } = TRIP_MODES.find((m) => m.id === 'winter')!;
    expect([snowAt(env, 7 - 1158), snowAt(env, 1600 - 1158), snowAt(env, 3275 - 1158)]).toEqual([0, 0, 1]);
    for (let h = 0; h < 3300; h += 10) expect(Math.abs(snowAt(env, h + 10 - 1158) - snowAt(env, h - 1158))).toBeLessThan(0.02);
    const def = await loadTripLeg('lanyang', 5);
    const f = def.fogs![0];
    expect(passFog(def, f.s)).toBe(1);
    expect(passFog(def, f.s + 800)).toBeGreaterThan(0.2);
    expect(passFog(def, f.s + 1500)).toBe(0);
    expect(passFog(await loadTripLeg('lanyang', 9), 3000)).toBe(0);
  });
});

describe('選擇出發地點：武嶺 → 宜蘭', () => {
  it('沿線都選得到，而且放在對的那一段', async () => {
    const { Atlas } = await import('../src/nav/atlas');
    const { tripLeg, loadTripLeg } = await import('../src/world/trip');
    const atlas = new Atlas(() => null);
    await atlas.ready();
    for (const name of ['大禹嶺', '梨山', '思源埡口', '棲蘭', '宜蘭市']) {
      const at = atlas.tripAt(atlas.trip!.places.find((p) => p.name === name)!.s);
      const { target, landing } = await atlas.preview(at, undefined, false);
      expect(target.kind === 'mountain' && target.leg, name).toBeTypeOf('number');
      expect(landing.distance, name).toBeLessThan(10);
      const leg = (target as { leg: number }).leg;
      const def = await loadTripLeg('lanyang', leg);
      expect(def.id).toBe(tripLeg(leg));
      const near = Math.min(...def.points.map(([x, , z]) => Math.hypot(def.origin![0] + x - at[0], def.origin![1] - z - at[1])));
      expect(near, name).toBeLessThan(10);
    }
    // 台14甲還是用原本的那一張
    expect(atlas.locate([274109, 2668102])).not.toHaveProperty('leg');
  }, 60000);
});
