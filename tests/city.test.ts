import CITIES from '../src/city/cities.json';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { City, guide, signal, through, type CityInfo, type CityRoads, type CityTileData, type Near } from '../src/city/CityData';
import { loadCityForTest } from './cityData';
import { railHeights } from '../src/city/rails';
import { layoutHome, tm2 } from '../src/city/home';
import { CityLevel } from '../src/city/CityLevel';
import { Level } from '../src/levels/Level';
import { planRoute } from '../src/levels/cities';
import { baseMeshes, CROWNS, detailMeshes, hitsRoad, owned, parkable, parkingSlots, railRuns, type Mesh } from '../src/city/tile';

const dir = 'public/levels/hsinchu/';
let city: City;
let from: Near;
beforeAll(() => {
  const json = <T>(f: string) => JSON.parse(fs.readFileSync(dir + f, 'utf8')) as T;
  const bin = fs.readFileSync(`${dir}heights.bin`);
  city = new City(json<CityInfo>('city.json'), json<CityRoads>('roads.json'), new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2));
  from = city.nearest(...city.info.home, null, 200)!;
}, 30000);

describe('新竹城市資料', () => {
  it('經緯度換算成 TM2 再減掉原點，誤差在幾公尺內', () => {
    // 用虛構的竹東起點核對
    const [x, y] = tm2(...(CITIES.hsinchu.start as [number, number]));
    const [hx, hz] = city.info.home;
    const { origin } = city.info;
    expect(Math.hypot(x - origin.x - hx, origin.y - y - hz)).toBeLessThan(30);
  });

  it('從竹東開得到國道，路線連續而且遵守單行道', () => {
    const route = city.route(from, (e) => !!e.gate)!;
    expect(route).not.toBeNull();
    for (const [i, r] of route.entries()) {
      if (r.edge.oneway) expect(r.forward).toBe(true);
      if (i) expect(r.forward ? r.edge.a : r.edge.b).toBe(route[i - 1].forward ? route[i - 1].edge.b : route[i - 1].edge.a);
    }
    const g = guide(city, route, from);
    expect(g.gate).not.toBeNull();
    const km = route.reduce((s, r) => s + r.edge.length, 0) / 1000;
    expect(km).toBeGreaterThan(1);
    expect(km).toBeLessThan(20);
    expect(g.turns.length).toBeGreaterThan(2);
    // 里程標示遞增
    for (let i = 1; i < g.turns.length; i++) expect(g.turns[i].s).toBeGreaterThanOrEqual(g.turns[i - 1].s);
  });

  it('平面道路上的地面和路面一樣高（不會穿出來）', () => {
    let worst = 0;
    for (let k = 0; k < city.edges.length; k += 37) {
      const e = city.edges[k];
      if (e.bridge) continue;
      const p = city.at(e, e.length / 2);
      worst = Math.max(worst, city.ground(p.x, p.z).y - p.y);
    }
    expect(worst).toBeLessThan(0.3);
  });

  it('家的車庫面向巷子、前面是平的', () => {
    const h = layoutHome(city, city.info.home[0], city.info.home[1]);
    // 車頭朝巷子
    const [fx, fz] = [Math.sin(h.yaw), Math.cos(h.yaw)];
    expect((h.road.x - h.x) * fx + (h.road.z - h.z) * fz).toBeGreaterThan(5);
    for (let d = 0; d < 10; d++) expect(Math.abs(city.ground(h.x + fx * d, h.z + fz * d).y - h.y)).toBeLessThan(0.3);
  });

  it('其他起點：車庫在校門附近、開得到國道', () => {
    for (const at of Object.values(CITIES.hsinchu.starts) as [number, number][]) {
      const c = loadCityForTest();
      const h = layoutHome(c, ...at);
      expect(Math.hypot(h.x - at[0], h.z - at[1])).toBeLessThan(30);
      expect(planRoute(c, h, null).gate).not.toBeNull();
    }
  });

  it('同一路口垂直的兩個方向不會同時綠燈', () => {
    for (let t = 0; t < 60; t++) expect(signal(100, 200, 1, 1, t) === 'green' && signal(100, 200, 1, -1, t) === 'green').toBe(false);
  });
});

describe('導航到指定的地點', () => {
  const home = () => layoutHome(city, city.info.home[0], city.info.home[1]);
  it('路線停在目的地前面，最後一段不會開過頭', () => {
    // 新竹各地
    for (const p of city.info.places) {
      const plan = planRoute(city, home(), null, p.at);
      const end = plan.points.at(-1)!;
      // 停在離目的地很近的路上
      const near = city.nearest(p.at[0], p.at[1], null, 600, (e) => e.cls >= 2 && e.cls !== 7 && !e.bridge)!;
      expect(Math.hypot(end[0] - p.at[0], end[2] - p.at[1]), p.name).toBeLessThan(near.distance + 120);
      expect(plan.gate).toBeNull();
      for (const t of plan.turns) expect(t.kind).toBeTruthy();
    }
  }, 30000);

  it('同一條路上往前與往回，單行道要繞回來', () => {
    let loops = 0;
    for (let k = 0; k < city.edges.length && loops < 6; k += 211) {
      const e = city.edges[k];
      if (e.length < 60 || e.bridge || e.cls < 2 || e.cls === 7 || e.gate) continue;
      const [a, b] = [city.at(e, 15), city.at(e, e.length - 15)];
      const go = planRoute(city, home(), a, [b.x, b.z]);
      const len = (pts: [number, number, number][]) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[2] - pts[i - 1][2]) : 0), 0);
      if (Math.hypot(go.points.at(-1)![0] - b.x, go.points.at(-1)![2] - b.z) > 12) continue; // 附近有平行的路
      expect(len(go.points)).toBeLessThan(e.length + 40);
      if (!e.oneway) continue;
      loops++;
      let back;
      try {
        back = planRoute(city, home(), b, [a.x, a.z]);
      } catch {
        continue; // 走不回來的死巷
      }
      const end = back.points.at(-1)!;
      expect(Math.hypot(end[0] - a.x, end[2] - a.z)).toBeLessThan(25);
    }
    expect(loops).toBeGreaterThan(2);
  }, 30000);

  it('國道的目的地：從正確方向、在它之前的交流道上去', () => {
    const plan = planRoute(city, home(), null, { route: 'n1s', s: 200000 });
    expect(plan.gate).toMatchObject({ route: 'n1s' });
    expect(plan.gate!.s).toBeLessThan(200000);
    expect(() => planRoute(city, home(), null, { route: 'n1s', s: 1000 })).toThrow();
  });
});

describe('城市網格', () => {
  const tileOf = (x: number, z: number) => {
    const { bounds, tile } = city.info;
    const [i, j] = [Math.floor((x - bounds[0]) / tile), Math.floor((z - bounds[1]) / tile)];
    return { i, j, data: JSON.parse(fs.readFileSync(`${dir}t/${i}_${j}.json`, 'utf8')) as CityTileData };
  };
  it('沒有零法線：shader 會算出 NaN，整個畫面變黑', () => {
    for (const at of [city.info.home, ...city.info.places.slice(0, 4).map((p) => p.at)]) {
      const { i, j, data } = tileOf(at[0], at[1]);
      const own = owned(city, i, j);
      for (const part of [baseMeshes(city, own, { i, j, data }), detailMeshes(city, own, { i, j, data })])
        for (const [name, m] of Object.entries(part)) {
          const n = (m as Mesh | undefined)?.normal;
          if (!n) continue;
          let zero = 0;
          for (let k = 0; k < n.length; k += 3) if (!n[k] && !n[k + 1] && !n[k + 2]) zero++;
          expect(zero, `${name} ${i}_${j}`).toBe(0);
        }
    }
  }, 30000);

  /** 面的方向（由頂點順序算）要和法線一致；回傳朝上的比例 */
  const check = (m: Mesh) => {
    let bad = 0;
    for (let k = 0; k < m.index.length; k += 3) {
      const [a, b, c] = [0, 1, 2].map((q) => Array.from(m.position.subarray(m.index[k + q] * 3, m.index[k + q] * 3 + 3)));
      const [u, v] = [b.map((x, i) => x - a[i]), c.map((x, i) => x - a[i])];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(...n);
      if (l < 0.01) continue;
      const w = m.normal.subarray(m.index[k] * 3, m.index[k] * 3 + 3);
      if (n[0] * w[0] + n[1] * w[1] + n[2] * w[2] < 0) bad++;
    }
    return bad;
  };

  it('市區一格：法線朝外、標線朝上、建築不佔到路面', () => {
    // 新竹市區、竹東
    for (const name of ['新竹市區', '竹東市區', '竹北高鐵特區']) {
      const at = city.info.places.find((p) => p.name === name)!.at;
      const t = tileOf(...at);
      const edges = owned(city, t.i, t.j);
      const base = baseMeshes(city, edges, t);
      const detail = detailMeshes(city, edges, t);
      for (const [k, m] of Object.entries({ ground: base.ground, road: base.road, walk: base.walk, marks: base.marks, walls: base.walls, detail: detail.detail, signs: detail.signs })) expect(check(m!), k).toBe(0);
      for (let k = 1; k < base.marks!.normal.length; k += 3) expect(base.marks!.normal[k]).toBeGreaterThan(110);
      let inside = 0;
      const w = base.walls!;
      for (let k = 0; k < w.position.length; k += 12) {
        const [x, y, z] = w.position.subarray(k, k + 3);
        const n = city.nearest(x, z, y - 8, 12, (e) => !e.bridge);
        if (n && n.distance < n.edge.half - 0.3) inside++;
      }
      expect(inside / (w.position.length / 12)).toBeLessThan(0.01);
      expect(detail.spots.pole!.length).toBeGreaterThan(20);
    }
  });

  it('地形和內政部 DTM 相同，樓高來自實測', () => {
    const raw = gunzipSync(fs.readFileSync('data/hsinchu-dtm.bin.gz'));
    const cut = raw.indexOf(10);
    const head = JSON.parse(raw.toString('utf8', 0, cut)) as { unit: number; none: number; grids: { x: number; y: number; cell: number; nx: number; nz: number }[] };
    const g = head.grids[0];
    const flat: number[] = [];
    const hill: number[] = [];
    for (let j = 60; j < g.nz - 60; j += 13)
      for (let i = 60; i < g.nx - 60; i += 13) {
        const at = (a: number, b: number) => raw.readInt16LE(cut + 1 + ((j + b) * g.nx + i + a) * 2);
        const v = at(0, 0);
        if ([v, at(-1, 0), at(1, 0), at(0, -1), at(0, 1)].includes(head.none)) continue;
        const slope = (Math.hypot(at(1, 0) - at(-1, 0), at(0, 1) - at(0, -1)) * head.unit) / (2 * g.cell);
        (slope < 0.05 ? flat : slope > 0.2 ? hill : []).push(Math.abs(city.terrain(g.x + i * g.cell - city.info.origin.x, city.info.origin.y - g.y + j * g.cell) + city.info.base - v * head.unit));
      }
    // 平地幾乎一樣；山區的稜線與谷底經過輕微平滑（SRTM 時是 1.8 m 與 7 m）
    const middle = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
    expect(middle(flat)).toBeLessThan(0.3);
    expect(middle(hill)).toBeLessThan(2.5);
    // 天際線：竹北高鐵特區有 20 層以上的大樓，寶山山區沒有
    const sky = fs.readFileSync(`${dir}skyline.bin`);
    const towers = (x: number, z: number) => {
      let n = 0;
      for (let k = 0; k < sky.length; k += 16) if (sky.readInt16LE(k + 10) >= 20 && Math.hypot(sky.readInt16LE(k) / 2 - x, sky.readInt16LE(k + 2) / 2 - z) < 1500) n++;
      return n;
    };
    expect(towers(1044, -3012)).toBeGreaterThan(20);
    expect(towers(-3101, 5500)).toBeLessThan(5);
  });
});

describe('重新規劃路線', () => {
  it('路線比出發時長，沿路的結冰與回聲仍是有效的數字', () => {
    const at = (level: object, i: number) => [Level.prototype.iceAt.call(level, i), Level.prototype.echoAt.call(level, i)];
    expect(at({ ice: new Float32Array(3), echo: new Float32Array(3) }, 5000)).toEqual([0, 0]);
    expect([CityLevel.prototype.iceAt(), CityLevel.prototype.echoAt()]).toEqual([0, 0]);
  });
});

describe('橋頭的護欄與路寬', () => {
  /** 只有兩段相接、直直過去的橋頭 */
  const joints = () => city.links.flatMap((ids, n) => {
    const pair = ids.length === 2 && ids.some((id) => city.edges[id].bridge) ? through(city, n) : null;
    return pair && !pair.some((e) => e.tunnel) ? [{ n, pair }] : [];
  });

  it('橋和引道在接點一樣寬，沿路慢慢變化', () => {
    const list = joints();
    expect(list.length).toBeGreaterThan(300);
    const uneven = list.filter(({ n, pair }) => {
      const [a, b] = pair.map((e) => e.w[e.a === n ? 0 : e.w.length - 1]);
      return Math.abs(a - b) > 0.05;
    });
    expect(uneven.length / list.length).toBeLessThan(0.005);
    for (const e of city.edges) for (let i = 1; i < e.w.length; i++) expect(Math.abs(e.w[i] - e.w[i - 1])).toBeLessThan((e.s[i] - e.s[i - 1]) / 14 + 0.1);
  });

  it('護欄在接點連得起來，引道上繼續延伸', () => {
    let [whole, broken] = [0, 0];
    for (const { n, pair } of joints()) for (const e of pair) for (const k of [-1, 1]) {
      const runs = railRuns(city, e, k);
      if (e.a === n ? runs[0]?.[0] === 0 : runs.at(-1)?.[1] === e.length) whole++;
      else broken++;
    }
    // 斷開的只剩橋頭旁邊就有岔路、或和對向車道併成同一座橋的地方
    expect(broken / (whole + broken)).toBeLessThan(0.1);
  }, 30000);

  it('高架鐵路不從路面或橋面中間穿過去', () => {
    const line = (JSON.parse(fs.readFileSync(`${dir}rails.json`, 'utf8')) as number[][]).filter((l) => l.length > 20);
    let checked = 0;
    for (const l of line) {
      const pts: [number, number, number][] = [];
      for (let k = 0; k + 3 < l.length; k += 2) {
        const n = Math.max(1, Math.round(Math.hypot(l[k + 2] - l[k], l[k + 3] - l[k + 1]) / 25));
        for (let q = 0; q < n; q++) pts.push([l[k] + ((l[k + 2] - l[k]) * q) / n, 0, l[k + 1] + ((l[k + 3] - l[k + 1]) * q) / n]);
      }
      const [x0, z0, x1, z1] = city.info.bounds;
      const own = pts.filter(([x, , z]) => x > x0 && x < x1 && z > z0 && z < z1);
      if (own.length < 3) continue;
      railHeights(city, own);
      for (const [x, y, z] of own) {
        const q = city.nearest(x, z, null, 14, (e) => e.bridge);
        if (!q || q.distance > q.half) continue;
        checked++;
        expect(y > q.y + 4.5 || y < q.y - 4.5).toBe(true);
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('幾乎所有雙向的路都超過 4.4 m 寬，幹道更寬', () => {
    const least = city.edges.filter((e) => !e.oneway).map((e) => Math.min(...e.w));
    // 夾在上下層道路之間、真的放不下的只有零星幾段
    expect(Math.min(...least)).toBeGreaterThan(1.85);
    expect(least.filter((v) => v < 2.2).length / least.length).toBeLessThan(0.002);
    const typical = (c: number) => city.edges.filter((e) => e.cls === c && !e.oneway).reduce((a, e, _, l) => a + e.half / l.length, 0);
    expect(typical(5)).toBeGreaterThan(4);
    expect(typical(4)).toBeGreaterThan(5.5);
  });
});

describe('路邊的樹與停車格', () => {
  it('橋、隧道與橋頭沒有停車格，平面的寬路有', () => {
    const wide = city.edges.filter((e) => e.cls >= 3 && e.cls <= 4 && !e.oneway && e.half > 5.2);
    expect(wide.some((e) => e.bridge)).toBe(true);
    for (const e of wide.filter((q) => q.bridge || q.tunnel)) expect([parkable(e), parkingSlots(city, e).length]).toEqual([false, 0]);
    const slots = wide.flatMap((e) => parkingSlots(city, e).map((s) => ({ e, s })));
    expect(slots.length).toBeGreaterThan(200);
    for (const { e, s } of slots) for (const [node, d] of [[e.a, s], [e.b, e.length - s]] as const) if (city.links[node].some((id) => city.edges[id].bridge)) expect(d).toBeGreaterThan(40);
  });

  it('樹不長在路上，也不從橋面穿出來；高架橋下的矮樹可以', () => {
    const road = city.edges.find((e) => !e.bridge && !e.tunnel && e.length > 60)!;
    const p = city.at(road, 30);
    expect(hitsRoad(city, p.x, p.y, p.z, CROWNS.tree, 1)).toBe(true);
    const deck = city.edges.filter((e) => e.bridge && e.length > 60).map((e) => city.at(e, e.length / 2)).find((q) => q.y - city.ground(q.x, q.z).y > 9 && !(city.ground(q.x, q.z).road < 8))!;
    expect(hitsRoad(city, deck.x, deck.y - 8, deck.z, CROWNS.tree, 1)).toBe(false);
    expect(hitsRoad(city, deck.x, deck.y - 4, deck.z, CROWNS.tree, 1)).toBe(true);
  });

  it('大路的坡度轉折是圓的：照常見車速開，路面往下彎不會讓車子離地', () => {
    const fast = [130, 120, 100, 90, 75, 55];
    let bad = 0;
    for (const e of city.edges) {
      if (e.cls >= fast.length || e.length < 24) continue;
      const v = fast[e.cls] / 3.6;
      // 每 6 m 一點的二次差分：往下彎的加速度
      for (let s = 6; s < e.length - 6; s += 3) {
        const drop = (2 * city.at(e, s).y - city.at(e, s - 6).y - city.at(e, s + 6).y) / 36;
        if (drop * v * v > 9.81) bad++;
      }
    }
    expect(bad).toBeLessThan(5);
  });
});
