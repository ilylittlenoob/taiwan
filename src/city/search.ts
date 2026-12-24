/**
 * 導航的地址與地點搜尋（純計算）。資料由 tools/build-address.py 產生，全部在本機比對，不會把輸入的地址送到任何網站。
 */
import type { Final } from '../nav/journey';

export interface Place {
  name: string;
  at: [number, number];
  /** 補充說明，例如「沒有 100 號，最近的是 98 號」 */
  note?: string;
  /** 在別張地圖上（其他城市、國道、山路）的目的地；有值時 at 不使用 */
  to?: Final;
}

interface Street {
  /** 縣市；新竹的資料沒寫 */
  city: string;
  town: string;
  name: string;
  at: [number, number];
  raw: string;
}

const DIGIT = '零一二三四五六七八九十';
/** 全形、臺、空白、連字號統一；「2段」改成「二段」 */
export function normal(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/臺/g, '台')
    .replace(/火車站/g, '車站')
    .replace(/[\s,，、。]+/g, '')
    .replace(/(\d)[-－–~](?=\d)/g, '$1之')
    .replace(/(\d+)段/g, (m, n: string) => (Number(n) <= 10 ? `${DIGIT[Number(n)]}段` : m))
    .toLowerCase();
}

/** 只有「區」分不出是哪個城市 */
const label = (s: Street) => `${s.city || (s.town.endsWith('區') ? '新竹市' : '')}${s.town}${s.name}`;
const COUNTY = /^(新竹[縣市]|苗栗縣|台北市|新北市|基隆市|桃園[縣市]|台中[縣市]|彰化縣|南投縣|台南[縣市]|高雄[縣市]|屏東縣)/;

/** 「100」「1之12」→ 比較用的主號 */
const main = (n: string) => Number(n.split(/[-之]/)[0]);

export class AddressBook {
  private readonly streets: Street[] = [];
  private readonly towns: string[] = [];
  private readonly places: { key: string; name: string; at: [number, number]; main?: boolean }[];

  /** extra：地標與地區，排在一般地點前面 */
  constructor(address: string, places: string, extra: Place[] = []) {
    let [city, town] = ['', ''];
    for (const line of address.split('\n')) {
      if (line[0] === '#') {
        // 「#縣市 區」或「#區」
        const p = line.slice(1).split(' ');
        town = p.pop()!;
        city = p[0] ?? '';
        if (!this.towns.includes(town)) this.towns.push(town);
      }
      else if (line) {
        const [name, at, raw] = line.split('\t');
        const [x, z] = at.split(',').map((v) => parseInt(v, 36));
        this.streets.push({ city, town, name, at: [x, z], raw });
      }
    }
    this.places = extra.map((p) => ({ key: normal(p.name), name: p.name, at: p.at, main: true }));
    for (const line of places.split('\n')) {
      const [name, at] = line.split('\t');
      if (at) this.places.push({ key: normal(name), name, at: at.split(',').map(Number) as [number, number] });
    }
  }

  get size(): { streets: number; places: number } {
    return { streets: this.streets.length, places: this.places.length };
  }

  /** near：同分時距離近的排前面 */
  search(text: string, near: [number, number] = [0, 0], limit = 12): Place[] {
    const q = normal(text).replace(/^台灣省?/, '');
    if (!q) return [];
    const far = (at: [number, number]) => Math.hypot(at[0] - near[0], at[1] - near[1]);
    const out = this.address(q, far, limit);
    const spots = this.places
      .map((p) => ({ p, rank: p.key === q ? 0 : p.key.startsWith(q) ? 1 : p.key.includes(q) ? (p.main ? 1 : 2) : 9 }))
      .filter((v) => v.rank < 9)
      .sort((a, b) => a.rank - b.rank || Number(!!b.p.main) - Number(!!a.p.main) || far(a.p.at) - far(b.p.at));
    // 有門牌號碼時地址在前；其他時候名稱完全相同或開頭相同的地點在前
    const lead = /\d+(之\d+)?(號.*)?$/.test(q) && out.length ? spots.filter((s) => s.rank === 0).length : Math.min(spots.length, spots.filter((s) => s.rank < 2).length, 6);
    const pick = (list: typeof spots) => list.map(({ p }) => ({ name: p.name, at: p.at, note: undefined }) as Place);
    // 地標在一般地點裡也有一筆：同名又在附近的只留一個
    const list: Place[] = [];
    for (const p of [...pick(spots.slice(0, lead)), ...out, ...pick(spots.slice(lead, lead + limit))])
      if (!list.some((o) => o.name === p.name && Math.hypot(o.at[0] - p.at[0], o.at[1] - p.at[1]) < 400)) list.push(p);
    return list.slice(0, limit);
  }

  private address(q: string, far: (at: [number, number]) => number, limit: number): Place[] {
    // 縣市可寫可不寫；「新竹市東區」「竹北市」「竹北」都可以
    let rest = q.replace(/^\d{3,6}(?=\D)/, '');
    const county = COUNTY.exec(rest)?.[1] ?? '';
    rest = rest.slice(county.length);
    const town = this.towns.find((t) => rest.startsWith(t)) ?? this.towns.find((t) => t.length > 2 && rest.startsWith(t.slice(0, 2)) && !this.streets.some((s) => s.name.startsWith(rest.slice(0, 3))));
    if (town) rest = rest.slice(rest.startsWith(town) ? town.length : 2);
    const inner = rest.replace(/^[^\d路街段]{1,3}[里村](\d+鄰)?/, '');
    const forms = inner !== rest && inner ? [rest, inner] : [rest];
    for (const form of forms) {
      // 樓層不影響導航
      const m = /^(.*?[^\d之])(\d+(?:之\d+)?)(?:號.*)?$/.exec(form.replace(/(號)(之\d+|\d+樓.*|[一二三四五六七八九十]+樓.*)$/, '$1'));
      const [street, number] = m ? [m[1], m[2]] : [form, null];
      // 「台北101」不是門牌
      if (!street || (number && /^(台北|新北|桃園|新竹|苗栗|台中|彰化|南投|台南|高雄|屏東)市?$/.test(street))) return [];
      const found = this.streets
        .map((s) => ({ s, rank: s.name === street ? 0 : s.name.startsWith(street) ? 1 : s.name.includes(street) ? 2 : 9 }))
        .filter((v) => v.rank < 9 && (!town || v.s.town === town) && (!county || !v.s.city || v.s.city === county))
        .sort((a, b) => a.rank - b.rank || a.s.name.length - b.s.name.length || far(a.s.at) - far(b.s.at));
      if (!found.length) continue;
      if (!number) return found.slice(0, limit).map(({ s }) => ({ name: label(s), at: this.middle(s) }));
      // 「中山路 5」找不到完全相同的路名時，前幾條相似的路都試
      const exact = found.filter((v) => v.rank === 0);
      return (exact.length ? exact : found).slice(0, limit).map(({ s }) => this.house(s, number)).sort((a, b) => Number(!!a.note) - Number(!!b.note));
    }
    // 沒有這條巷子：到巷口附近（巷號就是門牌號）
    const lane = /^(.*?[路街段道])(\d+)巷/.exec(rest);
    if (lane) return this.address(`${county}${town ?? ''}${lane[1]}${lane[2]}號`, far, limit).map((p) => ({ ...p, note: `沒有 ${lane[2]} 巷，帶你到附近` }));
    return [];
  }

  private numbers(s: Street): { n: string; at: [number, number] }[] {
    return s.raw.split(';').map((v) => {
      const [n, dx, dz] = v.split(',');
      return { n: n.replace('-', '之'), at: [s.at[0] + parseInt(dx, 36), s.at[1] + parseInt(dz, 36)] };
    });
  }

  private middle(s: Street): [number, number] {
    const list = this.numbers(s);
    return list[list.length >> 1].at;
  }

  private house(s: Street, number: string): Place {
    const list = this.numbers(s);
    const hit = list.find((v) => v.n === number);
    if (hit) return { name: `${label(s)}${number}號`, at: hit.at };
    // 同一側（單雙號相同）最接近的號碼
    const want = main(number);
    const off = (v: { n: string }) => Math.abs(main(v.n) - want) + (main(v.n) % 2 === want % 2 ? 0 : 1.5);
    const best = list.reduce((a, b) => (off(b) < off(a) ? b : a));
    return { name: `${label(s)}${best.n}號`, at: best.at, note: `沒有 ${number} 號，最近的是 ${best.n} 號` };
  }
}
