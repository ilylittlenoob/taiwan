import { LEVELS } from '../levels/Level';
import { clamp } from '../core/math';
import { peakOutput, type CarSpec } from '../vehicle/cars';
import { engineTorque } from '../vehicle/Powertrain';
import { derive, estimate, showValue, warnings } from '../vehicle/custom/derive';
import { decodeBuild, defaultBuild, encodeBuild, fieldOf, FIELDS, PAGES, randomBuild, sameBuild, sizeOf, type PageId, type ZeroBuild } from '../vehicle/custom/parts';
import { addSlot, changeSlot, currentBuild, dropSlot, savedSlots, setBuild, SLOTS } from '../vehicle/custom/store';
import type { MenuItem, MenuPage } from './Menu';
import type { GameActions } from './pages';

/** Zero Custom 的改裝選單。左右調整、立即套用在轉盤上的車；上方顯示和「改裝前」的差別 */

/** 進入改裝時的狀態，用來比較 */
let before: ZeroBuild | null = null;
/** 正在看改裝前的樣子時，暫存改裝後的內容 */
let after: ZeroBuild | null = null;
let note = '';

const cache = new Map<string, { car: CarSpec; t100: number; top: number; ps: number; nm: number }>();
function facts(b: ZeroBuild) {
  const key = FIELDS.map((f) => b[f.key]).join();
  let r = cache.get(key);
  if (!r) {
    const car = derive(b);
    r = { car, ...estimate(car), ...peakOutput(car) };
    if (cache.size > 40) cache.clear();
    cache.set(key, r);
  }
  return r;
}

/** 扭力與馬力曲線；虛線是改裝前 */
function graph(now: CarSpec, old: CarSpec): string {
  const [W, H, L, B] = [300, 150, 30, 18];
  const most = (c: CarSpec) => ({ rpm: c.engine.redline, nm: peakOutput(c).nm, ps: peakOutput(c).ps });
  const [a, b] = [most(now), most(old)];
  const rpm = Math.ceil(Math.max(a.rpm, b.rpm) / 1000) * 1000;
  const top = Math.ceil((Math.max(a.nm, b.nm, a.ps, b.ps) * 1.05) / 100) * 100;
  const x = (v: number) => L + (v / rpm) * (W - L - 6);
  const y = (v: number) => H - B - (clamp(v, 0, top) / top) * (H - B - 8);
  const line = (c: CarSpec, power: boolean) => {
    const out: string[] = [];
    const from = Math.max(c.engine.curve[0][0], 200);
    for (let i = 0; i <= 48; i++) {
      const r = from + ((c.engine.redline - from) * i) / 48;
      const nm = engineTorque(c, r);
      out.push(`${x(r).toFixed(1)},${y(power ? (nm * r) / 7023.5 : nm).toFixed(1)}`);
    }
    return out.join(' ');
  };
  const marks = [0, 0.5, 1].map((k) => `<path class="web" d="M${L} ${y(top * k)}H${W - 6}"/><text x="${L - 4}" y="${y(top * k) + 4}" text-anchor="end">${Math.round(top * k)}</text>`).join('');
  const ticks = [0.25, 0.5, 0.75, 1].map((k) => `<text x="${x(rpm * k)}" y="${H - 4}" text-anchor="middle">${((rpm * k) / 1000).toFixed(rpm % 4000 ? 1 : 0)}</text>`).join('');
  return `<svg class="dyno" viewBox="0 0 ${W} ${H}" role="img" aria-label="馬力 ${a.ps} PS，扭力 ${a.nm} Nm">${marks}${ticks}
    <polyline class="ps old" points="${line(old, true)}"/><polyline class="nm old" points="${line(old, false)}"/>
    <polyline class="ps" points="${line(now, true)}"/><polyline class="nm" points="${line(now, false)}"/></svg>
    <p class="dyno-key"><span class="ps">馬力 PS</span><span class="nm">扭力 Nm</span><span>虛線是改裝前，橫軸千轉</span></p>`;
}

function summary(): string {
  const now = facts(currentBuild());
  const old = facts(after ? currentBuild() : before ?? currentBuild());
  const row = (label: string, v: number, was: number, unit: string, digits = 0, less = false) => {
    const d = v - was;
    const same = Math.abs(d) < 0.5 * 10 ** -digits;
    const good = less ? d < 0 : d > 0;
    return `<dt>${label}</dt><dd>${v.toFixed(digits)} ${unit}${same ? '' : ` <small class="${good ? 'up' : 'down'}">${d > 0 ? '＋' : '−'}${Math.abs(d).toFixed(digits)}</small>`}</dd>`;
  };
  const warn = warnings(currentBuild(), now.car);
  return `${graph(now.car, old.car)}<dl class="specs tune">
    ${row('馬力', now.ps, old.ps, 'PS')}${row('扭力', now.nm, old.nm, 'Nm')}
    ${row('0～100', Math.min(now.t100, 30), Math.min(old.t100, 30), '秒', 1, true)}${row('極速', now.top, old.top, 'km/h')}
    ${row('車重', now.car.mass, old.car.mass, 'kg', 0, true)}${row('前軸配重', now.car.frontWeight * 100, old.car.frontWeight * 100, '%', 1)}
    ${row('風阻 Cd', now.car.aero.cd, old.car.aero.cd, '', 3, true)}${row('下壓力', (now.car.downforce! * 3086) / 9.81, (old.car.downforce! * 3086) / 9.81, 'kg')}
  </dl>${warn.length ? `<ul class="tune-warn">${warn.map((w) => `<li>${w}</li>`).join('')}</ul>` : ''}`;
}

/** 改裝後的內容；正在看改裝前的樣子時也一樣 */
const latest = () => after ?? currentBuild();

const put = (a: GameActions, b: ZeroBuild, keep = true) => { setBuild(b, keep); a.apply(); };

function fieldItem(a: GameActions, key: string): MenuItem {
  const f = fieldOf(key);
  const b = currentBuild();
  const live = !f.when || f.when(b);
  const option = f.options?.[b[key]];
  const swatch = option?.color === undefined ? '' : '　●';
  return {
    label: f.label,
    hint: !live ? '目前的配置用不到這一項' : option?.hint ?? f.hint,
    value: () => showValue(b, key) + (live ? swatch : ''),
    change: live ? (d) => {
      // 正在看改裝前的樣子時，先換回改裝後的內容再改
      const base = after ?? b;
      after = null;
      const n = sizeOf(f);
      put(a, { ...base, [key]: f.options ? (base[key] + d + n) % n : clamp(base[key] + d, 0, n - 1) });
    } : undefined,
  };
}

const groupPage = (a: GameActions, id: PageId) => (): MenuPage => ({ title: PAGES[id], body: summary(), items: [...FIELDS.filter((f) => f.page === id && (!/^g\d$/.test(f.key) || f.when!(currentBuild()))).map((f) => fieldItem(a, f.key)), compareItem(a)] });

/** 零件前後對比：按一下看改裝前，再按一下回來 */
function compareItem(a: GameActions): MenuItem {
  return {
    label: '前後對比',
    hint: '切換看改裝前與改裝後的樣子和數字',
    value: () => (after ? '改裝前' : '改裝後'),
    change: () => {
      if (after) {
        const back = after;
        after = null;
        put(a, back);
      } else if (before) {
        after = currentBuild();
        put(a, before, false);
      }
    },
  };
}

function slotsPage(a: GameActions): MenuPage {
  const slots = savedSlots();
  return {
    title: '設定組',
    body: `<p>最多存 ${SLOTS} 組，只存在這台裝置。</p>${note ? `<p class="share">${note}</p>` : ''}`,
    leave: () => { note = ''; },
    items: [
      { label: '把目前的改裝存成新的一組', hint: slots.length >= SLOTS ? '已經滿了，先刪掉一組' : undefined, confirm: () => { const name = prompt('這組設定的名稱', `設定 ${slots.length + 1}`); if (name !== null) addSlot(name, latest()); a.menu.refresh(); } },
      ...slots.map((s, i): MenuItem => ({ label: s.name, hint: '載入、改名、複製、刪除', confirm: () => a.menu.push(() => slotPage(a, i)) })),
      { label: '匯出分享碼', hint: '複製一串代碼，貼給別人就能用同樣的改裝', confirm: () => { const code = encodeBuild(latest()); note = `分享碼（已複製）：<code>${code}</code>`; navigator.clipboard?.writeText(code).catch(() => { note = `分享碼：<code>${code}</code>`; a.menu.refresh(); }); a.menu.refresh(); } },
      { label: '貼上分享碼', confirm: () => { const raw = prompt('貼上分享碼'); if (raw === null) return; const b = decodeBuild(raw); note = b ? '已套用分享碼的改裝' : '這串分享碼讀不懂，請確認有完整複製'; if (b) { after = null; put(a, b); } a.menu.refresh(); } },
    ],
  };
}

function slotPage(a: GameActions, i: number): MenuPage {
  const s = savedSlots()[i];
  if (!s) return { title: '設定組', items: [{ label: '返回', confirm: () => a.menu.back() }] };
  const b = decodeBuild(s.code)!;
  const f = facts(b);
  return {
    title: s.name,
    body: `<p>${f.car.engineLabel}　${f.ps} PS　${f.car.mass} kg　0～100 ${f.t100.toFixed(1)} 秒　極速 ${Math.round(f.top)} km/h</p>`,
    items: [
      { label: '載入這組', confirm: () => { after = null; put(a, b); a.menu.back(); } },
      { label: '用目前的改裝覆蓋', confirm: () => { changeSlot(i, { code: encodeBuild(latest()) }); a.menu.back(); } },
      { label: '改名', confirm: () => { const name = prompt('新的名稱', s.name)?.replace(/[<>&"']/g, '').trim().slice(0, 24); if (name) changeSlot(i, { name }); a.menu.refresh(); } },
      { label: '複製一份', hint: savedSlots().length >= SLOTS ? '已經滿了，先刪掉一組' : undefined, confirm: () => { addSlot(`${s.name} 複本`, b); a.menu.back(); } },
      { label: '刪除', confirm: () => a.menu.push(() => ({ title: `刪除「${s.name}」？`, items: [{ label: '取消', confirm: () => a.menu.back() }, { label: '刪除', confirm: () => { dropSlot(i); a.menu.back(); a.menu.back(); } }] })) },
    ],
  };
}

export function tuningPage(a: GameActions): MenuPage {
  before ??= currentBuild();
  return {
    title: '改裝 Zero Custom',
    body: summary(),
    leave: () => {
      // 正在看改裝前的樣子：離開時換回改裝後
      if (after) put(a, after);
      before = after = null;
    },
    items: [
      ...(Object.keys(PAGES) as PageId[]).map((id): MenuItem => ({ label: PAGES[id], confirm: () => a.menu.push(groupPage(a, id)) })),
      compareItem(a),
      { label: '設定組與分享碼', hint: '存檔、命名、複製、匯出、匯入', confirm: () => a.menu.push(() => slotsPage(a)) },
      { label: '隨機改裝', hint: '隨便組一台看看', confirm: () => { after = null; put(a, randomBuild(Math.random)); a.menu.refresh(); } },
      { label: '還原成改裝前', hint: '放棄這次進來之後的所有修改', confirm: () => { after = null; put(a, before!); a.menu.refresh(); } },
      { label: '一鍵還原原廠', confirm: () => { after = null; if (!sameBuild(currentBuild(), defaultBuild())) put(a, defaultBuild()); a.menu.refresh(); } },
      { label: '立即試車', hint: '測試環道，馬上開', confirm: () => { if (after) put(a, after); before = after = null; a.showGarage(false); const l = LEVELS.find((e) => e.id === 'test')!; a.play(l, l.modes[0]); } },
    ],
  };
}
