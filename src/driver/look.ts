import { rng } from '../core/math';
import { PLAIN, WARDROBE_PAGES, wardrobeFields, type WardrobePage } from './wardrobe/options';

/**
 * 角色自訂的全部項目（純計算）。值都是整數編號，照 FIELDS 的順序編成一串文字，存檔與切換都用它。
 * 已經發布：只能往後加項目或選項，不可改順序。模型的零件由 tools/build-human.mjs 產生。
 */
export type Look = Record<string, number>;

export interface Choice {
  label: string;
  hint?: string;
  /** 顏色（sRGB） */
  color?: number;
  /** 零件代號、配色等 */
  id?: string;
}

export interface LookField {
  key: string;
  page: LookPage;
  label: string;
  hint?: string;
  /** 有哪些選項；沒有的話是 −5～5 的滑桿 */
  options?: readonly Choice[];
  /** 滑桿兩端的說明 */
  ends?: readonly [string, string];
  when?: (l: Look) => boolean;
}

export const LOOK_PAGES = { body: '體型', face: '五官', hair: '髮型與膚色', wear: '服裝' } as const;
export type LookPage = keyof typeof LOOK_PAGES | 'base' | WardrobePage;
export { WARDROBE_PAGES };

/** 滑桿：0～10，中間（5）是原本的樣子 */
export const MID = 5;
const STEPS = 11;

/** 臉與身體：a、b 是女性（同一副身體），c 是男性；own 是玩家自己匯入的模型 */
export const FACES: readonly Choice[] = [
  { id: 'a', label: '女性・柔和', hint: '圓眼睛、淡妝' },
  { id: 'b', label: '女性・俐落', hint: '上揚的眼尾、濃睫毛' },
  { id: 'c', label: '男性', hint: '細長眼睛、肩膀較寬' },
  { id: 'own', label: '我匯入的角色', hint: '自己的 .glb 或 .vrm；只能調身高' },
];
export const HEIGHT = { from: 145, step: 1, count: 51 };

export const SKINS: readonly Choice[] = [
  { label: '瓷白', color: 0xfde4d6 }, { label: '白皙', color: 0xf9d3b8 }, { label: '自然', color: 0xf0bd9a }, { label: '健康', color: 0xdba27c },
  { label: '小麥', color: 0xc98a63 }, { label: '古銅', color: 0xa96c48 }, { label: '深褐', color: 0x7d4c33 }, { label: '深黑', color: 0x553424 },
];
export const HAIRS: readonly Choice[] = [
  { label: '黑', color: 0x2b2a30 }, { label: '深棕', color: 0x4a3027 }, { label: '栗棕', color: 0x7a4b35 }, { label: '亞麻', color: 0xb98d62 }, { label: '金', color: 0xe6c078 },
  { label: '銀白', color: 0xd6d8e2 }, { label: '灰', color: 0x80848f }, { label: '水藍', color: 0x6aa6d6 }, { label: '深藍', color: 0x2f4a86 }, { label: '紫', color: 0x6d55a0 },
  { label: '粉紅', color: 0xe79ab4 }, { label: '酒紅', color: 0x8a2c40 }, { label: '橘', color: 0xd9743c }, { label: '薄荷綠', color: 0x6fbfa2 }, { label: '墨綠', color: 0x2f5a49 },
];
export const EYES: readonly Choice[] = [
  { label: '原本的顏色' }, { label: '琥珀', color: 0xd99a2b }, { label: '棕', color: 0x8a5232 }, { label: '黑灰', color: 0x4b4d5a }, { label: '藍', color: 0x3c86dc }, { label: '天青', color: 0x3cc1cf },
  { label: '綠', color: 0x4fa85c }, { label: '紫', color: 0x8b5fd0 }, { label: '紅', color: 0xd23b41 }, { label: '粉紅', color: 0xea7fa6 }, { label: '銀', color: 0xb4bdcb },
];
export const STYLES: readonly Choice[] = [
  { id: 'long', label: '長直髮', hint: '齊瀏海、及腰' }, { id: 'short', label: '層次短髮' }, { id: 'bob', label: '齊瀏海短髮' }, { id: 'tails', label: '雙馬尾', hint: '附星星髮飾' }, { id: 'crop', label: '俐落短髮', hint: '男生的短髮' },
];
export const OUTFITS: readonly Choice[] = [
  { id: 'own', label: '便服', hint: '女：針織外套與短褲。男：機能外套與工作褲' }, { id: 'street', label: '背心寬褲', hint: '細肩背心、寬褲' }, { id: 'pilot', label: '駕駛服', hint: '連身賽車服，可以換配色' },
  { id: 'mix', label: '自由搭配', hint: '服裝庫：上衣、外套、下身、鞋襪、帽子與配件各自挑，還有一千四百多套現成的' },
];
export const CLOTHS: readonly Choice[] = [
  { label: '原本的顏色' }, { label: '黑', color: 0x2c2d33 }, { label: '白', color: 0xf0efec }, { label: '灰', color: 0x8b9098 }, { label: '丹寧藍', color: 0x5b7ba6 }, { label: '深藍', color: 0x2a3b66 },
  { label: '酒紅', color: 0x7e2536 }, { label: '粉', color: 0xe8b3bf }, { label: '卡其', color: 0xb8a078 }, { label: '軍綠', color: 0x59664a }, { label: '芥黃', color: 0xd0a13c },
];
/** 駕駛服的配色：底色、側片、斜帶、滾邊 */
export const SUITS: readonly (Choice & { set: readonly [number, number, number, number] })[] = [
  { label: '酒紅／米白', set: [0x6f1f2c, 0x24222a, 0xe8dfd0, 0xc9a04a] }, { label: '深藍／青', set: [0x1b2746, 0x11182c, 0x35c6c8, 0xb8dfe8] },
  { label: '黑／紅', set: [0x26272d, 0x17181c, 0xc42b34, 0xe9e9ec] }, { label: '白／藍', set: [0xe6e8ec, 0x2b4f9c, 0x2b4f9c, 0xd23a3a] }, { label: '墨綠／金', set: [0x20463a, 0x142a25, 0xc9a04a, 0xe6dcc2] },
  { label: '橘／黑', set: [0xd9652a, 0x26262b, 0x26262b, 0xf0efec] }, { label: '紫／粉', set: [0x4a3a7c, 0x2a2349, 0xe79ab4, 0xd8d4ec] }, { label: '黃／黑', set: [0xe2b52d, 0x232327, 0x232327, 0xf3f0e6] },
];
export const GLOVES: readonly Choice[] = [
  { label: '不戴' }, { label: '黑', color: 0x24252b }, { label: '白', color: 0xe9e7e2 }, { label: '酒紅', color: 0x701f2d }, { label: '深藍', color: 0x1f2c52 }, { label: '駝色', color: 0xa5794f }, { label: '青', color: 0x2aa9ae },
];
export const HELMETS: readonly Choice[] = [
  { label: '不戴' }, { label: '白', color: 0xe8e9ec }, { label: '黑', color: 0x1d1e23 }, { label: '紅', color: 0xb3242c }, { label: '藍', color: 0x2450a8 }, { label: '黃', color: 0xe0ae22 }, { label: '粉', color: 0xe59ab2 },
];

const own = (l: Look) => FACES[l.base].id === 'own';
const made = (l: Look) => !own(l);
const wears = (...ids: string[]) => (l: Look) => made(l) && ids.includes(OUTFITS[l.outfit].id!);
const slider = (key: string, page: LookPage, label: string, less: string, more: string): LookField => ({ key, page, label, ends: [less, more], when: made });

export const FIELDS: readonly LookField[] = [
  { key: 'base', page: 'base', label: '性別與臉型', options: FACES },
  { key: 'height', page: 'body', label: '身高', hint: '座椅會自動前後調整，手腳都搆得到', options: Array.from({ length: HEIGHT.count }, (_, i) => ({ label: `${HEIGHT.from + i} cm` })) },
  slider('weight', 'body', '體重', '纖細', '圓潤'),
  slider('muscle', 'body', '肌肉', '單薄', '結實'),
  slider('shoulder', 'body', '肩寬', '窄', '寬'),
  slider('arm', 'body', '手臂長度', '短', '長'),
  slider('leg', 'body', '腿長', '短', '長'),
  slider('chest', 'body', '胸圍', '小', '大'),
  slider('waist', 'body', '腰圍', '細', '粗'),
  slider('hips', 'body', '臀圍', '窄', '寬'),
  slider('arms', 'body', '手臂粗細', '細', '粗'),
  slider('thigh', 'body', '大腿', '細', '粗'),
  slider('calf', 'body', '小腿', '細', '粗'),
  slider('neck', 'body', '脖子', '短', '長'),
  slider('head', 'body', '頭的大小', '小', '大'),
  slider('wide', 'face', '臉寬', '窄', '寬'),
  slider('jaw', 'face', '下顎', '尖', '方'),
  slider('chin', 'face', '下巴長度', '短', '長'),
  slider('eye', 'face', '眼睛大小', '小', '大'),
  slider('gap', 'face', '眼距', '近', '遠'),
  slider('eyeY', 'face', '眼睛高低', '低', '高'),
  slider('tilt', 'face', '眼尾', '下垂', '上揚'),
  slider('nose', 'face', '鼻子', '小巧', '高挺'),
  slider('mouth', 'face', '嘴巴寬度', '窄', '寬'),
  slider('mouthY', 'face', '嘴巴高低', '低', '高'),
  { key: 'skin', page: 'hair', label: '膚色', options: SKINS, when: made },
  { key: 'style', page: 'hair', label: '髮型', options: STYLES, when: made },
  { key: 'hair', page: 'hair', label: '髮色', options: HAIRS, when: made },
  { key: 'tips', page: 'hair', label: '髮尾顏色', hint: '漸層染；長髮最明顯', options: [{ label: '和髮色相同' }, ...HAIRS], when: made },
  { key: 'iris', page: 'hair', label: '眼睛顏色', options: EYES, when: made },
  { key: 'outfit', page: 'wear', label: '服裝', options: OUTFITS, when: made },
  { key: 'suit', page: 'wear', label: '駕駛服配色', options: SUITS, when: wears('pilot') },
  { key: 'top', page: 'wear', label: '上衣顏色', options: CLOTHS, when: wears('own', 'street') },
  { key: 'bottom', page: 'wear', label: '下身顏色', options: CLOTHS, when: wears('own', 'street') },
  { key: 'glove', page: 'wear', label: '手套', options: GLOVES, when: made },
  { key: 'helmet', page: 'wear', label: '安全帽', hint: '全罩式；Apex F 一律戴車子附的那頂', options: HELMETS },
  ...wardrobeFields(wears('mix')),
];

/** 身材範本：一次設定好幾個滑桿（−5～5），套用後還能各別微調。身高、頭、手腳長度不動 */
export const SHAPES: readonly { label: string; hint: string; set: Look }[] = [
  { label: '原本', hint: '模型原本的身材', set: {} },
  { label: '纖細', hint: '四肢與腰都細', set: { weight: -3, arms: -2, thigh: -2, calf: -1, waist: -1 } },
  { label: '模特兒', hint: '腿長、肩膀平、腰細', set: { weight: -2, leg: 3, neck: 2, shoulder: 1, waist: -2, thigh: -1 } },
  { label: '曲線', hint: '腰細、臀寬', set: { chest: 2, waist: -3, hips: 3, thigh: 2 } },
  { label: '運動', hint: '肩膀寬、肌肉結實', set: { muscle: 3, shoulder: 2, waist: -1, thigh: 1, calf: 2, arms: 1 } },
  { label: '健壯', hint: '厚實的胸膛與手臂', set: { muscle: 5, shoulder: 4, weight: 1, chest: 3, arms: 3, thigh: 2, calf: 2, neck: -1 } },
  { label: '圓潤', hint: '整體都圓一點', set: { weight: 4, waist: 2, hips: 2, arms: 2, thigh: 2, calf: 1 } },
];
const SHAPED = ['weight', 'muscle', 'shoulder', 'leg', 'chest', 'waist', 'hips', 'arms', 'thigh', 'calf', 'neck'];
export const shapeOf = (l: Look): number => SHAPES.findIndex((s) => SHAPED.every((k) => l[k] === MID + (s.set[k] ?? 0)));
export const shaped = (l: Look, i: number): Look => ({ ...l, ...Object.fromEntries(SHAPED.map((k) => [k, MID + (SHAPES[i].set[k] ?? 0)])) });

export const MIX = OUTFITS.findIndex((o) => o.id === 'mix');
export const fieldOf = (key: string): LookField => FIELDS.find((f) => f.key === key)!;
export const sizeOf = (f: LookField): number => f.options?.length ?? STEPS;
/** 滑桿的值換成 −1～1 */
export const amount = (l: Look, key: string): number => (l[key] - MID) / MID;
export const heightOf = (l: Look): number => (HEIGHT.from + l.height) / 100;

const at = (list: readonly Choice[], name: string) => Math.max(0, list.findIndex((o) => o.id === name || o.label === name));
const make = (over: Look): Look => ({ ...Object.fromEntries(FIELDS.map((f) => [f.key, f.options ? 0 : MID])), ...PLAIN, ...over });
const look = (base: string, cm: number, skin: string, style: string, hair: string, iris: string, outfit: string, more: Look = {}): Look =>
  make({ base: at(FACES, base), height: cm - HEIGHT.from, skin: at(SKINS, skin), style: at(STYLES, style), hair: at(HAIRS, hair), iris: at(EYES, iris), outfit: at(OUTFITS, outfit), ...more });

export interface Preset {
  /** 舊版存檔用的代號 */
  id: string;
  label: string;
  hint: string;
  look: Look;
}

/** 現成的角色；可以直接用，也可以當作修改的起點 */
export const PRESETS: readonly Preset[] = [
  { id: 'sora', label: '女性・背心寬褲', hint: '長直髮、黑色細肩背心、刷白寬褲', look: look('a', 166, '白皙', 'long', '栗棕', '', 'street') },
  { id: 'sora-pilot', label: '女性・駕駛服', hint: '酒紅色賽車服：米白斜帶、金色滾邊、手套', look: look('a', 166, '白皙', 'long', '栗棕', '', 'pilot', { glove: at(GLOVES, '酒紅') }) },
  { id: 'sora-knit', label: '女性・針織外套', hint: '長直髮、米白針織外套、短褲、黑色褲襪', look: look('a', 166, '白皙', 'long', '栗棕', '', 'own') },
  { id: 'mio', label: '澪・夜航服', hint: '原創角色：深藍色短髮、齊瀏海、金色眼睛、深藍配青色的駕駛服', look: look('b', 168, '白皙', 'bob', '深藍', '', 'pilot', { suit: 1, glove: at(GLOVES, '深藍') }) },
  { id: 'ren', label: '男性・機能外套', hint: '黑灰色機能外套、工作褲、短靴', look: look('c', 178, '白皙', 'crop', '黑', '', 'own') },
];
export const DEFAULT_LOOK = PRESETS[0].look;

export function cleanLook(raw: Look): Look {
  const out: Look = {};
  for (const f of FIELDS) {
    const v = raw[f.key];
    out[f.key] = Number.isInteger(v) && v >= 0 && v < sizeOf(f) ? v : DEFAULT_LOOK[f.key];
  }
  return out;
}

const MARK = 'P1';
/** 每項兩個字元（36 進位）；以後在後面加項目，舊的文字仍然讀得懂 */
export const encodeLook = (l: Look): string => MARK + FIELDS.map((f) => l[f.key].toString(36).padStart(2, '0')).join('');

/** 代號（舊版）或編碼 → 角色；看不懂就回傳 null */
export function decodeLook(text: string): Look | null {
  const named = PRESETS.find((p) => p.id === text);
  if (named) return { ...named.look };
  if (!text.startsWith(MARK) || !/^(?:[0-9a-z]{2}){10,}$/.test(text.slice(2))) return null;
  const out: Look = { ...DEFAULT_LOOK };
  for (const [i, f] of FIELDS.entries()) {
    const part = text.slice(2 + i * 2, 4 + i * 2);
    if (!part) break;
    const v = parseInt(part, 36);
    if (v >= sizeOf(f)) return null;
    out[f.key] = v;
  }
  return out;
}
export const lookOf = (text: string): Look => decodeLook(text) ?? { ...DEFAULT_LOOK };
export const sameLook = (a: Look, b: Look): boolean => FIELDS.every((f) => a[f.key] === b[f.key]);

export function showLook(l: Look, key: string): string {
  const f = fieldOf(key);
  if (f.options) return f.options[l[key]].label;
  const v = l[key] - MID;
  return v === 0 ? '原本' : `${v > 0 ? '＋' : '−'}${Math.abs(v)}`;
}

/** 隨機：體型與五官集中在中間，不會太極端 */
export function randomLook(seed: number): Look {
  const r = rng(seed);
  const out: Look = {};
  for (const f of FIELDS) out[f.key] = f.options ? Math.floor(r() * f.options.length) : Math.round(MID + (r() + r() - 1) * 4);
  Object.assign(out, PLAIN); // 衣服各項隨機會很亂，由服裝庫挑一整套（角色頁）
  out.base = Math.floor(r() * 3);
  out.height = Math.round((out.base === 2 ? 172 : 162) + (r() + r() - 1) * 12) - HEIGHT.from;
  out.skin = Math.floor(r() * r() * SKINS.length);
  if (out.base === 2 && STYLES[out.style].id !== 'crop') out.style = at(STYLES, r() < 0.6 ? 'crop' : 'short');
  if (r() < 0.6) out.tips = 0;
  if (r() < 0.85) out.helmet = 0;
  if (r() < 0.5) out.glove = 0;
  return out;
}

/** 這個角色要載入哪些零件 */
export function partsOf(l: Look): { fit: string; face: string; hair: string } {
  const face = FACES[l.base].id!;
  const body = face === 'c' ? 'c' : 'a';
  return { fit: `${body}-fit-${OUTFITS[l.outfit].id === 'mix' ? 'base' : OUTFITS[l.outfit].id}`, face: `${face}-face`, hair: `${body}-hair-${STYLES[l.style].id}` };
}
