/**
 * Zero Custom 的改裝項目。每一項的值都是整數編號（選項的第幾個，或範圍的第幾格），
 * 選單、分享碼、亂數測試、存檔全部照這張表產生；要加項目就在這裡加一筆。
 * 外觀、內裝選項的順序要和模型 part_<key>_<編號> 一致（tools/blender/zero_parts.py）。
 */
export interface Option {
  label: string;
  hint?: string;
  /** 重量（公斤）、風阻係數、下壓力 N/(m/s)²、散熱能力 */
  kg?: number;
  cd?: number;
  down?: number;
  cool?: number;
  /** 重心位置：0 後軸、1 前軸（預設 0.5） */
  at?: number;
  color?: number;
}

export interface Field {
  key: string;
  page: PageId;
  label: string;
  hint?: string;
  options?: Option[];
  /** 範圍：最小、最大、每一格 */
  range?: [number, number, number];
  unit?: string;
  digits?: number;
  def: number;
  /** 這個條件不成立時不能調（例如自然進氣沒有增壓值） */
  when?: (b: ZeroBuild) => boolean;
}

export const PAGES = {
  body: '外觀零件', stance: '輪框與姿態', paint: '車漆、貼膜與底盤燈', cabin: '內裝', engine: '引擎', gearbox: '變速箱', drive: '傳動', chassis: '懸吊、煞車與輪胎', weight: '重量',
} as const;
export type PageId = keyof typeof PAGES;
export type ZeroBuild = Record<string, number>;

const colors: [string, number][] = [
  ['緋紅', 0xc8102e], ['霧霾藍', 0x3f6f9f], ['電光藍', 0x0b4fd8], ['深海藍', 0x0c1f42], ['青色', 0x0fa3b1], ['森林綠', 0x0f4a2c], ['螢光綠', 0x7bd31a], ['芥末黃', 0xd9a514], ['亮黃', 0xf4d00c], ['橙色', 0xe8590c],
  ['粉紅', 0xe85d9e], ['紫羅蘭', 0x5b2a9d], ['酒紅', 0x5a0f1e], ['純白', 0xeeeeea], ['銀灰', 0xa6abb0], ['石墨灰', 0x4a4f55], ['消防車紅', 0xe0200f], ['奶茶', 0xb89b7a], ['古銅', 0x7a5230], ['曜石黑', 0x0d0e10],
];
export const COLORS: Option[] = colors.map(([label, color]) => ({ label, color }));
const GLOWS: Option[] = [{ label: '關閉' }, { label: '冰藍', color: 0x2aa8ff }, { label: '紫', color: 0x9a3cff }, { label: '紅', color: 0xff2020 }, { label: '綠', color: 0x28ff70 }, { label: '琥珀', color: 0xffa020 }, { label: '粉紅', color: 0xff3c9a }, { label: '白', color: 0xffffff }];

const isEv = (b: ZeroBuild) => b.engine === 5;
const fuel = (b: ZeroBuild) => !isEv(b);
const gearOn = (n: number) => (b: ZeroBuild) => fuel(b) && b.gears + 4 >= n;

const pick = (key: string, page: PageId, label: string, options: Option[], def = 0, extra: Partial<Field> = {}): Field => ({ key, page, label, options, def, ...extra });
/** def 是實際數值 */
const range = (key: string, page: PageId, label: string, r: [number, number, number], def: number, unit = '', digits = 0, extra: Partial<Field> = {}): Field => ({ key, page, label, range: r, unit, digits, def: Math.round((def - r[0]) / r[2]), ...extra });

export const FIELDS: Field[] = [
  // ── 外觀 ──
  pick('front', 'body', '前保桿', [
    { label: '原廠', kg: 9 }, { label: '運動', hint: '單一大開口與碳纖維下巴', kg: 10, cd: 0.006, down: 0.08, cool: 0.12, at: 1.2 }, { label: 'GT 賽道', hint: '滿版水箱開口、雙層側翼、大下巴：下壓力與散熱最好，風阻也最大', kg: 12, cd: 0.02, down: 0.24, cool: 0.3, at: 1.25 },
    { label: '漂移', hint: '中冷器外露，散熱好', kg: 7, cd: 0.012, cool: 0.26, at: 1.2 }, { label: '復古', hint: '圓霧燈與鍍鉻飾條', kg: 11, cd: 0.004, at: 1.2 }, { label: '未來', hint: '封閉式前臉，風阻最小，但散熱較差', kg: 9, cd: -0.012, cool: -0.15, at: 1.2 },
  ], 1),
  pick('hood', 'body', '引擎蓋', [
    { label: '原廠', kg: 18, at: 0.95 }, { label: '雙散熱孔', kg: 17, cool: 0.08, at: 0.95 }, { label: '動力隆起', kg: 19, at: 0.95 }, { label: '進氣斗', kg: 20, cd: 0.006, cool: 0.14, at: 0.95 }, { label: '碳纖維競技', hint: '大面積百葉，最輕也最散熱', kg: 8, cool: 0.2, down: 0.03, at: 0.95 }, { label: '雙峰', kg: 18, cool: 0.06, at: 0.95 },
  ]),
  pick('skirt', 'body', '側裙', [{ label: '原廠', kg: 3 }, { label: '運動', kg: 5, down: 0.02 }, { label: '碳纖維刀鋒', kg: 4, down: 0.05, cd: 0.002 }, { label: 'GT 底板', kg: 6, down: 0.1, cd: 0.005 }, { label: '方正階梯', kg: 6 }, { label: '未來燈條', kg: 6, down: 0.03 }], 1),
  pick('rear', 'body', '後保桿', [{ label: '原廠', kg: 9, at: -0.2 }, { label: '運動擴散器', kg: 10, down: 0.1, at: -0.2 }, { label: 'GT 擴散器', kg: 11, down: 0.24, cd: 0.006, at: -0.25 }, { label: '漂移短截', kg: 5, cd: 0.01, at: -0.2 }, { label: '復古', kg: 11, at: -0.2 }, { label: '未來', kg: 9, down: 0.06, cd: -0.004, at: -0.2 }], 1),
  pick('wing', 'body', '尾翼', [
    { label: '無' }, { label: '小壓尾', kg: 1, down: 0.06, cd: 0.002, at: -0.2 }, { label: '鴨尾', kg: 3, down: 0.16, cd: 0.008, at: -0.2 }, { label: '街道環形', kg: 5, down: 0.2, cd: 0.014, at: -0.2 },
    { label: 'GT 翼', kg: 7, down: 0.55, cd: 0.045, at: -0.25 }, { label: '鵝頸大尾翼', hint: '下壓力最大，極速明顯變慢', kg: 9, down: 0.95, cd: 0.085, at: -0.3 }, { label: '雙層翼', kg: 10, down: 0.8, cd: 0.075, at: -0.3 },
  ]),
  pick('flare', 'body', '寬體', [{ label: '無' }, { label: '薄型 +22 mm', kg: 3, cd: 0.003 }, { label: '鉚釘 +45 mm', kg: 6, cd: 0.008 }, { label: '平滑 +58 mm', kg: 9, cd: 0.007 }, { label: '方肩 +55 mm', kg: 10, cd: 0.011 }, { label: '碳纖維 +65 mm', kg: 6, cd: 0.012, cool: 0.04 }]),
  pick('light', 'body', '車燈', [{ label: '現代 LED' }, { label: '多眼圓燈' }, { label: '復古單圓' }, { label: '細線燈刃' }, { label: '光環' }, { label: '箭羽' }]),
  pick('mirror', 'body', '後照鏡', [{ label: '原廠', kg: 3 }, { label: '亮黑流線', kg: 3, cd: -0.002 }, { label: '碳纖維', kg: 2 }, { label: '復古鍍鉻', kg: 3, cd: 0.002 }, { label: '電子鏡頭', kg: 1, cd: -0.008 }, { label: 'GT 長臂', kg: 2, cd: 0.001 }]),
  pick('exhaust', 'body', '排氣', [
    { label: '單出', kg: 18, at: 0.1 }, { label: '雙出', kg: 22, at: 0.1 }, { label: '四出', kg: 24, at: 0.1 }, { label: '中央雙出', kg: 17, at: 0.1 }, { label: '大口徑單出', hint: '最大聲', kg: 14, at: 0.1 }, { label: '鈦合金雙出', kg: 9, at: 0.1 }, { label: '鈦合金三出', kg: 10, at: 0.1 },
  ], 1, { when: fuel }),
  pick('roof', 'body', '車頂', [{ label: '車色', kg: 14 }, { label: '亮黑', kg: 14 }, { label: '碳纖維', kg: 6 }, { label: '雙氣泡', kg: 13, cd: -0.003 }, { label: '車頂進氣斗', kg: 10, cd: 0.006, cool: 0.06 }, { label: '亮黑＋渦流鰭', kg: 14, down: 0.03 }]),
  // ── 輪框 ──
  pick('rim', 'stance', '輪框', [{ label: '五幅', kg: 42 }, { label: '網狀鉚釘', kg: 46 }, { label: '六幅鍛造', kg: 32 }, { label: '渦輪十二葉', kg: 44 }, { label: '深唇四幅', kg: 47 }, { label: '七組雙幅', kg: 38 }, { label: '低風阻密幅', kg: 43, cd: -0.008 }, { label: 'Y 形五幅', kg: 36 }], 2),
  pick('rimColor', 'stance', '輪框顏色', COLORS, 15),
  range('rimSize', 'stance', '輪框尺寸', [18, 21, 1], 18, ' 吋', 0, { hint: '越大越重，胎壁越薄反應越直接' }),
  range('tyreWidth', 'stance', '輪胎寬度', [205, 315, 10], 245, ' mm', 0, { hint: '越寬抓地越好，滾動阻力與重量也越大。太寬會自動受寬體限制' }),
  range('et', 'stance', '輪框 ET 值', [-15, 45, 5], 35, '', 0, { hint: '越小輪子越往外。超出輪拱的部分會自動修正' }),
  range('camberF', 'stance', '前輪外傾角', [-6, 0, 0.5], -1.5, '°', 1, { hint: '過彎約 −2.5° 最好；太大會犧牲直線加速與煞車' }),
  range('camberR', 'stance', '後輪外傾角', [-6, 0, 0.5], -1, '°', 1),
  range('ride', 'stance', '車高', [-30, 30, 5], -15, ' mm', 0, { hint: '低車身重心低、風阻小' }),
  // ── 車漆 ──
  pick('color', 'paint', '車色', COLORS, 0),
  pick('finish', 'paint', '漆面', [{ label: '亮面' }, { label: '消光' }, { label: '金屬' }, { label: '珍珠' }, { label: '變色', hint: '從不同角度看顏色會變' }], 2),
  pick('wrap', 'paint', '貼膜', [{ label: '無' }, { label: '雙賽車條紋' }, { label: '側邊掃線' }, { label: '下半撞色' }, { label: '幾何迷彩' }, { label: '前後漸層' }, { label: '電路線條' }, { label: '方格旗' }]),
  pick('wrapColor', 'paint', '貼膜顏色', COLORS, 13, { when: (b) => b.wrap > 0 }),
  pick('glow', 'paint', '底盤燈', GLOWS, 0),
  // ── 內裝 ──
  pick('seat', 'cabin', '座椅', [{ label: '原廠皮椅', kg: 38 }, { label: '舒適布椅', kg: 36 }, { label: '麂皮桶椅', kg: 20 }, { label: '競技桶椅＋安全帶', kg: 15 }, { label: '同色全罩桶椅', kg: 14 }, { label: '未來座椅', kg: 30 }]),
  pick('steer', 'cabin', '方向盤', [{ label: '平底皮革' }, { label: '復古三幅' }, { label: '麂皮競技' }, { label: '四幅' }, { label: '碳纖維雙幅' }, { label: '漂移紅幅' }]),
  pick('gauge', 'cabin', '儀表', [{ label: '雙環＋小螢幕' }, { label: '中央大轉速表' }, { label: '白面三環' }, { label: '全數位' }, { label: '賽車螢幕' }, { label: '紅針雙環' }]),
  pick('knob', 'cabin', '排檔頭', [{ label: '金屬圓球' }, { label: '皮革圓球' }, { label: '鋁合金圓柱' }, { label: '鈦合金水滴' }, { label: '碳纖維扁頭' }, { label: '發光圓球' }]),
  pick('cage', 'cabin', '防滾籠', [{ label: '無' }, { label: '後半籠', kg: 18, at: 0.3 }, { label: '後半籠＋十字撐', kg: 24, at: 0.3 }, { label: '六點全籠', kg: 38, at: 0.45 }, { label: '全籠＋門邊防撞桿', kg: 48, at: 0.45 }, { label: '鉻鉬輕量全籠', kg: 26, at: 0.45 }]),
  pick('trim', 'cabin', '飾板顏色', COLORS, 12),
  // ── 引擎 ──
  pick('engine', 'engine', '引擎', [{ label: '直列四缸' }, { label: '直列六缸' }, { label: 'V6' }, { label: 'V8' }, { label: '雙轉子' }, { label: '電動馬達' }]),
  range('disp', 'engine', '排氣量', [0, 100, 5], 60, '', 0, { hint: '電動馬達時是最大功率' }),
  range('bore', 'engine', '缸徑／行程比', [0.8, 1.3, 0.05], 1, '', 2, { hint: '大缸徑短行程：高轉有力、能轉得更高；小缸徑長行程：低轉扭力好', when: (b) => fuel(b) && b.engine !== 4 }),
  range('cr', 'engine', '壓縮比', [8, 13.5, 0.5], 10.5, '', 1, { hint: '越高越有效率；配上高增壓會爆震，反而退點火、掉馬力', when: fuel }),
  pick('cam', 'engine', '凸輪', [{ label: '街道' }, { label: '運動' }, { label: '競技' }, { label: '賽道全開', hint: '高轉最猛，低轉幾乎沒有力，怠速抖動' }], 1, { when: fuel }),
  range('redline', 'engine', '紅線', [6000, 10000, 250], 7250, ' rpm', 0, { hint: '受活塞速度限制，行程越長能轉的越低', when: fuel }),
  pick('induction', 'engine', '進氣', [{ label: '自然進氣' }, { label: '單渦輪', kg: 18 }, { label: '雙渦輪', hint: '遲滯較小，比較重', kg: 27 }, { label: '機械增壓', hint: '沒有遲滯，但會吃掉一部分馬力', kg: 22 }], 0, { when: fuel }),
  range('boost', 'engine', '增壓值', [0.2, 2.2, 0.1], 0.8, ' bar', 1, { hint: '越高馬力越大，遲滯與發熱也越嚴重', when: (b) => fuel(b) && b.induction > 0 }),
  // ── 變速箱 ──
  pick('box', 'gearbox', '形式', [{ label: '手排', kg: 42 }, { label: '序列式', hint: '換檔最快的手動變速箱', kg: 46 }, { label: '雙離合', hint: '換檔不斷動力，最重', kg: 78 }], 0, { when: fuel }),
  range('gears', 'gearbox', '檔數', [4, 8, 1], 6, ' 速', 0, { when: fuel }),
  ...[3.6, 2.15, 1.5, 1.15, 0.95, 0.8, 0.7, 0.6].map((v, i) => range(`g${i + 1}`, 'gearbox', `${i + 1} 檔齒比`, [0.5, 4.5, 0.05], v, '', 2, { when: gearOn(i + 1) })),
  range('final', 'gearbox', '終傳比', [2.5, 6, 0.1], 4.1, '', 1, { hint: '越大加速越快、極速越低' }),
  // ── 傳動 ──
  pick('layout', 'drive', '驅動', [{ label: '後輪驅動' }, { label: '前輪驅動' }, { label: '四輪驅動', kg: 62 }]),
  range('split', 'drive', '前輪扭力', [10, 70, 5], 35, '%', 0, { when: (b) => b.layout === 2 }),
  pick('diff', 'drive', '差速器', [{ label: '開放式', hint: '內側輪容易空轉' }, { label: '1 way', hint: '只有加速時鎖定' }, { label: '1.5 way', hint: '加速鎖定，收油半鎖' }, { label: '2 way', hint: '鎖定最強，甩尾最好控制，慢彎較推頭', kg: 2 }], 1),
  // ── 底盤 ──
  range('spring', 'chassis', '彈簧硬度', [1, 10, 1], 5, '', 0, { hint: '太軟晃、太硬會跳，中間最好' }),
  range('damper', 'chassis', '阻尼', [1, 10, 1], 5),
  range('barF', 'chassis', '前防傾桿', [1, 10, 1], 5, '', 0, { hint: '比後面硬會推頭，比較穩' }),
  range('barR', 'chassis', '後防傾桿', [1, 10, 1], 4, '', 0, { hint: '比前面硬車尾比較活潑' }),
  pick('brake', 'chassis', '煞車', [{ label: '原廠', kg: 30 }, { label: '四活塞', kg: 34 }, { label: '六活塞大碟', kg: 42 }, { label: '碳纖維陶瓷', kg: 22 }, { label: '賽道碳碳', kg: 18 }], 1),
  range('bias', 'chassis', '前煞車比例', [50, 75, 1], 62, '%'),
  pick('tyre', 'chassis', '輪胎', [{ label: '節能胎', cd: -0.004 }, { label: '運動街胎' }, { label: '半熱熔' }, { label: '光頭熱熔胎', hint: '乾地抓地最強，遇到雨雪幾乎沒有抓地力' }, { label: '雪地胎' }, { label: '砂石胎', cd: 0.006 }], 1),
  // ── 重量 ──
  pick('light_', 'weight', '輕量化', [{ label: '無' }, { label: '拆除隔音棉', kg: -28 }, { label: '拆後座與地毯', kg: -58 }, { label: '碳纖維車門', kg: -92 }, { label: '壓克力車窗', kg: -128 }, { label: '賽車化', hint: '能拆的全部拆掉', kg: -172 }]),
  range('ballast', 'weight', '配重塊', [0, 100, 10], 0, ' kg'),
  range('ballastAt', 'weight', '配重位置（前）', [0, 100, 10], 50, '%', 0, { when: (b) => b.ballast > 0 }),
];

export const fieldOf = (key: string): Field => FIELDS.find((f) => f.key === key)!;
/** 每一項有幾種值 */
export const sizeOf = (f: Field): number => (f.options ? f.options.length : Math.round((f.range![1] - f.range![0]) / f.range![2]) + 1);
/** 範圍項目的實際數值 */
export const valueOf = (b: ZeroBuild, key: string): number => {
  const [lo, , step] = fieldOf(key).range!;
  return lo + b[key] * step;
};
export const optionOf = (b: ZeroBuild, key: string): Option => fieldOf(key).options![b[key]];

export const defaultBuild = (): ZeroBuild => Object.fromEntries(FIELDS.map((f) => [f.key, f.def]));
/** 不認得或超出範圍的值換回預設 */
export function cleanBuild(raw: unknown): ZeroBuild {
  const out = defaultBuild();
  const r = (raw ?? {}) as Record<string, unknown>;
  for (const f of FIELDS) {
    const v = r[f.key];
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < sizeOf(f)) out[f.key] = v;
  }
  return out;
}
export const randomBuild = (rand: () => number): ZeroBuild => Object.fromEntries(FIELDS.map((f) => [f.key, Math.min(sizeOf(f) - 1, Math.floor(rand() * sizeOf(f)))]));
export const sameBuild = (a: ZeroBuild, b: ZeroBuild) => FIELDS.every((f) => a[f.key] === b[f.key]);

// ── 分享碼：所有項目當成一個混合進位的大數，再寫成 62 進位；最後兩碼是檢查碼 ──
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const PREFIX = 'Z1';
const check = (s: string) => {
  let h = 7;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 3844;
  return DIGITS[Math.floor(h / 62)] + DIGITS[h % 62];
};
export function encodeBuild(b: ZeroBuild): string {
  let n = 0n;
  for (const f of FIELDS) n = n * BigInt(sizeOf(f)) + BigInt(b[f.key]);
  let s = '';
  for (; n > 0n; n /= 62n) s = DIGITS[Number(n % 62n)] + s;
  s ||= '0';
  return `${PREFIX}-${s}${check(s)}`;
}
/** 讀不懂就回傳 null */
export function decodeBuild(code: string): ZeroBuild | null {
  const m = /^Z1-([0-9A-Za-z]{3,90})$/.exec(code.trim());
  if (!m) return null;
  const [s, c] = [m[1].slice(0, -2), m[1].slice(-2)];
  if (check(s) !== c) return null;
  let n = 0n;
  for (const d of s) n = n * 62n + BigInt(DIGITS.indexOf(d));
  const b: ZeroBuild = {};
  for (const f of [...FIELDS].reverse()) {
    b[f.key] = Number(n % BigInt(sizeOf(f)));
    n /= BigInt(sizeOf(f));
  }
  return n === 0n ? b : null;
}
