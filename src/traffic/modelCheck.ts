import { LAMP_PROUD, MODEL_LIST, MODELS, modelGeometry, surfaceZ, type ModelGeometry, type ModelId } from './models';

/**
 * AI 車模型的破圖檢查（npm run scan-cars；tests/modelCheck.test.ts 要求紅色 0）。純計算：
 * - closed：每個零件都要封口（每條邊兩側都有面、方向一致）
 * - normal：從前後左右上看過去，第一個碰到的面要朝外，否則會被背面剔除而看穿
 * - zfight：看得到的兩個面相距不可小於 1 mm
 * - tail：從正後方看，車尾要整片有面，並有牌照
 * - lamp：車燈不可懸空、不可和車身共平面，也不可超出車身輪廓
 * - size：外型不可超出碰撞用的尺寸，輪胎要著地
 */
export interface ModelIssue {
  model: ModelId;
  level: 'red' | 'yellow';
  kind: 'closed' | 'normal' | 'zfight' | 'tail' | 'lamp' | 'size';
  detail: string;
}

const VIEWS = [
  { name: '車尾', axis: 2, sign: -1 },
  { name: '車頭', axis: 2, sign: 1 },
  { name: '左側', axis: 0, sign: 1 },
  { name: '右側', axis: 0, sign: -1 },
  { name: '上方', axis: 1, sign: 1 },
] as const;

export function checkModel(id: ModelId, geo: ModelGeometry = modelGeometry(id)): ModelIssue[] {
  const spec = MODELS[id];
  const issues: ModelIssue[] = [];
  const add = (level: ModelIssue['level'], kind: ModelIssue['kind'], detail: string) => issues.push({ model: id, level, kind, detail });
  const pos = [...geo.paint.attributes.position.array, ...geo.trim.attributes.position.array];
  const tris = pos.length / 9;
  const shade = [...geo.paint.attributes.color.array, ...geo.trim.attributes.color.array];

  // ── 封口：有向邊要成對 ──
  const edges = new Map<string, number>();
  const key = (i: number) => `${Math.round(pos[i] * 5000)},${Math.round(pos[i + 1] * 5000)},${Math.round(pos[i + 2] * 5000)}`;
  for (let t = 0; t < tris; t++) {
    const k = [key(t * 9), key(t * 9 + 3), key(t * 9 + 6)];
    for (let j = 0; j < 3; j++) {
      const a = k[j];
      const b = k[(j + 1) % 3];
      if (a === b) continue;
      const [e, d] = a < b ? [`${a}|${b}`, 1] : [`${b}|${a}`, -1];
      edges.set(e, (edges.get(e) ?? 0) + d);
    }
  }
  const open = [...edges.values()].filter((n) => n !== 0).length;
  if (open) add('red', 'closed', `有 ${open} 條邊沒有封口`);

  // ── 各方向的射線：依深度排序碰到的面 ──
  const max = [0, 0, 0];
  let low = Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    for (let a = 0; a < 3; a++) max[a] = Math.max(max[a], Math.abs(pos[i + a]));
    low = Math.min(low, pos[i + 1]);
  }
  for (const { name, axis, sign } of VIEWS) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    const range = (a: number) => (a === 1 ? [0, max[1]] : [-max[a], max[a]]);
    const [u0, u1] = range(u);
    const [v0, v1] = range(v);
    const N = 40;
    let back = 0;
    let fight = 0;
    let where = '';
    for (let iu = 0; iu < N; iu++)
      for (let iv = 0; iv < N; iv++) {
        // 錯開半格，不會剛好落在邊上
        const pu = u0 + ((iu + 0.4837) / N) * (u1 - u0);
        const pv = v0 + ((iv + 0.5171) / N) * (v1 - v0);
        const hits: { d: number; out: boolean; shade: number; flat: number }[] = [];
        for (let t = 0; t < tris; t++) {
          const o = t * 9;
          const au = pos[o + u], av = pos[o + v];
          const bu = pos[o + 3 + u] - au, bv = pos[o + 3 + v] - av;
          const cu = pos[o + 6 + u] - au, cv = pos[o + 6 + v] - av;
          const det = bu * cv - cu * bv;
          if (Math.abs(det) < 1e-10) continue;
          const s = ((pu - au) * cv - cu * (pv - av)) / det;
          const q = (bu * (pv - av) - (pu - au) * bv) / det;
          if (s < 0 || q < 0 || s + q > 1) continue;
          const w = pos[o + axis];
          // det 的正負就是法線在這個軸上的方向（u、v、axis 是右手系）
          hits.push({ d: sign * (w + s * (pos[o + 3 + axis] - w) + q * (pos[o + 6 + axis] - w)), out: det * sign > 0, shade: shade[o], flat: t });
        }
        if (!hits.length) continue;
        hits.sort((a, b) => b.d - a.d);
        const at = `(${[pu, pv].map((x) => x.toFixed(2)).join(', ')})`;
        if (!hits[0].out) {
          back++;
          where ||= at;
        }
        // 兩個都朝外、顏色不同、幾乎同深度：會閃爍
        const second = hits.find((h, i) => i > 0 && h.out && h.shade !== hits[0].shade);
        if (hits[0].out && second && hits[0].d - second.d < 0.001) {
          fight++;
          where ||= at;
        }
      }
    if (back) add('red', 'normal', `${name}有 ${back} 個取樣點的面朝內，會看穿 ${where}`);
    if (fight) add('red', 'zfight', `${name}有 ${fight} 個取樣點兩個面相距不到 1 mm ${where}`);
  }

  // ── 車尾：整片都要在車尾端，不可從缺口看到車內 ──
  const plate = geo.trim.attributes;
  let hasPlate = false;
  for (let i = 0; i < plate.position.count; i++) if (Math.abs(plate.color.getX(i) - 0.9) < 1e-3 && plate.position.getZ(i) < -spec.length / 2) hasPlate = true;
  if (!hasPlate) add('red', 'tail', '車尾沒有牌照');
  let hole = 0;
  for (let x = -0.6; x <= 0.601; x += 0.1) {
    const z = surfaceZ(pos, x * (spec.width / 2), geo.lamps.tail.y, -1);
    if (z === null || z > -spec.length / 2 + 0.12) hole++;
  }
  if (hole) add('red', 'tail', `尾燈高度的車尾有 ${hole} 處缺口`);

  // ── 車燈 ──
  for (const [name, l, dir] of [['尾燈', geo.lamps.tail, -1], ['頭燈', geo.lamps.head, 1]] as const) {
    const face = dir * l.z + l.d / 2;
    for (const i of [-0.49, 0, 0.49])
      for (const j of [-0.49, 0, 0.49])
        for (const side of [-1, 1]) {
          const z = surfaceZ(pos, side * (l.x + i * l.w), l.y + j * l.h, dir);
          if (z === null) add('red', 'lamp', `${name}超出車身輪廓`);
          else if (face - dir * z < 0.005) add('red', 'lamp', `${name}和車身太近（${((face - dir * z) * 1000).toFixed(0)} mm）`);
          else if (face - l.d > dir * z + 0.001) add('red', 'lamp', `${name}懸空`);
        }
    if (l.d > LAMP_PROUD + 0.2) add('yellow', 'lamp', `${name}跨過太斜的表面（厚 ${(l.d * 100).toFixed(0)} cm）`);
  }

  // ── 尺寸 ──
  if (max[2] > spec.length / 2 + 0.12) add('red', 'size', '長度超出碰撞體');
  if (max[1] > spec.height + 0.25) add('red', 'size', '高度超出碰撞體');
  if (Math.abs(low) > 0.01) add('red', 'size', `最低點離地 ${(low * 100).toFixed(1)} cm`);
  return issues.filter((a, i) => issues.findIndex((b) => b.detail === a.detail) === i);
}

export const checkModels = (): ModelIssue[] => MODEL_LIST.flatMap((id) => checkModel(id));
