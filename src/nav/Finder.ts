import { CITY_IDS, citySetup, type CityId } from '../city/landmarks';
import { AddressBook, normal, type Place } from '../city/search';
import { cityBase, homeSpot, type ExitPlan, type RouteGoal } from '../levels/cities';
import { routeMaps, ROUTES } from '../levels/highway';
import { cityOf, knownPlaces, MOUNTAIN } from './journey';
import type { ScoutReply, ScoutRequest } from './scoutWorker';

/** 目的地離家這麼近就當作回家，畫面上只顯示「家」 */
export const HOME_RANGE = 60;
const LIMIT = 14;

export interface Here {
  city: CityId;
  /** 車子的位置 */
  at: [number, number];
  /** 這張地圖的車庫 */
  home: [number, number];
  label: string;
}

/** 全島的目的地搜尋。各城市的門牌第一次用到才下載，全部在本機比對。 */
export class Finder {
  private readonly books = new Map<CityId, Promise<AddressBook>>();
  private exits: Promise<Place[]> | null = null;
  /** 新竹的主要起點；查過才有值 */
  garage: [number, number] | null = null;

  private book(id: CityId): Promise<AddressBook> {
    let b = this.books.get(id);
    if (!b) {
      b = (async () => {
        const text = async (f: string) => {
          const r = await fetch(`${cityBase(id)}${f}.txt`);
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.text();
        };
        const [a, p] = await Promise.all([text('address'), text('places')]);
        return new AddressBook(a, p, knownPlaces(id));
      })();
      this.books.set(id, b);
      b.catch(() => this.books.delete(id));
    }
    return b;
  }

  /** 先下載目前城市的門牌，打字時才不用等 */
  warm(id: CityId): void {
    void this.book(id).catch(() => undefined);
  }

  private roads(): Promise<Place[]> {
    this.exits ??= routeMaps().then((maps) =>
      maps.flatMap((m) => [...m.exits, ...m.services].filter((e) => e.name).map((e) => ({ name: `${ROUTES[m.route]}　${e.name}`, at: [0, 0] as [number, number], to: { route: m.route, s: e.s } }))),
    );
    this.exits.catch(() => (this.exits = null));
    return this.exits;
  }

  async home(): Promise<[number, number]> {
    return (this.garage ??= await homeSpot());
  }

  async search(text: string, here: Here | null): Promise<Place[]> {
    const q = normal(text);
    if (!q) return [];
    const told = cityOf(q);
    const garage = await this.home();
    const local = here && (!told || told.id === here.city || !told.sure) ? await this.inCity(here.city, text, here, garage) : [];
    // 講明了是哪個城市就查那裡；沒講時先看各城市的地標，這裡也找不到才查全部
    const others = CITY_IDS.filter((id) => id !== here?.city);
    let far: Place[] = [];
    if (told && told.id !== here?.city) far = await this.inCity(told.id, text, null, garage);
    else if (!told) {
      far = others.flatMap((id) => knownPlaces(id).filter((p) => normal(p.name).includes(q)).map((p) => away(id, p)));
      if (q.length > 1 && !local.length && !far.length) far = (await Promise.all(others.map((id) => this.inCity(id, text, null, garage, 4)))).flat();
    }
    if (q === '家' && here?.city !== 'hsinchu') far.unshift({ name: '家', at: [0, 0], to: { city: 'hsinchu', home: true } });
    // 名稱完全相同的排最前面（「武嶺」要在「武嶺街」前面）
    const sort = (list: Place[]) => [...list.filter((p) => normal(p.name) === q), ...list.filter((p) => normal(p.name) !== q)].slice(0, LIMIT);
    if (/\d/.test(q) || q.length < 2) return sort([...local, ...far]);
    const hills = MOUNTAIN.filter((m) => m.name.includes(q)).map((m) => ({ name: m.name, at: [0, 0] as [number, number], note: '台14甲', to: { mountain: m.s } }));
    const exits = (await this.roads()).filter((e) => normal(e.name).includes(q)).slice(0, 6);
    if (told) return sort([...hills, ...far, ...local, ...exits]);
    const rest = [...hills, ...far.slice(0, 6), ...exits, ...far.slice(6)];
    return sort([...local.slice(0, Math.max(5, LIMIT - rest.length)), ...rest]);
  }

  /** 家附近的地址只顯示「家」 */
  private async inCity(id: CityId, text: string, here: Here | null, garage: [number, number], limit = LIMIT): Promise<Place[]> {
    const near = (p: Place, c: [number, number]) => Math.hypot(p.at[0] - c[0], p.at[1] - c[1]) < HOME_RANGE;
    const out: Place[] = [];
    const once = (p: Place) => out.some((o) => o.name === p.name) || out.push(p);
    if (here && text.trim() === here.label) out.push({ name: here.label, at: here.home });
    for (const p of (await this.book(id)).search(text, here?.at, limit)) {
      if (here && near(p, here.home)) once({ name: here.label, at: here.home });
      else if (id === 'hsinchu' && near(p, garage)) once(here ? { name: '家', at: garage } : { name: '家', at: [0, 0], to: { city: id, home: true } });
      else out.push(here ? p : away(id, p));
    }
    return out;
  }
}

const away = (id: CityId, p: Place): Place => ({ name: p.name, at: [0, 0], note: [citySetup(id).name, p.note].filter(Boolean).join('　'), to: { city: id, at: p.at } });

/** 在背景算出從國道 route 的哪裡下去 */
export function scout(id: CityId, garage: [number, number] | null, route: string, after: number, goal: RouteGoal | 'home'): Promise<ExitPlan | null> {
  return new Promise((done, fail) => {
    const w = new Worker(new URL('./scoutWorker.ts', import.meta.url), { type: 'module' });
    const end = (f: () => void) => {
      w.terminate();
      f();
    };
    w.onerror = (e) => end(() => fail(new Error(e.message)));
    w.onmessage = (e: MessageEvent<ScoutReply>) => {
      const r = e.data;
      end(() => ('error' in r ? fail(new Error(r.error)) : done(r.plan)));
    };
    w.postMessage({ base: cityBase(id), garage: id === 'hsinchu' ? garage : null, route, after, goal } satisfies ScoutRequest);
  });
}
