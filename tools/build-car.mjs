// 用 Blender 產生車輛模型：node tools/build-car.mjs yoruha [--python 路徑 | --blender 路徑] [--lod 0,1]
// 四級精細度同時建模 → 減面到目標面數 → meshopt 壓縮 → public/models/<車>-<級>.glb
// Blender 兩種來源都可以：pip install bpy 的 Python（--python，或環境變數 BPY_PYTHON），或安裝好的 Blender（--blender，或 BLENDER）
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, quantize, reorder, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { spawn } from 'node:child_process';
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
const script = path.join(root, 'tools/blender', `${car}.py`);
const temp = path.join(root, 'data/models');
await mkdir(temp, { recursive: true });
await mkdir(path.join(root, 'public/models'), { recursive: true });

const run = (lod) =>
  new Promise((ok, fail) => {
    const raw = path.join(temp, `${car}-${lod}.glb`);
    const own = ['--lod', String(lod), '--out', raw];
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
      await d.transform(strip, dedup({ keepUniqueNames: true }), weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0, error: mid }));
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
if (!args.includes('--keep')) await rm(temp, { recursive: true, force: true });
