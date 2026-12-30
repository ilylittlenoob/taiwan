import CITIES from './cities.json';

/** 各城市的設定（範圍、起點、地區、地標、手動挪開的節點）都在 cities.json，tools/ 的建置程式讀同一份 */
/** neon 是「新竹 2087」的路網，不是可以導航過去的現代城市 */
export type CityId = Exclude<keyof typeof CITIES, 'neon'>;
export const NEON = 'neon' as CityId;
export const CITY_IDS = Object.keys(CITIES).filter((id) => !citySetup(id).future) as CityId[];
export const cityTitle = (id: CityId): string => (id === 'hsinchu' ? '新竹：從家裡出發' : isNeon(id) ? '新竹 2087' : isRegion(id) ? '下載的區域' : `${CITIES[id].name}市區`);
/** 玩家在本機下載的區域（tools/fetch-region.mjs），不在 cities.json 裡 */
export const isRegion = (id: string): boolean => id.startsWith('region-') || isNeon(id);
/** 「新竹 2087」全市：和下載的區域一樣自成一張地圖，不接國道、不和別的城市互相導航 */
export const isNeon = (id: string): boolean => id === 'neon';

/** 地標：取代該處的一般建築。位置取自 Overture 的建築輪廓；yaw 是模型 +Z 的朝向。外型在 LandmarkModels.ts。 */
export interface Landmark {
  id: 'gate' | 'station' | 'railstation' | 'schoolgate' | 'market' | 'tower101' | 'tower85' | 'memorial';
  name: string;
  at: [number, number];
  yaw: number;
  /** 中心在這個範圍內的一般建築不蓋 */
  skip: number;
}

export interface CitySetup {
  name: string;
  city?: string;
  /** 區域座標的原點（TWD97 TM2） */
  origin: [number, number];
  /** 區域座標的範圍 [x0, z0, x1, z1] */
  bounds: [number, number, number, number];
  /** 地名：[名稱, 緯度, 經度] */
  places: [string, number, number][];
  landmarks: Landmark[];
  /** 其他可以選的起點（區域座標，公開地點） */
  starts?: Record<string, [number, number]>;
  /** 自動掃描的路線：起點、終點（null 是車庫、國道）、時速 */
  drives: [string | null, string | null, number][];
  /** 自動解不開、手動挪開的節點或路段中間：[x, z, 往東, 往南]（公尺） */
  shift: [number, number, number, number][];
  /** 拿掉中點在 [x, z] 的多餘小路（卡在兩條高低不同的路中間、不影響通行） */
  drop?: [number, number][];
  /** 立體交叉被畫成一樣高的地方：[x, z, 抬高幾公尺] */
  lift?: [number, number, number][];
  /** 陡坡上的岔路口，路口附近要拉平：[x, z] */
  flat?: [number, number][];
  /** 快速道路依多快的車速磨圓坡度（km/h），同時啟用並排匝道的規則；見 settle.ts 的 FAST */
  expressway?: number;
  /** 「新竹 2087」用的資料：不列入城市、導航與搜尋 */
  future?: boolean;
  /** 街道的轉折換成圓弧（smooth.ts） */
  smooth?: boolean;
  /** 接上國道的匝道被地圖邊界切斷的地方：終點在 at 的路段，開上去就接到國道 route 的里程 s */
  joins?: { at: [number, number]; route: string; s: number; name: string }[];
  /** 要接成同一點的兩個節點（build-city.py 用） */
  merge?: [number, number, number, number][];
}
const PLAIN: CitySetup = { name: '下載的區域', origin: [0, 0], bounds: [0, 0, 0, 0], places: [], landmarks: [], drives: [], shift: [] };
export function citySetup(id: string): CitySetup {
  return (CITIES[id as CityId] as unknown as CitySetup | undefined) ?? PLAIN;
}

export const replaced = (id: string, x: number, z: number): boolean => citySetup(id).landmarks.some((l) => Math.hypot(x - l.at[0], z - l.at[1]) < l.skip);
