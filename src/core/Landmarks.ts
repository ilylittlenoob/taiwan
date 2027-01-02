import data from '../levels/sites.json';

/** 抵達景點：顯示名稱、海拔與簡介，並記錄去過哪些（只存在這台裝置） */
const KEY = 'taiwan-mountain-roads-landmarks';

const INTRO: Record<string, string> = {
  wuling: '臺灣公路的最高點，位在合歡主峰與合歡東峰之間的鞍部，往東可以看到奇萊群峰。',
  cuifeng: '台14甲 18 公里處，冬天上合歡山的第一個管制點。再往上就是終年起霧的森林。',
  yuanfeng: '合歡山暗空公園的觀星地點。遊客中心裡有星空劇場，露台上的白色圓頂是遠端操作的天文台。',
  kunyang: '武嶺南邊約兩公里的停車場，有公廁與木棧平台，午後常有雲海。',
  qingjing: '沿著山坡蓋滿民宿的高山聚落。路旁這五棟是遊戲原創的建築。',
  ranch: '清境的高山牧場，綿羊在山坡上吃草。步道可以走上去。',
  guanshan: '青青草原南邊的另一片牧場，遊客比較少。',
};

export interface Landmark {
  id: string;
  name: string;
  elevation: number;
  intro: string;
}

export const LANDMARKS: Landmark[] = data.sites.map((s) => ({ id: s.id, name: s.name, elevation: s.elevation, intro: INTRO[s.id] ?? '' }));

const load = (): string[] => {
  try {
    const v: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

export class Landmarks {
  readonly found = new Set(load());
  /** 現在人在哪個景點；離開夠遠才會清掉，來回走動不會一直跳卡片 */
  private here = '';

  /** s 是沿路的公尺數。剛抵達時回傳那個景點 */
  arrive(sites: readonly { id: string; s: number }[], s: number): { place: Landmark; first: boolean } | null {
    const now = sites.find((x) => x.id === this.here);
    if (now && Math.abs(now.s - s) < 220) return null;
    this.here = '';
    const next = sites.find((x) => Math.abs(x.s - s) < 90);
    const place = next && LANDMARKS.find((l) => l.id === next.id);
    if (!place) return null;
    this.here = place.id;
    const first = !this.found.has(place.id);
    if (first) {
      this.found.add(place.id);
      try {
        globalThis.localStorage?.setItem(KEY, JSON.stringify([...this.found]));
      } catch {
        // 無痕模式或空間不足：只記在這一次
      }
    }
    return { place, first };
  }
}
