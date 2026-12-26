import type { Checkpoint } from '../levels/types';

/** 這一趟怎麼跑：全程或其中一段計時，或不計時的自由駕駛 */
export interface RunPlan {
  /** 起點、終點檢查點的索引 */
  from: number;
  to: number;
  free: boolean;
  /** 從存檔繼續時，已經累積的秒數 */
  elapsed?: number;
}

/** 存檔：全程計時中最後通過的檢查點 */
export interface RouteSave {
  level: string;
  mode: string;
  checkpoint: number;
  elapsed: number;
}

export type TimerEvent =
  | { type: 'split'; name: string; time: number; best: number | null }
  | { type: 'finish'; name: string; time: number; best: number | null; record: boolean };

const BEST_KEY = 'taiwan-mountain-roads-best';
const SAVE_KEY = 'taiwan-mountain-roads-route';

/** 讀寫瀏覽器儲存區；Node 測試或隱私模式沒有時略過 */
const store = {
  get<T>(key: string): T | null {
    try {
      const v = globalThis.localStorage?.getItem(key);
      return v ? (JSON.parse(v) as T) : null;
    } catch {
      return null;
    }
  },
  set(key: string, value: unknown): void {
    try {
      if (value === null) globalThis.localStorage?.removeItem(key);
      else globalThis.localStorage?.setItem(key, JSON.stringify(value));
    } catch {
      // 存不了就算了
    }
  },
};

export function loadSave(level: string): RouteSave | null {
  const s = store.get<RouteSave>(SAVE_KEY);
  return s?.level === level ? s : null;
}

/** 計時中用了快速傳送：這一趟作廢，不能再接續 */
export const dropSave = (): void => store.set(SAVE_KEY, null);

/** 秒數寫成 m:ss.s */
export function clock(t: number): string {
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`;
}

/**
 * 分段計時：依車子的里程判斷通過檢查點（倒退再前進不重算），
 * 記錄每一段的最佳成績，全程計時時每過一個檢查點就存檔。純計算，可在 Node 測試。
 */
export class RouteTimer {
  /** 目前這一趟已用的秒數；自由駕駛為 null */
  time: number | null = null;
  private next = 0;
  private segmentStart = 0;
  private done = false;

  constructor(
    private readonly level: string,
    private readonly mode: string,
    private readonly checkpoints: Checkpoint[],
    readonly plan: RunPlan,
  ) {
    this.reset();
  }

  /** 起點的里程（公尺） */
  get startS(): number {
    return this.checkpoints[this.plan.from].s;
  }

  /** 下一個檢查點的名稱與距離，HUD 用 */
  ahead(s: number): { name: string; distance: number } | null {
    if (this.plan.free || this.done) return null;
    const c = this.checkpoints[this.next];
    return { name: c.name, distance: c.s - s };
  }

  reset(): void {
    this.time = this.plan.free ? null : (this.plan.elapsed ?? 0);
    this.segmentStart = this.time ?? 0;
    this.next = this.plan.from + 1;
    this.done = false;
  }

  /** s：車子的里程（公尺） */
  update(dt: number, s: number): TimerEvent | null {
    if (this.time === null || this.done) return null;
    this.time += dt;
    const c = this.checkpoints[this.next];
    if (!c || s < c.s) return null;
    // 這一段的成績與最佳
    const key = `${this.level}:${this.checkpoints[this.next - 1].id}-${c.id}`;
    const best = store.get<Record<string, number>>(BEST_KEY) ?? {};
    const split = this.time - this.segmentStart;
    const before = best[key] ?? null;
    if (before === null || split < before) store.set(BEST_KEY, { ...best, [key]: split });
    this.segmentStart = this.time;
    const finished = this.next >= this.plan.to;
    const full = this.plan.from === 0 && this.plan.to === this.checkpoints.length - 1;
    if (full) store.set(SAVE_KEY, finished ? null : ({ level: this.level, mode: this.mode, checkpoint: this.next, elapsed: this.time } satisfies RouteSave));
    this.next++;
    if (!finished) return { type: 'split', name: c.name, time: split, best: before };
    this.done = true;
    // 整趟（全程或單段）的最佳成績
    const runKey = `${this.level}:run:${this.checkpoints[this.plan.from].id}-${c.id}`;
    const all = store.get<Record<string, number>>(BEST_KEY) ?? {};
    const record = all[runKey] === undefined || this.time < all[runKey];
    const prev = all[runKey] ?? null;
    if (record) store.set(BEST_KEY, { ...all, [runKey]: this.time });
    return { type: 'finish', name: c.name, time: this.time, best: prev, record };
  }
}
