/**
 * 國道行程：ETC 通行費、測速照相、里程與平均速度。純計算，不碰畫面。
 * 位置一律用「整條路線上的里程」（換段後也連續），重疊的兩段不會重複收費。
 */

/** 小型車每公里 1.2 元，每日前 20 公里免費，超過 200 公里的部分打九折 */
export const TOLL = { rate: 1.2, free: 20, long: 200, discount: 0.75 };
/** 超過速限多少才會被拍 */
export const TOLERANCE = 10;

export interface TripPoint {
  /** 路線里程（公尺） */
  s: number;
}
export interface TripCamera extends TripPoint {
  limit: number;
}

export type TripEvent =
  | { type: 'toll'; amount: number; total: number }
  | { type: 'ticket'; speed: number; limit: number; fine: number }
  | { type: 'penalty'; reason: string; points: number; score: number };

/** 國道的玩法選項（存在 localStorage） */
export interface HighwayOptions {
  /** 油量系統：會沒油，要在服務區加油 */
  fuel: boolean;
  /** 守法模式：超速、行駛路肩、擦撞扣安全分數 */
  lawful: boolean;
  /** 車流 */
  traffic: boolean;
  /** 山路的來車 */
  hill: boolean;
}

/** 守法模式扣分 */
export const PENALTY = { speeding: 2, shoulder: 3, impact: 5, ticket: 10 };

/** 這一刻的駕駛狀態（守法模式用） */
export interface Conduct {
  speedKmh: number;
  limit: number;
  /** 在路肩上（車道外、路面內） */
  shoulder: boolean;
  /** 這一刻撞到護欄 */
  impact: boolean;
}

/** 超速罰鍰（新台幣，簡化自道路交通管理處罰條例的國道級距） */
export function fineFor(over: number): number {
  return over <= 20 ? 3000 : over <= 40 ? 4000 : over <= 60 ? 5000 : 6000;
}

export class MotorwayTrip {
  distance = 0;
  time = 0;
  toll = 0;
  tickets = 0;
  fines = 0;
  /** 油錢（新台幣） */
  fuelCost = 0;
  /** 守法模式的安全分數 0～100 */
  score = 100;
  private over = 0;
  private onShoulder = 0;
  private bumped = 0;
  /** 計費里程（公里） */
  charged = 0;
  private last: number | null = null;
  private lastGantry: number | null = null;
  private readonly passed = new Set<number>();

  /** 用路線里程更新；gantries 與 cameras 也是路線里程 */
  update(dt: number, s: number, speedKmh: number, gantries: readonly TripPoint[], cameras: readonly TripCamera[]): TripEvent[] {
    const out: TripEvent[] = [];
    this.time += dt;
    const prev = this.last;
    this.last = s;
    if (prev === null) return out;
    const ds = s - prev;
    // 換段或跳躍：超過 200 m 的位移不算開過
    if (Math.abs(ds) > 200) {
      this.lastGantry = null;
      return out;
    }
    if (ds > 0) this.distance += ds;
    if (ds <= 0) return out;
    const crossed = (x: number) => prev < x && s >= x;
    for (const g of gantries) {
      if (!crossed(g.s) || !this.mark(g.s)) continue;
      const km = this.lastGantry === null ? 0 : (g.s - this.lastGantry) / 1000;
      this.lastGantry = g.s;
      const amount = this.charge(km);
      if (amount > 0) out.push({ type: 'toll', amount, total: this.toll });
    }
    for (const c of cameras) {
      if (!crossed(c.s) || !this.mark(c.s + 0.5)) continue;
      const over = speedKmh - c.limit;
      if (over <= TOLERANCE) continue;
      const fine = fineFor(over);
      this.tickets++;
      this.fines += fine;
      out.push({ type: 'ticket', speed: Math.round(speedKmh), limit: c.limit, fine });
      this.ticketed = true;
    }
    return out;
  }

  /** 剛被拍（守法模式要扣分） */
  private ticketed = false;

  /** 守法模式：持續超速、行駛路肩、擦撞護欄、被拍都扣分 */
  judge(dt: number, c: Conduct): TripEvent[] {
    const out: TripEvent[] = [];
    const take = (reason: string, points: number) => {
      this.score = Math.max(0, this.score - points);
      out.push({ type: 'penalty', reason, points, score: this.score });
    };
    this.over = c.speedKmh > c.limit + TOLERANCE ? this.over + dt : 0;
    if (this.over > 3) {
      this.over = 0;
      take(`超速 ${Math.round(c.speedKmh)} km/h`, PENALTY.speeding);
    }
    this.onShoulder = c.shoulder && c.speedKmh > 20 ? this.onShoulder + dt : 0;
    if (this.onShoulder > 2) {
      this.onShoulder = 0;
      take('行駛路肩', PENALTY.shoulder);
    }
    this.bumped -= dt;
    if (c.impact && this.bumped <= 0) {
      this.bumped = 2;
      take('擦撞', PENALTY.impact);
    }
    if (this.ticketed) {
      this.ticketed = false;
      take('被測速照相拍到', PENALTY.ticket);
    }
    return out;
  }

  /** 存檔用的數字 */
  get stats(): TripStats {
    return { distance: this.distance, time: this.time, toll: this.toll, tickets: this.tickets, fines: this.fines, score: this.score, charged: this.charged, fuelCost: this.fuelCost };
  }

  restore(s: TripStats): void {
    Object.assign(this, { distance: s.distance, time: s.time, toll: s.toll, tickets: s.tickets, fines: s.fines, score: s.score, charged: s.charged, fuelCost: s.fuelCost ?? 0 });
  }

  /** 換到另一條路線：里程重新起算，門架與測速重新記 */
  newRoute(): void {
    this.passed.clear();
    this.last = null;
    this.lastGantry = null;
  }

  /** 平均速度（km/h） */
  get average(): number {
    return this.time > 1 ? (this.distance / this.time) * 3.6 : 0;
  }

  /** 每個位置只算一次（兩段重疊的地方） */
  private mark(s: number): boolean {
    const key = Math.round(s / 5);
    if (this.passed.has(key)) return false;
    this.passed.add(key);
    return true;
  }

  private charge(km: number): number {
    const before = this.charged;
    this.charged += km;
    const cost = (d: number) => {
      const paid = Math.max(0, d - TOLL.free);
      const normal = Math.min(paid, TOLL.long - TOLL.free);
      return normal * TOLL.rate + Math.max(0, paid - normal) * TOLL.rate * TOLL.discount;
    };
    const amount = Math.round(cost(this.charged)) - Math.round(cost(before));
    this.toll += amount;
    return amount;
  }
}

export interface TripStats {
  distance: number;
  time: number;
  toll: number;
  tickets: number;
  fines: number;
  score: number;
  charged: number;
  fuelCost?: number;
}

/** 國道存檔：在服務區存，從主選單接著開 */
export interface HighwaySave {
  route: string;
  leg: number;
  /** 這一段裡的里程 */
  s: number;
  /** 存檔地點（服務區名稱） */
  place: string;
  car: string;
  fuel: number;
  trip: TripStats;
  date: number;
}

const SAVE_KEY = 'taiwan-mountain-roads-highway';
const OPTIONS_KEY = 'taiwan-mountain-roads-highway-options';
const store = () => (typeof localStorage === 'undefined' ? null : localStorage);

export function loadHighwaySave(): HighwaySave | null {
  try {
    const raw = store()?.getItem(SAVE_KEY);
    return raw ? (JSON.parse(raw) as HighwaySave) : null;
  } catch {
    return null;
  }
}

export function saveHighway(save: HighwaySave): void {
  store()?.setItem(SAVE_KEY, JSON.stringify(save));
}

export function loadHighwayOptions(): HighwayOptions {
  try {
    return { fuel: true, lawful: false, traffic: true, hill: true, ...JSON.parse(store()?.getItem(OPTIONS_KEY) ?? '{}') };
  } catch {
    return { fuel: true, lawful: false, traffic: true, hill: true };
  }
}

export function saveHighwayOptions(o: HighwayOptions): void {
  store()?.setItem(OPTIONS_KEY, JSON.stringify(o));
}
