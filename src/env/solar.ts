/**
 * 太陽與月亮的位置（純計算）。公式出自 Astronomy Answers，和 suncalc 相同，誤差約 1 角分到 0.3 度，遊戲夠用。
 * 方向向量和遊戲座標一致：x 東、y 上、z 南。
 */
import type { RGB } from './lighting';

const RAD = Math.PI / 180;
const DAY = 86400000;
/** 台灣時間和 UTC 的差 */
export const TAIPEI = 8 * 3600000;
const { sin, cos, tan, asin, atan2, acos } = Math;

const days = (ms: number) => ms / DAY - 0.5 + 2440588 - 2451545;
const TILT = RAD * 23.4397;
const ra = (l: number, b: number) => atan2(sin(l) * cos(TILT) - tan(b) * sin(TILT), cos(l));
const dec = (l: number, b: number) => asin(sin(b) * cos(TILT) + cos(b) * sin(TILT) * sin(l));
/** 地方恆星時（弧度） */
const sidereal = (d: number, lng: number) => RAD * (280.16 + 360.9856235 * d) + lng * RAD;

function direction(rightAscension: number, declination: number, d: number, lat: number, lng: number): RGB {
  const H = sidereal(d, lng) - rightAscension;
  const p = lat * RAD;
  const y = sin(p) * sin(declination) + cos(p) * cos(declination) * cos(H);
  // 方位：南方為 z、東方為 x
  return [-cos(declination) * sin(H), y, sin(p) * cos(declination) * cos(H) - cos(p) * sin(declination)];
}

function sunCoords(d: number): { ra: number; dec: number; l: number } {
  const M = RAD * (357.5291 + 0.98560028 * d);
  const l = M + RAD * (1.9148 * sin(M) + 0.02 * sin(2 * M) + 0.0003 * sin(3 * M)) + RAD * 102.9372 + Math.PI;
  return { ra: ra(l, 0), dec: dec(l, 0), l };
}

export function sunAt(ms: number, lat: number, lng: number): RGB {
  const d = days(ms);
  const c = sunCoords(d);
  return direction(c.ra, c.dec, d, lat, lng);
}

/** 月亮的方向與被照亮的比例（0 新月～1 滿月） */
export function moonAt(ms: number, lat: number, lng: number): { dir: RGB; lit: number } {
  const d = days(ms);
  const L = RAD * (218.316 + 13.176396 * d);
  const M = RAD * (134.963 + 13.064993 * d);
  const F = RAD * (93.272 + 13.22935 * d);
  const l = L + RAD * 6.289 * sin(M);
  const b = RAD * 5.128 * sin(F);
  const [mr, md] = [ra(l, b), dec(l, b)];
  const s = sunCoords(d);
  const apart = acos(sin(s.dec) * sin(md) + cos(s.dec) * cos(md) * cos(s.ra - mr));
  return { dir: direction(mr, md, d, lat, lng), lit: (1 - cos(apart)) / 2 };
}

/** 星空用的恆星時（時） */
export const starTime = (ms: number, lng: number) => ((((sidereal(days(ms), lng) / RAD / 15) % 24) + 24) % 24);

/** 那一天（台灣時間）的日出、日落，24 小時制 */
export function sunTimes(ms: number, lat: number, lng: number): { rise: number; set: number } {
  const start = Math.floor((ms + TAIPEI) / DAY) * DAY - TAIPEI;
  const up = (h: number) => sunAt(start + h * 3600000, lat, lng)[1] - sin(-0.833 * RAD);
  const find = (a: number, b: number) => {
    const s = Math.sign(up(a));
    for (let i = 0; i < 24; i++) {
      const m = (a + b) / 2;
      if (Math.sign(up(m)) === s) a = m;
      else b = m;
    }
    return a;
  };
  return { rise: find(0, 12), set: find(12, 24) };
}

/** 台灣時間的時刻，24 小時制 */
export const hourOf = (ms: number) => (((ms + TAIPEI) % DAY) + DAY) % DAY / 3600000;

/** 換成光線表用的時刻：表是以 6 點日出、18 點日落設計的 */
export function lightHour(hour: number, { rise, set }: { rise: number; set: number }): number {
  if (hour >= rise && hour <= set) return 6 + ((hour - rise) / (set - rise)) * 12;
  const night = 24 - (set - rise);
  const since = hour > set ? hour - set : hour + 24 - set;
  return (18 + (since / night) * 12) % 24;
}
