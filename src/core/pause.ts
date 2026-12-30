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

/** 分步工作的一步；yield true 表示這一幀到此為止（剛放進一個大網格，下一幀才放下一個，上傳顯示卡才不會擠在一起） */
export type Step = true | void;

/** 行駛中的零碎工作（載入新的路段、街區）：排隊，每幀只做一點點 */
export class Gradually {
  private readonly list: Generator<Step>[] = [];

  add(job: Generator<Step>): void {
    this.list.push(job);
  }

  get busy(): boolean {
    return this.list.length > 0;
  }

  /** 每幀呼叫一次，最多花 slice 毫秒（單獨一步可能超過） */
  run(slice = 1.5): void {
    const until = performance.now() + slice;
    while (this.list.length) {
      const r = this.list[0].next();
      if (r.done) this.list.shift();
      if (r.value === true || performance.now() > until) return;
    }
  }

  clear(): void {
    this.list.length = 0;
  }
}

/** 把分步的工作一次做完 */
export function drain<T>(steps: Generator<Step, T>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}
