import type { ModelEntry } from 'detect-gpu';
import { pickQuality, type QualityId } from './quality';

/** 跑分資料隨遊戲打包，不向外部網站查詢 */
const benchmarks = import.meta.glob<{ default: ModelEntry[] }>('/node_modules/detect-gpu/dist/benchmarks/*.json');

export async function detectQuality(): Promise<QualityId> {
  try {
    const { getGPUTier } = await import('detect-gpu');
    const gpu = await getGPUTier({
      override: {
        loadBenchmarks: async (file) => {
          const load = benchmarks[`/node_modules/detect-gpu/dist/benchmarks/${file}`];
          if (!load) throw new Error(`沒有 ${file} 的跑分資料`);
          return (await load()).default;
        },
      },
    });
    return pickQuality(gpu);
  } catch (err) {
    console.warn('無法判斷顯示卡等級，使用「中」畫質', err);
    return 'medium';
  }
}

/** 開場量 5 秒，用實際算圖時間推算 fps。分頁被隱藏或節流時重新計時，不會誤判成效能不足。 */
export class FpsProbe {
  private warmup = 1.5; // 略過編譯 shader 的頓挫
  private times: number[] = [];
  private total = 0;

  update(elapsed: number, cost: number, target: number): 'ok' | 'slow' | null {
    if (elapsed > 0.4) {
      this.times = [];
      this.total = 0;
      return null;
    }
    if ((this.warmup -= elapsed) > 0) return null;
    this.times.push(cost);
    this.total += elapsed;
    if (this.total < 5) return null;
    const mid = this.times.sort((a, b) => a - b)[Math.floor(this.times.length / 2)];
    return 1 / mid < target * 0.85 ? 'slow' : 'ok';
  }
}
