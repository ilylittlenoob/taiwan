// 產生角色模型：BPY_PYTHON=<python> node tools/build-human.mjs [ren|sora|sora-pilot] [--lod 0,1,2]
// 先跑 tools/fetch-human.sh。三級：0 近看與車內、1 一般、2 手機與路人。輸出 public/models/human-<角色>-<級>.glb
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { compactPrimitive, dedup, prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { spawn } from 'node:child_process';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';

const TARGET = [68_000, 25_000, 8_000];
const root = path.join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const who = args[0] && !args[0].startsWith('-') ? args[0] : 'ren';
const lods = opt('--lod', '0,1,2').split(',').map(Number);
const temp = path.join(root, 'data/models');
await mkdir(temp, { recursive: true });

const run = (lod) =>
  new Promise((ok, fail) => {
    const raw = path.join(temp, `human-${who}-${lod}.glb`);
    const p = spawn(process.env.BPY_PYTHON ?? 'python3', [path.join(root, 'tools/blender/human.py'), '--who', who, '--lod', String(lod), '--out', raw]);
    let log = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (log += d));
    p.on('error', fail);
    p.on('close', (code) => (code || /Traceback/.test(log) ? fail(new Error(log.slice(-3000))) : ok(raw)));
  });

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const count = (doc) => doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + p.getIndices().getCount() / 3, 0);

/** 減面：位置、法線、貼圖座標一起算；手指細，誤差以公尺計算，不隨零件大小放寬 */
const simplify = (metres) => (doc) => {
  for (const mesh of doc.getRoot().listMeshes().filter((m) => !/strands|lash|brow|eyes/.test(m.getName()))) // 髮片、睫毛、眉毛太薄，減面會破掉
    for (const p of mesh.listPrimitives()) {
      const [pos, nor, uv, index] = [p.getAttribute('POSITION'), p.getAttribute('NORMAL'), p.getAttribute('TEXCOORD_0'), p.getIndices()];
      const n = pos.getCount();
      const a = new Float32Array(n * 5);
      const [N, U] = [nor.getArray(), uv.getArray()];
      for (let i = 0; i < n; i++) a.set([N[i * 3], N[i * 3 + 1], N[i * 3 + 2], U[i * 2], U[i * 2 + 1]], i * 5);
      const P = pos.getArray();
      const error = metres / MeshoptSimplifier.getScale(P, 3);
      const [out] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(index.getArray()), P, 3, a, 5, [0.3, 0.3, 0.3, 0.6, 0.6], null, 0, error);
      if (!out.length) continue;
      p.setIndices(doc.createAccessor().setType('SCALAR').setArray(out).setBuffer(index.getBuffer()));
      compactPrimitive(p);
    }
};

async function pack(lod) {
  const raw = await run(lod);
  const read = async () => {
    const d = (await io.read(raw)).setLogger(new Logger(Logger.Verbosity.ERROR));
    await d.transform(dedup({ keepUniqueNames: true }), weld());
    return d;
  };
  let doc = await read();
  const before = count(doc);
  if (before > TARGET[lod]) {
    let [lo, hi] = [0, 0.03];
    for (let i = 0; i < 9; i++) {
      const mid = (lo + hi) / 2;
      const d = await read();
      await d.transform(simplify(mid));
      if (count(d) > TARGET[lod]) lo = mid;
      else [hi, doc] = [mid, d];
    }
  }
  await doc.transform(prune({ keepLeaves: true, keepAttributes: true }), reorder({ encoder: MeshoptEncoder }), quantize({ pattern: /^(NORMAL|TEXCOORD_0|WEIGHTS_0)$/, quantizeNormal: 12, quantizeTexcoord: 14 }));
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  const out = path.join(root, 'public/models', `human-${who}-${lod}.glb`);
  await io.write(out, doc);
  console.log(`${path.relative(root, out)}：${Math.round(before / 1000)}k → ${Math.round(count(doc) / 1000)}k 面，${Math.round((await stat(out)).size / 1024)} KB`);
}
await Promise.all(lods.map(pack));
for (const lod of lods) await rm(path.join(temp, `human-${who}-${lod}.glb`), { force: true });
