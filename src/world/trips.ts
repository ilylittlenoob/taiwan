/** 全島地圖要能一路開到底的路線，與途中經過的地點（大約的位置，只用來決定走哪條路；景點的精確座標另外由 OSM 取得）。導航的預設目的地、掃描（tools/world/scan.mjs）共用 */
export interface Place {
  name: string;
  /** 緯度、經度 */
  at: [number, number];
}
export const PLACES: Record<string, Place> = {
  taipei: { name: '台北車站', at: [25.0478, 121.517] },
  taichung: { name: '台中車站', at: [24.1369, 120.6869] },
  wufeng: { name: '霧峰', at: [24.0614, 120.6996] },
  puli: { name: '埔里', at: [23.9665, 120.9694] },
  wushe: { name: '霧社', at: [24.023725, 121.134344] },
  wuling: { name: '武嶺', at: [24.13711, 121.27614] },
  dayuling: { name: '大禹嶺', at: [24.18066, 121.31121] },
  lishan: { name: '梨山', at: [24.2556, 121.2519] },
  wulingfarm: { name: '武陵農場路口', at: [24.3492, 121.3105] },
  siyuan: { name: '思源埡口', at: [24.3925, 121.3553] },
  nanshan: { name: '南山', at: [24.4386, 121.3858] },
  qilan: { name: '棲蘭', at: [24.5917, 121.4977] },
  yilan: { name: '宜蘭市', at: [24.7546, 121.758] },
  luodong: { name: '羅東', at: [24.6779, 121.7745] },
  toucheng: { name: '頭城', at: [24.859, 121.8233] },
  suao: { name: '蘇澳', at: [24.5951, 121.8516] },
  nanao: { name: '南澳', at: [24.4634, 121.8008] },
  qingshui: { name: '清水斷崖（崇德）', at: [24.1717, 121.6553] },
  hualien: { name: '花蓮車站', at: [23.9931, 121.6011] },
  ruisui: { name: '瑞穗', at: [23.4973, 121.3765] },
  chishang: { name: '池上', at: [23.1222, 121.2153] },
  guanshan: { name: '關山', at: [23.0454, 121.1634] },
  changbin: { name: '長濱', at: [23.3156, 121.4518] },
  sanxiantai: { name: '三仙台', at: [23.1246, 121.4093] },
  dulan: { name: '都蘭', at: [22.8783, 121.2294] },
  taitung: { name: '台東市', at: [22.7553, 121.1504] },
  taimali: { name: '太麻里', at: [22.6155, 121.0045] },
  duoliang: { name: '多良', at: [22.507, 120.9585] },
  fangliao: { name: '枋寮', at: [22.3656, 120.5936] },
  pingtung: { name: '屏東車站', at: [22.669, 120.4862] },
  kaohsiung: { name: '高雄車站', at: [22.6397, 120.3022] },
};
export interface TripPlan {
  name: string;
  stops: string[];
  /** 一定要經過的省道、國道 */
  via?: string[];
  oneway?: boolean;
}
export const TRIPS: TripPlan[] = [
  { name: '台中 → 武嶺 → 宜蘭', stops: ['taichung', 'puli', 'wushe', 'wuling', 'dayuling', 'lishan', 'wulingfarm', 'siyuan', 'nanshan', 'qilan', 'yilan'], via: ['國6', '台14', '台14甲', '台8', '台7甲', '台7'] },
  { name: '台北 → 宜蘭（國5）', stops: ['taipei', 'yilan'], via: ['國5'] },
  { name: '宜蘭 → 花蓮（蘇花）', stops: ['yilan', 'luodong', 'suao', 'nanao', 'qingshui', 'hualien'], via: ['台9'] },
  { name: '花蓮 → 台東（縱谷）', stops: ['hualien', 'ruisui', 'chishang', 'guanshan', 'taitung'], via: ['台9'] },
  { name: '花蓮 → 台東（海岸）', stops: ['hualien', 'changbin', 'sanxiantai', 'dulan', 'taitung'], via: ['台11'] },
  { name: '台東 → 高雄（南迴）', stops: ['taitung', 'taimali', 'duoliang', 'fangliao', 'pingtung', 'kaohsiung'], via: ['台9'] },
  { name: '台北 → 台東（不指定路線）', stops: ['taipei', 'taitung'] },
  { name: '台北 → 高雄（不指定路線）', stops: ['taipei', 'kaohsiung'] },
];
