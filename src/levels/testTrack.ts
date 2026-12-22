import { CLEAR_DAY } from '../env/presets';
import type { LevelDefinition } from './types';

/**
 * 第一階段的測試彎道：環形，含直線、中速彎、S 彎、一個髮夾彎與緩坡。
 * 控制點為 [x, 高度, z]，依行進方向排列。
 */
export const TEST_TRACK: [number, number, number][] = [
  [0, 1.5, 0],
  [0, 1.5, 60],
  [0, 2, 120],
  [-14, 3, 172],
  [-58, 4.5, 196],
  [-100, 6, 172],
  [-104, 7, 124],
  [-88, 8, 80],
  [-104, 8.5, 36],
  [-110, 8.8, 4],
  [-120, 9, -14],
  [-138, 9, -14],
  [-148, 8.8, 4],
  [-152, 8.5, 44],
  [-168, 8, 96],
  [-212, 7.5, 118],
  [-256, 6.5, 92],
  [-264, 5.5, 36],
  [-246, 4.5, -34],
  [-196, 3.5, -84],
  [-120, 2.5, -100],
  [-50, 2, -94],
  [-10, 1.6, -56],
];

export const TEST_LEVEL: LevelDefinition = {
  id: 'test',
  name: '測試環道',
  points: TEST_TRACK,
  closed: true,
  tunnels: [[40, 105]],
  modes: [
    { id: 'day', name: '晴天', description: '午後斜陽，乾燥路面。', env: CLEAR_DAY },
    { id: 'rain', name: '下雨', description: '濕滑路面，路面會反射燈光與天空。', env: { ...CLEAR_DAY, rain: 0.8, wet: 1, overcast: 0.8, fogDensity: 0.0022 } },
    { id: 'night', name: '夜間', description: '月光與車燈，路面微濕。', env: { ...CLEAR_DAY, hour: 21, wet: 0.5 } },
  ],
};
