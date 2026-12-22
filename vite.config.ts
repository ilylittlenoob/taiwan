import fs from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** 開發伺服器：提供 config/home.local.json 的座標與外觀，不提供住址。打包的版本沒有這個網址。 */
const home: Plugin = {
  name: 'local-home',
  configureServer(server) {
    server.middlewares.use('/__home', (_req, res) => {
      try {
        const { lat, lng, style } = JSON.parse(fs.readFileSync('config/home.local.json', 'utf8'));
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ lat, lng, style }));
      } catch {
        res.statusCode = 404;
        res.end();
      }
    });
  },
};

export default defineConfig({
  base: './',
  plugins: [home],
  // Rapier 把 WASM 內嵌在 JS 裡，檔案本來就大
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
