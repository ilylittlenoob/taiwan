import { citySetup, CITY_IDS, type CityId } from '../city/landmarks';
import { tm2 } from '../city/home';
import LINKS from './links.json';

/**
 * 跨關卡的導航（純計算）：城市、國道、山路分屬不同的地圖，這裡決定下一步要往哪裡接。
 * 國道只有國1 南下、國3 北上，首尾相接成一個環，所以任兩個城市都到得了。接點的里程由 tools/build-links.mjs 產生。
 */

/** 最後的目的地 */
export type Final = { city: CityId; at: [number, number] } | { city: CityId; home: true } | { route: string; s: number } | { mountain: number };
/** 目前位置 */
export type Spot = { city: CityId } | { route: string; s: number } | { mountain: number };
/** 目前這張地圖上要做的事 */
export type Hop =
  /** 目的地就在這張地圖上，直接開過去 */
  | { kind: 'local' }
  /** 從城市上國道 route，而且要在里程 before 之前上去 */
  | { kind: 'on'; route: string; before: number }
  /** 從國道下到城市 */
  | { kind: 'off'; city: CityId }
  /** 開到這條國道的終點，接到另一條 */
  | { kind: 'ring' }
  /** 從國道里程 s 接到霧社（國6、台14 沒有做成地圖） */
  | { kind: 'mountain'; s: number; name: string }
  /** 離開山路，接到國道里程 s */
  | { kind: 'leave'; route: string; s: number };
export interface Plan {
  hop: Hop;
  /** 全程大約幾公尺 */
  metres: number;
  /** 依序經過的城市與國道，給人看的 */
  via: string[];
}

type Range = [number, number];
const { routes: LENGTH, cities: CITY, towns: TOWNS, mountain: MOUNTAIN } = LINKS as unknown as {
  routes: Record<string, number>;
  cities: Record<CityId, { on: Record<string, Range>; off: Record<string, Range> }>;
  towns: Record<string, CityId>;
  mountain: { name: string; s: number }[];
};
export { MOUNTAIN };
const OTHER: Record<string, string> = { n1s: 'n3n', n3n: 'n1s' };
const LABEL: Record<string, string> = { n1s: '國1 南下', n3n: '國3 北上' };
/** 往霧社的交流道，以及從霧社回來接上的里程 */
const PASS = [
  { route: 'n3n', s: 216760, back: 217600, name: '霧峰系統交流道' },
  { route: 'n1s', s: 166648, back: 168000, name: '彰化系統交流道' },
];
/** 沒做成地圖、直接略過的國6 與台14：選路時算進去，不算在剩餘距離裡 */
const SKIPPED = 60000;
/** 市區開一趟大約的距離；市區比較慢，算路線時加重 */
export const TOWN = 9000;
const SLOW = 2.5;
/** 下國道前至少要有這麼長的距離 */
const ROOM = 900;

interface Node {
  spot: Spot;
  key: string;
  cost: number;
  metres: number;
  first: Hop | null;
  via: string[];
}

export function planJourney(from: Spot, to: Final): Plan | null {
  const key = (p: Spot, tag = '') => ('city' in p ? p.city : 'mountain' in p ? 'mountain' : `${p.route}@${Math.round(p.s)}${tag}`);
  const open: Node[] = [{ spot: from, key: key(from), cost: 0, metres: 0, first: null, via: [] }];
  const done = new Set<string>();
  while (open.length) {
    open.sort((a, b) => a.cost - b.cost);
    const n = open.shift()!;
    if (n.key === 'end') return { hop: n.first!, metres: n.metres, via: n.via };
    if (done.has(n.key)) continue;
    done.add(n.key);
    const go = (hop: Hop, metres: number, spot: Spot | null, via: string | null, cost = metres) =>
      open.push({ spot: spot ?? n.spot, key: spot ? key(spot) : 'end', cost: n.cost + cost, metres: n.metres + metres, first: n.first ?? hop, via: via ? [...n.via, via] : n.via });
    const p = n.spot;
    if ('city' in p) {
      if ('city' in to && to.city === p.city) go({ kind: 'local' }, TOWN, null, null, TOWN * SLOW);
      for (const [route, [a, b]] of Object.entries(CITY[p.city].on)) {
        // before：接下來要在哪裡離開這條國道，決定最晚要從哪個交流道上去；road：國道上的距離
        const mid = (a + b) / 2;
        const ride = (before: number, road: number, spot: Spot | null, via: string | null, extra = 0) => {
          if (a < before - 600) go({ kind: 'on', route, before }, TOWN + Math.max(0, road), spot, via, TOWN * SLOW + Math.max(0, road) + extra);
        };
        for (const id of CITY_IDS) {
          const off = CITY[id].off[route];
          if (id !== p.city && off && off[0] > a) ride(off[1], (off[0] + off[1]) / 2 - mid, { city: id }, LABEL[route]);
        }
        for (const m of PASS) if (m.route === route) ride(m.s, m.s - mid, { mountain: 0 }, LABEL[route], SKIPPED);
        if ('route' in to && to.route === route) ride(to.s, to.s - mid, null, LABEL[route]);
        ride(LENGTH[route], LENGTH[route] - mid, { route: OTHER[route], s: 0 }, `${LABEL[route]}、${LABEL[OTHER[route]]}`);
      }
    } else if ('route' in p) {
      const { route, s } = p;
      if ('route' in to && to.route === route && to.s > s) go({ kind: 'local' }, to.s - s, null, null);
      for (const id of CITY_IDS) {
        const off = CITY[id].off[route];
        if (off && off[1] > s + ROOM) go({ kind: 'off', city: id }, Math.max(0, (off[0] + off[1]) / 2 - s), { city: id }, null);
      }
      for (const m of PASS) if (m.route === route && m.s > s + ROOM) go({ kind: 'mountain', s: m.s, name: m.name }, m.s - s, { mountain: 0 }, null, m.s - s + SKIPPED);
      go({ kind: 'ring' }, LENGTH[route] - s, { route: OTHER[route], s: 0 }, LABEL[OTHER[route]]);
    } else {
      if ('mountain' in to) go({ kind: 'local' }, Math.abs(to.mountain - p.mountain), null, null);
      for (const m of PASS) go({ kind: 'leave', route: m.route, s: m.back }, p.mountain, { route: m.route, s: m.back }, LABEL[m.route], p.mountain + SKIPPED);
    }
  }
  return null;
}

const COUNTY: [RegExp, CityId][] = [
  [/^(台北|新北|基隆)/, 'taipei'],
  [/^桃園/, 'taoyuan'],
  [/^(新竹|苗栗)/, 'hsinchu'],
  [/^(台中|彰化|南投)/, 'taichung'],
  [/^台南/, 'tainan'],
  [/^(高雄|屏東)/, 'kaohsiung'],
];
/** 從輸入的文字（已經 normal 過）看得出是哪一座城市。sure：寫了縣市或完整的區名；只寫「板橋」可能是別的意思 */
export function cityOf(text: string): { id: CityId; sure: boolean } | null {
  const q = text.replace(/^\d{3,6}(?=\D)/, '');
  const county = COUNTY.find(([re]) => re.test(q));
  // 「台南街」「桃園路」是路名
  if (county && !/^..[路街]/.test(q)) return { id: county[1], sure: true };
  for (const [town, id] of Object.entries(TOWNS)) if (q.startsWith(town)) return { id, sure: true };
  for (const [town, id] of Object.entries(TOWNS)) if (town.length > 2 && q.startsWith(town.slice(0, -1)) && !/^[一二三四五六七八九十東西南北]*[路街段]/.test(q.slice(town.length - 1))) return { id, sure: false };
  return null;
}

/** 國道 route 最後一個下得到這座城市的里程 */
export const lastExit = (id: CityId, route: string): number => CITY[id].off[route]?.[1] ?? 0;
export const routeLength = (route: string): number => LENGTH[route];

/** 各城市的地標與地區，不用下載就能搜尋 */
export function knownPlaces(id: CityId): { name: string; at: [number, number] }[] {
  const { landmarks, places, origin } = citySetup(id);
  const spots = places.map(([name, lat, lng]) => {
    const [x, y] = tm2(lat, lng);
    return { name, at: [Math.round(x - origin[0]), Math.round(origin[1] - y)] as [number, number] };
  });
  return [...landmarks.map((l) => ({ name: l.name, at: l.at as [number, number] })), ...spots];
}
