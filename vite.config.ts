import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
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

/**
 * 開發伺服器：玩家自己下載的區域（data/regions/，不提交也不打包）。
 * GET /__regions 列出做好的與下載進度；POST 開始下載（tools/fetch-region.mjs，一次一塊）；/levels/region-… 提供檔案。
 */
const REGIONS = 'data/regions';
const job = { state: 'idle', text: '' };
const regions: Plugin = {
  name: 'local-regions',
  configureServer(server) {
    server.middlewares.use('/__regions', (req, res) => {
      const reply = (code: number, body: unknown) => {
        res.statusCode = code;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(body));
      };
      if (req.method !== 'POST') {
        const list = fs.existsSync(REGIONS) ? fs.readdirSync(REGIONS).filter((id) => fs.existsSync(`${REGIONS}/${id}/ready`)) : [];
        return reply(200, {
          job,
          regions: list.map((id) => {
            const { name, origin: [x, y], bounds: b, flat } = JSON.parse(fs.readFileSync(`${REGIONS}/${id}/setup.json`, 'utf8'));
            return { id, name, box: [x + b[0], y - b[3], x + b[2], y - b[1]], flat };
          }),
        });
      }
      // 只接受這個網頁自己送出的 JSON：別的網站不能叫這台電腦下載東西
      const from = req.headers.origin;
      if ((from && new URL(from).host !== req.headers.host) || !req.headers['content-type']?.includes('json')) return reply(403, {});
      if (job.state === 'busy') return reply(409, {});
      let body = '';
      req.on('data', (c) => (body = (body + c).slice(0, 1000)));
      req.on('end', () => {
        let at: { lat?: unknown; lng?: unknown } = {};
        try {
          at = JSON.parse(body);
        } catch {
          // 下面會擋掉
        }
        if (typeof at.lat !== 'number' || typeof at.lng !== 'number') return reply(400, {});
        Object.assign(job, { state: 'busy', text: '準備下載…' });
        const p = spawn(process.execPath, ['tools/fetch-region.mjs', String(at.lat), String(at.lng)]);
        const read = (b: Buffer) => {
          for (const l of String(b).split('\n')) if (l.startsWith('▸ ')) job.text = l.slice(2).trim();
        };
        p.stdout.on('data', read);
        p.stderr.on('data', read);
        p.on('error', (err) => Object.assign(job, { state: 'failed', text: err.message }));
        p.on('close', (code) => (job.state = code ? 'failed' : 'done'));
        reply(200, { job });
      });
    });
    server.middlewares.use((req, res, next) => {
      const m = /^\/levels\/(region-[\w-]+)\/([\w./-]+)$/.exec((req.url ?? '').split('?')[0]);
      if (!m) return next();
      const file = path.join(REGIONS, m[1], 'level', m[2]);
      if (m[2].includes('..') || !fs.existsSync(file)) {
        res.statusCode = 404;
        return res.end();
      }
      res.setHeader('content-type', file.endsWith('.json') ? 'application/json' : 'application/octet-stream');
      fs.createReadStream(file).pipe(res);
    });
  },
};

export default defineConfig({
  base: './',
  plugins: [home, regions],
  // 下載的區域會一直寫檔，不要因此重新整理網頁
  server: { watch: { ignored: ['**/data/**', '**/reports/**', '**/release/**'] } },
  // Rapier 把 WASM 內嵌在 JS 裡，檔案本來就大
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
