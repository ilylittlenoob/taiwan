// 把每台車的 CarSpec 寫成 JSON，給 tools/blender/street.py 推算車身：node tools/car-specs.mjs <輸出檔>
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

const out = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, '../data/models/cars.json'));
const vite = await createServer({ root: path.join(import.meta.dirname, '..'), server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true }, appType: 'custom', logLevel: 'error' });
const { CARS } = await vite.ssrLoadModule('/src/vehicle/cars/index.ts');
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(Object.fromEntries(CARS.map((c) => [c.id, c]))));
await vite.close();
