export type Repeat = 'off' | 'all' | 'one';
export const REPEATS: readonly Repeat[] = ['off', 'all', 'one'];

/** 播放順序：隨機、重複、上一首、下一首。只處理索引，不碰實際的音檔。 */
export class Queue {
  repeat: Repeat = 'all';
  /** 目前曲目的索引，-1 為沒有 */
  current = -1;
  private order: number[] = [];
  private shuffled = false;

  constructor(private readonly random: () => number = Math.random) {}

  get length(): number {
    return this.order.length;
  }

  get shuffle(): boolean {
    return this.shuffled;
  }

  set shuffle(on: boolean) {
    this.shuffled = on;
    this.arrange();
  }

  /** 換一份清單 */
  reset(count: number): void {
    this.order = Array.from({ length: count }, (_, i) => i);
    this.current = -1;
    this.arrange();
  }

  select(i: number): void {
    if (i < 0 || i >= this.length) return;
    this.current = i;
    if (this.shuffled) this.arrange(); // 從這首開始重新洗牌，後面才不會漏掉
  }

  /** 使用者按下一首；播完自動換歌時 auto 為 true。回傳 null 代表播放結束。 */
  next(auto = false): number | null {
    if (!this.length) return null;
    if (auto && this.repeat === 'one' && this.current >= 0) return this.current;
    const at = this.order.indexOf(this.current) + 1;
    if (at >= this.length) {
      if (auto && this.repeat === 'off') return null;
      if (this.shuffled) {
        // 新的一輪，避免同一首連播兩次
        const last = this.current;
        this.current = -1;
        this.arrange();
        if (this.length > 1 && this.order[0] === last) this.order.push(this.order.shift()!);
      }
      return (this.current = this.order[0]);
    }
    return (this.current = this.order[at]);
  }

  previous(): number | null {
    if (!this.length) return null;
    const at = this.order.indexOf(this.current) - 1;
    return (this.current = this.order[at < 0 ? this.length - 1 : at]);
  }

  private arrange(): void {
    this.order.sort((a, b) => a - b);
    if (!this.shuffled) return;
    for (let i = this.order.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
    }
    const at = this.order.indexOf(this.current);
    if (at > 0) [this.order[0], this.order[at]] = [this.order[at], this.order[0]];
  }
}
