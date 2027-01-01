import { clamp } from '../core/math';
import { borrowed, importFile } from '../driver/adopt';
import { decodeLook, encodeLook, FACES, FIELDS, LOOK_PAGES, lookOf, MID, MIX, PRESETS, randomLook, sameLook, shaped, SHAPES, shapeOf, showLook, sizeOf, type Look, type LookField, WARDROBE_PAGES } from '../driver/look';
import { change, drop, keep, MOST, nameOf, saved } from '../driver/store';
import { SHOTS, type Shot } from '../driver/Studio';
import { findOutfits, library, loadLibrary, wear, wearing, type Outfit } from '../driver/wardrobe/library';
import type { MenuItem, MenuPage } from './Menu';
import type { GameActions } from './pages';

/** 「角色」頁：左右調整，右邊站著的人馬上跟著變 */

/** 進來時的樣子，「放棄修改」用 */
let before = '';
let note = '';
/** 這台裝置有沒有匯入的模型；有的話「性別與臉型」多一個選項 */
let guest: string | null = null;

const now = (a: GameActions): Look => lookOf(a.settings.driver);
function put(a: GameActions, l: Look): void {
  // 和現成的角色一樣時存代號
  a.settings.driver = PRESETS.find((p) => sameLook(p.look, l))?.id ?? encodeLook(l);
  a.apply();
}

const bar = (v: number, f: LookField) =>
  f.options ? '' : `　${'·'.repeat(v)}●${'·'.repeat(sizeOf(f) - 1 - v)}`;

function fieldItem(a: GameActions, f: LookField): MenuItem {
  const l = now(a);
  const live = !f.when || f.when(l);
  const option = f.options?.[l[f.key]];
  return {
    label: f.label,
    hint: !live ? '目前的角色用不到這一項' : option?.hint ?? f.hint ?? (f.ends ? `左：${f.ends[0]}　右：${f.ends[1]}` : undefined),
    value: () => (live ? showLook(l, f.key) + bar(l[f.key], f) : '—'),
    change: live ? (d) => {
      const n = f.key === 'base' && !guest ? 3 : sizeOf(f);
      const wrap = f.options && f.key !== 'height';
      put(a, { ...l, [f.key]: wrap ? (l[f.key] + d + n) % n : clamp(l[f.key] + d, 0, n - 1) });
    } : undefined,
  };
}

const shotItem = (a: GameActions): MenuItem => ({
  label: '鏡頭',
  hint: '拖曳或右類比轉動，滾輪或兩指縮放',
  value: () => SHOTS[a.studio.shown()],
  change: (d) => a.studio.shot(((a.studio.shown() + d + 3) % 3) as Shot),
});

const CLOSE: Record<keyof typeof LOOK_PAGES, Shot> = { body: 0, face: 2, hair: 1, wear: 0 };

// ── 服裝庫 ──
/** 一頁幾套 */
const PAGE = 12;
const mixed = (l: Look): Look => (l.outfit === MIX ? l : { ...l, outfit: MIX });
function readLibrary(a: GameActions): void {
  if (!library()) loadLibrary().then(() => a.menu.refresh(), () => { note = '服裝庫下載失敗，請再試一次'; a.menu.refresh(); });
}

/** 一批衣服，分頁列出；at 記住翻到第幾頁 */
function rackPage(a: GameActions, title: string, outfits: readonly Outfit[], at: { page: number }): MenuPage {
  const pages = Math.max(1, Math.ceil(outfits.length / PAGE));
  const l = now(a);
  return {
    title,
    items: [
      ...(pages > 1 ? [{ label: '頁', value: () => `${at.page + 1}／${pages}`, hint: `共 ${outfits.length} 套`, change: (d: 1 | -1) => { at.page = (at.page + d + pages) % pages; a.menu.refresh(); } }] : []),
      ...outfits.slice(at.page * PAGE, (at.page + 1) * PAGE).map((o): MenuItem => ({
        label: o.name, hint: `圖庫編號 ${o.id}。穿上後可以在上衣、外套、下身…各頁繼續改`, value: () => (wearing(l, o, MIX) ? '穿著' : ''), confirm: () => { put(a, wear(now(a), o, MIX)); a.menu.refresh(); },
      })),
      shotItem(a),
    ],
  };
}

function libraryPage(a: GameActions): MenuPage {
  const racks = library();
  readLibrary(a);
  const open = (title: string, outfits: readonly Outfit[]) => { const at = { page: 0 }; a.menu.push(() => rackPage(a, title, outfits, at)); };
  return {
    title: '服裝庫',
    body: `<p>依「AI 姿勢圖庫中文版」每套衣服的文字標籤，用遊戲裡的款式與顏色配出來的，和圖片不會完全一樣。</p>${note ? `<p class="share">${note}</p>` : racks ? '' : '<p>讀取中…</p>'}`,
    leave: () => { note = ''; },
    items: racks ? [
      { label: '搜尋', hint: '例如：百褶裙、旗袍、紅色 大衣', confirm: () => {
        const text = prompt('要找什麼衣服？');
        if (!text?.trim()) return;
        const found = findOutfits(racks, text);
        note = found.length ? '' : '找不到，換個說法試試';
        if (found.length) open(`搜尋（${found.length} 套）`, found);
        else a.menu.refresh();
      } },
      { label: '隨便挑一套', confirm: () => { put(a, anyOutfit(now(a))); a.menu.refresh(); } },
      ...racks.map((r): MenuItem => ({ label: r.label, value: () => `${r.outfits.length} 套`, confirm: () => open(r.label, r.outfits) })),
      shotItem(a),
    ] : [{ label: '返回', confirm: () => a.menu.back() }],
  };
}

function anyOutfit(l: Look): Look {
  const all = library()?.flatMap((r) => r.outfits);
  return all ? wear(l, all[Math.floor(Math.random() * all.length)], MIX) : l;
}

const NEAR: Record<keyof typeof WARDROBE_PAGES, Shot> = { top: 1, outer: 1, bottom: 0, feet: 0, extra: 1 };
/** 「服裝」頁最上面：服裝庫與自由搭配的各頁 */
const wardrobeItems = (a: GameActions): MenuItem[] => [
  { label: '服裝庫', hint: '一千四百多套現成的搭配，可以搜尋', confirm: () => a.menu.push(() => libraryPage(a)) },
  ...(Object.keys(WARDROBE_PAGES) as (keyof typeof WARDROBE_PAGES)[]).map((id): MenuItem => ({
    label: `自由搭配：${WARDROBE_PAGES[id]}`,
    hint: now(a).outfit === MIX ? undefined : '進去後會換成自由搭配',
    confirm: () => { put(a, mixed(now(a))); a.studio.shot(NEAR[id]); a.menu.push(groupPage(a, id)); },
  })),
];

function groupPage(a: GameActions, id: keyof typeof LOOK_PAGES | keyof typeof WARDROBE_PAGES): () => MenuPage {
  return () => {
    const fields = FIELDS.filter((f) => f.page === id);
    const sliders = fields.filter((f) => !f.options);
    const shape = shapeOf(now(a));
    return {
      title: { ...LOOK_PAGES, ...WARDROBE_PAGES }[id],
      leave: () => a.studio.shot(0),
      items: [
        ...(id === 'body' && FACES[now(a).base].id !== 'own' ? [{
          label: '身材範本',
          hint: shape < 0 ? '已經自己調過；左右切換會套用範本' : SHAPES[shape].hint,
          value: () => (shape < 0 ? '自訂' : SHAPES[shape].label),
          change: (d: 1 | -1) => put(a, shaped(now(a), shape < 0 ? 0 : (shape + d + SHAPES.length) % SHAPES.length)),
        }] : []),
        ...(id === 'wear' && FACES[now(a).base].id !== 'own' ? wardrobeItems(a) : []),
        ...fields.map((f) => fieldItem(a, f)),
        shotItem(a),
        ...(sliders.length ? [{ label: '這一頁還原', hint: '滑桿全部回到中間', confirm: () => { put(a, { ...now(a), ...Object.fromEntries(sliders.map((f) => [f.key, MID])) }); a.menu.refresh(); } }] : []),
      ],
    };
  };
}

function readyPage(a: GameActions): MenuPage {
  return { title: '現成的角色', items: PRESETS.map((p) => ({ label: p.label, hint: p.hint, confirm: () => { put(a, p.look); a.menu.back(); } })) };
}

function savedPage(a: GameActions): MenuPage {
  const list = saved();
  const full = list.length >= MOST;
  return {
    title: '我的角色',
    body: `<p>最多存 ${MOST} 個，只存在這台裝置。車庫的「駕駛」可以直接切換。</p>${note ? `<p class="share">${note}</p>` : ''}`,
    leave: () => { note = ''; },
    items: [
      { label: '把目前的角色存起來', hint: full ? '已經滿了，先刪掉一個' : undefined, confirm: () => {
        const name = full ? null : prompt('這個角色的名字', `角色 ${list.length + 1}`);
        if (name !== null) keep(name, now(a));
        a.menu.refresh();
      } },
      ...list.map((s, i): MenuItem => ({ label: s.name, hint: '使用、改名、覆蓋、刪除', value: () => (sameLook(lookOf(s.code), now(a)) ? '使用中' : ''), confirm: () => a.menu.push(() => onePage(a, i)) })),
      { label: '複製角色碼', hint: '貼給別人就能用一樣的角色（不含匯入的模型）', confirm: () => {
        const code = encodeLook(now(a));
        note = `角色碼：<code>${code}</code>`;
        navigator.clipboard?.writeText(code).catch(() => {});
        a.menu.refresh();
      } },
      { label: '貼上角色碼', confirm: () => {
        const raw = prompt('貼上角色碼');
        if (raw === null) return;
        const l = decodeLook(raw.trim());
        note = l ? '已套用' : '這串角色碼讀不懂，請確認有完整複製';
        if (l) put(a, l);
        a.menu.refresh();
      } },
    ],
  };
}

function onePage(a: GameActions, i: number): MenuPage {
  const s = saved()[i];
  if (!s) return { title: '我的角色', items: [{ label: '返回', confirm: () => a.menu.back() }] };
  return {
    title: s.name,
    items: [
      { label: '使用這個角色', confirm: () => { put(a, lookOf(s.code)); a.menu.back(); } },
      { label: '用目前的樣子覆蓋', confirm: () => { change(i, { code: encodeLook(now(a)) }); a.menu.back(); } },
      { label: '改名', confirm: () => { const name = prompt('新的名字', s.name); if (name) change(i, { name }); a.menu.refresh(); } },
      { label: '刪除', confirm: () => a.menu.push(() => ({ title: `刪除「${s.name}」？`, items: [{ label: '取消', confirm: () => a.menu.back() }, { label: '刪除', confirm: () => { drop(i); a.menu.back(); a.menu.back(); } }] })) },
    ],
  };
}

const safe = (s: string) => s.replace(/[<>&"']/g, '').slice(0, 40);

function importPage(a: GameActions): MenuPage {
  return {
    title: '匯入自己的模型',
    body: `<p>支援有骨架的 .glb 與 .vrm（VRM、Mixamo 與常見的骨頭名稱都認得；每根手指要有三節）。檔案只存在這台裝置，不會上傳。匯入的模型只能調身高與戴安全帽。</p>${note ? `<p class="share">${note}</p>` : ''}`,
    leave: () => { note = ''; },
    items: [
      { label: '選擇檔案', hint: guest ? `目前：${guest}。再選一次會取代它` : undefined, confirm: () => {
        const pick = document.createElement('input');
        pick.type = 'file';
        pick.accept = '.glb,.vrm';
        pick.onchange = async () => {
          const file = pick.files?.[0];
          if (!file) return;
          note = '讀取中…';
          a.menu.refresh();
          const got = await importFile(file);
          if ('error' in got) note = got.error + (got.missing.length ? `。找不到：${got.missing.join('、')}` : '');
          else {
            guest = safe(got.name);
            note = `已匯入「${guest}」`;
            a.settings.driver = ''; // 同一個編碼也要重新載入
            put(a, { ...lookOf(''), base: 3, height: clamp(Math.round(got.tall * 100) - 145, 0, 50) });
          }
          a.menu.refresh();
        };
        pick.click();
      } },
      ...(guest ? [{ label: '使用匯入的模型', confirm: () => { put(a, { ...now(a), base: 3 }); a.menu.back(); } }] : []),
    ],
  };
}

export function characterPage(a: GameActions): MenuPage {
  before ||= a.settings.driver;
  void borrowed().then((g) => { guest = g ? safe(g.name) : null; });
  return {
    title: '角色',
    leave: () => { before = ''; a.studio.close(); },
    items: [
      { label: '現成的角色', hint: '直接用，或當作修改的起點', value: () => nameOf(a.settings.driver).label, confirm: () => a.menu.push(() => readyPage(a)) },
      ...FIELDS.filter((f) => f.page === 'base').map((f) => fieldItem(a, f)),
      ...(Object.keys(LOOK_PAGES) as (keyof typeof LOOK_PAGES)[]).map((id): MenuItem => ({ label: LOOK_PAGES[id], confirm: () => { a.studio.shot(CLOSE[id]); a.menu.push(groupPage(a, id)); } })),
      shotItem(a),
      { label: '我的角色', hint: '存檔、命名、切換、分享', confirm: () => a.menu.push(() => savedPage(a)) },
      { label: '隨機', hint: '隨便變一個看看', confirm: () => { readLibrary(a); const l = randomLook(Math.floor(Math.random() * 2 ** 31)); put(a, l.outfit === MIX ? anyOutfit(l) : l); a.menu.refresh(); } },
      { label: '放棄修改', hint: '回到剛進來時的樣子', confirm: () => { put(a, lookOf(before)); a.menu.refresh(); } },
      { label: '匯入自己的模型', hint: '.glb 或 .vrm', confirm: () => a.menu.push(() => importPage(a)) },
      { label: '完成', confirm: () => a.menu.back() },
    ],
  };
}
