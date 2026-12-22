// 國道關卡的 OSM 原始資料：國1、國3 主線（含高架）、交流道匝道、交流道節點、服務區、收費門架、測速照相。
// 只下載並快取到 data/osm/highway-*.json；之後由 build-highway.mjs 處理。node tools/fetch-highway.mjs [--refresh]
import { overpass } from './geo.mjs';

const refresh = process.argv.includes('--refresh');
const TW = '21.8,119.9,25.4,122.1';
const jobs = [
  ['highway-main', `[out:json][timeout:180];way["highway"="motorway"]["ref"~"^(1|3)$"](${TW});out geom tags;`],
  ['highway-links', `[out:json][timeout:180];way["highway"="motorway_link"](${TW});out geom tags;`],
  ['highway-points', `[out:json][timeout:180];(node["highway"~"^(motorway_junction|speed_camera|toll_gantry)$"](${TW});nwr["highway"~"^(services|rest_area)$"](${TW});node["barrier"="toll_booth"](${TW}););out center tags;`],
  ['highway-structures', `[out:json][timeout:180];way["highway"="motorway"]["ref"~"^(1|3)$"]["bridge"](${TW});out ids tags;way["highway"="motorway"]["ref"~"^(1|3)$"]["tunnel"](${TW});out ids tags;way["barrier"="wall"]["wall"="noise_barrier"](${TW});out geom tags;`],
];
for (const [name, q] of jobs) {
  const d = await overpass(q, `data/osm/${name}.json`, refresh);
  console.log(`${name}：${d.elements.length} 筆`);
}
