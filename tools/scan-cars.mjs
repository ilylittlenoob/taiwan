// 車輛模型穿模檢查：npm run scan-cars（輪胎、排氣管、內裝、後照鏡）
// 用 Vite 在 Node 執行遊戲本身的 TypeScript 模組，不用開瀏覽器。
import { createServer } from 'vite';
import path from 'node:path';

process.chdir(path.join(import.meta.dirname, '..'));
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
let code = 1;
try {
  const { main } = await server.ssrLoadModule('/src/vehicle/carCheck.ts');
  code = main();
} catch (e) {
  console.error(e);
} finally {
  await server.close();
}
process.exit(code);
