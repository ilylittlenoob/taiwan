// 產生角色的零件：BPY_PYTHON=<python> node tools/build-human.mjs [a-face,a-hair-bob,c-fit-pilot,…] [--lod 0,1,2] [--jobs 4]
// 先跑 tools/fetch-anime.sh。三級：0 近看與車內、1 一般、2 手機。輸出 public/models/human/<零件>-<級>.glb
// 臉 a、b（女）、c（男）；髮型、衣服分 a（女）、c（男）兩種身體。遊戲裡由 src/driver/figure.ts 組起來
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { compactPrimitive, dedup, prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { spawn } from 'node:child_process';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';

const HAIR = ['short', 'long', 'bob', 'tails', 'crop'];
const FIT = ['own', 'street', 'pilot', 'base']; // base：只有皮膚與鞋子，衣服由 src/driver/wardrobe 在遊戲裡做
const ALL = ['a-face', 'b-face', 'c-face', ...['a', 'c'].flatMap((b) => [...HAIR.map((h) => `${b}-hair-${h}`), ...FIT.map((f) => `${b}-fit-${f}`)])];
const TARGET = { face: [9e9, 9e9, 9e9], hair: [13_000, 8_000, 3_000], fit: [28_000, 16_000, 4_500] };
const root = path.join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const parts = args[0] && !args[0].startsWith('-') ? args[0].split(',') : ALL;
const lods = opt('--lod', '0,1,2').split(',').map(Number);
const temp = path.join(root, 'data/models');
const dir = path.join(root, 'public/models/human');
await mkdir(temp, { recursive: true });
await mkdir(dir, { recursive: true });

const run = (part, lod) =>
  new Promise((ok, fail) => {
    const raw = path.join(temp, `human-${part}-${lod}.glb`);
    const p = spawn(process.env.BPY_PYTHON ?? 'python3', [path.join(root, 'tools/blender/anime.py'), '--who', part[0], '--piece', part.slice(2), '--lod', String(lod), '--out', raw]);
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
  for (const mesh of doc.getRoot().listMeshes().filter((m) => !/face/.test(m.getName()))) // 臉有眨眼的形狀，不減面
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

async function pack(part, lod) {
  const raw = await run(part, lod);
  const most = TARGET[part.split('-')[1]][lod];
  const read = async () => {
    const d = (await io.read(raw)).setLogger(new Logger(Logger.Verbosity.ERROR));
    await d.transform(dedup({ keepUniqueNames: true }), weld());
    return d;
  };
  let doc = await read();
  const before = count(doc);
  if (before > most) {
    let [lo, hi] = [0, 0.03];
    for (let i = 0; i < 9; i++) {
      const mid = (lo + hi) / 2;
      const d = await read();
      await d.transform(simplify(mid));
      if (count(d) > most) lo = mid;
      else [hi, doc] = [mid, d];
    }
  }
  await doc.transform(prune({ keepLeaves: true, keepAttributes: true }), reorder({ encoder: MeshoptEncoder }), quantize({ pattern: /^(NORMAL|TEXCOORD_0|WEIGHTS_0)$/, quantizeNormal: 12, quantizeTexcoord: 14 }));
  // 皮膚與駕駛服的透明度是分區資料，不是真的透明
  for (const m of doc.getRoot().listMaterials()) if (/^(skin|skin_head|suit)$/.test(m.getName())) m.setAlphaMode('OPAQUE');
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  const out = path.join(dir, `${part}-${lod}.glb`);
  await io.write(out, doc);
  console.log(`${path.relative(root, out)}：${Math.round(before / 1000)}k → ${Math.round(count(doc) / 1000)}k 面，${Math.round((await stat(out)).size / 1024)} KB`);
}
const jobs = parts.flatMap((p) => lods.map((l) => [p, l]));
await Promise.all(Array.from({ length: Number(opt('--jobs', 4)) }, async () => {
  for (let j; (j = jobs.shift()); ) {
    await pack(...j);
    await rm(path.join(temp, `human-${j[0]}-${j[1]}.glb`), { force: true });
  }
}));
