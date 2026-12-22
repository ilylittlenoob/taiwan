import fs from 'node:fs';
import { RoadPath } from '../src/levels/RoadPath';
import { buildWuling, type WulingRoad } from '../src/levels/wuling';

export function road(): RoadPath {
  const dir = 'public/levels/wuling/';
  const data = JSON.parse(fs.readFileSync(`${dir}road.json`, 'utf8')) as WulingRoad;
  const bin = fs.readFileSync(`${dir}heightmap.bin`);
  const level = buildWuling(data, new Uint16Array(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
  return new RoadPath(level.points, level.closed);
}
