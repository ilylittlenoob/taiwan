import type { EnvironmentPreset } from '../env/presets';
import { BASE } from '../env/presets';
import type { LevelDefinition, LevelMode } from '../levels/types';
import { neonCity, neonRoute } from './layout';

/** 「新竹 2087」：獨立的地圖，和真實新竹互不影響。目前是東門城前 200 公尺與圓環 */
const NIGHT: EnvironmentPreset = {
  ...BASE, timeScale: 0.02, cloudCover: 0.6, cloudShadow: 0, godRays: 0,
  cityGlow: [0.03, 0.021, 0.056],
  grade: { shadows: [0.93, 1.0, 1.08], highlights: [1.03, 1, 1], saturation: 1.1, contrast: 1.13 },
};
const mode = (id: string, name: string, description: string, env: Partial<EnvironmentPreset>): LevelMode => ({ id, name, description, env: { ...NIGHT, ...env } });
export const NEON_MODES: LevelMode[] = [
  mode('drizzle', '深夜小雨', '晚上十一點，招牌全亮，細雨斜飄', { hour: 23.2, overcast: 0.8, rain: 0.34, wet: 0.92, fogDensity: 0.0014, wind: 1.2 }),
  mode('dusk', '黃昏雨後', '雨剛停，西邊還有一抹橘色，路上都是積水', { hour: 17.95, overcast: 0.08, cloudCover: 0.5, wet: 0.95, fogDensity: 0.0012, wind: 0.9 }),
  mode('storm', '深夜暴雨', '狂風、閃電，雨打在擋風玻璃上', { hour: 1.4, overcast: 1, rain: 1, wet: 1, fogDensity: 0.0035, wind: 2.2, storm: true }),
  mode('dawn', '黎明濃霧', '清晨五點多，霧把高樓都吃掉了，招牌還沒關', { hour: 5.35, overcast: 0.55, wet: 0.7, fogDensity: 0.0105, wind: 0.5 }),
];

/** 主街：雙向四車道 */
const WIDTH = { lane: 6.65, rail: 6.9, edge: 7, spawn: 1.9, markings: [] };

export async function loadNeon(): Promise<LevelDefinition> {
  return {
    id: 'hsinchu-2087', name: '新竹 2087', points: neonRoute(neonCity()), closed: false, width: WIDTH, modes: NEON_MODES, neon: true, baseAltitude: 30,
    segments: [{ name: '東門街', s: 0 }, { name: '東門圓環', s: 205 }],
  };
}
