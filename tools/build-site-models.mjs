// 台14甲景點的模型：BPY_PYTHON=<python> node tools/build-site-models.mjs [wuling] [qingjing] [cuifeng] [yuanfeng] [--raw 檔.glb]
//   wuling   武嶺亭與觀景平台的零件（tools/blender/wuling.py）→ public/models/wuling.glb、wuling-fine.glb
//   qingjing 清境的五棟民宿與綿羊（tools/blender/qingjing.py）→ public/models/qingjing.glb、qingjing-fine.glb
//   cuifeng  翠峰派出所與 18K 管制點的傘棚（tools/blender/cuifeng.py）→ public/models/cuifeng.glb、cuifeng-fine.glb
//   yuanfeng 鳶峰遊客中心、圓頂天文台、彩色拱架與地名牌（tools/blender/yuanfeng.py）→ public/models/yuanfeng.glb、yuanfeng-fine.glb
// 每個模型減成幾級（節點 <名稱>_0..），最精細的一級另外放（只有網格，材質用名稱對應），中低畫質與手機不下載
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { cloneDocument, compactPrimitive, dedup, prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** 一級：最多幾面、容許誤差（公尺）、法線與顏色的權重；sloppy 粗略減面；part 由另一個節點（中等距離、遠看的簡化版）減 */
const lod = (want, error, w, more = {}) => ({ want, error, w, ...more });
const HOUSE = [lod(110_000, 0.001, 0.02), lod(60_000, 0.01, 0.05, { part: '_mid' }), lod(24_000, 0.01, 0.05, { part: '_far' }), lod(1_500, 0.4, 0.02, { part: '_far' })];
const SETS = {
  wuling: { pavilion: [lod(95_000, 0.001, 0.02), lod(26_000, 0.008, 0.04), lod(7_000, 0.03, 0.02, { sloppy: true }), lod(1_500, 0.1, 0.02, { sloppy: true })] },
  qingjing: {
    ...Object.fromEntries(['manor', 'chalet', 'villa', 'glass', 'house'].map((n) => [n, HOUSE])),
    sheep: [lod(9_000, 0.001, 0.01), lod(2_400, 0.012, 0.01), lod(480, 0.06, 0.02)],
  },
  cuifeng: { police: HOUSE, gate: HOUSE },
  yuanfeng: { center: HOUSE, arches: HOUSE, sign: HOUSE },
};
const root = path.join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const given = args.includes('--raw') ? args[args.indexOf('--raw') + 1] : null;
const todo = Object.keys(SETS).filter((k) => args.includes(k));
if (given && todo.length !== 1) throw new Error('--raw 一次只能搭配一組');

const fonts = path.join(root, 'data/fonts');
await mkdir(fonts, { recursive: true });
if (!given)
  for (const f of ['yujiboku/YujiBoku-Regular.ttf', 'lxgwwenkaitc/LXGWWenKaiTC-Bold.ttf']) {
    const to = path.join(fonts, path.basename(f));
    if (!existsSync(to)) await writeFile(to, Buffer.from(await (await fetch(`https://raw.githubusercontent.com/google/fonts/main/ofl/${f}`)).arrayBuffer()));
  }
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const tris = (m) => m.listPrimitives().reduce((n, p) => n + p.getIndices().getCount() / 3, 0);

for (const set of todo.length ? todo : Object.keys(SETS)) {
  let raw = given;
  if (!raw) {
    raw = path.join(root, `data/models/${set}.glb`);
    await mkdir(path.dirname(raw), { recursive: true });
    execFileSync(process.env.BPY_PYTHON ?? 'python3', [path.join(root, `tools/blender/${set}.py`), '--out', raw], { stdio: ['ignore', 'ignore', 'inherit'] });
  }
  const doc = (await io.read(raw)).setLogger(new Logger(Logger.Verbosity.ERROR));
  await doc.transform(dedup({ keepUniqueNames: true }), weld());
  const scene = doc.getRoot().listScenes()[0];
  const nodes = doc.getRoot().listNodes();
  const done = [];
  for (const [name, levels] of Object.entries(SETS[set])) {
    const from = (part = '') => nodes.find((n) => n.getName() === name + part);
    levels.forEach(({ want, error, w, sloppy, part }, k) => {
      const whole = from(part).getMesh();
      const total = tris(whole);
      const mesh = doc.createMesh(`${name}_${k}`);
      for (const p of whole.listPrimitives()) {
        const q = p.clone();
        const [pos, nor, col, idx] = ['POSITION', 'NORMAL', 'COLOR_0'].map((a) => p.getAttribute(a)).concat(p.getIndices());
        const n = pos.getCount();
        const attr = new Float32Array(n * 6);
        for (let i = 0; i < n; i++) attr.set([...nor.getElement(i, []).slice(0, 3), ...col.getElement(i, []).slice(0, 3)], i * 6);
        const target = Math.floor((idx.getCount() / 3) * Math.min(1, want / total)) * 3;
        // 粗略減面不管貼圖接縫；石牌與飾帶是平面，不能亂減
        const flat = /slab|band/.test(p.getMaterial().getName());
        const [out] = sloppy && !flat ? MeshoptSimplifier.simplifySloppy(new Uint32Array(idx.getArray()), pos.getArray(), 3, null, target, 0.1) : MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(idx.getArray()), pos.getArray(), 3, attr, 6, [w, w, w, w, w, w], null, target, error, ['ErrorAbsolute']);
        if (!out.length) continue;
        q.setIndices(doc.createAccessor().setType('SCALAR').setArray(out).setBuffer(idx.getBuffer()));
        compactPrimitive(q);
        mesh.addPrimitive(q);
      }
      scene.addChild(doc.createNode(`${name}_${k}`).setMesh(mesh));
      console.log(`${name} 第 ${k} 級 ${Math.round(tris(mesh))} 面`);
    });
    done.push(from(), from('_mid'), from('_far'));
  }
  for (const n of done.filter(Boolean)) {
    n.getMesh().dispose();
    n.dispose();
  }

  const save = async (name, keep) => {
    const d = cloneDocument(doc);
    for (const n of d.getRoot().listNodes()) if (!keep(n.getName())) n.dispose();
    for (const m of d.getRoot().listMeshes()) if (!m.listParents().some((p) => p.propertyType === 'Node')) m.dispose();
    if (name.endsWith('-fine')) for (const m of d.getRoot().listMaterials()) m.setBaseColorTexture(null).setNormalTexture(null);
    await d.transform(prune({ keepLeaves: false, keepAttributes: true }), reorder({ encoder: MeshoptEncoder }), quantize({ quantizePosition: 14, quantizeNormal: 8, quantizeTexcoord: 12, quantizeColor: 8 }));
    d.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
    const out = path.join(root, `public/models/${name}.glb`);
    await io.write(out, d);
    console.log(`${path.relative(root, out)}：${Math.round((await stat(out)).size / 1024)} KB`);
  };
  await save(set, (n) => !n.endsWith('_0'));
  await save(`${set}-fine`, (n) => n.endsWith('_0'));
}
