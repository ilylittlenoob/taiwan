import { ellipse, lamp, rect, round } from './parts';
import type { CarSpec } from './types';

/** 圓潤的小型敞篷跑車 */
export default {
  id: 'kaze-roadster',
  name: 'Kaze Roadster',
  order: 2,
  description: '接近 50:50 的配重，靈活又好控制。動力小但過彎快，適合新手。',
  engineLabel: '1.6L 自然進氣直四',
  mass: 955,
  frontWeight: 0.51,
  comHeight: 0,
  yawInertia: 0.9,
  wheelBase: 2.265,
  track: 1.42,
  wheelRadius: 0.29,
  wheelWidth: 0.19,
  engine: {
    curve: [[800, 85], [2000, 112], [3500, 126], [5500, 135], [6500, 124], [7000, 114]],
    idle: 850, redline: 7000, limiter: 7200, inertia: 0.055,
  },
  gears: [3.136, 1.888, 1.33, 1, 0.814],
  reverse: 3.758,
  finalDrive: 4.6,
  shiftTime: 0.24,
  drive: { type: 'RWD', lsdPreload: 40, lsdRatio: 0.25 },
  suspension: { sag: 0.075, damping: 0.45, rollFront: 10500, rollRear: 4500 },
  tire: { gripFront: 1.32, gripRear: 1.41, peakFront: 0.115, peakRear: 0.115, falloff: 1.25, slickLoss: 0.95 },
  brake: { power: 1.02, front: 0.62 },
  handbrakeSlip: 0.24,
  steer: { max: 0.62, rate: 7.2, reach: 1.02 },
  aero: { cd: 0.38, area: 1.67 },
  sound: {
    firings: 4, pulse: 0.45, uneven: 0.12, resonance: [[165, 0.8, 13], [390, 0.6, 7], [800, 0.24, 4]],
    cutoff: 2500, intake: 0.6, turbo: 0, crackle: 0.3, brap: 0,
  },
  ratings: { accel: 3, top: 3, handling: 9, brake: 7, drift: 3 },
  paints: [
    { id: 'red', label: '經典紅', upper: 0xb3130f, lower: 0xb3130f },
    { id: 'blue', label: '天藍', upper: 0x2c6fb4, lower: 0x2c6fb4 },
    { id: 'green', label: '賽車綠', upper: 0x0f3524, lower: 0x0f3524, metalness: 0.2 },
    { id: 'white', label: '純白', upper: 0xeeeeea, lower: 0xeeeeea },
  ],
  shape: {
    front: 1.97, rear: -1.97, corner: 0.36, halfWidth: 0.825, taperFront: 0.07, taperRear: 0.06, flare: [0.012, 0.014], arch: 0.372, bow: [0.17, 0.12], smooth: true,
    belt: [[-1.97, 0.74], [-1.8, 0.83], [-1.3, 0.86], [-0.6, 0.845], [0.1, 0.835], [0.6, 0.85], [1.2, 0.79], [1.7, 0.69], [1.88, 0.62], [1.97, 0.54]],
    roof: [[-0.78, 0.855], [-0.1, 1.12], [0.1, 1.165], [0.6, 0.86]],
    cabin: [0.7, 0.57], cowl: 0.6, roofFront: 0.1, roofRear: -0.1, hatchEnd: -0.86, split: 0.48, tuck: [0.07, 0.075], sill: 0.18, hoodCrown: 0.035, open: true,
    windows: [], doors: [0.46, -0.56], roofPaint: 'body',
    bumper: { black: false, front: [0.27, 0.45], rear: [0.33, 0.5], depth: 0.028 },
    popup: { x: 0.47, z: 1.5, w: 0.33, d: 0.2 },
    mouths: [{ y: [0.27, 0.42], w: 0.36, oval: true }],
    tail: { style: 'blocks', y: [0.6, 0.72], x: [0.4, 0.68] },
    wing: null,
    interior: { dash: 'retro', color: 0x1d1e20, seat: 0x2a2b2e, trim: 0x8a8d90, seats: 'sport', wheel: 'four', shifter: 'manual' },
    fenders: [0.02, 0.015],
    graphics: [
      // 橢圓進氣口（笑臉）、保險桿上的圓形方向燈
      { on: 'front', pts: ellipse(0, 0.345, 0.3, 0.068), mat: 'black', mirror: false },
      ...round('front', 0.55, 0.365, 0.032, 'amber'),
      // 圓角長方形尾燈：紅、琥珀、白三段
      ...lamp('rear', rect(0.34, 0.6, 0.72, 0.72), 'tail', { round: 0.045 }),
      { on: 'rear', pts: rect(0.36, 0.612, 0.46, 0.708), mat: 'amber', round: 0.02, out: 0.01 },
      { on: 'rear', pts: rect(0.47, 0.612, 0.54, 0.708), mat: 'reverse', round: 0.01, out: 0.01 },
    ],
    exhausts: [-0.45], plate: { front: 0.5, rear: 0.62 }, rim: { radius: 0.18, spokes: 7, color: 0xb4b8bc },
  },
} satisfies CarSpec as CarSpec;
