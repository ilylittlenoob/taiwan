import { afterEach, expect, it, vi } from 'vitest';
import { Chain, Nominatim, steps, type Geocoder, type GeoHit } from '../src/nav/geocode';
import { clearHistory, recentSpots, rememberSpot, searchCache } from '../src/nav/history';

const levels = (t: string) => steps(t).map((s) => `${s.level}:${s.q}`);
afterEach(() => vi.unstubAllGlobals());

it('門牌 → 巷 → 路 → 村里 → 鄉鎮逐步放寬', () => {
  expect(levels('南投縣埔里鎮北門里中山路二段100巷5弄7號3樓')).toEqual([
    'exact:南投縣埔里鎮中山路二段100巷5弄7號', 'lane:南投縣埔里鎮中山路二段100巷5弄', 'road:中山路二段, 埔里鎮, 南投縣', 'village:北門里, 埔里鎮, 南投縣', 'town:埔里鎮, 南投縣',
  ]);
  expect(levels('545 臺東市中華路一段5號')).toEqual(['exact:臺東市中華路一段5號', 'road:中華路一段, 臺東市', 'town:臺東市']);
  expect(levels('日月潭')).toEqual(['place:日月潭']);
  expect(levels('台北101')).toEqual(['place:台北101']);
  expect(levels('中山路')).toEqual(['road:中山路']);
});

const row = (name: string, category = 'highway', at = 23.9) => ({ lat: String(at), lon: '120.9', name, display_name: `${name}, 埔里鎮, 南投縣, 545, 臺灣`, category, address: {} });

it('每秒最多查一次、結果有快取、找不到門牌時退到路名', async () => {
  let t = 0;
  const sent: { q: string; at: number }[] = [];
  vi.stubGlobal('fetch', async (u: string) => {
    const q = new URL(u).searchParams.get('q')!;
    sent.push({ q, at: t });
    return new Response(JSON.stringify(q.startsWith('中山路二段,') ? [row('中山路二段'), row('中山路二段')] : []));
  });
  const g = new Nominatim(null, () => t, async (ms) => void (t += ms));
  const [a] = await Promise.all([g.search('南投縣埔里鎮中山路二段100號'), g.search('日月潭')]);
  expect(a).toHaveLength(1); // 同一條路的幾段合併
  expect(a[0].level).toBe('road');
  expect(a[0].note).toBe('埔里鎮，南投縣');
  sent.forEach((s, i) => i && expect(s.at - sent[i - 1].at).toBeGreaterThanOrEqual(1000));
  const n = sent.length;
  await g.search('南投縣埔里鎮中山路二段100號');
  expect(sent.length).toBe(n);
});

it('內建門牌找到就不連網；找不到才問下一家', async () => {
  const hit = (level: GeoHit['level'], lat: number): GeoHit => ({ name: 'x', lat, lng: 121, level });
  const make = (hits: GeoHit[]) => ({ credit: '', search: vi.fn(async () => hits) }) satisfies Geocoder;
  const online = make([hit('road', 24)]);
  expect(await new Chain([make([hit('exact', 25)]), online]).search('a')).toHaveLength(1);
  expect(online.search).not.toHaveBeenCalled();
  expect((await new Chain([make([hit('place', 25)]), online]).search('a')).map((h) => h.level)).toEqual(['place', 'road']);
  expect(online.search).toHaveBeenCalledOnce();
});

it('搜尋紀錄只在這台裝置、最多十筆、可以清除；家附近的結果不存', () => {
  const box = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => box.set(k, v), removeItem: (k: string) => box.delete(k) });
  for (let i = 0; i < 14; i++) rememberSpot({ name: `地點${i}`, lat: 23 + i / 100, lng: 121 });
  expect(recentSpots()).toHaveLength(10);
  expect(recentSpots()[0].name).toBe('地點13');
  const cache = searchCache((h) => h.lat === 25);
  cache.set('公開', [{ name: 'a', lat: 24, lng: 121, level: 'exact' }]);
  cache.set('秘密', [{ name: 'b', lat: 25, lng: 121, level: 'exact' }]);
  expect(cache.get('公開')).toHaveLength(1);
  expect(cache.get('秘密')).toBeNull();
  expect([...box.values()].join()).not.toContain('秘密');
  clearHistory();
  expect(box.size).toBe(0);
});
