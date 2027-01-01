/** 即時天氣的觀測點：固定的公開地點。只會把這裡的座標送給天氣服務，不會送出車子或家的位置。 */
export interface Station {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** 高山要指定海拔，氣溫才對 */
  elevation?: number;
}

export const WULING: Station = { id: 'wuling', name: '武嶺', lat: 24.137, lng: 121.276, elevation: 3275 };
const CINGJING: Station = { id: 'cingjing', name: '清境', lat: 24.06, lng: 121.16, elevation: 1750 };
const PLAINS: Station[] = [
  { id: 'taipei', name: '台北', lat: 25.05, lng: 121.53 },
  { id: 'taoyuan', name: '桃園', lat: 24.98, lng: 121.3 },
  { id: 'hsinchu', name: '新竹', lat: 24.81, lng: 120.98 },
  { id: 'miaoli', name: '苗栗', lat: 24.56, lng: 120.82 },
  { id: 'taichung', name: '台中', lat: 24.16, lng: 120.66 },
  { id: 'changhua', name: '彰化', lat: 24.0, lng: 120.53 },
  { id: 'nantou', name: '南投', lat: 23.91, lng: 120.69 },
  { id: 'yunlin', name: '雲林', lat: 23.71, lng: 120.5 },
  { id: 'chiayi', name: '嘉義', lat: 23.48, lng: 120.45 },
  { id: 'tainan', name: '台南', lat: 23.0, lng: 120.23 },
  { id: 'kaohsiung', name: '高雄', lat: 22.65, lng: 120.32 },
  { id: 'pingtung', name: '屏東', lat: 22.55, lng: 120.54 },
  { id: 'keelung', name: '基隆', lat: 25.13, lng: 121.74 },
  { id: 'yilan', name: '宜蘭', lat: 24.75, lng: 121.75 },
  { id: 'suao', name: '蘇澳', lat: 24.6, lng: 121.85 },
  { id: 'hualien', name: '花蓮', lat: 23.98, lng: 121.6 },
  { id: 'yuli', name: '玉里', lat: 23.34, lng: 121.31 },
  { id: 'chenggong', name: '成功', lat: 23.1, lng: 121.37 },
  { id: 'taitung', name: '台東', lat: 22.75, lng: 121.15 },
  { id: 'dawu', name: '大武', lat: 22.36, lng: 120.9 },
];
/** 山區：氣溫、雲霧和山腳完全不同 */
const PEAKS: Station[] = [
  WULING,
  CINGJING,
  { id: 'lishan', name: '梨山', lat: 24.256, lng: 121.252, elevation: 1950 },
  { id: 'siyuan', name: '思源埡口', lat: 24.392, lng: 121.355, elevation: 1948 },
  { id: 'nanshan', name: '南山', lat: 24.439, lng: 121.386, elevation: 1170 },
];

/** 平地：最近的觀測點；x、y 是 TM2 座標（公尺） */
export function stationAt(x: number, y: number): Station {
  return closest(PLAINS, x, y);
}
function closest(list: Station[], x: number, y: number): Station {
  const lat = y / 110720;
  const lng = 121 + (x - 250000) / (111320 * Math.cos((lat * Math.PI) / 180));
  const far = (s: Station) => (s.lat - lat) ** 2 + ((s.lng - lng) * 0.91) ** 2;
  return list.reduce((a, b) => (far(b) < far(a) ? b : a));
}

/** 由山上開到平地的路：800 m 以上用山區的觀測點 */
export const roadStation = (x: number, y: number, altitude: number): Station => closest(altitude > 800 ? PEAKS : PLAINS, x, y);

/** 山路依海拔 */
export const mountainStation = (altitude: number): Station => (altitude > 2500 ? WULING : CINGJING);
