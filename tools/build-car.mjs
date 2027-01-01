// 用 Blender 產生車輛模型：node tools/build-car.mjs yoruha [--python 路徑 | --blender 路徑] [--lod 0,1]
// 四級精細度同時建模 → 減面到目標面數 → meshopt 壓縮 → public/models/<車>-<級>.glb
// Blender 兩種來源都可以：pip install bpy 的 Python（--python，或環境變數 BPY_PYTHON），或安裝好的 Blender（--blender，或 BLENDER）
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { compactPrimitive, dedup, prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';

/** 各級的面數（三角形）：0 玩家近看、1 高、2 中、3 手機 */
const TARGET = [440_000, 160_000, 70_000, 31_000];
const root = path.join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const car = args[0];
if (!car || car.startsWith('-')) throw new Error('要指定車款，例如 node tools/build-car.mjs yoruha');
const blender = opt('--blender', process.env.BLENDER);
const python = opt('--python', process.env.BPY_PYTHON ?? 'python3');
const lods = opt('--lod', '0,1,2,3').split(',').map(Number);
// 四台原創車各有自己的腳本；一般車款共用 street.py，造型在 street_cars.py
const own = path.join(root, 'tools/blender', `${car}.py`);
const shared = !existsSync(own);
const script = shared ? path.join(root, 'tools/blender/street.py') : own;
const temp = path.join(root, 'data/models');
await mkdir(temp, { recursive: true });
await mkdir(path.join(root, 'public/models'), { recursive: true });

if (shared) execFileSync('node', [path.join(root, 'tools/car-specs.mjs'), path.join(temp, 'cars.json')], { stdio: 'inherit' });

const run = (lod) =>
  new Promise((ok, fail) => {
    const raw = path.join(temp, `${car}-${lod}.glb`);
    // 最低一級由第 2 級的模型減下來：直接建的話車殼切得太粗，貼合的飾條、窗框會穿出來
    const own = [...(shared ? ['--car', car] : []), '--lod', String(Math.min(lod, 2)), '--out', raw];
    const p = blender ? spawn(blender, ['-b', '-P', script, '--', ...own]) : spawn(python, [script, ...own]);
    let log = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (log += d));
    p.on('error', fail);
    p.on('close', (code) => (code || /Traceback|變成空的/.test(log) ? fail(new Error(log.slice(-3000))) : ok(raw)));
  });

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);

/** 場景裡實際畫出來的三角形（同一個網格用四次算四次）。改裝車的零件（part_類別_編號）同一類只會顯示一個，取平均 */
const count = (doc) => {
  const nodes = doc.getRoot().listNodes();
  const kinds = {};
  const slot = (node) => {
    for (let p = node; p; p = p.getParentNode()) {
      const m = /^part_([a-z]+)_(\d+)/.exec(p.getName());
      if (m) return m;
    }
    return null;
  };
  for (const node of nodes) {
    const m = /^part_([a-z]+)_(\d+)/.exec(node.getName());
    if (m) kinds[m[1]] = Math.max(kinds[m[1]] ?? 0, +m[2]);
  }
  let n = 0;
  for (const node of nodes) {
    const m = node.getMesh() && slot(node);
    const k = m ? (m[1] === 'rim' ? 4 : 1) / kinds[m[1]] : 1;
    for (const p of node.getMesh()?.listPrimitives() ?? []) n += (p.getIndices().getCount() / 3) * k;
  }
  return n;
};

/** 沒有貼圖的材質不需要 UV；螢幕的貼圖是遊戲執行時才接上，要留著 */
const strip = (doc) => {
  for (const mesh of doc.getRoot().listMeshes())
    for (const p of mesh.listPrimitives()) {
      const m = p.getMaterial();
      if (!m || m.getBaseColorTexture() || m.getNormalTexture() || /_screen$/.test(m.getName())) continue;
      p.setAttribute('TEXCOORD_0', null);
    }
};

/**
 * 減面：容許誤差是公尺（不是相對於零件大小：車殼長 4.7 m，1% 就是 5 公分，貼在上面的飾條、側板會穿出來）。
 * 誤差連法線一起算：只看位置的話，平坦鈑件上的點會被大量合併，縫邊就會出現破碎的反光。
 * 權重太低時鈑件上會長出尖刺狀的破面（0.03 比 0.3 多出 40 倍的面積）。
 */
const NORMAL_WEIGHT = [0.1, 0.08, 0.05, 0.05];
/** 車身鈑件是大片的光滑曲面，反光最明顯，保留得更細 */
const PANEL = /^(paint_|carbon|gloss_black|glass|armour|mil_panel|stripe|trim_black)/;
const PANEL_WEIGHT = [0.3, 0.3, 0.25, 0.25];
/** 內裝只有近看才看得到，可以粗一點 */
const INNER = /^(leather|strap|fabric|carpet|interior|suede|liner|brushed|gunmetal|heat)/;
/** 各級車殼的誤差上限（公尺），其他外觀零件減半（車牌、飾條一層只有 1～3 mm 厚）：寧可超過目標面數，零件也不可以互相穿出 */
const CAP = [0.0002, 0.0005, 0.0009, 0.002];
const simplify = (error, lod) => (doc) => {
  for (const mesh of doc.getRoot().listMeshes())
    for (const p of mesh.listPrimitives()) {
      const [pos, normal, index] = [p.getAttribute('POSITION'), p.getAttribute('NORMAL'), p.getIndices()];
      if (!pos || !normal || !index) continue;
      const name = p.getMaterial()?.getName() ?? '';
      // 車牌、螢幕不減：圖案會跟著扯歪
      if (/plate|_screen$/.test(name)) continue;
      const w = PANEL.test(name) ? PANEL_WEIGHT[lod] : INNER.test(name) ? 0.01 : NORMAL_WEIGHT[lod];
      const [out] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(index.getArray()), pos.getArray(), 3, normal.getArray(), 3, [w, w, w], null, 0, error * (INNER.test(name) ? 3 : /^paint_/.test(name) ? 1 : 0.5), ['ErrorAbsolute']);
      if (!out.length) continue;
      p.setIndices(doc.createAccessor().setType('SCALAR').setArray(out).setBuffer(index.getBuffer()));
      compactPrimitive(p);
    }
};

async function pack(lod) {
  const raw = await run(lod);
  const read = async () => (await io.read(raw)).setLogger(new Logger(Logger.Verbosity.ERROR));
  let doc = await read();
  await doc.transform(strip, dedup({ keepUniqueNames: true }), weld());
  const before = count(doc);
  if (before > TARGET[lod]) {
    // 找出剛好達到目標面數的容許誤差；到了上限還超過目標就停在上限
    let [lo, hi] = [0, CAP[lod]];
    for (let i = 0; i < 6; i++) {
      const mid = i ? (lo + hi) / 2 : hi;
      const d = await read();
      await d.transform(strip, dedup({ keepUniqueNames: true }), weld(), simplify(mid, lod));
      const over = count(d) > TARGET[lod];
      if (!i || !over) doc = d;
      if (!i && over) break;
      if (over) lo = mid;
      else hi = mid;
    }
    console.log(`  第 ${lod} 級減面誤差 ${(hi * 1000).toFixed(2)} mm`);
  }
  await doc.transform(prune({ keepLeaves: true, keepAttributes: true }), reorder({ encoder: MeshoptEncoder }),
    // 位置保持浮點數：量化後的縮放會放在節點上，遊戲的輪胎變形 shader 需要沒有縮放的節點
    quantize({ pattern: /^(NORMAL|TANGENT)$/, quantizeNormal: 12 }));
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  const out = path.join(root, 'public/models', `${car}-${lod}.glb`);
  await io.write(out, doc);
  console.log(`${path.relative(root, out)}：${Math.round(before / 1000)}k → ${Math.round(count(doc) / 1000)}k 面，${Math.round((await stat(out)).size / 1024)} KB`);
}
await Promise.all(lods.map(pack));
if (!args.includes('--keep')) for (const lod of lods) await rm(path.join(temp, `${car}-${lod}.glb`), { force: true });
