import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // Rapier 把 WASM 內嵌在 JS 裡，檔案本來就大
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
