import { drain } from '../core/pause';
import { Corridor } from './Corridor';
import { motorway, RoadPath } from './RoadPath';
import { HIGHWAY_MODES, legId, loadLeg } from './highway';
import { cityTitle, NEON, type CityId } from '../city/landmarks';
import { CITY_MODES, loadTown } from './cities';
import { planEdges, planMotorwayEdges, type EdgePlan, type Side } from './roadside';
import { TerrainField } from './TerrainField';
import { TEST_LEVEL } from './testTrack';
import type { LevelDefinition, LevelMode } from './types';
import { loadNeon } from '../neon';
import { NEON_MODES } from '../neon/modes';
import { loadTripLeg, TRIP_MODES } from '../world/trip';
import { loadWuling, WULING_MODES } from './wuling';
import { loadWulingFull, WULING_FULL_MODES } from './wulingFull';

/** 關卡清單與載入。不依賴畫面，地形 worker 也用這裡。 */
export interface LevelEntry {
  id: string;
  name: string;
  description: string;
  modes: LevelMode[];
  /** 依序的計時檢查點名稱（選單用，和 LevelDefinition.checkpoints 對應）；有值時可以選全程、單段或自由駕駛 */
  stops?: string[];
  /** 國道路線（n1s、n3n）：選單改成國道的出發頁 */
  route?: string;
  load(): Promise<LevelDefinition>;
  /** 主選單「從家裡出發」可以選的起點名稱 */
  start?: string;
  /** 城市關卡（選單用） */
  city?: boolean;
}

/** 讀取關卡定義，並套用掃描工具產生的修正（沒有修正檔就略過） */
export async function loadLevel(entry: LevelEntry): Promise<LevelDefinition> {
  const def = await entry.load();
  try {
    // 國道的分段用分段自己的 id（highway-n1s-3）
    const res = await fetch(`${import.meta.env.BASE_URL}levels/${def.motorway || def.city || def.leg ? def.id : entry.id}/fixes.json`);
    if (res.ok && res.headers.get('content-type')?.includes('json')) def.fixes = (await res.json()) as LevelDefinition['fixes'];
  } catch {
    // 沒有修正檔
  }
  return def;
}

export const LEVELS: LevelEntry[] = [
  {
    id: 'wuling',
    name: '武嶺（台14甲）',
    description: '鳶峰到武嶺，海拔 2750 爬升到 3275 公尺，全長 7.4 公里。真實道路與地形。',
    modes: WULING_MODES,
    load: loadWuling,
  },
  {
    id: 'wuling-full',
    name: '台14甲 全程：霧社 → 武嶺',
    description: '霧社出發，經清境、翠峰、鳶峰、昆陽到武嶺，海拔 1150 爬升到 3275 公尺，全長 31 公里。有分段計時與存檔。',
    modes: WULING_FULL_MODES,
    stops: ['霧社', '清境', '翠峰', '鳶峰', '昆陽', '武嶺'],
    load: loadWulingFull,
  },
  {
    id: 'lanyang',
    name: '武嶺 → 大禹嶺 → 梨山 → 宜蘭',
    description: '台14甲、台8、台7甲、台7，149 公里真實道路與地形：下大禹嶺，沿中橫到梨山，翻過思源埡口，順著蘭陽溪到宜蘭市。途中沒有載入畫面，往回開可以一路回到霧社。',
    modes: TRIP_MODES,
    load: () => loadTripLeg('lanyang', 0),
  },
  {
    id: 'highway',
    name: '國道：台北 → 高雄（國1 南下）',
    description: '中山高速公路，台北交流道到高雄端 349 km，真實路線與地形。三線道、中央分隔、ETC 門架與服務區。',
    modes: HIGHWAY_MODES,
    route: 'n1s',
    load: () => loadLeg('n1s', 0),
  },
  {
    id: 'highway3',
    name: '國道：高雄 → 台北（國3 北上）',
    description: '福爾摩沙高速公路，大鵬灣端到汐止 421 km，山線隧道與高架橋。開到終點會接回國1 南下，整圈約 770 km。',
    modes: HIGHWAY_MODES,
    route: 'n3n',
    load: () => loadLeg('n3n', 0),
  },
  {
    id: 'hsinchu',
    name: '新竹：竹中車站出發',
    start: '竹中車站',
    description: '從竹中車站正對面的車庫出發，新竹縣市的每條街都能開：竹科、新竹市區、竹北高鐵、頭前溪。導航會帶你上國道，接到國1 或國3。',
    modes: CITY_MODES,
    city: true,
    load: () => loadTown('hsinchu'),
  },
  {
    id: 'hsinchu-jubei',
    name: '新竹：竹北高中出發',
    start: '竹北高中（陽明交大附中）',
    description: '從陽明交大附屬竹北高中校門對面的車庫出發，旁邊就是中華路與竹北市區。和竹中車站是同一張新竹地圖。',
    modes: CITY_MODES,
    city: true,
    load: () => loadTown('hsinchu', 'jubei'),
  },
  ...(Object.entries({
    taipei: '臺北市與新北市區（板橋、三重、中和、永和、新莊、新店）。信義區高樓群、環河與建國高架、跨過淡水河的大橋。',
    taoyuan: '桃園、中壢、青埔、南崁、大園與桃園機場。',
    taichung: '臺中市區、七期、逢甲、高鐵臺中站、大里、太平與潭子。',
    tainan: '府城巷弄、安平、永康、仁德與高鐵臺南站。',
    kaohsiung: '高雄市區、愛河、港邊、左營、鳳山、小港與楠梓。',
  }) as [CityId, string][]).map(([id, text]) => ({ id, name: cityTitle(id), description: `${text}每條街都能開，導航可以帶你上國道。`, modes: CITY_MODES, city: true, load: () => loadTown(id) })),
  {
    id: 'hsinchu-2087',
    name: '新竹 2087',
    description: '六十年後的整個新竹市與竹北市。下雨的深夜，霓虹倒映在柏油路上：東門城、車站、竹科、高鐵特區、南寮，真實的每條街都能開。',
    modes: NEON_MODES,
    load: () => loadTown(NEON),
  },
  {
    id: 'hsinchu-2087-street',
    name: '新竹 2087：東門街',
    description: '手工安排的一小段：東門城前 200 公尺與圓環，招牌、行人、空中交通最密的地方。',
    modes: NEON_MODES,
    load: loadNeon,
  },
  {
    id: 'test',
    name: '測試環道',
    description: '環形練習場，有髮夾彎、S 彎與一段隧道。',
    modes: TEST_LEVEL.modes,
    load: async () => TEST_LEVEL,
  },
];

/** 關卡的純計算部分：道路、地形、路緣與整地。主執行緒與地形 worker 各建一份，結果相同。 */
export interface LevelCore {
  road: RoadPath;
  terrain: TerrainField | null;
  edges: Record<Side, EdgePlan>;
  corridor: Corridor | null;
}

/** 全島路網產生的山路中的一段：trip-<路線>-<段> */
export function tripEntry(id: string): LevelEntry {
  const [, trip, leg] = /^trip-(\w+)-(\d+)$/.exec(id)!;
  return { id, name: LEVELS.find((l) => l.id === trip)?.name ?? trip, description: '', modes: TRIP_MODES, load: () => loadTripLeg(trip, Number(leg)) };
}

/** 依 id 讀取關卡；國道的每一段是 highway-<路線>-<段> */
export async function loadById(id: string): Promise<LevelDefinition> {
  const leg = /^highway-(\w+)-(\d+)$/.exec(id);
  if (leg) return loadLevel({ id, name: '', description: '', modes: HIGHWAY_MODES, load: () => loadLeg(leg[1], Number(leg[2])) });
  if (id.startsWith('trip-')) return loadLevel(tripEntry(id));
  const entry = LEVELS.find((l) => l.id === id);
  if (!entry) throw new Error(`沒有關卡 ${id}`);
  return loadLevel(entry);
}
export { legId };

export function* coreSteps(def: LevelDefinition): Generator<void, LevelCore> {
  const road = new RoadPath(def.points, def.closed, def.motorway ? motorway(def.motorway.lanes) : def.width);
  yield;
  const terrain = def.macro ? new TerrainField(road, def) : null;
  const side = (s: Side) => (def.motorway ? planMotorwayEdges(road, s, def.motorway.walls, def.lots) : planEdges(road, terrain, s, def.highway));
  const edges = { [-1]: side(-1), 1: side(1) } as Record<Side, EdgePlan>;
  yield;
  return { road, terrain, edges, corridor: terrain ? new Corridor(road, terrain, edges, def.fixes) : null };
}

export const levelCore = (def: LevelDefinition): LevelCore => drain(coreSteps(def));
