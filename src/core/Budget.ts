/** 等待時間的上限：只算真正在等（下載、背景工作）的時間，用完就丟出 Expired */
export class Budget {
  static Expired = class extends Error {};

  constructor(private left: number, private readonly now: () => number = () => performance.now()) {}

  async run<T>(job: Promise<T>): Promise<T> {
    const start = this.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const out = new Promise<never>((_, fail) => {
      timer = setTimeout(() => fail(new Budget.Expired('15 秒內沒有載入完成，請檢查網路後再試')), Math.max(0, this.left));
    });
    job.catch(() => undefined); // 逾時之後才失敗，不要變成沒有人處理的錯誤
    try {
      return await Promise.race([job, out]);
    } finally {
      clearTimeout(timer);
      this.left -= this.now() - start;
    }
  }
}
