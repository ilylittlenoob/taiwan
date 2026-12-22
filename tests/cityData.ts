import fs from 'node:fs';
import { City, type CityInfo, type CityRoads } from '../src/city/CityData';

const dir = 'public/levels/hsinchu/';
/** 測試用：從磁碟讀新竹的道路與地形 */
export function loadCityForTest(): City {
  const json = <T>(f: string) => JSON.parse(fs.readFileSync(dir + f, 'utf8')) as T;
  const bin = fs.readFileSync(`${dir}heights.bin`);
  return new City(json<CityInfo>('city.json'), json<CityRoads>('roads.json'), new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2));
}
