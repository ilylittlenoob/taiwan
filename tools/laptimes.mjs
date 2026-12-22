// 每台車在武嶺的秒數：npm run laptimes -- [--car id,id] [--cond dry,rain,snow]
// 用 Vite 在 Node 執行，和 npm run scan 相同。
import { createServer } from 'vite';
import path from 'node:path';

process.chdir(path.join(import.meta.dirname, '..'));
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
let code = 1;
try {
  const { main } = await server.ssrLoadModule('/tests/laptimes.ts');
  code = await main(process.argv.slice(2));
} catch (e) {
  console.error(e);
} finally {
  await server.close();
}
process.exit(code);
