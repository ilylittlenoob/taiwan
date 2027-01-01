import { clamp } from '../core/math';
import { borrowed, importFile } from '../driver/adopt';
import { decodeLook, encodeLook, FACES, FIELDS, LOOK_PAGES, lookOf, MID, PRESETS, randomLook, sameLook, shaped, SHAPES, shapeOf, showLook, sizeOf, type Look, type LookField, type LookPage } from '../driver/look';
import { change, drop, keep, MOST, nameOf, saved } from '../driver/store';
import { SHOTS, type Shot } from '../driver/Studio';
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

function groupPage(a: GameActions, id: LookPage & keyof typeof LOOK_PAGES): () => MenuPage {
  return () => {
    const fields = FIELDS.filter((f) => f.page === id);
    const sliders = fields.filter((f) => !f.options);
    const shape = shapeOf(now(a));
    return {
      title: LOOK_PAGES[id],
      leave: () => a.studio.shot(0),
      items: [
        ...(id === 'body' && FACES[now(a).base].id !== 'own' ? [{
          label: '身材範本',
          hint: shape < 0 ? '已經自己調過；左右切換會套用範本' : SHAPES[shape].hint,
          value: () => (shape < 0 ? '自訂' : SHAPES[shape].label),
          change: (d: 1 | -1) => put(a, shaped(now(a), shape < 0 ? 0 : (shape + d + SHAPES.length) % SHAPES.length)),
        }] : []),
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
      { label: '隨機', hint: '隨便變一個看看', confirm: () => { put(a, randomLook(Math.floor(Math.random() * 2 ** 31))); a.menu.refresh(); } },
      { label: '放棄修改', hint: '回到剛進來時的樣子', confirm: () => { put(a, lookOf(before)); a.menu.refresh(); } },
      { label: '匯入自己的模型', hint: '.glb 或 .vrm', confirm: () => a.menu.push(() => importPage(a)) },
      { label: '完成', confirm: () => a.menu.back() },
    ],
  };
}
