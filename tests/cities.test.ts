import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { layoutHome } from '../src/city/home';
import { CITY_IDS, citySetup, type CityId } from '../src/city/landmarks';
import { AddressBook } from '../src/city/search';
import { buildTile, owned } from '../src/city/tile';
import { planRoute } from '../src/levels/cities';
import { loadCityForTest } from './cityData';

/** 每個城市各試一個門牌、一個地點；高樓的下限是天際線裡 20 層以上的棟數 */
const EXPECT: Record<Exclude<CityId, 'hsinchu'>, { address: string; town: string; towers: number }> = {
  taipei: { address: '台北市信義區市府路1號', town: '信義區', towers: 200 },
  taoyuan: { address: '桃園市桃園區縣府路1號', town: '桃園區', towers: 100 },
  taichung: { address: '台中市西屯區台灣大道三段99號', town: '西屯區', towers: 200 },
  tainan: { address: '台南市安平區永華路二段6號', town: '安平區', towers: 5 },
  kaohsiung: { address: '高雄市苓雅區四維三路2號', town: '苓雅區', towers: 100 },
};

describe.each(CITY_IDS.filter((id) => id !== 'hsinchu') as (keyof typeof EXPECT)[])('城市 %s', (id) => {
  const dir = `public/levels/${id}/`;
  const city = loadCityForTest(id);
  const home = layoutHome(city, ...city.info.home);

  it('從車庫開得到國道與每個地區', () => {
    expect(planRoute(city, home, null).gate).not.toBeNull();
    for (const p of city.info.places) {
      const end = planRoute(city, home, null, p.at).points.at(-1)!;
      expect(Math.hypot(end[0] - p.at[0], end[2] - p.at[1]), p.name).toBeLessThan(400);
    }
  }, 60000);

  it('掃描用的路線都是有的地區', () => {
    const names = new Set(city.info.places.map((p) => p.name));
    for (const [a, b] of citySetup(id).drives) for (const n of [a, b]) if (n !== null) expect(names.has(n), n).toBe(true);
  });

  it('門牌找得到，地點就在地圖裡', () => {
    const book = new AddressBook(fs.readFileSync(`${dir}address.txt`, 'utf8'), fs.readFileSync(`${dir}places.txt`, 'utf8'));
    const { address, town } = EXPECT[id];
    const hit = book.search(address)[0];
    expect(hit.name).toContain(town);
    expect(hit.note).toBeUndefined();
    const [x0, z0, x1, z1] = city.info.bounds;
    expect(hit.at[0] > x0 && hit.at[0] < x1 && hit.at[1] > z0 && hit.at[1] < z1).toBe(true);
    expect(book.size.streets).toBeGreaterThan(3000);
  });

  it('有高樓；起點那一格做得出街道與建築', () => {
    const sky = fs.readFileSync(`${dir}skyline.bin`);
    let n = 0;
    for (let k = 0; k < sky.length; k += 16) if (sky.readInt16LE(k + 10) >= 20) n++;
    expect(n).toBeGreaterThan(EXPECT[id].towers);
    const { bounds, tile } = city.info;
    const [i, j] = [Math.floor((home.x - bounds[0]) / tile), Math.floor((home.z - bounds[1]) / tile)];
    const data = JSON.parse(fs.readFileSync(`${dir}t/${i}_${j}.json`, 'utf8'));
    const { meshes } = buildTile(city, i, j, data, owned(city, i, j), 'base');
    for (const k of ['ground', 'road', 'walls'] as const) expect(meshes[k]!.index.length, k).toBeGreaterThan(300);
  });
});

describe('穿山隧道', () => {
  const city = loadCityForTest('taipei');
  const bores = city.edges.filter((e) => e.tunnel);

  it('自強、辛亥、康樂隧道都在，山維持原本的高度', () => {
    for (const n of ['自強隧道', '辛亥隧道', '康樂隧道']) expect(bores.some((e) => e.name === n), n).toBe(true);
    for (const e of bores.filter((q) => q.length > 60)) {
      const p = city.at(e, e.length / 2);
      expect(city.ground(p.x, p.z).y - p.y, `${e.name}（${p.x.toFixed(0)}, ${p.z.toFixed(0)}）`).toBeGreaterThan(4);
    }
  });

  it('隧道裡坡度平緩，不會爬上山頂', () => {
    for (const e of bores) for (let s = 0; s + 20 < e.length; s += 20) expect(Math.abs(city.at(e, s + 20).y - city.at(e, s).y) / 20, e.name).toBeLessThan(0.14);
  });
});
