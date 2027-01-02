import type { City } from '../city/CityData';
import { latLng, tm2 } from '../city/home';
import { CITY_IDS, citySetup, NEON, type CityId } from '../city/landmarks';
import { loadCity } from '../city/load';
import { cityBase, homeSpot } from '../levels/cities';
import { routeLine, routeMaps, ROUTES, type RouteMap } from '../levels/highway';
import { motorway, RoadPath } from '../levels/RoadPath';
import type { LevelDefinition } from '../levels/types';
import { tripLegAt, tripLine, type TripLine } from '../world/trip';
import { cityLanding, headingOf, roadLanding, type Landing } from './spawn';

/**
 * 全島有哪些做好的地圖、某一點在哪張地圖上、最近的車道在哪。快速傳送與選擇出發地點用。
 * 這裡的平面座標一律是 TWD97 TM2（東、北，公尺）。
 */
export type EN = [number, number];

/** 傳送的目標地圖；城市的 x、z 是那座城市的區域座標 */
export type Target =
  | { kind: 'city'; city: string; name: string; x: number; z: number }
  /** leg：武嶺 → 宜蘭的第幾段；沒有就是台14甲全程 */
  | { kind: 'mountain'; at: EN; leg?: number }
  | { kind: 'highway'; route: string; s: number; service: boolean };

/** 一塊做好的地圖範圍 */
export interface Area {
  id: string;
  name: string;
  /** 西、南、東、北 */
  box: [number, number, number, number];
  /** 沒有 DTM，用平地代替 */
  flat?: boolean;
  /** 玩家自己下載的 */
  region?: boolean;
}

export interface Preview {
  target: Target;
  at: EN;
  landing: Landing;
  /** 畫小地圖用：城市的路網，或一條路的中心線（TM2） */
  city: City | null;
  line: EN[] | null;
}

/** 超過這個距離要玩家再確認一次 */
export const FAR = 300;
/** 家附近不顯示路名、不留紀錄 */
export const HIDE = 160;
/** 沿路找最近的道路，最遠到這裡 */
const REACH = 3000;

export class NoMap extends Error {}

/** 國道服務區停車場的中央：遊戲裡一律在行車方向右側 */
const LOT = 46;

export class Atlas {
  /** 開車中傳送（true）留在目前的年代；從主選單挑出發地點一律是現代的地圖 */
  stay = true;
  regions: Area[] = [];
  mountain: { origin: EN; road: RoadPath; def: LevelDefinition } | null = null;
  /** 武嶺 → 大禹嶺 → 梨山 → 宜蘭 */
  trip: TripLine | null = null;
  routes: RouteMap[] = [];
  /** 家（或公開版的起點） */
  home: EN | null = null;
  private lines = new Map<string, { step: number; points: [number, number, number][] }>();
  private started: Promise<void> | null = null;
  /** 只留一座城市的路網：一座就有上百 MB */
  private kept: { id: string; city: Promise<{ city: City; nocar: Set<number> }> } | null = null;
  private readonly closed = new Map<string, Promise<Set<number>>>();

  /** 目前關卡已經載入的城市，不用再讀一次 */
  constructor(private readonly loaded: () => { id: string; city: City } | null) {}

  /** 讀輕量的資料（範圍、國道、山路） */
  ready(): Promise<void> {
    this.started ??= (async () => {
      const [road, routes, home, trip] = await Promise.all([
        fetch(`${import.meta.env.BASE_URL}levels/wuling-full/road.json`).then((r) => r.json() as Promise<{ origin: { x: number; y: number }; points: [number, number, number][] }>),
        routeMaps(), homeSpot(), tripLine(), this.refresh(),
      ]);
      const line = new RoadPath(road.points, false);
      this.mountain = { origin: [road.origin.x, road.origin.y], road: line, def: { name: '台14甲', route: '台14甲', lots: [] } as unknown as LevelDefinition };
      this.trip = trip;
      this.routes = routes;
      const [ox, oy] = citySetup('hsinchu').origin;
      this.home = [ox + home[0], oy - home[1]];
      for (const r of Object.keys(ROUTES)) this.lines.set(r, await routeLine(r));
    })();
    this.started.catch(() => (this.started = null));
    return this.started;
  }

  /** 自己下載的區域：只有本機開發伺服器有 */
  async refresh(): Promise<void> {
    if (!import.meta.env.DEV) return;
    try {
      const r = await fetch('/__regions');
      if (r.ok && r.headers.get('content-type')?.includes('json')) this.regions = ((await r.json()) as { regions: Area[] }).regions.map((a) => ({ ...a, region: true }));
    } catch {
      this.regions = [];
    }
  }

  /** 正在開「新竹 2087」：地圖上的新竹換成 2087 的街道 */
  get future(): boolean {
    return this.stay && this.loaded()?.id === NEON;
  }

  get areas(): Area[] {
    const cities = [...CITY_IDS, ...(this.future ? [NEON] : [])].map((id): Area => {
      const { name, origin: [x, y], bounds: b } = citySetup(id);
      return { id, name, box: [x + b[0], y - b[3], x + b[2], y - b[1]] };
    });
    return [...cities, ...this.regions];
  }

  /** 區域座標的原點 */
  private origin(a: Area): EN {
    if (!a.region) return citySetup(a.id).origin;
    return [(a.box[0] + a.box[2]) / 2, (a.box[1] + a.box[3]) / 2];
  }

  /** 這一點離家很近：畫面上只能顯示「家」，也不可以留紀錄 */
  private(at: EN, range = HIDE): boolean {
    return !!this.home && Math.hypot(at[0] - this.home[0], at[1] - this.home[1]) < range;
  }

  /** 武嶺到宜蘭那條路在這一點前後 1.6 公里，和台14甲用同樣的方式找車道 */
  private stretch(at: EN): { origin: EN; road: RoadPath; def: LevelDefinition } {
    const { points, step, sections, tunnels } = this.trip!;
    const { i } = this.tripNear(at);
    const from = Math.max(0, i - 200);
    const part = points.slice(from, i + 201);
    const [ox, oy] = points[i];
    const ref = sections.find((r) => i * step <= r.to)?.ref ?? '台7';
    const inside = tunnels.map(([a, b]): [number, number] => [a - from * step, b - from * step]).filter(([a, b]) => b > 0 && a < part.length * step);
    return { origin: [ox, oy], road: new RoadPath(part.map(([x, y, h]) => [x - ox, h, oy - y]), false), def: { name: ref, route: ref, lots: [], tunnels: inside } as unknown as LevelDefinition };
  }

  /** 服務區停車場的位置 */
  service(route: string, s: number): EN {
    const [p, q] = [this.on(route, s), this.on(route, s + 16)];
    const l = Math.hypot(q.at[0] - p.at[0], q.at[1] - p.at[1]) || 1;
    const [fe, fn] = [(q.at[0] - p.at[0]) / l, (q.at[1] - p.at[1]) / l];
    return [p.at[0] + fn * LOT, p.at[1] - fe * LOT];
  }

  on(route: string, s: number): { at: EN; y: number } {
    const { step, points } = this.lines.get(route)!;
    const p = points[Math.max(0, Math.min(points.length - 1, Math.round(s / step)))];
    return { at: [250000 + p[0], 2650000 - p[2]], y: p[1] };
  }

  private motorwayNear([e, n]: EN): { route: string; s: number; distance: number } {
    let best = { route: '', s: 0, distance: Infinity };
    const [x, z] = [e - 250000, 2650000 - n];
    for (const [route, { step, points }] of this.lines)
      for (let i = 0; i < points.length; i++) {
        const d = Math.hypot(points[i][0] - x, points[i][2] - z);
        if (d < best.distance) best = { route, s: i * step, distance: d };
      }
    return best;
  }

  /** 武嶺到宜蘭那條路上最近的一點 */
  private tripNear([e, n]: EN): { i: number; distance: number } {
    let [best, d2] = [0, Infinity];
    this.trip!.points.forEach(([x, y], i) => {
      const d = (x - e) ** 2 + (y - n) ** 2;
      if (d < d2) [best, d2] = [i, d];
    });
    return { i: best, distance: Math.sqrt(d2) };
  }

  /** 路線上這個里程的位置 */
  tripAt(s: number): EN {
    const { points, step } = this.trip!;
    const p = points[Math.max(0, Math.min(points.length - 1, Math.round(s / step)))];
    return [p[0], p[1]];
  }

  /** 這一點要用哪張地圖。special：國道主線也可以 */
  locate(at: EN, special = false): Target {
    for (const r of this.routes)
      for (const v of r.services) {
        const p = this.service(r.route, v.s);
        if (Math.hypot(p[0] - at[0], p[1] - at[1]) < 110) return { kind: 'highway', route: r.route, s: v.s, service: true };
      }
    const m = this.mountain!;
    const [mx, mz] = [at[0] - m.origin[0], m.origin[1] - at[1]];
    const q = m.road.nearest(mx, mz);
    const hill = Math.hypot(q.sample.x - mx, q.sample.z - mz);
    // 鳶峰到武嶺兩條路線重疊，用台14甲全程
    const t = this.tripNear(at);
    const onward: Target = { kind: 'mountain', at, leg: tripLegAt(this.trip!, t.i * this.trip!.step) };
    if (hill < FAR && hill < t.distance + 30) return { kind: 'mountain', at };
    if (t.distance < FAR) return onward;
    // 正在開 2087：傳送留在 2087
    if (this.future) {
      const { name, origin: [ox, oy], bounds: b } = citySetup(NEON);
      const [x, z] = [at[0] - ox, oy - at[1]];
      if (x > b[0] + 40 && x < b[2] - 40 && z > b[1] + 40 && z < b[3] - 40) return { kind: 'city', city: NEON, name, x, z };
    }
    // 自己下載的區域優先：它比較小，通常就是玩家要去的地方
    const inside = [...this.regions, ...this.areas].find(({ box: [w, s, e, n] }) => at[0] > w + 40 && at[0] < e - 40 && at[1] > s + 40 && at[1] < n - 40);
    if (inside) {
      const [ox, oy] = this.origin(inside);
      return { kind: 'city', city: inside.id, name: inside.name, x: at[0] - ox, z: oy - at[1] };
    }
    const w = this.motorwayNear(at);
    if (special && w.distance < REACH) return { kind: 'highway', route: w.route, s: w.s, service: false };
    if (Math.min(hill, t.distance) < REACH) return hill < t.distance + 30 ? { kind: 'mountain', at } : onward;
    throw new NoMap(w.distance < 400 ? '這裡只有國道主線。要從國道出發，請打開「國道、橋、隧道也可以」' : '這裡還沒有地圖資料');
  }

  /** 不開放汽車的路段（下載的區域在下載時就排除了） */
  nocar(id: string): Promise<Set<number>> {
    let p = this.closed.get(id);
    if (!p) {
      p = id.startsWith('region-') ? Promise.resolve(new Set<number>())
        : fetch(`${cityBase(id as CityId)}nocar.json`).then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : { nocar: [] })).then((v: { nocar: number[] }) => new Set(v.nocar));
      this.closed.set(id, p);
      p.catch(() => this.closed.delete(id));
    }
    return p;
  }

  /** 城市的路網（只有街道，沒有建築） */
  city(id: string): Promise<{ city: City; nocar: Set<number> }> {
    const now = this.loaded();
    if (now?.id === id) return this.nocar(id).then((nocar) => ({ city: now.city, nocar }));
    if (this.kept?.id !== id) {
      const city = Promise.all([loadCity(cityBase(id as CityId)), this.nocar(id)]).then(([c, nocar]) => ({ city: c, nocar }));
      const kept = (this.kept = { id, city });
      city.catch(() => this.kept === kept && (this.kept = null));
    }
    return this.kept!.city;
  }

  /** 已經讀好的路網，載入關卡時直接用 */
  peek(id: string): Promise<City> | null {
    return this.kept?.id === id ? this.kept.city.then((k) => k.city) : null;
  }

  /** 地圖關起來：放掉路網 */
  release(): void {
    this.kept = null;
  }

  /** 從這一點出發會放在哪裡。真正出發時還會避開車子與障礙物 */
  async preview(at: EN, heading: number | undefined, special: boolean): Promise<Preview> {
    await this.ready();
    const target = this.locate(at, special);
    if (target.kind === 'city') {
      const { city, nocar } = await this.city(target.city);
      const landing = cityLanding(city, target.x, target.z, { heading, special, nocar, range: REACH });
      if (!landing) throw new NoMap('附近沒有可以開車的路');
      const e = at[0] - target.x + landing.x;
      const n = at[1] + target.z - landing.z;
      if (this.private([e, n])) landing.name = '家';
      return { target, landing, at: [e, n], city, line: null };
    }
    if (target.kind === 'mountain') {
      const { road, def, origin } = target.leg === undefined ? this.mountain! : this.stretch(at);
      const landing = roadLanding(road, def, at[0] - origin[0], origin[1] - at[1], { heading, special });
      if (!landing) throw new NoMap('附近沒有可以開車的路');
      const i = road.nearest(landing.x, landing.z).index;
      const line = Array.from({ length: 121 }, (_, k) => road.at(i + (k - 60) * 3)).map((p): EN => [origin[0] + p.x, origin[1] - p.z]);
      return { target, landing, at: [origin[0] + landing.x, origin[1] - landing.z], city: null, line };
    }
    // 國道：真正的車道位置要等那一段載入才知道，這裡只算到路線
    const { route, s, service } = target;
    const [p, q] = [this.on(route, s), this.on(route, s + 16)];
    const l = Math.hypot(q.at[0] - p.at[0], q.at[1] - p.at[1]) || 1;
    const [fe, fn] = [(q.at[0] - p.at[0]) / l, (q.at[1] - p.at[1]) / l];
    const name = service ? this.routes.find((r) => r.route === route)!.services.find((v) => v.s === s)!.name : ROUTES[route];
    const spot = service ? this.service(route, s) : p.at;
    const w = motorway(3);
    const landing: Landing = {
      x: 0, y: p.y, z: 0, yaw: Math.atan2(fe, -fn), grade: 0, bank: 0, name, heading: headingOf(fe, -fn), oneway: true,
      distance: Math.hypot(spot[0] - at[0], spot[1] - at[1]), room: [w.lane / 2, w.lane / 2],
    };
    return { target, landing, at: spot, city: null, line: Array.from({ length: 81 }, (_, k) => this.on(route, s + (k - 40) * 16).at) };
  }
}

export const toEN = (lat: number, lng: number): EN => tm2(lat, lng);
export const toLatLng = (at: EN): [number, number] => latLng(at[0], at[1]);
