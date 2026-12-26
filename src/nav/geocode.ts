import { normal } from '../city/search';

/**
 * 把輸入的地址或地名換成經緯度。查詢服務都實作 Geocoder，要換別家只要再寫一個類別，改 createGeocoder。
 * 只有按下「搜尋」才會呼叫，絕對不可以邊打字邊查（Nominatim 的使用規定禁止自動完成）。
 */
export type GeoLevel = 'exact' | 'near' | 'lane' | 'road' | 'village' | 'town' | 'place';
export interface GeoHit {
  name: string;
  note?: string;
  lat: number;
  lng: number;
  level: GeoLevel;
  /** 這是家：畫面只顯示「家」，不存紀錄 */
  home?: boolean;
  /** 在國道主線上，不用再另外確認 */
  special?: boolean;
}
export interface Geocoder {
  /** 標示在結果下方的資料來源 */
  readonly credit: string;
  search(text: string): Promise<GeoHit[]>;
}

export const MAX_HITS = 5;
/** 沒有找到門牌時的提醒 */
export const LEVEL_NOTE: Record<GeoLevel, string | null> = {
  exact: null, place: null,
  near: '這是最接近的門牌，請在地圖上微調',
  lane: '只找到巷弄，請在地圖上微調',
  road: '只找到路名，請在地圖上微調',
  village: '只找到村里，請在地圖上微調',
  town: '只找到鄉鎮市區，請在地圖上微調',
};

export interface Step {
  q: string;
  level: GeoLevel;
}

const AREA = /^(.{1,2}[縣市])?(.{1,3}?[鄉鎮市區])?([^\d路街段巷]{1,3}[里村])?(?:\d+鄰)?/;
/** 門牌 → 巷弄 → 路 → 村里 → 鄉鎮，逐步放寬。不是地址（地名）時只有一步 */
export function steps(text: string): Step[] {
  const q = text.normalize('NFKC').replace(/[\s,，、。]+/g, '').replace(/^\d{3,6}(?=\D)/, '').replace(/^(台灣|臺灣)省?/, '').replace(/(\d+)[Ff樓].*$/, '');
  const [head, county = '', town = '', village = ''] = AREA.exec(q)!;
  const rest = q.slice(head.length);
  const road = /^.*?(?:[路街]|大道)(?:[一二三四五六七八九十\d]+段)?/.exec(rest)?.[0] ?? /^[^\d]{2,6}(?=\d+(?:巷|弄|號|之))/.exec(rest)?.[0] ?? '';
  const out: Step[] = [];
  const add = (v: string, level: GeoLevel) => v && !out.some((o) => o.q === v) && out.push({ q: v, level });
  if (!road) {
    // 地名；只寫行政區的就是要那一區
    if (rest) return [{ q: text.trim(), level: 'place' }];
    if (village) add(q, 'place');
    else return [{ q: text.trim(), level: 'place' }];
    return out;
  }
  const area = county + town;
  const tail = rest.slice(road.length);
  const number = /^(?:\d+巷)?(?:\d+弄)?\d+(?:[-之]\d+)?(?:號|$)/.exec(tail)?.[0];
  if (number) add(area + road + number, 'exact');
  const lane = /^\d+巷(?:\d+弄)?/.exec(tail)?.[0];
  if (lane) add(area + road + lane, 'lane');
  // 路名分開寫，Nominatim 才找得到（它用逗號分開行政區）
  add([road, town, county].filter(Boolean).join(', '), 'road');
  if (village) add([village, town, county].filter(Boolean).join(', '), 'village');
  if (town || county) add([town, county].filter(Boolean).join(', '), 'town');
  return out;
}

export interface Memory {
  get(key: string): GeoHit[] | null;
  set(key: string, hits: GeoHit[]): void;
}

interface Row {
  lat: string;
  lon: string;
  name?: string;
  display_name: string;
  category: string;
  address?: Record<string, string>;
}

/** 國家、郵遞區號不用顯示 */
const short = (s: string) => s.split(',').map((v) => v.trim()).filter((v) => v && !/^\d{3,6}$/.test(v) && !/^[臺台]灣$/.test(v)).join('，');

/** OpenStreetMap 的 Nominatim：每秒最多一次，結果存快取 */
export class Nominatim implements Geocoder {
  readonly credit = '© OpenStreetMap 貢獻者（Nominatim）';
  private queue: Promise<unknown> = Promise.resolve();
  private last = -Infinity;
  /** 這次執行查過的，不用存到瀏覽器也不會重複查 */
  private readonly seen = new Map<string, GeoHit[]>();

  constructor(
    private readonly memory: Memory | null = null,
    private readonly now: () => number = () => performance.now(),
    private readonly wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  clear(): void {
    this.seen.clear();
  }

  async search(text: string): Promise<GeoHit[]> {
    for (const s of steps(text)) {
      const hits = (await this.ask(s.q)).map((h): GeoHit => ({ ...h, level: s.level === 'exact' && h.level !== 'exact' ? 'road' : s.level }));
      if (hits.length) return hits;
    }
    return [];
  }

  private async ask(q: string): Promise<GeoHit[]> {
    const old = this.seen.get(q) ?? this.memory?.get(q);
    if (old) return old;
    // 排隊：前一次查完、而且隔滿一秒才送下一次
    const job = this.queue.then(async () => {
      const left = this.last + 1100 - this.now();
      if (left > 0) await this.wait(left);
      this.last = this.now();
      const p = new URLSearchParams({ q, format: 'jsonv2', limit: String(MAX_HITS), countrycodes: 'tw', addressdetails: '1', 'accept-language': 'zh-TW' });
      const r = await fetch(`https://nominatim.openstreetmap.org/search?${p}`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(r.status === 429 ? '查詢太頻繁，請過一分鐘再試' : `地址查詢服務回應 ${r.status}`);
      return (await r.json()) as Row[];
    });
    this.queue = job.catch(() => undefined);
    const hits = (await job).map((v): GeoHit => {
      const all = short(v.display_name);
      const name = v.name || all.split('，')[0];
      return { name, note: all.split('，').filter((t) => t !== name).join('，'), lat: Number(v.lat), lng: Number(v.lon), level: v.address?.house_number || !['highway', 'boundary', 'place'].includes(v.category) ? 'exact' : 'road' };
    }).filter((h) => Number.isFinite(h.lat) && Number.isFinite(h.lng));
    // 同一條路在 OSM 裡切成很多段：同名又在附近的只留一個
    const out = hits.filter((h, i) => !hits.slice(0, i).some((o) => o.name === h.name && Math.hypot((o.lat - h.lat) * 110700, (o.lng - h.lng) * 101500) < 1500));
    this.seen.set(q, out);
    this.memory?.set(q, out);
    return out;
  }
}

/** 依序問每一家：前面的找到門牌（或最接近的門牌）就不再往下問，地址不用送出去。遊戲內建的門牌放前面，不用連網也比較準 */
export class Chain implements Geocoder {
  constructor(private readonly list: Geocoder[]) {}

  get credit(): string {
    return this.list.map((g) => g.credit).join('、');
  }

  async search(text: string): Promise<GeoHit[]> {
    const all: GeoHit[] = [];
    let failure: unknown = null;
    for (const g of this.list) {
      try {
        const hits = await g.search(text);
        all.push(...hits);
        if (hits.some((h) => h.level === 'exact' || h.level === 'near' || h.home)) break;
      } catch (err) {
        failure = err;
      }
    }
    if (!all.length && failure) throw failure;
    const rank: GeoLevel[] = ['exact', 'near', 'place', 'lane', 'road', 'village', 'town'];
    const same = (h: GeoHit) => Number(normal(h.name) !== normal(text));
    return all
      .filter((h, i) => !all.slice(0, i).some((o) => Math.hypot((o.lat - h.lat) * 110700, (o.lng - h.lng) * 101500) < 60))
      .sort((a, b) => same(a) - same(b) || rank.indexOf(a.level) - rank.indexOf(b.level)).slice(0, MAX_HITS);
  }
}
