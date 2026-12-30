/** 可以選的駕駛。模型是 VRoid 的官方範例，衣服與轉換在 tools/blender/anime.py 的 PEOPLE */
export interface Person {
  id: string;
  label: string;
  hint: string;
  /** 建模時的身高（公尺） */
  tall: number;
}

export const PEOPLE: Person[] = [
  { id: 'sora', label: '女性・背心寬褲', hint: '長直髮、黑色細肩背心、刷白寬褲', tall: 1.66 },
  { id: 'sora-pilot', label: '女性・駕駛服', hint: '酒紅色賽車服：米白斜帶、金色滾邊、手套', tall: 1.66 },
  { id: 'sora-knit', label: '女性・針織外套', hint: '長直髮、米白針織外套、短褲、黑色褲襪', tall: 1.66 },
  { id: 'mio', label: '澪・夜航服', hint: '原創角色：深藍色短髮、齊瀏海、金色眼睛、深藍配青色的駕駛服', tall: 1.68 },
  { id: 'ren', label: '男性・機能外套', hint: '黑灰色機能外套、工作褲、短靴', tall: 1.78 },
];

export const personById = (id: string): Person => PEOPLE.find((p) => p.id === id) ?? PEOPLE[0];
