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
];

/** 平地：最近的觀測點；x、y 是 TM2 座標（公尺） */
export function stationAt(x: number, y: number): Station {
  const lat = y / 110720;
  const lng = 121 + (x - 250000) / (111320 * Math.cos((lat * Math.PI) / 180));
  const far = (s: Station) => (s.lat - lat) ** 2 + ((s.lng - lng) * 0.91) ** 2;
  return PLAINS.reduce((a, b) => (far(b) < far(a) ? b : a));
}

/** 山路依海拔 */
export const mountainStation = (altitude: number): Station => (altitude > 2500 ? WULING : CINGJING);
