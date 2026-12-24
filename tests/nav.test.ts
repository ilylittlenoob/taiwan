import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AddressBook, normal } from '../src/city/search';
import { guidance, straightTo } from '../src/ui/nav';

const dir = 'public/levels/hsinchu/';
const book = new AddressBook(fs.readFileSync(`${dir}address.txt`, 'utf8'), fs.readFileSync(`${dir}places.txt`, 'utf8'), [{ name: '竹東市區', at: [1, 2] }]);

describe('地址搜尋', () => {
  it('讀得到門牌與地點', () => {
    expect(book.size.streets).toBeGreaterThan(9000);
    expect(book.size.places).toBeGreaterThan(20000);
  });

  it('寫法不同也找得到同一個門牌', () => {
    const at = book.search('新竹市東區中華路二段445號')[0];
    expect(at.name).toContain('中華路二段');
    for (const q of ['中華路2段445號', '新竹市 東區 中華路二段 445', '中華路２段４４５號', '300新竹市東區中華路二段445號3樓']) expect(book.search(q)[0].at, q).toEqual(at.at);
    expect(normal('臺北路10-2號')).toBe('台北路10之2號');
  });

  it('沒有這個號碼時找最近的，並說明', () => {
    const r = book.search('中華路二段99999號')[0];
    expect(r.name).toContain('中華路二段');
    expect(r.note).toContain('沒有 99999 號');
  });

  it('「台北101」是地標，不是門牌', () => {
    const b = new AddressBook('#台北市 信義區\n台北路\t1,1\t101,0,0', '', [{ name: '台北101', at: [5, 6] }]);
    expect(b.search('台北101').map((p) => p.name)).toEqual(['台北101']);
    expect(b.search('台北路101號')[0].name).toBe('台北市信義區台北路101號');
  });

  it('沒有這條巷子時到巷口附近', () => {
    expect(book.search('中華路二段9999巷3號')[0].note).toContain('沒有 9999 巷');
  });

  it('路名、地點、找不到', () => {
    expect(book.search('光復路')[0].name).toContain('光復路');
    expect(book.search('竹東市區')[0]).toMatchObject({ name: '竹東市區', at: [1, 2] });
    expect(book.search('巨城')[0].name).toContain('巨城');
    expect(book.search('')).toEqual([]);
    expect(book.search('完全不存在的地方路')).toEqual([]);
  });

  it('夠快：打字時不會卡', () => {
    const t = performance.now();
    for (const q of ['中', '中山路', '中山路100號', '國小', '竹北市光明']) book.search(q);
    expect((performance.now() - t) / 5).toBeLessThan(60);
  });
});

describe('指引', () => {
  const turns = [{ s: 100, text: '右轉', kind: 'right' as const }, { s: 400, text: '左轉', kind: 'left' as const }];
  it('依里程換下一個動作，最後是抵達', () => {
    expect(guidance(turns, 20, 1000, '家', 30)).toMatchObject({ kind: 'right', distance: 80, remain: 980, minutes: 2 });
    expect(guidance(turns, 98, 1000, '家', 30).kind).toBe('left');
    expect(guidance(turns, 500, 1000, '家', 30)).toMatchObject({ kind: 'arrive', distance: 500, text: '抵達家' });
  });
  it('國道快到時提示靠右', () => {
    expect(straightTo({ name: '新竹', s: 9000 }, 0, 90).kind).toBe('straight');
    expect(straightTo({ name: '新竹', s: 9000 }, 8000, 90)).toMatchObject({ kind: 'ramp', distance: 1000 });
  });
});
