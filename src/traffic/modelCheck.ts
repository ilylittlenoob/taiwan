import type * as THREE from 'three';
import { bakedGeometry, LampKind, LODS } from './baked';
import { MODEL_LIST, MODELS, type ModelId } from './models';

/**
 * AI 車模型的破圖檢查（npm run scan-cars；tests/modelCheck.test.ts 要求紅色 0）。純計算，三級精細度都查：
 * - normal：從前後左右上看過去，第一個碰到的地方法線要朝外，否則是一塊黑
 * - hole：從前後左右看，車身輪廓裡不可以有洞
 * - lamp：頭燈、尾燈、方向燈左右都要有，前後位置正確
 * - size：外型和碰撞用的尺寸相同，輪胎要著地
 */
export interface ModelIssue {
  model: ModelId;
  level: 'red' | 'yellow';
  kind: 'normal' | 'hole' | 'lamp' | 'size';
  detail: string;
}

const VIEWS = [
  { name: '車尾', axis: 2, sign: -1 },
  { name: '車頭', axis: 2, sign: 1 },
  { name: '左側', axis: 0, sign: 1 },
  { name: '右側', axis: 0, sign: -1 },
  { name: '上方', axis: 1, sign: 1 },
] as const;
/** 朝內的取樣點最多佔多少：細縫、水箱罩、輪圈內側，和幾乎側對著鏡頭的邊緣；這個比例以內實際看過都看不出來 */
const BACK = [0.04, 0.075, 0.08];

export function checkModel(id: ModelId, lod: number, geo: THREE.BufferGeometry = bakedGeometry(id, lod)): ModelIssue[] {
  const spec = MODELS[id];
  const issues: ModelIssue[] = [];
  const add = (level: ModelIssue['level'], kind: ModelIssue['kind'], detail: string) => issues.push({ model: id, level, kind, detail: `第 ${lod} 級：${detail}` });
  const pos = geo.attributes.position.array as Float32Array;
  const normal = geo.attributes.normal;
  const mat = geo.attributes.aMat;
  const index = geo.index!.array;
  const tris = index.length / 3;

  // ── 各方向的射線 ──
  const max = [0, 0, 0];
  let low = Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    for (let a = 0; a < 3; a++) max[a] = Math.max(max[a], Math.abs(pos[i + a]));
    low = Math.min(low, pos[i + 1]);
  }
  const N = 64;
  for (const { name, axis, sign } of VIEWS) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    const [u0, v0] = [u, v].map((a) => (a === 1 ? 0 : -max[a]));
    const [du, dv] = [(max[u] - u0) / N, (max[v] - v0) / N];
    const depth = new Float32Array(N * N).fill(-Infinity);
    const out = new Int8Array(N * N);
    for (let t = 0; t < tris; t++) {
      const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
      const [au, av] = [pos[a + u], pos[a + v]];
      const [bu, bv, cu, cv] = [pos[b + u] - au, pos[b + v] - av, pos[c + u] - au, pos[c + v] - av];
      const det = bu * cv - cu * bv;
      if (Math.abs(det) < 1e-10) continue;
      // 只看這個三角形蓋到的格子；取樣點錯開半格，不會剛好落在邊上
      const span = (lo: number, hi: number, o: number, d: number) => [Math.max(0, Math.ceil((lo - o) / d - 0.4837)), Math.min(N - 1, Math.floor((hi - o) / d - 0.4837))];
      const [i0, i1] = span(au + Math.min(0, bu, cu), au + Math.max(0, bu, cu), u0, du);
      const [j0, j1] = span(av + Math.min(0, bv, cv), av + Math.max(0, bv, cv), v0, dv);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const [pu, pv] = [u0 + (i + 0.4837) * du - au, v0 + (j + 0.4837) * dv - av];
          const s = (pu * cv - cu * pv) / det;
          const q = (bu * pv - pu * bv) / det;
          if (s < 0 || q < 0 || s + q > 1) continue;
          const w = sign * (pos[a + axis] + s * (pos[b + axis] - pos[a + axis]) + q * (pos[c + axis] - pos[a + axis]));
          if (w <= depth[i * N + j]) continue;
          depth[i * N + j] = w;
          // 材質是雙面、亮暗看頂點法線：法線背對鏡頭才會變成黑塊
          const f = normal.array as Int8Array;
          const n = f[(a / 3) * 4 + axis] * (1 - s - q) + f[(b / 3) * 4 + axis] * s + f[(c / 3) * 4 + axis] * q;
          out[i * N + j] = n * sign > -12 ? 1 : -1;
        }
    }
    // 上下左右 10 格內都有東西
    const ring = (i: number, j: number) => [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([a, b]) => {
      for (let k = 1; k <= 10; k++) {
        const [x, y] = [i + a * k, j + b * k];
        if (x < 0 || y < 0 || x >= N || y >= N) return false;
        if (out[x * N + y]) return true;
      }
      return false;
    });
    let [seen, back, hole, where, gap] = [0, 0, 0, '', ''];
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++) {
        const at = () => `(${(u0 + (i + 0.5) * du).toFixed(2)}, ${(v0 + (j + 0.5) * dv).toFixed(2)})`;
        const o = out[i * N + j];
        if (o) seen++;
        if (o < 0) {
          back++;
          where ||= at();
        }
        // 四面不遠處都有東西、自己卻是空的（車底、輪拱裡的空隙不算）
        const up = axis === 1 ? 0 : u === 1 ? u0 + i * du : v0 + j * dv;
        if (!o && i && j && i < N - 1 && j < N - 1 && (axis === 1 || up > spec.height * (axis ? 0.3 : 0.5)) && ring(i, j)) {
          hole++;
          gap ||= at();
        }
      }
    if (back > seen * BACK[lod]) add('red', 'normal', `${name}有 ${back}／${seen} 個取樣點的法線朝內 ${where}`);
    // 後照鏡支架、貨架本來就是空的，燈座邊角、鈑件縫正側面剛好對穿也看不出來
    if (hole > 18) add('red', 'hole', `${name}有 ${hole} 個洞 ${gap}`);
  }

  // ── 車燈 ──
  for (const [name, kind, dir] of [['尾燈', LampKind.Tail, -1], ['頭燈', LampKind.Head, 1], ['方向燈', LampKind.Turn, 0]] as const)
    for (const side of [-1, 1]) {
      let n = 0;
      for (let i = 0; i < mat.count; i++) if (Math.round((mat.getZ(i) * 255) / 40) === kind && pos[i * 3] * side > 0.1 && (!dir || pos[i * 3 + 2] * dir > 0)) n++;
      if (n < 3 && (lod < 2 || dir)) add('red', 'lamp', `${side > 0 ? '左' : '右'}側沒有${name}`);
    }

  // ── 尺寸 ──
  if (Math.abs(max[2] * 2 - spec.length) > 0.3) add('red', 'size', `長 ${(max[2] * 2).toFixed(2)} m，設定是 ${spec.length}`);
  if (max[0] * 2 < spec.width - 0.05 || max[0] * 2 > spec.width + 0.55) add('red', 'size', `寬（含後照鏡）${(max[0] * 2).toFixed(2)} m，設定是 ${spec.width}`);
  if (Math.abs(max[1] - spec.height) > 0.12) add('red', 'size', `高 ${max[1].toFixed(2)} m，設定是 ${spec.height}`);
  if (Math.abs(low) > 0.02) add('red', 'size', `最低點離地 ${(low * 100).toFixed(1)} cm`);
  return issues;
}

export const checkModels = (): ModelIssue[] => MODEL_LIST.flatMap((id) => Array.from({ length: LODS }, (_, lod) => checkModel(id, lod)).flat());
