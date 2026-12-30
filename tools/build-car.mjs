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
    const own = [...(shared ? ['--car', car] : []), '--lod', String(lod), '--out', raw];
    const p = blender ? spawn(blender, ['-b', '-P', script, '--', ...own]) : spawn(python, [script, ...own]);
    let log = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (log += d));
    p.on('error', fail);
    p.on('close', (code) => (code || /Traceback|變成空的/.test(log) ? fail(new Error(log.slice(-3000))) : ok(raw)));
  });

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);

/** 場景裡實際畫出來的三角形（同一個網格用四次算四次） */
const count = (doc) => {
  let n = 0;
  for (const node of doc.getRoot().listNodes()) for (const p of node.getMesh()?.listPrimitives() ?? []) n += p.getIndices().getCount() / 3;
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
 * 減面：誤差連法線一起算。只看位置的話，平坦鈑件上的點會被大量合併，
 * 剩下的長三角形拿到切口的法線，縫邊就會出現破碎的反光。
 */
const NORMAL_WEIGHT = 0.05;
/** 車身鈑件是大片的光滑曲面，反光最明顯，保留得更細 */
const PANEL = /^(paint_|carbon|gloss_black|glass)/;
const PANEL_WEIGHT = 0.6;
const simplify = (error) => (doc) => {
  for (const mesh of doc.getRoot().listMeshes())
    for (const p of mesh.listPrimitives()) {
      const [pos, normal, index] = [p.getAttribute('POSITION'), p.getAttribute('NORMAL'), p.getIndices()];
      if (!pos || !normal || !index) continue;
      const w = PANEL.test(p.getMaterial()?.getName() ?? '') ? PANEL_WEIGHT : NORMAL_WEIGHT;
      const [out] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(index.getArray()), pos.getArray(), 3, normal.getArray(), 3, [w, w, w], null, 0, error);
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
    // 找出剛好達到目標面數的容許誤差（相對於各零件的大小）
    let lo = 0;
    let hi = 0.03;
    for (let i = 0; i < 9; i++) {
      const mid = i ? (lo + hi) / 2 : 0.002;
      const d = await read();
      await d.transform(strip, dedup({ keepUniqueNames: true }), weld(), simplify(mid));
      if (count(d) > TARGET[lod]) lo = mid;
      else {
        hi = mid;
        doc = d;
      }
    }
    console.log(`  第 ${lod} 級減面誤差 ${(hi * 100).toFixed(3)}%`);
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
