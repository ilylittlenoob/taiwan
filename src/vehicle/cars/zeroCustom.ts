import { GATE_6 } from '../../driver/types';
import type { CarSpec } from './types';

/** 完全自訂改裝車的基準規格：實際的數值由 custom/derive.ts 依玩家的改裝算出來 */
export default {
  id: 'zero-custom',
  name: 'Zero Custom',
  order: 27,
  description: '原創的雙門後驅跑車，每個零件都能換：外觀、輪框、車漆、內裝、引擎、變速箱、底盤。選好後馬上就能試車。',
  engineLabel: '2.0L 直四',
  mass: 1210, frontWeight: 0.52, comHeight: 0, yawInertia: 0.92, wheelBase: 2.58, track: 1.57, wheelRadius: 0.335, wheelWidth: 0.245,
  engine: { curve: [[1000, 130], [3000, 185], [5000, 205], [6500, 195], [7500, 165]], idle: 850, redline: 7200, limiter: 7400, inertia: 0.1 },
  gears: [3.6, 2.15, 1.5, 1.15, 0.93, 0.78], reverse: 3.4, finalDrive: 4.1, shiftTime: 0.24, gearboxLabel: '6 速手排', layout: 'front',
  drive: { type: 'RWD', lsdPreload: 90, lsdRatio: 0.4 },
  suspension: { sag: 0.08, damping: 0.45, rollFront: 18000, rollRear: 10000 },
  tire: { gripFront: 1.18, gripRear: 1.2, peakFront: 0.115, peakRear: 0.105, falloff: 1.34, slickLoss: 1 },
  brake: { power: 1, front: 0.62 }, handbrakeSlip: 0.4, steer: { max: 0.62, rate: 6.6, reach: 1.05 },
  aero: { cd: 0.33, area: 2.05 }, downforce: 0.15, stability: 1,
  sound: { firings: 4, pulse: 0.5, uneven: 0.15, resonance: [[120, 1, 16], [260, 0.7, 9], [520, 0.3, 5]], cutoff: 2000, intake: 0.4, turbo: 0, crackle: 0.5, brap: 0 },
  ratings: { accel: 5, top: 5, handling: 7, brake: 6, drift: 8 },
  paints: [{ id: 'custom', label: '自訂', upper: 0xc8102e, lower: 0xc8102e, metalness: 0.2 }],
  modelUrl: 'models/zero-custom-{lod}.glb',
  eye: [0.36, 1.05, -0.28], lamp: [0.63, 0.69, 2.0],
  cabin: { screen: 'analog', doors: 'swing', glow: { color: [0.13, 0.11, 0.08], at: [[-0.35, 0.85, 0.45], [0, 0.85, 0.45], [0.36, 0.85, 0.45]], room: [0.9, -1.6, 1.0] } },
  driver: {
    floor: 0.18, hip: [0.36, 0.394, -0.258], recline: 20, slide: [-0.1, 0.18], roof: 1.194,
    wheel: { at: [0.36, 0.66, 0.285], lean: 21, r: 0.176, tube: 0.0165 },
    shift: { kind: 'manual', pivot: [0, 0.416, 0.18], knob: [0, 0.589, 0.162], r: 0.023, gate: GATE_6, throw: [0.03, 0.037] },
    handbrake: { pivot: [0.058, 0.413, -0.135], grip: [0.058, 0.486, 0.003], tip: [0.058, 0.507, 0.06], r: 0.0145 },
    pedals: { clutch: [0.46, 0.305, 0.69], brake: [0.36, 0.305, 0.69], throttle: [0.26, 0.3, 0.69] },
    footrest: [0.56, 0.295, 0.71],
  },
  shape: {
    front: 2.14, rear: -2.08, corner: 0.32, halfWidth: 0.895, taperFront: 0.06, taperRear: 0.05, flare: [0.02, 0.03], arch: 0.41, bow: [0.14, 0.08], smooth: true,
    belt: [[-2.08, 0.905], [-1.72, 0.955], [-1.15, 0.94], [-0.4, 0.895], [0.4, 0.88], [0.84, 0.87], [1.4, 0.84], [1.82, 0.785], [2.14, 0.70]],
    roof: [[-1.58, 0.955], [-1.15, 1.10], [-0.75, 1.21], [-0.3, 1.27], [0.05, 1.275], [0.28, 1.245], [0.82, 0.875]],
    cabin: [0.755, 0.56], cowl: 0.82, roofFront: 0.26, roofRear: -0.62, hatchEnd: -1.58, split: 0.4, tuck: [0.05, 0.09], sill: 0.17, hoodCrown: 0.04,
    windows: [[0.64, -0.48, 0.24, -0.46], [-0.56, -1.12, -0.55, -0.86]],
    doors: [0.66, -0.56], roofPaint: 'body', bumper: { black: false, front: [0.18, 0.5], rear: [0.3, 0.55], depth: 0.03 },
    lamps: { y: [0.63, 0.74], x: [0.46, 0.8] }, mouths: [], tail: { style: 'blocks', y: [0.67, 0.79], x: [0.29, 0.8] }, wing: null,
    interior: { dash: 'modern', color: 0x141416, seat: 0x1c1d20, trim: 0xa01020, seats: 'sport', wheel: 'three', shifter: 'manual' },
    fenders: [0.045, 0.045], exhausts: [-0.42, 0.42], plate: { front: 0, rear: 0.728 }, rim: { radius: 0.235, spokes: 5, color: 0x2a2c30 },
  },
} satisfies CarSpec as CarSpec;
