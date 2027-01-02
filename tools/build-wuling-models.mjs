// 武嶺亭與觀景平台的零件：BPY_PYTHON=<python> node tools/build-wuling-models.mjs [--raw 檔.glb] → public/models/wuling.glb、wuling-fine.glb
// tools/blender/wuling.py 建模；亭子減成四級（節點 pavilion_0..3），最精細的一級另外放（只有網格，材質用名稱對應），中低畫質與手機不下載
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { cloneDocument, compactPrimitive, dedup, prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** 各級的面數與容許誤差（公尺） */
const LODS = [[95_000, 0.001], [26_000, 0.008], [7_000, 0.03], [1_500, 0.1]];
const root = path.join(import.meta.dirname, '..');
const args = process.argv.slice(2);
let raw = args.includes('--raw') ? args[args.indexOf('--raw') + 1] : null;
if (!raw) {
  const fonts = path.join(root, 'data/fonts');
  await mkdir(fonts, { recursive: true });
  for (const f of ['yujiboku/YujiBoku-Regular.ttf', 'lxgwwenkaitc/LXGWWenKaiTC-Bold.ttf']) {
    const to = path.join(fonts, path.basename(f));
    if (!existsSync(to)) await writeFile(to, Buffer.from(await (await fetch(`https://raw.githubusercontent.com/google/fonts/main/ofl/${f}`)).arrayBuffer()));
  }
  raw = path.join(root, 'data/models/wuling.glb');
  await mkdir(path.dirname(raw), { recursive: true });
  execFileSync(process.env.BPY_PYTHON ?? 'python3', [path.join(root, 'tools/blender/wuling.py'), '--out', raw], { stdio: ['ignore', 'ignore', 'inherit'] });
}
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = (await io.read(raw)).setLogger(new Logger(Logger.Verbosity.ERROR));
await doc.transform(dedup({ keepUniqueNames: true }), weld());
const scene = doc.getRoot().listScenes()[0];
const nodes = doc.getRoot().listNodes();
const whole = nodes.find((n) => n.getName() === 'pavilion');
const tris = (m) => m.listPrimitives().reduce((n, p) => n + p.getIndices().getCount() / 3, 0);
const total = tris(whole.getMesh());
LODS.forEach(([want, error], lod) => {
  const mesh = doc.createMesh(`pavilion_${lod}`);
  for (const p of whole.getMesh().listPrimitives()) {
    const q = p.clone();
    const [pos, nor, col, idx] = ['POSITION', 'NORMAL', 'COLOR_0'].map((k) => p.getAttribute(k)).concat(p.getIndices());
    const n = pos.getCount();
    const attr = new Float32Array(n * 6);
    const e = [];
    for (let i = 0; i < n; i++) attr.set([...nor.getElement(i, e).slice(0, 3), ...col.getElement(i, []).slice(0, 3)], i * 6);
    const target = Math.floor((idx.getCount() / 3) * Math.min(1, want / total)) * 3;
    const w = [0.02, 0.04, 0.02, 0.02][lod];
    // 遠看的兩級改用粗略減面（貼圖接縫太多，一般的減不下去）；石牌與飾帶是平面，不能亂減
    const flat = /slab|band/.test(p.getMaterial().getName());
    let [out] = lod > 1 && !flat ? MeshoptSimplifier.simplifySloppy(new Uint32Array(idx.getArray()), pos.getArray(), 3, null, target, 0.1) : MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(idx.getArray()), pos.getArray(), 3, attr, 6, [w, w, w, w, w, w], null, target, error, ['ErrorAbsolute']);
    if (!out.length) continue;
    q.setIndices(doc.createAccessor().setType('SCALAR').setArray(out).setBuffer(idx.getBuffer()));
    compactPrimitive(q);
    mesh.addPrimitive(q);
  }
  scene.addChild(doc.createNode(`pavilion_${lod}`).setMesh(mesh));
  console.log(`第 ${lod} 級 ${Math.round(tris(mesh))} 面`);
});
whole.getMesh().dispose();
whole.dispose();

const save = async (name, keep) => {
  const d = cloneDocument(doc);
  for (const n of d.getRoot().listNodes()) if (!keep(n.getName())) n.dispose();
  for (const m of d.getRoot().listMeshes()) if (!m.listParents().some((p) => p.propertyType === 'Node')) m.dispose();
  if (name === 'wuling-fine')
    for (const m of d.getRoot().listMaterials()) m.setBaseColorTexture(null).setNormalTexture(null);
  await d.transform(prune({ keepLeaves: false, keepAttributes: true }), reorder({ encoder: MeshoptEncoder }), quantize({ quantizePosition: 14, quantizeNormal: 8, quantizeTexcoord: 12, quantizeColor: 8 }));
  d.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  const out = path.join(root, `public/models/${name}.glb`);
  await io.write(out, d);
  console.log(`${path.relative(root, out)}：${Math.round((await stat(out)).size / 1024)} KB`);
};
await save('wuling', (n) => n !== 'pavilion_0');
await save('wuling-fine', (n) => n === 'pavilion_0');
