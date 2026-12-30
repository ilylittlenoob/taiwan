import { defineConfig } from 'vitest/config';

// 測試會真的產生街區網格、跑車輛物理；GitHub 的機器比較慢，預設的 5 秒不夠
export default defineConfig({ test: { testTimeout: 60000, setupFiles: ['tests/setup.ts'] } });
