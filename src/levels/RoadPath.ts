import { CatmullRomCurve3, Vector3 } from 'three';
import { clamp } from '../core/math';

/** 道路斷面尺寸（公尺，從中心線起算） */
export const ROAD = {
  /** 車道外緣，白線位置 */
  lane: 3.5,
  /** 護欄內緣 */
  rail: 5.1,
  /** 鋪面外緣 */
  edge: 5.6,
} as const;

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
export class RoadPath {
  readonly samples: RoadSample[];
  readonly length: number;

  constructor(
    points: readonly (readonly [number, number, number])[],
    readonly closed = true,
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
