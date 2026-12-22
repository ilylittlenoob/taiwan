/** 新竹的地標：取代該處的一般建築。位置取自 Overture 的建築輪廓；yaw 是模型 +Z 的朝向。外型在 LandmarkModels.ts。 */
export interface Landmark {
  id: 'gate' | 'station' | 'market';
  name: string;
  at: [number, number];
  yaw: number;
  /** 中心在這個範圍內的一般建築不蓋 */
  skip: number;
}

export const LANDMARKS: Landmark[] = [
  { id: 'gate', name: '東門城（迎曦門）', at: [-6007, -2592], yaw: Math.PI / 2, skip: 9 },
  // 月台與高架軌道的方向
  { id: 'station', name: '高鐵新竹站', at: [1064, -3044], yaw: Math.atan2(-87, 383), skip: 14 },
  { id: 'market', name: '竹東市場', at: [6256, 4794], yaw: 0, skip: 0 },
];

export const replaced = (x: number, z: number): boolean => LANDMARKS.some((l) => Math.hypot(x - l.at[0], z - l.at[1]) < l.skip);
