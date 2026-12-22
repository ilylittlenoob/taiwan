import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Level } from '../src/levels/Level';
import { scanLevel } from '../src/levels/scan/scan';
import { TEST_LEVEL } from '../src/levels/testTrack';
import { buildWuling, type WulingRoad } from '../src/levels/wuling';

// 和 npm run scan 的第一層相同：地形、物件、接縫、碰撞體都不能有紅色問題
const dir = 'public/levels/wuling/';
const bin = fs.readFileSync(`${dir}heightmap.bin`);
const wuling = buildWuling(JSON.parse(fs.readFileSync(`${dir}road.json`, 'utf8')) as WulingRoad, new Uint16Array(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));

describe('關卡掃描', () => {
  for (const def of [wuling, TEST_LEVEL]) {
    it(`${def.name}：沒有紅色問題`, () => {
      const level = new Level(def);
      const r = scanLevel(def, { road: level.road, terrain: level.terrain, edges: level.edges, corridor: level.corridor });
      const red = r.issues.filter((i) => i.severity === 'red');
      expect(red.map((i) => `${Math.round(i.s)} m ${i.type}：${i.detail}`)).toEqual([]);
    }, 30000);
  }
});
