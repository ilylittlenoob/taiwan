/**
 * 里程對照：由 data/osm/milestones.json 的台14甲里程牌（每 500 m 一支）校正
 * public/levels/wuling、wuling-full 的 road.json（kms、kmStart、places 的 km）。
 * 遊戲的里程是平滑後的曲線長度（src/levels/RoadPath.ts），比折線長一點，所以沿曲線量，地點的 s 一起校正。
 * 用法：node tools/build-kms.mjs（build-wuling.mjs、build-wuling-full.mjs 重跑之後要再跑一次）
 */
import fs from 'node:fs';
import { CatmullRomCurve3, Vector3 } from 'three';
import { locate, toTm2 } from './geo.mjs';

const stones = JSON.parse(fs.readFileSync('data/osm/milestones.json', 'utf8')).elements
  .filter((e) => e.tags.network === '台14甲線')
  .map((e) => {
    const m = /^(\d+)(?:K\+(\d+)|\.(\d+))?/i.exec((e.tags.distance ?? '').trim());
    return m && { km: +m[1] + (m[2] ? +m[2] / 1000 : m[3] ? +`0.${m[3]}` : 0), at: toTm2(e.lat, e.lon) };
  })
  .filter(Boolean);

for (const id of ['wuling', 'wuling-full']) {
  const file = `public/levels/${id}/road.json`;
  const road = JSON.parse(fs.readFileSync(file, 'utf8'));
  const line = road.points.map(([x, , z]) => [road.origin.x + x, road.origin.y - z]);
  const DIV = 60;
  const curve = new CatmullRomCurve3(road.points.map((p) => new Vector3(...p)), false, 'centripetal');
  const arcs = curve.getLengths((line.length - 1) * DIV);
  const s = line.map((_, i) => arcs[i * DIV]);
  const total = s.at(-1);
  // 路的頭尾以外、離路太遠的不算；順序要對
  const marks = stones
    .map(({ km, at }) => ({ km, ...locate(line, s, at) }))
    .filter((m) => m.d < 30 && m.s > 1 && m.s < total - 1)
    .sort((a, b) => a.s - b.s)
    .filter((m, i, a) => i === 0 || (m.km > a[i - 1].km && Math.abs((m.km - a[i - 1].km) * 1000 - (m.s - a[i - 1].s)) < 250));
  const kmAt = (p) => {
    const i = Math.min(Math.max(1, marks.findIndex((m) => m.s > p) === -1 ? marks.length - 1 : marks.findIndex((m) => m.s > p)), marks.length - 1);
    const [a, b] = [marks[i - 1], marks[i]];
    if (p < a.s) return a.km - (a.s - p) / 1000;
    if (p > b.s) return b.km + (p - b.s) / 1000;
    return a.km + ((p - a.s) / (b.s - a.s)) * (b.km - a.km);
  };
  const kms = [[0, kmAt(0)], ...marks.map((m) => [m.s, m.km]), [total, kmAt(total)]].map(([p, k]) => [+p.toFixed(1), +k.toFixed(3)]);
  console.log(`${id}：里程牌 ${marks.length} 支，${kms[0][1]}K → ${kms.at(-1)[1]}K；原本起點 ${road.kmStart}K`);
  road.kms = kms;
  road.kmStart = Math.max(0, kms[0][1]);
  for (const p of Object.values(road.places)) {
    p.s = +locate(line, s, [road.origin.x + p.at[0], road.origin.y - p.at[1]]).s.toFixed(1);
    p.km = +kmAt(p.s).toFixed(2);
    console.log(`  ${p.name} ${p.km}K`);
  }
  fs.writeFileSync(file, JSON.stringify(road));
}
