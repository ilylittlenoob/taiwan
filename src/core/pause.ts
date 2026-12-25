/** 讓出執行緒一下再繼續。背景分頁也不會被放慢（setTimeout 會） */
export function breathe(): Promise<void> {
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(0);
  });
}

/** 把分步的工作慢慢做完：每做滿 slice 毫秒就讓畫面更新一次 */
export async function gently<T>(steps: Generator<void, T>, slice = 5): Promise<T> {
  for (;;) {
    const until = performance.now() + slice;
    do {
      const r = steps.next();
      if (r.done) return r.value;
    } while (performance.now() < until);
    await breathe();
  }
}

/** 把分步的工作一次做完 */
export function drain<T>(steps: Generator<void, T>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}
