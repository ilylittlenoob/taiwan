// 從 Apex F 的模型取出全罩安全帽，讓每台車的駕駛都能戴：node tools/build-helmet.mjs → public/models/human/helmet-<0..2>.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
for (const [lod, from] of [1, 2, 3].entries()) {
  const doc = await io.read(`public/models/apexf-${from}.glb`);
  const root = doc.getRoot();
  const helmet = root.listNodes().find((n) => n.getName() === 'helmet');
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  scene.addChild(helmet);
  const keep = new Set([helmet]);
  helmet.traverse((n) => keep.add(n));
  for (const n of root.listNodes()) if (!keep.has(n)) n.dispose();
  for (const a of root.listAnimations()) a.dispose();
  helmet.setTranslation([0, 0, 0]);
  await doc.transform(prune());
  doc.createExtension(EXTMeshoptCompression).setRequired(true);
  await io.write(`public/models/human/helmet-${lod}.glb`, doc);
  const count = root.listMeshes().flatMap((m) => m.listPrimitives()).map((p) => [p.getMaterial()?.getName(), p.getIndices().getCount() / 3]);
  console.log(lod, count.join(' '));
}
