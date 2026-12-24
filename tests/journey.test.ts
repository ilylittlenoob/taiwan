import { describe, expect, it } from 'vitest';
import { normal } from '../src/city/search';
import { CITY_IDS } from '../src/city/landmarks';
import { layoutHome } from '../src/city/home';
import { entrance, exitFrom, planRoute, type RouteGoal } from '../src/levels/cities';
import { cityOf, knownPlaces, MOUNTAIN, planJourney, type Final, type Spot } from '../src/nav/journey';
import LINKS from '../src/nav/links.json';
import { towards } from '../src/ui/nav';
import { loadCityForTest } from './cityData';

const place = (city: (typeof CITY_IDS)[number]): Final => ({ city, at: [0, 0] });

/** 照著每一步走到底：回傳經過的步驟 */
function follow(from: Spot, to: Final): string[] {
  const out: string[] = [];
  let at = from;
  for (let k = 0; k < 12; k++) {
    const plan = planJourney(at, to);
    if (!plan) return [...out, '沒有路'];
    const { hop } = plan;
    out.push(hop.kind === 'on' ? hop.route : hop.kind === 'off' ? hop.city : hop.kind);
    if (hop.kind === 'local') return out;
    if (hop.kind === 'on' && 'city' in at) {
      const range = (LINKS.cities[at.city].on as Record<string, number[]>)[hop.route];
      at = { route: hop.route, s: Math.min(range[1], hop.before - 600) };
    } else if (hop.kind === 'off' && 'route' in at) at = { city: hop.city };
    else if (hop.kind === 'ring' && 'route' in at) at = { route: at.route === 'n1s' ? 'n3n' : 'n1s', s: 0 };
    else if (hop.kind === 'mountain') at = { mountain: 0 };
    else if (hop.kind === 'leave') at = { route: hop.route, s: hop.s };
  }
  return [...out, '繞不出來'];
}

describe('跨城市導航', () => {
  it('任兩個城市之間都接得起來，而且只上一次國道', () => {
    for (const a of CITY_IDS) for (const b of CITY_IDS) if (a !== b) {
      const steps = follow({ city: a }, place(b));
      expect(steps, `${a}→${b}`).toHaveLength(3);
      expect(steps.slice(1), `${a}→${b}`).toEqual([b, 'local']);
    }
    expect(follow({ city: 'hsinchu' }, place('taipei'))[0]).toBe('n3n');
    expect(follow({ city: 'taipei' }, place('taichung'))[0]).toBe('n1s');
  });

  it('里程合理', () => {
    const km = (a: Spot, b: Final) => planJourney(a, b)!.metres / 1000;
    expect(km({ city: 'hsinchu' }, place('taipei'))).toBeGreaterThan(55);
    expect(km({ city: 'hsinchu' }, place('taipei'))).toBeLessThan(110);
    expect(km({ city: 'taipei' }, place('kaohsiung'))).toBeGreaterThan(320);
    expect(km({ city: 'taipei' }, place('kaohsiung'))).toBeLessThan(400);
  });

  it('在國道與山路的任何地方，都到得了每一個目的地', () => {
    const goals: Final[] = [...CITY_IDS.map(place), { mountain: MOUNTAIN.at(-1)!.s }, { route: 'n1s', s: 90000 }, { route: 'n3n', s: 200000 }];
    for (const route of ['n1s', 'n3n'] as const)
      for (let s = 0; s < LINKS.routes[route]; s += 7000) for (const g of goals) expect(follow({ route, s }, g).at(-1), `${route} ${s} → ${JSON.stringify(g)}`).toBe('local');
    for (const g of goals) {
      expect(follow({ mountain: 5000 }, g).at(-1)).toBe('local');
      for (const c of CITY_IDS) expect(follow({ city: c }, g).at(-1), c).toBe('local');
    }
  });

  it('從輸入的文字看得出城市', () => {
    for (const [q, id] of [['臺北市信義區市府路45號', 'taipei'], ['板橋區文化路一段', 'taipei'], ['台中車站', 'taichung'], ['300新竹市東區光復路', 'hsinchu'], ['鳳山區', 'kaohsiung'], ['板橋車站', 'taipei'], ['桃園街12號', null], ['中山路', null], ['信義路五段7號', null], ['中正路100號', null], ['東區', null]] as const) expect(cityOf(normal(q))?.id ?? null, q).toBe(id);
    for (const id of CITY_IDS) expect(knownPlaces(id).length).toBeGreaterThan(5);
  });

  it('指引文字', () => {
    const t = { name: '台北101', s: 30000, via: '木柵交流道', rest: 12000 };
    expect(towards(t, 10000, 95)).toMatchObject({ kind: 'straight', remain: 32000, distance: 20000 });
    expect(towards(t, 29000, 95).kind).toBe('ramp');
    expect(towards({ ...t, s: 0, back: true }, 800, 42)).toMatchObject({ kind: 'uturn', distance: 800 });
  });

  // 真正的路網：上得了國道，也下得到每個地名
  for (const id of CITY_IDS)
    it(`${id}：街道接得上國道，國道下得到市區`, () => {
      const city = loadCityForTest(id);
      const home = layoutHome(city, ...city.info.home);
      const { on, off } = LINKS.cities[id] as { on: Record<string, number[]>; off: Record<string, number[]> };
      for (const other of CITY_IDS) if (other !== id) {
        const { hop } = planJourney({ city: id }, place(other))!;
        if (hop.kind !== 'on') throw new Error('應該要上國道');
        const plan = planRoute(city, home, null, { route: hop.route, s: hop.before });
        expect(plan.gate?.route, `${id}→${other}`).toBe(hop.route);
        expect(plan.gate!.s).toBeLessThan(hop.before);
      }
      expect(Object.keys(on)).toEqual(expect.arrayContaining(['n1s', 'n3n']));
      const spots = [...knownPlaces(id).map((p) => p.at), 'home' as const];
      for (const route of Object.keys(off))
        for (const at of spots) {
          const x = exitFrom(city, home, route, 0, at as RouteGoal | 'home');
          expect(x, `${id} ${route} → ${at}`).not.toBeNull();
          expect(x!.length).toBeLessThan(60000);
          const p = entrance(city, route, x!.s)!;
          // 換圖的地方在國道上，而且從那裡規劃得出同一趟路
          const near = city.nearest(p.x, p.z, p.y, 5)!;
          expect(near.edge.gate?.route).toBe(route);
          const plan = planRoute(city, home, p, at === 'home' ? [home.x, home.z] : at);
          expect(plan.pass.has(near.edge)).toBe(true);
        }
    }, 60000);
});
