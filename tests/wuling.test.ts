import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RoadPath } from '../src/levels/RoadPath';
import { findCurves, planEdges, planProps, type Side } from '../src/levels/roadside';
import { shadedIce, TerrainField } from '../src/levels/TerrainField';
import { buildWuling, type WulingRoad } from '../src/levels/wuling';
import { autopilot, rig } from './helpers';

const dir = 'public/levels/wuling/';
const data = JSON.parse(fs.readFileSync(`${dir}road.json`, 'utf8')) as WulingRoad;
const bin = fs.readFileSync(`${dir}heightmap.bin`);
const level = buildWuling(data, new Uint16Array(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
const road = new RoadPath(level.points, level.closed);
const terrain = new TerrainField(road, level);
const n = road.samples.length;

describe('武嶺真實道路（台14甲）', () => {
  it('從鳶峰爬升到武嶺，里程與海拔和實地相符', () => {
    const top = Math.max(...road.samples.map((p) => p.y)) + level.baseAltitude!;
    expect(top).toBeGreaterThan(3255);
    expect(top).toBeLessThan(3285);
    expect(level.baseAltitude!).toBeGreaterThan(2700);
    expect(level.kmStart! + road.length / 1000).toBeCloseTo(31.7, 0);
  });

  it('坡度與彎道半徑在公路的合理範圍', () => {
    let grade = 0;
    for (let i = 1; i < n; i++) grade = Math.max(grade, Math.abs(road.at(i).y - road.at(i - 1).y) / 2);
    expect(grade).toBeLessThan(0.16);
    expect(1 / Math.max(...road.samples.map((p) => Math.abs(p.k)))).toBeGreaterThan(9);
  });

  it('山峰高度與公告值相差 15 m 以內', () => {
    const known: Record<string, number> = { 合歡山主峰: 3417, 奇萊北峰: 3607 };
    for (const p of data.peaks) if (known[p.name]) expect(Math.abs(p.elevation - known[p.name])).toBeLessThan(15);
    // 東方應該比西方高：奇萊連峰在東邊
    expect(data.peaks.find((p) => p.name === '奇萊北峰')!.at[0]).toBeGreaterThan(road.at(n - 1).x);
  });

  it('地形網格不會蓋住路面', () => {
    let worst = -Infinity;
    for (let i = 0; i < n; i += 3)
      for (const off of [-5, 0, 5]) {
        const [x, y, z] = road.point(i, off);
        worst = Math.max(worst, terrain.meshHeight(x, z) - y);
      }
    expect(worst).toBeLessThan(-0.05);
  });

  it('自動駕駛能從鳶峰開到武嶺，不碰護欄', async () => {
    const r = await rig(level);
    const { travelled, maxOff } = autopilot(r, n - 40, 900);
    expect(travelled).toBeGreaterThanOrEqual(n - 40);
    expect(r.hits()).toBe(0);
    expect(maxOff).toBeLessThan(2.2);
  }, 60000);
});

describe('路邊設施自動配置', () => {
  const edges = { [-1]: planEdges(road, terrain, -1, true), 1: planEdges(road, terrain, 1, true) } as Record<Side, ReturnType<typeof planEdges>>;
  const ice = shadedIce(road, terrain);
  const props = planProps(road, level, { edges, ice });

  it('護欄、混凝土護欄與駁坎都有出現', () => {
    const kinds = new Set([...edges[1].kinds, ...edges[-1].kinds]);
    for (const k of ['rail', 'wall', 'concrete']) expect(kinds).toContain(k);
  });

  it('每公里都有里程牌', () => {
    expect(props.filter((p) => p.kind === 'km').map((p) => p.text)).toEqual(['25', '26', '27', '28', '29', '30', '31']);
  });

  it('反光鏡在彎道外側', () => {
    const mirrors = props.filter((p) => p.kind === 'mirror');
    expect(mirrors.length).toBeGreaterThan(5);
    expect(mirrors.length).toBeLessThanOrEqual(findCurves(road).length);
    for (const m of mirrors) expect(m.side).toBe(road.at(m.index).k > 0 ? -1 : 1);
  });

  it('只有背陽路段結冰', () => {
    const icy = ice.filter((v) => v > 0.5).length / ice.length;
    expect(icy).toBeGreaterThan(0.03);
    expect(icy).toBeLessThan(0.6);
  });

  it('告示牌種類齊全', () => {
    const kinds = new Set(props.map((p) => p.kind));
    for (const k of ['km', 'winding', 'rockfall', 'ice', 'trail', 'mirror']) expect(kinds).toContain(k);
  });
});
