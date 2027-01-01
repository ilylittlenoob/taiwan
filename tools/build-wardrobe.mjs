/**
 * 服裝庫：把「AI 姿勢圖庫中文版」每套衣服的文字標籤換成遊戲裡「自由搭配」的款式與顏色，
 * 寫出 src/driver/wardrobe/library.json（只有名稱與款式代碼，不含圖片）。
 *
 *   node tools/build-wardrobe.mjs <圖庫的 data 資料夾> [--list]
 *
 * 簡體轉繁體用 opencc-js（不是專案的相依套件，先另外安裝：npm i --no-save opencc-js，或用 OPENCC=<套件資料夾>）。
 * 圖庫只有圖片與標籤，沒有 3D 模型，所以是依標籤配出最接近的款式。不收：內衣睡衣、泳裝、性感穿搭、標示敏感的。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';

const dir = process.argv[2];
if (!dir) throw new Error('用法：node tools/build-wardrobe.mjs <圖庫的 data 資料夾>');
const read = (n) => JSON.parse(fs.readFileSync(path.join(dir, n + '.json'), 'utf8'));
const cc = await import(process.env.OPENCC ? pathToFileURL(path.join(process.env.OPENCC, 'dist/esm/full.js')).href : 'opencc-js');
const s2t = cc.Converter({ from: 'cn', to: 'twp' });
const nice = (s) => s2t(s).replace(/曆代/g, '歷代').replace(/連衣裙/g, '連身裙').replace(/牛仔牛仔/g, '牛仔').replace(/針織針織/g, '針織').replace(/連褲襪/g, '褲襪').replace(/長筒絲襪/g, '過膝襪').replace(/半身裙/g, '裙').replace(/迷你裙褲/g, '迷你褲裙').replace(/蕾絲飾邊/g, '蕾絲上衣');

const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
const { dressed, packDress, SLOT_KEYS, optionsOf } = await vite.ssrLoadModule('/src/driver/wardrobe/options.ts');

/** 「tn=shirt ts=long」→ 物件；寫錯代號就停下來 */
function set(text) {
  const out = {};
  for (const part of text.split(/\s+/).filter(Boolean)) {
    const [k, v] = part.split('=');
    if (!SLOT_KEYS.includes(k) || !optionsOf(k).some((o) => o.id === v)) throw new Error(`沒有這個款式：${part}`);
    out[k] = v;
  }
  return out;
}
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; };
const pick = (list, seed) => list.split(' ')[hash(seed) % list.split(' ').length];
/** 沒寫顏色時從耐看的顏色裡挑一個，同一套每次相同 */
const QUIET = { tc: 'white ivory cream beige grey navy', oc: 'beige camel navy charcoal brown black', bc: 'black navy beige charcoal brown', lc: 'white ivory black', fc: 'black brown white beige', hc: 'black beige brown', nc: 'navy red wine', wc: 'brown black', gc: 'black brown beige', xc: 'white' };
function finish(d, seed) {
  for (const [k, list] of Object.entries(QUIET)) d[k] ??= pick(list, seed + k);
  // 針織、絎縫、皮革沒有第二個顏色就是素的
  for (const [main, pat, accent] of [['tc', 'tp', 'tx'], ['oc', 'op', 'ox'], ['bc', 'bp', 'bx']]) if (['knit', 'quilt', 'leather', 'fur'].includes(d[pat])) d[accent] ??= d[main];
  for (const [main, accent] of [['tc', 'tx'], ['oc', 'ox'], ['bc', 'bx']]) d[accent] ??= ['white', 'ivory', 'cream', 'beige', 'silver', 'sky', 'pink', 'yellow', 'mint'].includes(d[main]) ? pick('grey navy camel rose', seed + accent) : pick('ivory white cream', seed + accent);
  return packDress(dressed(d));
}

// ── 日常穿搭（costume-zh；動漫版的圖是同一套衣服） ──────────────
const HUE = { 象牙白: 'ivory', 奶油色: 'cream', 薄荷绿: 'mint', 薰衣草紫: 'lavender', 橄榄绿: 'olive', 卡其色: 'khaki', 藏青色: 'navy', 酒红色: 'wine', 黑色: 'black', 白色: 'white', 棕色: 'brown', 灰色: 'grey', 米色: 'beige', 红色: 'red', 金色: 'gold', 蓝色: 'blue', 银色: 'silver', 粉色: 'pink', 绿色: 'green', 黄色: 'yellow', 橙色: 'orange', 紫色: 'purple' };
const CLOTH = [[/碎花/, 'floral'], [/波点/, 'dots'], [/蕾丝|网纱/, 'lace'], [/牛仔/, 'denim'], [/毛绒/, 'fur'], [/皮质/, 'leather'], [/缎面|丝绒/, 'satin'], [/灯芯绒/, 'pin'], [/羊毛/, 'tweed'], [/针织|毛衣/, 'knit']];
/** 由上到下找第一個符合的：品項、放在哪裡（上衣、外套、下身…）、款式 */
const ITEMS = [
  [/连衣裙|衬衫裙/, 'dress', 'tl=whole'], [/裙裤/, 'b', 'bk=culotte'], [/半身裙|^(迷你|百褶|中长|长款)+$/, 'b', 'bk=aline'], [/短裤/, 'b', 'bk=shorts'], [/牛仔裤|长裤/, 'b', 'bk=straight'], [/长筒丝袜/, 'l', 'lk=over'], [/连裤袜/, 'l', 'lk=tights'], [/短袜/, 'l', 'lk=ankle'],
  [/靴子/, 'f', 'fk=ankle'], [/凉鞋/, 'f', 'fk=sandal'], [/运动鞋/, 'f', 'fk=sneaker'], [/乐福鞋/, 'f', 'fk=loafer'], [/浅口单鞋|高跟鞋/, 'f', 'fk=pump'], [/托特/, 'g', 'gk=tote'], [/包$/, 'g', 'gk=side'],
  [/开衫/, 'o', 'ok=cardigan'], [/马甲/, 'o', 'ok=vest'], [/大衣/, 'o', 'ok=coat'], [/衬衫夹克|夹克/, 'o', 'ok=jacket'], [/连帽卫衣/, 'o', 'ok=hoodie'], [/围裙/, 'w', 'wk=apron'], [/腰带/, 'w', 'wk=belt'],
  [/贝雷帽/, 'h', 'hk=beret'], [/冷帽/, 'h', 'hk=beanie'], [/礼帽/, 'h', 'hk=fedora'], [/发箍/, 'h', 'hk=band'], [/墨镜/, 'e', 'ek=sun'], [/围巾/, 'n', 'nk=scarf'], [/丝巾/, 'n', 'nk=kerchief'], [/颈链/, 'n', 'nk=choker'], [/项链|饰品/, 'n', 'nk=chain'],
  [/高领/, 't', 'tn=turtle ts=long'], [/吊带衫/, 't', 'tn=straps ts=none'], [/罩衫/, 't', 'tn=v ts=bell tf=loose'], [/女衫/, 't', 'tn=peter ts=balloon'], [/衬衫/, 't', 'tn=shirt ts=long'], [/针织|毛衣/, 't', 'tn=round ts=long tl=hip'], [/手套/, 'x', ''], [/配饰/, 'x', ''],
];
const COLOR = { t: 'tc', o: 'oc', b: 'bc', l: 'lc', f: 'fc', g: 'gc', w: 'wc', h: 'hc', n: 'nc' };
const WARMTH = { 春季穿搭: 'elbow', 夏季穿搭: 'short', 秋季穿搭: 'long', 冬季穿搭: 'long', '派对・礼服': 'cap' };

function daily(x) {
  const d = {};
  const seed = x.id;
  const season = x['分类'];
  const named = x['服装名称'].split('・');
  const spare = [];
  let whole = false;
  for (const seg of named) {
    const hues = [...seg.matchAll(new RegExp(Object.keys(HUE).join('|'), 'g'))].map((m) => HUE[m[0]]);
    const rest = seg.replace(new RegExp(Object.keys(HUE).join('|'), 'g'), '');
    const cloth = CLOTH.find(([r]) => r.test(rest))?.[1];
    const ribbon = /蝴蝶结/.test(rest);
    const item = ITEMS.find(([r]) => r.test(rest));
    if (!item) {
      if (ribbon) { d.hk ??= 'bow'; d.hc ??= hues[0] ?? pick('black red navy ivory', seed); } else spare.push({ hues, cloth, rest });
      continue;
    }
    const [, slot, add] = item;
    const key = COLOR[slot];
    if (slot === 'dress') {
      whole = true;
      const len = /迷你/.test(rest) ? pick('mini aline', seed) : /中长|长款/.test(rest) ? pick('maxi circle', seed) : pick('aline circle', seed);
      Object.assign(d, { tl: 'whole', bk: /百褶/.test(rest) ? 'pleat' : /荷叶边/.test(rest) ? 'tier' : len, tc: hues[0], bc: hues[0], tn: /衬衫裙/.test(rest) ? 'shirt' : /吊带/.test(rest) ? 'straps' : pick('round v square wide', seed), ts: /吊带/.test(rest) ? 'none' : /衬衫裙|针织/.test(rest) ? 'long' : WARMTH[season] });
      if (/中长/.test(rest) && d.bk === 'pleat') d.bk = 'maxipleat';
      if (cloth) { d.tp = d.bp = cloth; d.tx = d.bx = hues[1]; }
      if (/荷叶边/.test(rest)) { d.bd = 'frill'; }
      if (ribbon) { d.nk ??= 'ribbon'; d.nc ??= hues[1]; }
      if (!hues.length) d.tc = d.bc = pick('navy beige wine black mint cream', seed);
      continue;
    }
    if (slot === 't' && d.tn && !whole) {
      // 兩件上衣：第一件穿在外面（開襟），第二件是裡面那件
      if (!d.ok) { d.ok = d.tn === 'shirt' ? 'jacket' : 'cardigan'; d.oc = d.tc; d.op = d.tp; }
      for (const k of ['tn', 'ts', 'tl', 'tc', 'tp', 'tx', 'td']) delete d[k];
    }
    const into = set(add);
    if (slot === 't' && whole) { // 連身裙外面再加一件上衣：當成罩衫
      if (!d.ok) Object.assign(d, { ok: 'cardigan', oc: hues[0], op: cloth });
      continue;
    }
    if (slot === 'o' && d.ok) { // 兩件外套：只穿外面那件，裡面那件換成同色上衣
      const inner = into.ok === 'coat' || into.ok === 'jacket' ? { c: d.oc, k: d.ok } : { c: hues[0], k: into.ok };
      if (!whole) { d.tc ??= inner.c; d.tn ??= inner.k === 'hoodie' ? 'turtle' : 'v'; d.ts ??= 'long'; d.tp ??= 'knit'; }
      if (inner.k === into.ok) continue;
      delete d.op; delete d.ox;
    }
    for (const [k, v] of Object.entries(into)) if (slot !== 'n' && slot !== 'h' || d[k] === undefined) d[k] = v;
    if (slot === 'h' && hues[0]) d.hc = hues[0];
    else if (key && (hues[0] || slot !== 'n')) d[key] = hues[0];
    if (slot === 'n' && !hues[0]) d.nc ??= /项链|颈链|饰品/.test(rest) ? (into.nk === 'choker' ? 'black' : 'gold') : undefined;
    if (slot === 't') {
      if (/短袖/.test(rest) || (season === '夏季穿搭' && into.ts === 'long')) d.ts = pick('short elbow', seed);
      d.tp = cloth; d.tx = hues[1];
      if (/荷叶边/.test(rest)) d.td = 'frill';
      if (ribbon) { d.nk ??= 'ribbon'; d.nc ??= hues[1]; }
      if (/长款/.test(rest)) d.tl = 'tunic';
    }
    if (slot === 'o') {
      d.op = cloth; d.ox = hues[1];
      if (into.ok === 'hoodie') { d.tc ??= 'white'; }
      if (into.ok === 'jacket') d.ok = cloth === 'leather' ? 'biker' : pick('jacket bomber', seed);
      if (into.ok === 'coat' && !cloth) d.ok = pick('coat trench', seed);
    }
    if (slot === 'b') {
      d.bp = cloth; d.bx = hues[1];
      const mini = /迷你/.test(rest);
      if (d.bk === 'aline') {
        d.bk = /百褶/.test(rest) ? (mini ? 'pleat' : /中长|长款/.test(rest) ? 'maxipleat' : 'pleat') : mini ? (cloth === 'leather' || cloth === 'denim' ? 'mini' : pick('mini aline', seed)) : /长款/.test(rest) ? 'maxi' : /中长/.test(rest) ? pick('circle pencil maxi', seed) : /薄纱/.test(rest) ? 'tier' : pick('aline circle', seed);
      } else if (d.bk === 'straight') d.bk = /百褶/.test(rest) ? 'wide' : cloth === 'denim' ? pick('straight flare slim', seed) : pick('straight wide', seed);
      if (/荷叶边/.test(rest)) d.bd = 'frill';
      if (hues[1] && !cloth) d.bp = /长裤/.test(rest) ? 'pin' : 'plaid';
      if (!hues.length) d.bc = cloth === 'denim' ? 'denim' : undefined;
    }
    if (slot === 'f' && /皮质|麂皮|毛绒/.test(rest) && !hues[0]) d.fc = /麂皮/.test(rest) ? 'camel' : 'brown';
    if (slot === 'f' && d.fk === 'ankle' && season === '冬季穿搭') d.fk = pick('ankle boots', seed);
  }
  // 只寫了布料、沒寫品項的（例如「藏青色蕾絲飾邊」）：缺上衣就當上衣，不然缺下身就當下身
  for (const s of spare) {
    if (!whole && !d.tn && !d.tc) Object.assign(d, { tn: pick('round v', seed), ts: WARMTH[season], tc: s.hues[0], tp: s.cloth, tx: s.hues[1] });
    else if (!whole && !d.bk) Object.assign(d, { bk: /薄纱/.test(s.rest) ? 'tier' : 'aline', bc: s.hues[0], bp: s.cloth });
    else if (d.ok && !d.oc) { d.oc = s.hues[0]; d.op ??= s.cloth; }
  }
  if (!whole) {
    d.tn ??= d.ok === 'vest' ? 'shirt' : 'round';
    d.ts ??= d.ok === 'vest' ? 'long' : WARMTH[season];
    d.bk ??= d.lk === 'tights' ? 'aline' : pick('straight aline wide', seed);
  }
  if (d.bk === 'slim' && d.fk === 'ankle') d.fk = 'boots';
  d.lk ??= ['sandal', 'pump'].includes(d.fk) || ['straight', 'wide', 'flare'].includes(d.bk) ? 'none' : 'ankle';
  if (d.lk !== 'none' && ['straight', 'wide', 'flare'].includes(d.bk) && d.lk === 'tights') d.lk = 'ankle';
  d.fk ??= pick('loafer sneaker mary', seed);
  return finish(d, seed);
}

// ── 二次元與角色裝（CharaDB；英文關鍵字） ──────────────
const DYE = { 'light blue': 'sky', black: 'black', white: 'white', red: 'red', blue: 'blue', navy: 'navy', grey: 'grey', brown: 'brown', beige: 'beige', green: 'green', pink: 'pink', yellow: 'yellow', orange: 'orange', gold: 'gold', silver: 'silver', pastel: 'lavender', dark: 'charcoal' };
/** 每個關鍵字的款式：由上往下套用，後面的蓋過前面的；第三欄是顏色放在哪一格 */
const WORDS = [
  ['school uniform', 'tn=shirt ts=long tc=white bk=pleat bc=navy fk=loafer fc=black lk=crew lc=white nk=ribbon nc=red'],
  ['serafuku|sailor collar', 'tn=sailor ts=long tl=hip tc=white tx=navy bk=pleat bc=navy nk=kerchief nc=red fk=loafer fc=black lk=crew lc=white', 'tx'], ['(white|black) serafuku', '', 'tc'], ['blue sailor collar', 'tx=navy'],
  ['gym uniform|sports festival', 'tn=round ts=short tl=hip tc=white td=trim tx=navy bk=shorts bc=navy fk=sneaker fc=white lk=crew'], ['idol clothes|^idol$', 'tn=sweet'],
  ['sundress|slip dress|nightgown', 'tn=straps ts=none tl=whole bk=circle tc=white bc=white fk=sandal lk=none', 'd'], ['tennis', 'tn=shirt ts=none tl=whole bk=pleat tc=white bc=white fk=sneaker lk=crew'],
  ['dress$|^dress|costume$', 'tl=whole bk=circle', 'd'], ['short dress|cocktail dress|party dress|mini', 'bk=aline'], ['long dress|maxi dress', 'bk=maxi'], ['tiered dress', 'bk=tier tn=square ts=puff'], ['shirt dress', 'tn=shirt ts=elbow bk=aline'], ['sweater dress|ribbed dress', 'tn=turtle ts=long bk=pencil tp=knit bp=knit'], ['retro dress', 'tn=square ts=cap bk=circle'],
  ['pinafore dress', 'tl=tuck tn=shirt ts=long tc=white bk=pinafore', 'bc'], ['overall skirt|suspender skirt', 'tl=tuck tn=shirt bk=pinafore', 'bc'], ['suspenders', 'bk=pinafore'],
  ['evening gown|elegant', 'tl=whole tn=v ts=none bk=maxi fk=pump lk=none tp=satin bp=satin', 'd'], ['wedding dress|bridal', 'tl=whole tn=square ts=cap bk=ball tc=white bc=white tp=lace tx=ivory hk=veil hc=white fk=pump fc=white lk=none'], ['mermaid dress', 'bk=mermaid bp=satin'], ['ball gown|princess', 'tl=whole tn=square ts=puff bk=ball tp=satin bp=satin bd=frill fk=pump', 'd'], ['tiara', 'hk=crown hc=silver'], ['sequin', 'tp=sequin bp=sequin'], ['backless|off-shoulder dress', 'tn=halter ts=none'], ['side slit', 'bk=column'],
  ['china dress', 'tl=whole tn=mandarin ts=cap td=frog bk=column tp=brocade bp=brocade tx=gold bx=gold bd=trim fk=pump lk=none wk=none nk=none', 'd'], ['floral print|floral dress|flower dress', 'tp=floral bp=floral'], ['polka dot', 'tp=dots bp=dots tx=white bx=white'],
  ['gothic|nun|jirai kei|visual kei', 'tn=peter ts=long tl=whole tc=black bc=black bk=circle tx=white bx=wine td=buttons fk=mary fc=black lk=over lc=black'], ['lolita', 'tn=peter ts=puff tl=whole bk=ball bd=frill bx=white tx=white td=frill fk=mary lk=knee lc=white hk=band', 'd'], ['ryousangata|yumekawa|pastel', 'tn=peter ts=balloon tl=whole bk=tier bd=frill td=frill tc=pink bc=pink tx=white bx=white fk=mary lk=knee hk=bow hc=white', 'd'], ['bonnet', 'hk=band'], ['light blue dress', 'tc=sky bc=sky'],
  ['t-shirt|print shirt', 'tn=round ts=short tl=hip', 'tc'], ['print shirt', 'td=logo'], ['^shirt$|collared shirt|white shirt|linen shirt|beige shirt|plaid shirt', 'tn=shirt ts=long', 'tc'], ['plaid shirt|flannel', 'tp=plaid tc=red tx=charcoal tl=hip'], ['striped shirt', 'tp=stripe tc=white tx=navy'], ['tank top|sports bra|crop top', 'tn=round ts=none', 'tc'], ['crop top|midriff', 'tl=crop ts=short'], ['camisole', 'tn=straps ts=none', 'tc'], ['blouse', 'tn=peter ts=balloon', 'tc'], ['frilled blouse', 'td=frill'], ['polo shirt', 'tn=shirt ts=short tl=hip', 'tc'], ['off-shoulder shirt|off-shoulder sweater', 'tn=wide tf=loose'], ['tunic', 'tl=tunic ts=long tf=loose', 'tc'], ['oversized', 'tf=loose tl=tunic ts=elbow bk=shorts'],
  ['sweater$|^sweater|cable knit|ribbed sweater', 'tn=round ts=long tl=hip tp=knit', 'tc'], ['turtleneck', 'tn=turtle ts=long tp=knit', 'tc'], ['off-shoulder sweater', 'tn=wide tf=loose'], ['christmas sweater', 'tc=red tp=geo tx=white'], ['sweatshirt|track suit', 'tn=round ts=long tl=hip tc=grey tf=loose'], ['hoodie$|^hoodie', 'ok=hoodie tn=round', 'oc'], ['short sleeves', 'ts=short'], ['long sleeves|sleeves past', 'ts=long'], ['sleeveless', 'ts=none'], ['collared shirt', 'tn=shirt'],
  ['jersey', 'tn=round ts=short tl=hip td=trim tc=red tx=white bk=shorts bc=red bd=stripe bx=white fk=sneaker lk=crew'], ['basketball', 'ts=none tf=loose'], ['soccer', 'tc=blue bc=white lk=knee lc=blue'], ['volleyball|sportswear|running', 'tn=round ts=short tl=hip tc=white tx=blue td=trim bk=shorts bc=blue fk=sneaker lk=crew'], ['cheerleader', 'tl=crop tn=v ts=none tc=white tx=red td=trim bk=pleat bc=red bx=white bd=trim fk=sneaker lk=crew'], ['baseball', 'tc=white tp=pin tx=navy td=buttons ts=short tl=hip bk=jogger bc=white hk=cap hc=navy fk=sneaker'], ['cycling', 'tf=slim tn=mandarin ts=short td=zip tp=ombre tc=red tx=white bk=shorts bc=black hk=helmet hc=white fk=sneaker'], ['leotard|figure skating|ballet', 'tl=whole tf=slim ts=long tn=round tc=white bk=tier bc=white tx=pink bx=pink lk=tights lc=white fk=pump', 'd'], ['golf|badminton|lacrosse', 'tn=shirt ts=short bk=pleat bc=navy tc=white fk=sneaker lk=crew'], ['boxing', 'tn=round ts=none tl=crop tc=red bk=shorts bc=red bd=stripe bx=white fk=hightop'],
  ['karate gi|dougi', 'tn=cross ts=elbow tl=hip tc=white tx=white tf=loose bk=wide bc=white wk=cord wc=black fk=zori lk=none'], ['kendo', 'tc=indigo tx=indigo bk=hakama bc=indigo'], ['kyuudou', 'tn=cross ts=elbow tc=white bk=hakama bc=black fk=zori lk=ankle'], ['ski suit', 'ok=puffer oc=sky ox=white bk=cargo bc=white ek=goggles hk=beanie hc=white fk=boots fc=white'], ['equestrian', 'tn=shirt ts=long tc=white ok=blazer oc=black bk=slim bc=ivory fk=boots fc=black hk=helmet hc=black'],
  ['jeans|denim$', 'bk=straight bc=denim', 'bc'], ['overalls', 'bk=overall tl=tuck bc=denim bp=denim'], ['shorts$', 'bk=shorts', 'bc'], ['denim shorts', 'bk=shorts bc=denim'], ['bike shorts|buruma', 'bk=shorts', 'bc'], ['pants$|slacks|^pants|pantsuit|sweatpants', 'bk=straight', 'bc'], ['wide pants|gaucho', 'bk=wide', 'bc'], ['baggy pants', 'bk=wide bc=khaki'], ['culottes', 'bk=culotte'], ['cargo pants', 'bk=cargo bc=khaki', 'bc'], ['leggings|yoga pants', 'bk=slim', 'bc'], ['sweatpants', 'bk=jogger'],
  ['skirt$|^skirt', 'bk=aline', 'bc'], ['pleated skirt', 'bk=pleat', 'bc'], ['plaid skirt', 'bk=pleat bp=plaid bx=navy', 'bc'], ['miniskirt|mini skirt', 'bk=mini', 'bc'], ['pencil skirt', 'bk=pencil', 'bc'], ['long skirt', 'bk=maxi', 'bc'],
  ['business suit|^suit$|newscaster|receptionist|^uniform$|formal$', 'tn=shirt ts=long tc=white ok=blazer oc=charcoal fk=pump fc=black lk=tights lc=beige'], ['business suit|^suit$', 'bc=charcoal'], ['black suit|entrance ceremony', 'oc=black bc=black bk=pencil'], ['white suit', 'oc=white bc=white ox=beige tc=black'],
  ['cardigan', 'ok=cardigan op=knit', 'oc'], ['blazer$', 'ok=blazer', 'oc'], ['blue blazer', 'oc=navy'], ['bolero', 'ok=bolero'], ['jacket$|^jacket', 'ok=jacket', 'oc'], ['denim jacket', 'ok=jacket oc=denim op=denim'], ['leather jacket', 'ok=biker oc=black op=leather'], ['bomber|flight jacket', 'ok=bomber oc=olive', 'oc'], ['down jacket|puffer', 'ok=puffer', 'oc'], ['quilted', 'ok=jacket op=quilt'], ['fleece|fluffy', 'ok=jacket op=fur'], ['corduroy', 'op=pin'], ['track jacket', 'ok=jacket ox=white', 'oc'], ['track pants', 'bk=jogger bd=stripe bx=white bc=red'], ['hooded jacket', 'ok=hoodie'],
  ['coat$|^coat', 'ok=coat', 'oc'], ['trench coat', 'ok=trench oc=beige'], ['duffel coat', 'ok=coat oc=camel'], ['navy coat', 'oc=navy'], ['shearling|fur coat', 'op=fur'], ['plaid coat', 'op=plaid oc=camel'], ['labcoat|^doctor$', 'ok=labcoat oc=white ox=white'], ['raincoat', 'ok=poncho oc=yellow hk=hood hc=yellow fk=boots fc=yellow'], ['vest$|^vest', 'ok=vest tn=shirt ts=long tc=white', 'oc'], ['sweater vest', 'ok=vest op=knit'], ['poncho', 'ok=poncho op=geo oc=camel'], ['double-breasted', 'ok=blazer oc=black'], ['tailcoat', 'ok=tail oc=black'],
  ['military uniform|naval uniform', 'tn=shirt ts=long tc=white ok=blazer oc=forest ox=gold bk=straight bc=forest wk=belt wc=brown nk=tie nc=black hk=peaked hc=forest fk=boots fc=black'], ['naval uniform', 'oc=white bc=white hk=sailor hc=white'], ['military uniform, black jacket', 'oc=black bc=black hc=black'], ['camouflage', 'ok=jacket op=camo bp=camo oc=olive ox=brown bc=olive bx=brown hk=helmet hc=olive nk=none'], ['tactical|bulletproof', 'tn=turtle ts=long tc=charcoal ok=plate oc=black bk=cargo bc=charcoal ek=mask fk=boots fc=black'], ['mercenary|dog tags', 'ok=plate oc=olive nk=chain nc=silver'], ['gakuran', 'ok=magua oc=black ox=gold tc=white bk=straight bc=black nk=none fk=loafer lk=crew'],
  ['yukata|kimono', 'tn=cross ts=kimono tl=whole tc=blue bc=blue tp=floral bp=floral tx=white bx=white bk=kimono wk=obi wc=red fk=zori fc=brown lk=none nk=none hk=flower hc=pink', 'd'], ['plain kimono', 'tp=plain bp=plain'], ['goldfish', 'tx=red bx=red'], ['short kimono', 'bk=aline lk=over lc=white'], ['furisode|formal|uchikake|oiran', ''], ['uchikake|wedding kimono', 'tc=white bc=white tp=brocade bp=brocade tx=ivory bx=ivory hk=veil hc=white'], ['oiran', 'tc=red bc=red tp=brocade bp=brocade tx=gold bx=gold hk=tiara hc=gold ok=haori oc=purple op=brocade ox=gold'], ['junihitoe', 'ok=daxiu oc=red op=brocade ox=gold bk=highskirt bc=purple'], ['hakama|graduation|taishou', 'tn=cross ts=kimono tl=tuck tc=lavender tp=floral bk=hakama bc=plum bp=plain wk=none fk=boots fc=brown hk=bow hc=red nk=none'], ['red hakama|^miko$', 'tn=cross ts=wide tl=tuck tc=white tp=plain tx=red bk=hakama bc=red bp=plain fk=zori lk=ankle hk=none wk=none nk=none'], ['jinbei', 'tn=cross ts=elbow tl=hip tc=navy tp=pin tx=white bk=shorts bc=navy fk=zori lk=none'], ['happi', 'tn=round ts=short tc=white ok=haori oc=blue op=geo ox=white bk=shorts bc=white hk=band hc=red fk=zori lk=none'], ['bathrobe', 'tn=cross ts=long tl=whole bk=robe tc=white bc=white tp=fur wk=cord wc=white fk=sandal'], ['ninja|kunoichi|shinobi', 'tn=cross ts=long tl=hip tc=charcoal tp=plain tx=wine bk=jogger bc=charcoal bp=plain wk=sash wc=wine nk=scarf nc=wine ek=mask fk=cloth fc=black hk=none lk=knee lc=black'],
  ['samurai', 'tn=cross ts=wide tl=tuck tc=navy ok=armor oc=wine ox=gold bk=hakama bc=charcoal fk=zori'], ['wa maid|wa lolita', 'tn=cross ts=kimono tl=whole bk=circle bd=frill bp=floral tc=pink bc=pink wk=half wc=white hk=maid hc=white'],
  ['maid$|^maid', 'tn=peter ts=puff tl=whole tc=black bc=black tx=white bx=white bk=circle bd=frill wk=apron wc=white hk=maid hc=white nk=ribbon nc=black fk=mary fc=black lk=over lc=black', 'd'], ['maid, maid headdress, maid apron, black dress, long dress', 'bk=maxi'], ['nurse', 'tn=mandarin ts=short tl=whole tc=white bc=white td=buttons bk=aline hk=sailor hc=white fk=pump fc=white lk=tights lc=white', 'd'], ['scrubs', 'tn=v ts=short tl=hip bk=straight hk=none'], ['police', 'tn=shirt ts=long tc=sky ok=jacket oc=navy bc=navy nk=tie nc=navy wk=belt wc=black hk=peaked hc=navy fk=pump fc=black'], ['flight attendant', 'oc=navy bc=navy nk=kerchief nc=red hk=beret hc=navy'], ['train conductor', 'oc=navy bk=straight bc=navy hk=peaked hc=navy nk=tie nc=navy'], ['waitress|^apron$|green apron|white apron', 'wk=apron wc=white', 'wc'], ['bartender', 'nk=ribbon nc=black bk=straight bc=black fk=loafer fc=black'], ['chef|patissier', 'tn=mandarin ts=long tl=hip tc=white td=buttons tx=black bk=straight bc=charcoal hk=chef hc=white wk=half wc=white nk=kerchief nc=red'], ['firefighter', 'tn=round ok=jacket oc=mustard ox=silver bk=cargo bc=mustard hk=helmet hc=red fk=boots fc=black'], ['jumpsuit', 'bk=overall bc=navy'], ['delivery', 'ok=none tn=shirt ts=short tl=hip tc=green bk=straight bc=charcoal fk=sneaker lk=ankle'], ['barista|florist|childcare|convenience', 'ts=elbow bk=straight bc=black fk=sneaker'], ['butler', 'ok=tail oc=black tn=shirt tc=white nk=ribbon nc=black bk=straight bc=black fk=loafer fc=black'], ['magician', 'bk=shorts bc=black nk=ribbon nc=red lk=tights lc=black'],
  ['magical girl', 'tn=sailor ts=puff tl=whole tc=pink tx=white bk=tier bc=pink bx=white bd=frill nk=ribbon nc=red fk=boots fc=white lk=none hk=bow hc=red', 'd'], ['idol clothes|stage', 'td=frill bd=frill'], ['witch|mage|sorcer|alchemist', 'tn=v ts=bell tl=whole tc=black bc=black tx=purple bx=purple bk=maxi ok=cape oc=purple fk=boots fc=black', 'd'], ['halloween', 'tl=whole tc=black bc=black tx=orange bx=orange bk=tier bd=trim fk=mary fc=black lk=over lc=black', 'd'], ['vampire', 'ok=cape oc=black ox=red nk=choker nc=red'], ['santa|christmas$', 'tl=whole tn=round ts=long tc=red bc=red td=trim tx=white bx=white bd=trim bk=aline wk=belt wc=black fk=boots fc=black hk=santa hc=red lk=none'], ['reindeer', 'tc=brown bc=brown tx=cream bx=cream hk=horns hc=brown'], ['elf costume', 'tc=green bc=green tx=red bx=red hk=witch hc=green lk=tights lc=red'], ['christmas sweater', 'tl=hip bk=straight bc=denim wk=none hk=santa fk=sneaker'], ['mummy', 'tn=turtle ts=long tc=ivory tp=stripe tx=beige tl=hip bk=slim bc=ivory bp=stripe bx=beige'], ['cat costume|cat girl|cat ears', 'hk=cat hc=black xk=tail xc=black'], ['rabbit ears|bunny', 'hk=bunny hc=white tn=shirt tc=white ok=vest oc=black bk=pleat bc=black'], ['oni ', 'hk=horns hc=mustard tp=leopard bp=leopard tc=mustard bc=mustard tx=black bx=black bk=aline tl=whole'], ['kigurumi', 'tn=round ts=long tl=tuck tf=loose tp=fur bp=fur ok=none bk=jogger tc=cream bc=cream fk=cloth'], ['zombie', 'tc=sage bc=sage'],
  ['bodysuit|plugsuit|android|sci-fi|spy', 'tn=turtle ts=long tl=tuck tf=slim tp=glow bp=glow bk=slim tc=charcoal bc=charcoal tx=cyan bx=cyan fk=boots fc=charcoal lk=none', 'd'], ['spy', 'tp=leather bp=leather tc=black bc=black'], ['cyberpunk', 'tn=turtle ts=long tc=black ok=puffer oc=black ox=cyan op=glow bk=cargo bc=charcoal fk=hightop fc=black ek=goggles'], ['spacesuit|astronaut', 'tn=turtle ts=long tl=hip tc=white tf=loose tp=plain ok=plate oc=white ox=orange bk=cargo bc=white bp=plain hk=helmet hc=white fk=boots fc=white gk=back gc=white'], ['racing suit', 'tn=mandarin ts=long tl=tuck td=zip tp=plain tc=red tx=white bk=slim bc=red bd=stripe bx=white fk=boots fc=white'], ['mecha|mechanical', 'ok=armor oc=white ox=cyan hk=headset hc=white xk=fin xc=white fk=plate fc=white', 'oc'], ['pilot suit', 'ok=plate oc=white hk=helmet hc=white'], ['^pilot$', 'bk=straight bc=khaki tn=shirt tc=white nk=tie nc=black ek=sun fk=boots fc=brown'], ['ghillie', 'op=fur oc=olive bp=camo'],
  ['armor|breastplate|knight|valkyrie|adventurer|paladin', 'tn=turtle ts=long tl=tuck tc=charcoal ok=armor oc=silver ox=gold bk=slim bc=charcoal wk=belt wc=brown fk=plate fc=silver', 'oc'], ['skirt armor', 'bk=aline bc=navy'], ['leather armor', 'oc=brown ox=camel bk=slim bc=khaki fk=boots fc=brown'], ['japanese armor', 'oc=wine fk=zori'], ['paladin', 'bc=white tc=white ox=gold'], ['winged helmet', 'hk=crown hc=silver xk=wings'], ['adventurer', 'ok=vest oc=brown op=leather tn=v tc=ivory tl=tunic tf=loose gk=back gc=brown fk=boots fc=brown'],
  ['robe$', 'tn=cross ts=wide tl=whole bk=robe ok=robe', 'oc'], ['dark robe|hood$', 'hk=hood hc=charcoal'], ['priestess', 'tn=mandarin ts=bell tl=whole tc=white bc=white tx=gold bx=gold bk=maxi bd=trim ok=cape oc=white ox=gold'], ['magic|school uniform, robe|robe, school uniform', ''], ['cape$|cloak', 'xk=cape', 'xc'], ['pirate', 'tn=v ts=balloon tc=white ok=coat oc=wine ox=gold bk=slim bc=black hk=fedora hc=black wk=sash wc=red fk=boots fc=brown'], ['cowgirl|western', 'tn=shirt ts=long hk=straw hc=brown wk=belt wc=brown nk=kerchief nc=red fk=boots fc=brown'], ['cowgirl', 'tp=plaid tc=red tx=white'], ['detective', 'tn=shirt tc=white hk=bucket hc=camel nk=tie nc=wine bk=straight bc=brown fk=loafer fc=brown'], ['bard', 'tn=v ts=balloon tc=ivory ok=bolero oc=green bk=slim bc=brown hk=beret hc=green xk=cape xc=green fk=boots fc=brown'], ['thief', 'hk=hood hc=charcoal ek=mask'], ['elf$', 'tn=v ts=bell tc=green tl=tunic'],
  ['demon|horns', 'hk=horns hc=wine xk=tail xc=wine fk=boots fc=black'], ['demon lord|queen', 'tl=whole tn=v ts=bell tc=black bc=black tx=gold bx=gold tp=brocade bp=brocade bk=maxi ok=cape oc=wine ox=gold fk=pump'], ['queen', 'tc=red bc=red hk=crown hc=gold'], ['angel', 'tl=whole tn=v ts=bell bk=maxi tc=white bc=white tx=gold hk=halo hc=gold xk=wings xc=white fk=sandal fc=gold lk=none', 'd'], ['fallen angel', 'tc=black bc=black xc=black hc=wine'], ['fairy', 'tl=whole tn=halter ts=none bk=tier tc=mint bc=mint tp=floral xk=wings xc=sky hk=flower hc=pink fk=cloth lk=none'], ['dragon|wolf|fox', 'xk=tail'], ['wolf', 'hk=cat hc=grey xc=grey'], ['fox', 'hk=cat hc=orange xc=orange'], ['nun$|habit', 'bk=maxi hk=veil hc=black td=none nk=chain nc=silver'], ['pumpkin', 'tc=orange bc=orange tx=black bx=black'],
  ['pajamas|sleepwear', 'tn=shirt ts=long tl=hip td=buttons tc=pink bk=straight bc=pink fk=cloth lk=none wk=none ok=none', 'd'], ['pajamas, polka|matching set', 'ts=short bk=shorts'], ['matching set', 'tn=shirt tl=hip tc=beige bc=beige'], ['loungewear|room wear', 'fk=cloth'],
  ['duffel|winter clothes', ''], ['striped necktie|necktie|loose necktie', 'nk=tie', 'nc'], ['bowtie|(red|blue) bow$|red ribbon|^bow$', 'nk=ribbon', 'nc'], ['neckerchief', 'nk=kerchief', 'nc'], ['^scarf$|red scarf', 'nk=scarf', 'nc'], ['cross necklace', 'nk=chain nc=silver'], ['pearl necklace', 'nk=pearl nc=white'], ['shawl', 'nk=shawl nc=camel'], ['lanyard|name tag', 'nk=lanyard nc=blue'], ['stethoscope|towel', ''], ['corsage|^ribbon$', 'hk=bow'], ['^frills$', 'bd=frill'],
  ['thighhighs', 'lk=over', 'lc'], ['loose socks', 'lk=loose lc=white'], ['^socks$', 'lk=crew'], ['pantyhose', 'lk=tights lc=black'], ['barefoot', 'lk=none fk=sandal'], ['boots$', 'fk=ankle', 'fc'], ['knee boots|riding boots', 'fk=boots'], ['high heels', 'fk=pump'], ['sneakers', 'fk=sneaker'], ['sandals', 'fk=sandal lk=none'], ['platform shoes', 'fk=mary'], ['ballet shoes', 'fk=pump'],
  ['straw hat', 'hk=straw hc=beige'], ['bucket hat', 'hk=bucket'], ['^cap$|visor', 'hk=cap', 'hc'], ['beanie|knit hat', 'hk=beanie'], ['beret', 'hk=beret'], ['witch hat|wizard hat|party hat|pointy hat', 'hk=witch', 'hc'], ['top hat', 'hk=top hc=black'], ['peaked cap|police hat', 'hk=peaked'], ['headband|hairband', 'hk=band', 'hc'], ['hair bow|pink ribbon', 'hk=bow'], ['headphones|headgear', 'hk=headset'], ['^crown$', 'hk=crown hc=gold'], ['kanzashi', 'hk=tiara hc=gold'], ['animal hood|, hood$|^hood$|hood up', 'hk=hood'], ['doctor|scrubs', 'hk=none'],
  ['glasses|eyewear', 'ek=round'], ['sunglasses', 'ek=sun'], ['goggles', 'ek=goggles'], ['^mask$|balaclava', 'ek=mask'], ['backpack|randoseru', 'gk=back'], ['randoseru', 'gc=red'], ['backpack', 'gc=navy'], ['^bag$|shoulder bag', 'gk=side'], ['holding briefcase', 'gk=tote gc=black'], ['belt$|^belt', 'wk=belt', 'wc'], ['corset', 'wk=corset wc=black'], ['^obi$', 'wk=obi'], ['punk|chains', 'nk=chain nc=silver'], ['kotatsu', 'bk=jogger'],
].map(([r, add, color]) => [new RegExp(r), set(add.replace('tn=sweet', 'tn=sailor ts=puff tl=whole bk=pleat tc=white bc=pink tx=pink fk=boots fc=white lk=none')), color]);

function costume(x) {
  const d = {};
  const phrases = x['关键词'].split(',').map((p) => p.trim().toLowerCase());
  for (const [r, add, color] of WORDS) {
    // 有逗號的規則看整串，其他的逐個關鍵字看
    const hit = r.source.includes(',') ? (r.test(phrases.join(', ')) ? phrases.join(', ') : null) : phrases.find((p) => r.test(p));
    if (!hit) continue;
    Object.assign(d, add);
    if (!color || hit.includes(',')) continue;
    // 顏色看所有符合這一條的關鍵字；整身的也看「red dress」這種
    const dye = phrases.filter((p) => r.test(p) || (color === 'd' && /(dress|kimono|costume|outfit|robe|bodysuit|pajamas|uniform)$/.test(p))).map((p) => Object.keys(DYE).find((c) => p.startsWith(c + ' '))).find(Boolean);
    if (!dye) continue;
    if (color === 'd') { d.tc = DYE[dye]; d.bc = DYE[dye]; } else d[color] = DYE[dye];
  }
  if (phrases.includes('blue trim')) d.tx = d.bx = 'blue';
  if (phrases.includes('gold trim')) d.tx = d.bx = 'gold';
  if (phrases.includes('silver trim')) d.tx = d.bx = 'silver';
  if (phrases.some((p) => /suit$|military uniform/.test(p)) && d.ok === 'jacket' && /business|formal|military/.test(phrases.join())) d.ok = 'blazer';
  d.tn ??= d.ok === 'blazer' ? 'shirt' : 'round';
  d.ts ??= d.ok && d.ok !== 'vest' ? 'long' : 'short';
  const legs = ['straight', 'wide', 'slim', 'jogger', 'cargo', 'flare', 'overall'];
  d.bk ??= pick('straight pleat aline', x.id);
  if (d.tl === 'whole' && (legs.includes(d.bk) || ['shorts', 'culotte', 'hakama', 'pinafore', 'highskirt'].includes(d.bk))) d.tl = 'tuck';
  if (d.tl === 'whole') { d.bc ??= d.tc ??= pick('navy beige wine black mint', x.id); d.tc ??= d.bc; d.bp ??= d.tp; d.bx ??= d.tx; }
  d.lk ??= legs.includes(d.bk) || ['sandal', 'zori'].includes(d.fk) ? 'none' : 'crew';
  d.fk ??= pick('sneaker loafer', x.id);
  return finish(d, x.id);
}

// ── 中國歷代服飾（shisei，CC0）：依形制配，顏色照名稱 ──────────────
const OLD = { 黄褐: 'mustard', 赭红: 'rust', 赭褐: 'brown', 青绿: 'teal', 玄色: 'black', 褐色: 'brown', 天青: 'sky', 墨蓝: 'navy', 月白: 'ivory', 苍灰: 'grey', 石榴红: 'red', 藕荷: 'rose', 赭黄: 'mustard', 绯红: 'red', 金纱: 'gold', 绛红: 'wine', 青纱: 'sky', 天水碧: 'mint', 檀色: 'rose', 缥青: 'sky', 茶褐: 'brown', 鸦青: 'navy', 皂缘: 'black', 白: 'white', 蓝: 'blue', 宝蓝: 'royal', 驼褐: 'camel', 靛蓝: 'indigo', 朱红: 'red', 藕粉: 'pink', 松绿: 'forest', 葱绿: 'green', 缃黄: 'yellow', 素白: 'white', 石青: 'blue', 青莲: 'purple', 桃红: 'apricot', 驼色: 'camel', 大红: 'red', 墨绿: 'forest', 绯色: 'red', 青色: 'navy', 玉色: 'mint', 绛紫: 'plum', 雪青: 'lavender', 玄: 'black', 灰: 'grey', 藏青: 'navy', 粉: 'pink', 玄裙: 'black', 湖蓝: 'sky', 红裙: 'red', 阴丹士林蓝: 'blue', 米色碎花: 'cream', 孔雀蓝: 'teal', 酒红: 'wine', 灰布: 'grey' };
/** 1、2 是名稱括號裡的第一、第二個顏色 */
const FORMS = [
  [/上衣下裳/, 'tn=cross ts=long tl=hip tc=1 tx=black td=trim bk=maxipleat bc=black wk=bixi wc=1'], [/曲裾/, 'tn=cross ts=wide tl=whole tc=1 tx=black td=trim bk=robe bc=1 bx=black bd=trim wk=sash wc=black'], [/直裾/, 'tn=cross ts=wide tl=whole tc=1 tx=wine td=trim bk=robe bc=1 bx=wine bd=trim wk=belt wc=black'],
  [/大袖衫·间色裙/, 'tn=cross ts=long tc=ivory ok=daxiu oc=1 ox=white bk=highskirt bp=pin bc=2 bx=white wk=none'], [/杂裾/, 'tn=cross ts=wide tl=tuck tc=1 tx=red bk=maxi bc=2 wk=half wc=red'], [/褒衣/, 'tn=cross ts=wide tf=loose tl=whole tc=1 bk=robe bc=1 wk=obi wc=charcoal hk=futou hc=black'],
  [/齐胸/, 'tn=cross ts=long tc=ivory bk=highskirt bc=1 bp=floral bx=gold nk=shawl nc=gold hk=flower hc=gold'], [/圆领袍/, 'tn=round ts=long tl=whole tc=1 bk=robe bc=1 wk=belt wc=black hk=futou hc=black'], [/大袖衫礼服/, 'tn=straps ts=none ok=daxiu oc=1 op=lace ox=gold bk=highskirt bc=2 nk=shawl nc=teal hk=tiara hc=gold'],
  [/褙子/, 'tn=straps ts=none tc=white ok=beizi oc=1 ox=white bk=wide bc=ivory'], [/百迭裙/, 'tn=cross ts=long tl=tuck tc=1 tx=white bk=maxipleat bc=cream wk=sash wc=1'], [/直裰/, 'tn=cross ts=wide tl=whole tc=1 tx=black td=trim bk=robe bc=1 wk=cord wc=black hk=futou'], [/襕衫/, 'tn=round ts=wide tl=whole tc=1 tx=black td=trim bk=robe bc=1 bx=black bd=trim wk=cord wc=black hk=futou'],
  [/质孙/, 'tn=cross ts=long tl=whole tc=1 tp=brocade tx=gold bk=maxipleat bc=1 bx=gold bd=trim wk=obi wc=1'], [/竖领长袄/, 'tn=mandarin ts=wide tl=tunic tc=1 tx=gold tp=brocade bk=mamian bc=2 bx=gold bd=panel'], [/交领短袄/, 'tn=cross ts=wide tl=hip tc=1 tx=white bk=mamian bc=2 bx=gold bd=panel'], [/比甲/, 'tn=mandarin ts=long tc=2 ok=bijia oc=1 ox=gold bk=mamian bc=ivory bx=gold bd=panel'],
  [/道袍/, 'tn=cross ts=wide tl=whole tc=1 tx=white td=trim bk=robe bc=1 wk=cord wc=black hk=futou'], [/曳撒/, 'tn=cross ts=long tl=whole tc=1 tx=gold tp=brocade bk=mamian bc=1 bx=gold bd=trim wk=belt wc=black hk=futou'], [/补服|男婚服/, 'tn=round ts=wide tl=whole tc=1 tx=gold td=badge bk=robe bc=1 wk=jade wc=black hk=futou'], [/披风/, 'tn=mandarin ts=long tc=ivory ok=beizi oc=1 op=brocade ox=gold bk=mamian bc=ivory bx=gold'],
  [/氅衣/, 'tn=round ts=wide tl=whole tc=1 tp=floral tx=blue td=frog bk=column bc=1 bp=floral bx=blue bd=trim'], [/马褂/, 'tn=mandarin ts=long tl=whole tc=1 bk=robe bc=1 ok=magua oc=2 ox=gold'], [/汉女袄裙/, 'tn=mandarin ts=wide tl=hip tc=1 tx=blue td=frog bk=mamian bc=2 bx=gold bd=panel'], [/倒大袖/, 'tn=mandarin ts=bell tl=whole tc=1 tx=navy td=frog bk=column bc=1 bx=navy'], [/改良旗袍/, 'tn=mandarin ts=cap tl=whole tf=slim tc=1 tp=brocade tx=black td=frog bk=column bc=1 bp=brocade bx=black bd=trim'],
  [/长衫/, 'tn=mandarin ts=long tl=whole tc=1 tx=white td=frog bk=robe bc=1'], [/中山装/, 'tn=shirt ts=long tc=white ok=magua oc=1 ox=1 bk=straight bc=1'], [/明制婚服/, 'tn=round ts=wide tl=whole tc=1 tp=brocade tx=gold td=badge bk=mamian bc=1 bx=gold bd=panel nk=stole nc=gold hk=crown hc=gold'], [/唐制婚服/, 'tn=cross ts=wide tc=red ok=daxiu oc=1 op=brocade ox=gold bk=highskirt bc=red bx=gold hk=tiara hc=gold'],
];
function dynasty(x) {
  const name = x['服装名称'];
  const hues = name.match(/（(.+)）/)[1].split('·').map((h) => { if (!OLD[h]) throw new Error('顏色：' + h); return OLD[h]; });
  const form = FORMS.find(([r]) => r.test(name));
  if (!form) throw new Error('形制：' + name);
  const d = { lk: 'ankle', lc: 'white', fk: 'cloth', fc: 'black', ...set(form[1].replace(/=1/g, '=' + hues[0]).replace(/=2/g, '=' + (hues[1] ?? hues[0]))) };
  if (/碎花/.test(name)) Object.assign(d, { tp: 'floral', bp: 'floral', tx: 'blue', bx: 'blue', tc: 'cream', bc: 'cream' });
  if (/中山装|改良旗袍/.test(name)) Object.assign(d, { fk: /中山/.test(name) ? 'loafer' : 'pump', lk: /中山/.test(name) ? 'ankle' : 'none' });
  return finish(d, x.id);
}

// ── 收哪些、分幾類 ──────────────
const NOT = new Set(['内衣・睡衣', '性感穿搭', '泳装・度假', '泳装']);
const UNDER = /文胸|内裤|束腰胸衣|比基尼|泳衣/;
/** 做不出來的：人魚尾巴、裹著毯子 */
const CANNOT = /美人鱼|裹毛毯/;
const ok = (x) => !NOT.has(x['分类']) && !x['敏感'] && !UNDER.test(x['服装名称']) && !CANNOT.test(x['服装名称']);
const all = { zh: read('costume-zh'), gia: read('costume-gia-anime-zh'), chara: read('costume-anime-zh'), old: read('costume-shisei-zh') };
const groups = new Map();
const put = (cat, name, code, id) => { const c = nice(cat); if (!groups.has(c)) groups.set(c, []); groups.get(c).push([nice(name), code, id]); };
for (const x of all.old) put('中国历代服饰', x['服装名称'], dynasty(x), x.id.replace('shisei-', ''));
for (const x of all.chara.filter(ok)) put(x['分类'], x['服装名称'], costume(x), x.id.replace('charadb-', ''));
for (const x of all.zh.filter(ok)) put(x['分类'], x['服装名称'], daily(x), x.id);
const out = [...groups].map(([label, items]) => ({ label, items }));
fs.writeFileSync('src/driver/wardrobe/library.json', '[\n' + out.map((g) => `{"label":${JSON.stringify(g.label)},"items":[\n${g.items.map((i) => JSON.stringify(i)).join(',\n')}\n]}`).join(',\n') + '\n]\n');
const total = Object.values(all).reduce((n, l) => n + l.length, 0);
const used = all.old.length + all.chara.filter(ok).length + all.zh.filter(ok).length;
const twins = all.gia.filter(ok).length;
const codes = new Set(out.flatMap((g) => g.items.map((i) => i[1])));
console.log(`圖庫 ${total} 張：收 ${used} 套（另有 ${twins} 張是同一套的動漫版圖），沒收 ${total - used - twins} 張；不同的搭配 ${codes.size} 種`);
for (const g of out) console.log(`  ${g.label} ${g.items.length}`);
await vite.close();
