export const STEP = 1 / 120;
/** 一幀最多補這麼多時間；更慢就讓遊戲變慢，避免越補越慢 */
const MAX_FRAME = 0.1;

/** 固定步長物理 + 可變更新率畫面。 */
export function startLoop(hooks: {
  /** FPS 上限，0 為不鎖 */
  cap(): number;
  /** 每幀一次，回傳是否要推進物理。elapsed 為未截短的真實間隔。 */
  begin(dt: number, elapsed: number): boolean;
  step(dt: number): void;
  /** alpha：介於前後兩個物理狀態之間的位置 */
  render(dt: number, alpha: number): void;
}): void {
  let last = performance.now();
  let acc = 0;
  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const elapsed = Math.max(0, (now - last) / 1000);
    const cap = hooks.cap();
    // 留 1.5 ms 餘裕，60 Hz 螢幕鎖 60 時才不會因計時誤差掉到 30
    if (cap && elapsed < 1 / cap - 0.0015) return;
    last = now;
    const dt = Math.min(MAX_FRAME, elapsed);
    if (hooks.begin(dt, elapsed)) {
      acc += dt;
      while (acc >= STEP) {
        hooks.step(STEP);
        acc -= STEP;
      }
    }
    hooks.render(dt, acc / STEP);
  };
  requestAnimationFrame(frame);
}
