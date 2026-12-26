import type { GeoHit, Memory } from './geocode';

/**
 * 出發地點的搜尋快取與最近十個地點。只存在這台裝置的瀏覽器裡，可以一鍵清除；
 * 不寫進遊戲存檔、照片與掃描報告，也不會送到任何地方。家不可以存進來（呼叫的人負責擋）。
 */
const PLACES = 'taiwan-mountain-roads-start-recent';
const SEARCHES = 'taiwan-mountain-roads-start-search';
const KEEP = 10;
const CACHE = 60;

export interface Spot {
  name: string;
  lat: number;
  lng: number;
  heading?: number;
  /** 直接指定國道主線、橋上、隧道 */
  special?: boolean;
}

function read<T>(key: string, empty: T): T {
  try {
    const v = globalThis.localStorage?.getItem(key);
    return v ? (JSON.parse(v) as T) : empty;
  } catch {
    return empty;
  }
}
function write(key: string, v: unknown): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(v));
  } catch {
    // 存不了就算了
  }
}

export function recentSpots(): Spot[] {
  const v = read<Spot[]>(PLACES, []);
  return Array.isArray(v) ? v.filter((p) => typeof p?.name === 'string' && Number.isFinite(p.lat) && Number.isFinite(p.lng)).slice(0, KEEP) : [];
}

export function rememberSpot(p: Spot): void {
  const far = (o: Spot) => Math.hypot((o.lat - p.lat) * 110700, (o.lng - p.lng) * 101500) > 40;
  write(PLACES, [p, ...recentSpots().filter((o) => o.name !== p.name || far(o)).filter(far)].slice(0, KEEP));
}

/** 搜尋結果的快取。private 的結果（家附近）不存 */
export const searchCache = (hidden: (h: GeoHit) => boolean): Memory => ({
  get: (q) => read<[string, GeoHit[]][]>(SEARCHES, []).find(([k]) => k === q)?.[1] ?? null,
  set: (q, hits) => {
    if (hits.some(hidden)) return;
    write(SEARCHES, [[q, hits], ...read<[string, GeoHit[]][]>(SEARCHES, []).filter(([k]) => k !== q)].slice(0, CACHE));
  },
});

export function clearHistory(): void {
  for (const k of [PLACES, SEARCHES])
    try {
      globalThis.localStorage?.removeItem(k);
    } catch {
      // 沒有儲存區就沒有東西要清
    }
}
