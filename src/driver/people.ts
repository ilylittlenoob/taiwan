/** 可以選的駕駛。長相與衣服在 tools/blender/human.py 的 PEOPLE，都是原創角色 */
export interface Person {
  id: string;
  label: string;
  hint: string;
  /** 建模時的身高（公尺） */
  tall: number;
}

export const PEOPLE: Person[] = [
  { id: 'sora', label: '女性・背心寬褲', hint: '長直髮、黑色細肩背心、刷白寬褲', tall: 1.66 },
  { id: 'sora-pilot', label: '女性・駕駛服', hint: '白色駕駛服：橘色肩帶、綠色護片、手套', tall: 1.66 },
  { id: 'ren', label: '男性・便服', hint: '短髮、灰色上衣、牛仔褲', tall: 1.75 },
];

export const personById = (id: string): Person => PEOPLE.find((p) => p.id === id) ?? PEOPLE[0];
