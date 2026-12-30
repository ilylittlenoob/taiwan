import type { LevelDefinition } from '../levels/types';
import { neonCity, neonRoute } from './layout';
import { NEON_MODES } from './modes';

/** 「新竹 2087：東門街」：手工安排的一小段，東門城前 200 公尺與圓環；全市在 town/ */
/** 主街：雙向四車道 */
const WIDTH = { lane: 6.65, rail: 6.9, edge: 7, spawn: 1.9, markings: [] };

export async function loadNeon(): Promise<LevelDefinition> {
  return {
    id: 'hsinchu-2087-street', name: '新竹 2087：東門街', points: neonRoute(neonCity()), closed: false, width: WIDTH, modes: NEON_MODES, neon: true, baseAltitude: 30,
    segments: [{ name: '東門街', s: 0 }, { name: '東門圓環', s: 205 }],
  };
}
