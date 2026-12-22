import { CatmullRomCurve3, Vector3 } from 'three';
import { clamp } from '../core/math';

/** 路面標線：離中心線的位置、寬度、顏色；dash 為虛線的 [實線, 間隔] 長度（公尺） */
export interface Marking {
  at: number;
  width: number;
  color: 'white' | 'yellow';
  dash?: [number, number];
}

/** 道路斷面尺寸（公尺，從中心線起算，左右對稱） */
export interface RoadWidth {
  /** 車道外緣，白線位置 */
  lane: number;
  /** 護欄內緣 */
  rail: number;
  /** 鋪面外緣 */
  edge: number;
  /** 起步與重生的車道中心（右側為正） */
  spawn: number;
  markings: Marking[];
  /** 雙向分隔的道路：中央水泥護欄的半寬。中心線在護欄正中，右半邊是玩家的行車方向 */
  median?: number;
  /** 單向的車道中心（右側為正，由內而外）；對向是負值 */
  lanes?: number[];
}

/** 台灣山區雙向兩車道（預設） */
export const ROAD: RoadWidth = {
  lane: 3.5,
  rail: 5.1,
  edge: 5.6,
  spawn: 1.75,
  markings: [
    { at: -0.11, width: 0.1, color: 'yellow' },
    { at: 0.11, width: 0.1, color: 'yellow' },
    { at: -3.5, width: 0.15, color: 'white' },
    { at: 3.5, width: 0.15, color: 'white' },
  ],
};

/**
 * 國道雙向各 lanes 線：中央分隔護欄半寬 0.3 m、內側路肩 1 m、車道 3.75 m、外側路肩 3 m。
 * 中心線在中央分隔正中，兩個方向左右對稱。內側是黃色邊線，車道線是 4 m 實線、6 m 間隔的白色虛線。
 */
export function motorway(lanes = 3): RoadWidth {
  const LANE = 3.75;
  const median = 0.3;
  const inner = median + 1;
  const outer = inner + lanes * LANE;
  const half: Marking[] = [
    { at: inner, width: 0.15, color: 'yellow' },
    ...Array.from({ length: lanes - 1 }, (_, k) => ({ at: inner + (k + 1) * LANE, width: 0.15, color: 'white' as const, dash: [4, 6] as [number, number] })),
    { at: outer, width: 0.2, color: 'white' },
  ];
  return {
    lane: outer,
    rail: outer + 3,
    edge: outer + 3.5,
    spawn: outer - LANE / 2,
    median,
    lanes: Array.from({ length: lanes }, (_, k) => inner + (k + 0.5) * LANE),
    markings: [...half, ...half.map((m) => ({ ...m, at: -m.at }))],
  };
}

export interface RoadSample {
  s: number;
  x: number;
  y: number;
  z: number;
  /** 水平單位前進方向 */
  fx: number;
  fz: number;
  /** 水平單位右方 */
  rx: number;
  rz: number;
  /** 曲率（1/m），正為右彎 */
  k: number;
  /** 超高：往右每公尺的高度變化 */
  bank: number;
}

export interface RoadQuery {
  index: number;
  /** 正為道路右側 */
  offset: number;
  sample: RoadSample;
}

/** 由 CatmullRom 曲線產生的道路中心線，約每 2 m 一個取樣點。 */
/** 一段取樣點範圍 [from, to]（含兩端），串流關卡一次建一段 */
export interface Span {
  from: number;
  to: number;
}

export class RoadPath {
  readonly samples: RoadSample[];
  readonly length: number;

  constructor(
    points: readonly (readonly [number, number, number])[],
    readonly closed = true,
    /** 道路斷面 */
    readonly w: RoadWidth = ROAD,
  ) {
    const curve = new CatmullRomCurve3(points.map((p) => new Vector3(...p)), closed, 'centripetal');
    curve.arcLengthDivisions = points.length * 60;
    this.length = curve.getLength();
    const segments = Math.round(this.length / 2);
    const n = closed ? segments : segments + 1;
    const ds = this.length / segments;
    const pts = Array.from({ length: n }, (_, i) => curve.getPointAt(i / segments));
    const at = <T>(a: T[], i: number) => a[closed ? (i + n) % n : clamp(i, 0, n - 1)];
    const heading = pts.map((_, i) =>
      Math.atan2(at(pts, i + 1).x - at(pts, i - 1).x, at(pts, i + 1).z - at(pts, i - 1).z),
    );
    const rawK = heading.map((_, i) => {
      const d = at(heading, i + 1) - at(heading, i - 1);
      return -Math.atan2(Math.sin(d), Math.cos(d)) / (2 * ds); // 航向減少是右轉
    });

    this.samples = pts.map((p, i) => {
      // 平滑曲率，讓超高漸變
      let k = 0;
      for (let j = -4; j <= 4; j++) k += at(rawK, i + j) / 9;
      const fx = Math.sin(heading[i]);
      const fz = Math.cos(heading[i]);
      return { s: i * ds, x: p.x, y: p.y, z: p.z, fx, fz, rx: -fz, rz: fx, k, bank: -clamp(k * 1.6, -0.06, 0.06) };
    });
  }

  /** 取樣點之間的區段數；環形路最後一段接回起點 */
  get segments(): number {
    return this.closed ? this.samples.length : this.samples.length - 1;
  }

  /** 整條路的範圍 */
  get all(): Span {
    return { from: 0, to: this.segments };
  }

  /** 環形路會繞回，有端點的路停在端點 */
  at(i: number): RoadSample {
    return this.samples[this.wrap(i)];
  }

  wrap(i: number): number {
    const n = this.samples.length;
    return this.closed ? ((i % n) + n) % n : clamp(i, 0, n - 1);
  }

  /** 里程（公尺）對應的取樣點 */
  nearestS(s: number): number {
    return this.wrap(Math.round((s / this.length) * this.segments));
  }

  /** 路面上的點 */
  point(i: number, offset: number, lift = 0): [number, number, number] {
    const p = this.at(i);
    return [p.x + p.rx * offset, p.y + p.bank * offset + lift, p.z + p.rz * offset];
  }

  /** 最近的道路位置。給 hint 時只搜尋附近，避免跳到隔壁路段。 */
  nearest(x: number, z: number, hint?: number): RoadQuery {
    const n = this.samples.length;
    let best = 0;
    let bestD = Infinity;
    const from = hint === undefined ? 0 : hint - 15;
    const to = hint === undefined ? n - 1 : hint + 15;
    for (let i = from; i <= to; i++) {
      const p = this.at(i);
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = this.wrap(i);
      }
    }
    const sample = this.samples[best];
    return { index: best, offset: (x - sample.x) * sample.rx + (z - sample.z) * sample.rz, sample };
  }
}
