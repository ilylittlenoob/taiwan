import fs from 'node:fs';
import { City, type CityInfo, type CityRoads } from '../src/city/CityData';
import { joinRoutes } from '../src/city/load';

/** 測試用：從磁碟讀城市的道路與地形 */
export function loadCityForTest(id = 'hsinchu'): City {
  const dir = `public/levels/${id}/`;
  const json = <T>(f: string) => JSON.parse(fs.readFileSync(dir + f, 'utf8')) as T;
  const bin = fs.readFileSync(`${dir}heights.bin`);
  return joinRoutes(new City(json<CityInfo>('city.json'), json<CityRoads>('roads.json'), new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2)));
}
