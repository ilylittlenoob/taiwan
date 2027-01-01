import type { Choice, LookField, Look } from '../look';
import type { Pattern } from './sheet';

/**
 * 「自由搭配」的全部選項（純計算）。和其他角色項目一樣編進角色碼：已經發布，只能往後加。
 * 代號（id）給裁縫（sew.ts）與圖庫對照（tools/build-wardrobe.mjs）用。
 */
const list = (text: string): Choice[] => text.trim().split(/\s+/).map((v) => { const [id, label] = v.split(':'); return { id, label }; });
const color = (text: string): Choice[] => text.trim().split(/\s+/).map((v) => { const [id, label, hex] = v.split(':'); return { id, label, color: parseInt(hex, 16) }; });

export const TINTS: readonly Choice[] = color(`
  black:黑:2b2b32 white:白:f3f2ef ivory:象牙白:efe6d3 cream:奶油:f2e3bd grey:灰:9a9da5 charcoal:炭灰:52555e silver:銀:c9cdd6 beige:米:d9c4a0 khaki:卡其:b59f74 camel:駝:bd8f5a
  brown:棕:74503a cocoa:深棕:4b3329 red:紅:c43238 wine:酒紅:79253a rust:磚紅:a84b32 orange:橙:dd7c35 apricot:杏:f0b78b mustard:芥黃:cf9f38 yellow:黃:eecb55 gold:金:cba24d
  olive:橄欖綠:6d6f42 green:綠:4c8a58 forest:墨綠:2a5142 mint:薄荷綠:a5d8c4 sage:灰綠:a3b399 teal:青綠:2b7f86 cyan:青:58b9c9 sky:水藍:9fc9e6 blue:藍:3f70b8 royal:寶藍:2a4aa0
  navy:藏青:283556 denim:丹寧藍:5d7fa9 indigo:靛:3a3f74 purple:紫:7a559e lavender:薰衣草紫:bba9d9 plum:絳紫:5f2f52 pink:粉:eeb4c3 rose:玫瑰粉:d9738f coral:珊瑚:ea8a78 magenta:桃紅:c93f7b`);

export const PATTERNS: readonly (Choice & { id: Pattern })[] = list(`
  plain:素面 stripe:橫條紋 pin:直條紋 plaid:蘇格蘭格 check:小方格 dots:波點 floral:碎花 knit:針織 denim:丹寧 leather:皮革 brocade:織錦團花 lace:蕾絲 camo:迷彩 leopard:豹紋
  quilt:絎縫 fur:毛絨 geo:和風幾何 sequin:亮片 glow:發光線條 ombre:漸層 hearts:愛心 tweed:粗花呢 satin:緞面 metal:金屬`) as (Choice & { id: Pattern })[];

export const NECKS = list('round:圓領 v:V領 square:方領 wide:大圓領 turtle:高領 shirt:襯衫領 peter:娃娃領 sailor:水手領 cross:交領 mandarin:立領 straps:細肩帶 halter:掛脖');
export const SLEEVES = list('none:無袖 cap:蓋袖 short:短袖 elbow:五分袖 long:長袖 puff:泡泡短袖 balloon:燈籠袖 bell:喇叭袖 wide:大袖 kimono:振袖');
export const TOP_LENS = list('tuck:塞進下身 crop:短版 hip:蓋到臀部 tunic:長上衣 whole:連身（和下身同一件）');
export const FITS = list('slim:合身 regular:一般 loose:寬鬆');
export const DETAILS = list('none:素面 trim:撞色滾邊 frill:荷葉邊 buttons:鈕扣門襟 zip:拉鍊 frog:盤扣斜襟 badge:胸前補子 logo:胸前圖案');
export const OUTERS = list(`none:不穿 cardigan:開襟針織衫 blazer:西裝外套 jacket:夾克 bomber:飛行夾克 biker:騎士皮衣 hoodie:連帽外套 coat:大衣 trench:風衣 puffer:羽絨外套 vest:背心 robe:長袍罩衫
  haori:羽織 beizi:褙子 daxiu:大袖衫 bijia:比甲 magua:馬褂 tail:燕尾服 cape:披風 poncho:斗篷 armor:胸甲與肩甲 plate:戰術背心 bolero:短版小外套 labcoat:白袍`);
export const BOTTOMS = list(`mini:迷你裙 aline:A字裙 pleat:百褶裙 pencil:窄裙 circle:圓裙 tier:蛋糕裙 ball:蓬蓬裙 maxi:長裙 maxipleat:百褶長裙 mermaid:魚尾長裙 column:直筒長裙（開衩） robe:袍服下襬
  kimono:和服下襬 mamian:馬面裙 hakama:袴 shorts:短褲 bermuda:五分褲 straight:直筒長褲 wide:寬褲 slim:緊身褲 cargo:工裝褲 jogger:束口褲 culotte:褲裙 flare:喇叭褲 overall:吊帶褲 pinafore:吊帶裙 highskirt:齊胸長裙`);
export const LEGS = list('none:不穿 ankle:短襪 crew:中筒襪 knee:及膝襪 over:過膝襪 tights:褲襪 loose:泡泡襪 warm:襪套');
export const SHOES = list('sneaker:運動鞋 loafer:樂福鞋 mary:瑪莉珍鞋 pump:淺口鞋 ankle:短靴 boots:長靴 sandal:涼鞋 cloth:布鞋 zori:草履 hightop:高筒運動鞋 over:過膝靴 plate:護脛戰靴');
export const HATS = list(`none:不戴 beret:貝雷帽 cap:棒球帽 bucket:漁夫帽 straw:寬簷帽 beanie:針織帽 fedora:紳士帽 witch:尖頂帽 top:高禮帽 peaked:大盤帽 santa:聖誕帽 band:髮箍 bow:蝴蝶結髮飾 maid:女僕髮帶 cat:貓耳
  horns:角 crown:皇冠 tiara:冠飾與步搖 flower:花飾 futou:幞頭 hood:戴上兜帽 chef:廚師帽 halo:光環 headset:耳機 veil:頭紗 sailor:水兵帽 helmet:頭盔 bunny:兔耳`);
export const NECKWEARS = list('none:不戴 tie:領帶 ribbon:領結 scarf:圍巾 kerchief:領巾 chain:項鍊 pearl:珍珠項鍊 choker:頸圈 stole:霞帔 shawl:披帛 lanyard:識別證');
export const WAISTS = list('none:不繫 belt:皮帶 sash:布腰帶 obi:寬腰封 jade:玉帶 corset:束腰帶 apron:圍裙 half:半身圍裙 bixi:蔽膝 cord:細繩');
export const BAGS = list('none:不背 side:側背包 tote:托特包 back:後背包 waist:腰包');
export const GLASSES = list('none:不戴 round:圓框眼鏡 square:方框眼鏡 sun:墨鏡 goggles:護目鏡 mask:口罩');
export const BACKS = list('none:不加 wings:羽翼 tail:尾巴 cape:短披風 bow:背後大蝴蝶結 fin:機械背翼');

export const WARDROBE_PAGES = { top: '上衣', outer: '外套', bottom: '下身', feet: '襪子與鞋子', extra: '帽子與配件' } as const;
export type WardrobePage = keyof typeof WARDROBE_PAGES;

/** 先後順序就是角色碼的順序 */
const SLOTS: readonly [key: string, page: WardrobePage, label: string, options: readonly Choice[], start: string][] = [
  ['tn', 'top', '領型', NECKS, 'round'], ['ts', 'top', '袖子', SLEEVES, 'short'], ['tl', 'top', '長度', TOP_LENS, 'tuck'], ['tf', 'top', '寬鬆度', FITS, 'regular'],
  ['tc', 'top', '顏色', TINTS, 'white'], ['tp', 'top', '花樣', PATTERNS, 'plain'], ['tx', 'top', '配色（花樣、滾邊、鈕扣）', TINTS, 'grey'], ['td', 'top', '細節', DETAILS, 'none'],
  ['ok', 'outer', '款式', OUTERS, 'none'], ['oc', 'outer', '顏色', TINTS, 'navy'], ['op', 'outer', '花樣', PATTERNS, 'plain'], ['ox', 'outer', '配色（內裡、領片、滾邊）', TINTS, 'white'],
  ['bk', 'bottom', '款式', BOTTOMS, 'straight'], ['bc', 'bottom', '顏色', TINTS, 'denim'], ['bp', 'bottom', '花樣', PATTERNS, 'plain'], ['bx', 'bottom', '配色（花樣、滾邊）', TINTS, 'navy'], ['bd', 'bottom', '細節', list('none:素面 trim:下襬滾邊 frill:荷葉邊 panel:前片繡花 stripe:側邊條紋'), 'none'],
  ['lk', 'feet', '襪子', LEGS, 'crew'], ['lc', 'feet', '襪子顏色', TINTS, 'white'], ['fk', 'feet', '鞋子', SHOES, 'sneaker'], ['fc', 'feet', '鞋子顏色', TINTS, 'white'],
  ['hk', 'extra', '帽子與髮飾', HATS, 'none'], ['hc', 'extra', '帽子顏色', TINTS, 'black'], ['nk', 'extra', '領口配件', NECKWEARS, 'none'], ['nc', 'extra', '領口配件顏色', TINTS, 'red'],
  ['wk', 'extra', '腰間', WAISTS, 'none'], ['wc', 'extra', '腰間顏色', TINTS, 'brown'], ['gk', 'extra', '包包', BAGS, 'none'], ['gc', 'extra', '包包顏色', TINTS, 'brown'],
  ['ek', 'extra', '眼鏡與口罩', GLASSES, 'none'], ['xk', 'extra', '背後', BACKS, 'none'], ['xc', 'extra', '背後顏色', TINTS, 'white'],
];
const NEEDS: Record<string, string> = { oc: 'ok', op: 'ok', ox: 'ok', lc: 'lk', hc: 'hk', nc: 'nk', wc: 'wk', gc: 'gk', xc: 'xk' };

/** 服裝的各項目；live 是這個角色有沒有穿「自由搭配」 */
export const wardrobeFields = (live: (l: Look) => boolean): LookField[] =>
  SLOTS.map(([key, page, label, options]) => ({ key, page, label, options, when: (l) => live(l) && (!NEEDS[key] || l[NEEDS[key]] > 0) }));
export const SLOT_KEYS = SLOTS.map((s) => s[0]);

/** 衣服的內容，用代號表示；沒寫的用預設 */
export type Dress = Partial<Record<string, string>>;
export const dressed = (d: Dress): Look => Object.fromEntries(SLOTS.map(([key, , , options, start]) => [key, Math.max(0, options.findIndex((o) => o.id === (d[key] ?? start)))]));
export const PLAIN = dressed({});

/** 讀角色的設定：代號與顏色 */
export function worn(l: Look): { id: (key: string) => string; tint: (key: string) => number } {
  const opt = (key: string) => SLOTS.find((s) => s[0] === key)![3][l[key] ?? 0];
  return { id: (k) => opt(k).id!, tint: (k) => opt(k).color! };
}

/** 一整套衣服的編碼：每項兩個字元，給圖庫用 */
export const packDress = (l: Look): string => SLOT_KEYS.map((k) => l[k].toString(36)).map((v) => v.padStart(2, '0')).join('');
export const unpackDress = (code: string): Look => Object.fromEntries(SLOT_KEYS.map((k, i) => [k, parseInt(code.slice(i * 2, i * 2 + 2) || '0', 36)]));
export const optionsOf = (key: string): readonly Choice[] => SLOTS.find((s) => s[0] === key)![3];
