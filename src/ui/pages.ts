import type { PilotMode } from '../nav/Copilot';
import { PILOT_STYLES, type PilotStyle } from '../nav/pilot';
import { RESOLUTION_MODES, type ResolutionMode } from '../core/resolution';
import { activeOption, CUSTOM, customOptions, QUALITY, QUALITY_ORDER, type CustomKey } from '../core/quality';
import type { GameSettings } from '../core/Settings';
import { clamp } from '../core/math';
import { TOUCH_MODES, bindKey, bindPad, defaultKeys, defaultPad, type KeyAction, type PadAction } from '../input/bindings';
import type { InputManager } from '../input/InputManager';
import { steerCurve, applyDeadzone } from '../input/GamepadSource';
import { lookCurve } from '../vehicle/lookMath';
import { LEVELS, type LevelEntry } from '../levels/Level';
import type { LevelMode } from '../levels/types';
import { clock, loadSave, type RunPlan } from '../core/RouteTimer';
import type { HighwayOptions, HighwaySave } from '../core/MotorwayTrip';
import { carById } from '../vehicle/cars';
import { COUNTER_LEVELS, ESC_MODES, type CounterLevel, type EscMode } from '../vehicle/VehicleSim';
import { GROUPS, type Group } from '../audio/groups';
import { OUTPUT_MODES, type OutputMode } from '../audio/spatial';
import { characterPage } from './character';
import { garagePage } from './garage';
import type { Shot } from '../driver/Studio';
import { skyItems } from './sky';
import { tuningPage } from './tuning';
import { ZERO } from '../vehicle/custom/store';
import { keyGlyph, padGlyph } from './glyphs';
import { Calibration, CALIBRATION, RANGES, wheelKey, wheelName, type WheelProfile } from '../input/WheelSource';
import { LANDMARKS } from '../core/Landmarks';
import type { Menu, MenuItem, MenuPage } from './Menu';

/** 選單需要遊戲做的事 */
export interface GameActions {
  settings: GameSettings;
  input: InputManager;
  menu: Menu;
  play(level: LevelEntry, mode: LevelMode, run?: RunPlan): void;
  resume(): void;
  backToRoad(): void;
  /** 輔助駕駛；mode 是 null 表示不在駕駛中（標題畫面、下車走動） */
  pilot: { mode(): PilotMode | null; toggle(m: 'auto' | 'cruise'): void };
  restart(): void;
  toTitle(): void;
  /** 選擇出發地點、快速傳送的地圖 */
  pickStart(): void;
  teleport(): void;
  canReturn(): boolean;
  goBack(): void;
  /** 進入照片模式 */
  photo(): void;
  /** 顯示或收起車庫轉盤 */
  showGarage(on: boolean): void;
  /** 「角色」頁的預覽 */
  studio: { open(): void; close(): void; shot(s: Shot): void; shown(): Shot };
  /** 環繞輸出的實際狀況，例如「目前輸出 6 聲道」 */
  surroundNote(): string;
  /** F3 面板（手機沒有 F3） */
  debugOn(): boolean;
  toggleDebug(): void;
  /** 設定改變後套用並存檔 */
  apply(): void;
  /** 暫停選單額外的項目（國道的服務區、地圖、拖吊） */
  pauseExtra(): MenuItem[];
  /** 下車走動中；上下車 */
  onFoot(): boolean;
  /** 去過的景點代號 */
  explored(): ReadonlySet<string>;
  exit(): void;
  /** 國道：玩法選項、存檔、出發 */
  highway: {
    options: HighwayOptions;
    setOptions(): void;
    save(): HighwaySave | null;
    start(route: string, mode: LevelMode, fromSave: boolean): void;
  };
}

const ACTIONS: [PadAction, string][] = [
  ['throttle', '油門'], ['brake', '煞車／倒車'], ['handbrake', '手煞車'], ['clutch', '離合器（手動離合時）'], ['shiftUp', '升檔'], ['shiftDown', '降檔'],
  ['lights', '車燈'], ['diff', '差速器模式（四驅）'], ['camera', '切換視角'], ['lookBack', '看後方（按住）'], ['reset', '回到路上'], ['pause', '暫停'],
  ['exit', '下車／上車'], ['pilot', '自動駕駛'], ['cruise', '定速跟車'], ['teleport', '快速傳送地圖'], ['window', '車窗'], ['unit', '車機'], ['volumeUp', '音樂大聲'], ['volumeDown', '音樂小聲'], ['trackNext', '下一首'], ['trackPrev', '上一首'],
];
const KEYS: [KeyAction, string][] = [['steerLeft', '左轉'], ['steerRight', '右轉'], ...ACTIONS];

const cycle = <T>(list: readonly T[], v: T, d: number): T => list[(list.indexOf(v) + d + list.length) % list.length];

const STARTS = LEVELS.filter((l) => l.start);

export function titlePage(a: GameActions): MenuPage {
  return {
    hero: '台灣山路',
    title: 'Taiwan Mountain Roads',
    items: [
      { label: '從家裡出發', hint: '新竹，清晨。選一個起點，整個新竹縣市都能逛', confirm: () => a.menu.push(() => startPage(a)) },
      { label: '選擇出發地點', hint: '輸入地址或地名、在地圖上點選，或從常用地點出發', confirm: a.pickStart },
      { label: '開始駕駛', hint: '武嶺，清晨', confirm: () => a.play(LEVELS[0], LEVELS[0].modes[0]) },
      { label: '開車逛城市', hint: '臺北・新北、桃園、臺中、臺南、高雄、新竹：真實的街道，每條都能開', confirm: () => a.menu.push(() => levelPage(a, '開車逛城市', LEVELS.filter((l) => l.city))) },
      { label: '新竹 2087', hint: '六十年後的整個新竹市與竹北市：霓虹、斜雨、濕柏油的倒影，每條街都能開', confirm: () => a.menu.push(() => futurePage(a)) },
      { label: '選擇關卡', confirm: () => a.menu.push(() => levelPage(a)) },
      { label: '車庫', hint: `目前：${carById(a.settings.car).name}`, confirm: () => { a.showGarage(true); a.menu.push(() => garagePage(a)); } },
      { label: '角色', hint: '自訂駕駛：身材、五官、髮型、膚色、服裝，也能匯入自己的模型', confirm: () => { a.studio.open(); a.menu.push(() => characterPage(a)); } },
      { label: '探索進度', hint: '去過的景點：名稱、海拔與簡介', confirm: () => a.menu.push(() => explorePage(a.explored())) },
      { label: '設定', confirm: () => a.menu.push(() => settingsPage(a)) },
      { label: '關於', confirm: () => a.menu.push(aboutPage) },
    ],
  };
}

/** 新竹 2087：全市四種時段，以及手工安排的東門街 */
function futurePage(a: GameActions): MenuPage {
  const [town, street] = ['hsinchu-2087', 'hsinchu-2087-street'].map((id) => LEVELS.find((e) => e.id === id)!);
  const modes = (l: LevelEntry): MenuItem[] => l.modes.map((m) => ({ label: m.name, hint: m.description, confirm: () => a.play(l, m) }));
  return { title: town.name, items: [...modes(town), { label: '東門街（精細小區）', hint: street.description, confirm: () => a.menu.push(() => ({ title: street.name, items: modes(street) })) }] };
}

/** 新竹的起點：竹中車站、竹北高中 */
function startPage(a: GameActions): MenuPage {
  return { title: '從哪裡出發', items: STARTS.map((l) => ({ label: l.start!, hint: l.description, confirm: () => a.play(l, l.modes[0]) })) };
}

function levelPage(a: GameActions, title = '選擇關卡', list = LEVELS): MenuPage {
  return {
    title,
    items: list.map((l) => ({
      label: l.name,
      hint: l.description,
      confirm: () =>
        a.menu.push(() => ({
          title: l.name,
          items: l.modes.map((m) => ({ label: m.name, hint: m.description, confirm: () => (l.route ? a.menu.push(() => highwayPage(a, l.route!, m)) : l.stops ? a.menu.push(() => runPage(a, l, m)) : a.play(l, m)) })),
        })),
    })),
  };
}

/** 有檢查點的長路線：全程計時、單段挑戰、自由駕駛，或從上次存檔繼續 */
/** 國道出發前：從起點、接續存檔、油量系統與守法模式 */
function highwayPage(a: GameActions, route: string, m: LevelMode): MenuPage {
  const h = a.highway;
  const save = h.save();
  const toggle = (key: keyof HighwayOptions, label: string, hint: string): MenuItem => ({
    label, hint, value: () => (h.options[key] ? '開' : '關'),
    change: () => { h.options[key] = !h.options[key]; h.setOptions(); },
    confirm: () => { h.options[key] = !h.options[key]; h.setOptions(); },
  });
  return {
    title: m.name,
    items: [
      { label: '出發', hint: route === 'n1s' ? '從台北交流道南下。開到高雄端會接上國3 北上，整圈約 770 km。' : '從大鵬灣端北上。開到汐止會接回國1 南下。', confirm: () => h.start(route, m, false) },
      ...(save ? [{ label: `從${save.place}繼續`, hint: `${new Date(save.date).toLocaleString()} 的存檔，已開 ${(save.trip.distance / 1000).toFixed(0)} km`, confirm: () => h.start(save.route, m, true) }] : []),
      toggle('fuel', '油量系統', '開：油箱 50 公升，要在服務區加油，沒油要叫拖吊。關：不會沒油。'),
      toggle('traffic', '車流', '小客車、貨車、聯結車、客運。早晚尖峰車多，國1 湖口到新竹常塞車。'),
      toggle('lawful', '守法模式', '安全分數 100 起算：超速、行駛路肩、擦撞、被測速照相拍到都會扣分。'),
    ],
  };
}

function runPage(a: GameActions, l: LevelEntry, m: LevelMode): MenuPage {
  const stops = l.stops!;
  const last = stops.length - 1;
  const save = loadSave(l.id);
  const items: MenuItem[] = [];
  if (save && save.checkpoint < last)
    items.push({ label: `從${stops[save.checkpoint]}繼續`, hint: `上次全程計時存在${stops[save.checkpoint]}，已用 ${clock(save.elapsed)}`, confirm: () => a.play(l, m, { from: save.checkpoint, to: last, free: false, elapsed: save.elapsed }) });
  items.push(
    { label: `全程計時：${stops[0]} → ${stops[last]}`, hint: '每過一個檢查點記錄分段時間並存檔', confirm: () => a.play(l, m, { from: 0, to: last, free: false }) },
    ...stops.slice(0, -1).map((name, i) => ({ label: `單段：${name} → ${stops[i + 1]}`, hint: '從這個檢查點出發，到下一個檢查點', confirm: () => a.play(l, m, { from: i, to: i + 1, free: false }) })),
    { label: '自由駕駛', hint: '不計時，從起點出發', confirm: () => a.play(l, m, { from: 0, to: last, free: true }) },
  );
  return { title: `${l.name}　${m.name}`, items };
}

export function pausePage(a: GameActions): MenuPage {
  return {
    title: '已暫停',
    back: a.resume,
    items: [
      { label: '繼續', confirm: a.resume },
      { label: '換車', hint: `目前：${carById(a.settings.car).name}。換好後停在原地，車速不變`, confirm: () => { a.showGarage(true); a.menu.push(() => garagePage(a)); } },
      { label: a.onFoot() ? '回到車上' : '下車走動', hint: a.onFoot() ? '不用走回去，直接坐回駕駛座' : '車停好後下車，用第三人稱到處走', confirm: a.exit },
      { label: '輔助駕駛', hint: '自動駕駛、定速跟車、自動煞車', confirm: () => a.menu.push(() => pilotPage(a)) },
      ...a.pauseExtra(),
      ...(a.settings.car === ZERO ? [{ label: '改裝', hint: '換零件與調校，套用後直接繼續開', confirm: () => a.menu.push(() => tuningPage(a)) }] : []),
      { label: '天氣與時間', hint: '即時天氣、晴雨雪、日夜與縮時', confirm: () => a.menu.push(() => skyPage(a)) },
      { label: '快速傳送', hint: '在地圖上選一個地方，直接移過去', confirm: a.teleport },
      ...(a.canReturn() ? [{ label: '返回上一個位置', hint: '回到上次傳送之前的地方', confirm: a.goBack }] : []),
      { label: '重置到最近道路', hint: '翻車或卡住時用：放到最近一條路的車道上，車頭方向不變', confirm: a.backToRoad },
      { label: '照片模式', hint: '自由移動鏡頭，調整景深、曝光與濾鏡', confirm: a.photo },
      { label: '從頭開始', confirm: a.restart },
      { label: '設定', confirm: () => a.menu.push(() => settingsPage(a)) },
      { label: '回主選單', confirm: a.toTitle },
    ],
  };
}

const skyPage = (a: GameActions): MenuPage => ({ title: '天氣與時間', items: skyItems(() => a.settings.sky, a.apply) });

function settingsPage(a: GameActions): MenuPage {
  const go = (label: string, build: () => MenuPage, hint?: string): MenuItem => ({ label, hint, confirm: () => a.menu.push(build) });
  return {
    title: '設定',
    items: [
      go('畫面', () => graphicsPage(a), '畫質、解析度與 FPS'),
      go('天氣與時間', () => skyPage(a), '即時天氣、晴雨雪、日夜與縮時'),
      go('車輛', () => carPage(a), '變速箱、輔助、尾翼'),
      go('輔助駕駛', () => pilotPage(a), '自動駕駛的風格、自動煞車'),
      go('視角', () => lookPage(a), '右類比靈敏度、反轉、自動回正'),
      go('搖桿', () => padPage(a), '死區、靈敏度、震動、按鈕配置'),
      go('方向盤', () => wheelPage(a), '校正、旋轉角度、按鈕、H 檔把'),
      {
        label: '觸控按鈕',
        hint: a.input.touch.override
          ? `網址的 ?touch=${a.input.touch.override === 'on' ? 1 : 0} 優先於這裡的設定`
          : '自動：觸控裝置才顯示，改用搖桿或鍵盤後淡出，手指碰螢幕就回來',
        value: () => ({ auto: '自動', on: '永遠顯示', off: '隱藏' })[a.settings.input.touch],
        change: (d) => { a.settings.input.touch = cycle(TOUCH_MODES, a.settings.input.touch, d); a.apply(); },
      },
      go('鍵盤', () => keyboardPage(a)),
      go('聲音', () => soundPage(a), '輸出方式、各類聲音的音量'),
    ],
  };
}

const OUTPUT_LABEL: Record<OutputMode, string> = { headphones: '耳機（HRTF）', stereo: '立體聲喇叭', surround: '5.1／7.1 環繞' };
const GROUP_LABEL: Record<Group, string> = { engine: '引擎與排氣', tyre: '輪胎與碰撞', ambient: '環境與風', music: '音樂', ui: '介面' };

function soundPage(a: GameActions): MenuPage {
  const s = a.settings;
  const slider = (label: string, get: () => number, set: (v: number) => void): MenuItem => ({
    label,
    value: () => `${get()}`,
    change: (d) => {
      set(clamp(get() + d * 5, 0, 100));
      a.apply();
    },
  });
  return {
    title: '聲音',
    items: [
      slider('總音量', () => s.volume, (v) => (s.volume = v)),
      {
        label: '輸出方式',
        hint: s.output === 'surround' ? a.surroundNote() : s.output === 'headphones' ? '戴耳機時最準，聽得出前後上下' : '左右聲像，適合一般喇叭',
        value: () => OUTPUT_LABEL[s.output],
        change: (d) => {
          s.output = cycle(OUTPUT_MODES, s.output, d);
          a.apply();
        },
      },
      ...GROUPS.map((g) => slider(GROUP_LABEL[g], () => s.groups[g], (v) => (s.groups[g] = v))),
    ],
  };
}

function toggle(a: GameActions, label: string, get: () => boolean, set: (v: boolean) => void, hint?: string): MenuItem {
  return {
    label,
    hint,
    value: () => (get() ? '開' : '關'),
    change: () => {
      set(!get());
      a.apply();
    },
  };
}

const RESOLUTION_LABEL: Record<ResolutionMode, string> = { native: '原生', balanced: '平衡', performance: '效能' };

function graphicsPage(a: GameActions): MenuPage {
  const s = a.settings;
  const custom = () => Object.keys(s.graphics).length > 0;
  return {
    title: '畫面',
    items: [
      {
        label: '畫質',
        hint: '超高適合 RTX 4070 級顯卡。切換後會重建場景，約需幾秒。',
        value: () => QUALITY[s.quality].label + (custom() ? '（自訂）' : ''),
        change: (d) => {
          s.quality = cycle(QUALITY_ORDER, s.quality, d);
          s.graphics = {};
          a.apply();
        },
      },
      {
        label: '解析度',
        hint: '和畫質等級無關。平衡：清晰，適合大多數裝置。原生：和螢幕一樣，最吃效能。效能：畫得少一些再銳化，跑不動時才用',
        value: () => RESOLUTION_LABEL[s.resolution],
        change: (d) => {
          s.resolution = cycle(RESOLUTION_MODES, s.resolution, d);
          a.apply();
        },
      },
      toggle(a, '動態解析度', () => s.dynamicResolution, (v) => (s.dynamicResolution = v), '跟不上時暫時降低解析度，最多降到 85%'),
      ...(Object.keys(CUSTOM) as CustomKey[]).map((k): MenuItem => {
        const options = customOptions(k);
        return {
          label: CUSTOM[k].label,
          hint: '個別調整會覆蓋上面的畫質預設',
          value: () => options[activeOption(k, s.quality, s.graphics) ?? '']?.label ?? '自動',
          change: (d) => {
            s.graphics[k] = cycle(Object.keys(options), activeOption(k, s.quality, s.graphics) ?? Object.keys(options)[0], d);
            a.apply();
          },
        };
      }),
      toggle(a, '導航小地圖', () => s.navMap, (v) => (s.navMap = v), '駕駛時左下角的地圖與轉彎指示'),
      toggle(a, '顯示 FPS', () => s.showFps, (v) => (s.showFps = v)),
      { label: '效能面板', hint: '畫質、像素比、fps 與每個效果花的時間，等於鍵盤的 F3', value: () => (a.debugOn() ? '開' : '關'), change: () => a.toggleDebug() },
    ],
  };
}

const COUNTER_LABEL: Record<CounterLevel, string> = { off: '關', low: '低', medium: '中', high: '高' };
const ESC_LABEL: Record<EscMode, string> = { on: '開', sport: '運動模式', off: '關' };
const DRIVE_MODES: { label: string; esc: EscMode; counter: CounterLevel }[] = [
  { label: '新手', esc: 'on', counter: 'high' },
  { label: '一般', esc: 'on', counter: 'low' },
  { label: '甩尾', esc: 'sport', counter: 'low' },
  { label: '擬真', esc: 'off', counter: 'off' },
];

function carPage(a: GameActions): MenuPage {
  const s = a.settings;
  return {
    title: '車輛',
    items: [
      { label: '變速箱', hint: '手排時以升檔、降檔鍵換檔', value: () => (s.transmission === 'auto' ? '自排' : '手排'), change: () => { s.transmission = s.transmission === 'auto' ? 'manual' : 'auto'; a.apply(); } },
      ...(s.transmission === 'manual' ? [{ label: '離合器', hint: '手動：換檔前要踩住離合器，起步時慢慢放開', value: () => (s.clutch === 'auto' ? '自動' : '手動'), change: () => { s.clutch = s.clutch === 'auto' ? 'manual' : 'auto'; a.apply(); } }] : []),
      {
        label: '駕駛模式', hint: '一次設定下面兩項輔助。擬真模式全部關閉。',
        value: () => DRIVE_MODES.find((m) => m.esc === s.esc && m.counter === s.counter)?.label ?? '自訂',
        change: (d) => {
          const i = DRIVE_MODES.findIndex((m) => m.esc === s.esc && m.counter === s.counter);
          const m = DRIVE_MODES[i < 0 ? 1 : (i + d + DRIVE_MODES.length) % DRIVE_MODES.length];
          s.esc = m.esc;
          s.counter = m.counter;
          a.apply();
        },
      },
      { label: '山路車流', hint: '武嶺、台14甲的雙向來車。下次進入關卡時生效', value: () => (a.highway.options.hill ? '開' : '關'), change: () => { a.highway.options.hill = !a.highway.options.hill; a.highway.setOptions(); }, confirm: () => { a.highway.options.hill = !a.highway.options.hill; a.highway.setOptions(); } },
      { label: '反打輔助', hint: '車尾滑出時幫忙把前輪留在抓得住地的角度。高：幾乎自動反打', value: () => COUNTER_LABEL[s.counter], change: (d) => { s.counter = cycle(COUNTER_LEVELS, s.counter, d); a.apply(); } },
      { label: '穩定控制（ESC）', hint: '開：壓住甩尾與空轉。運動模式：允許甩尾，快打轉才介入。關：完全由你控制', value: () => ESC_LABEL[s.esc], change: (d) => { s.esc = cycle(ESC_MODES, s.esc, d); a.apply(); } },
      toggle(a, '限滑差速器', () => s.lsd, (v) => (s.lsd = v), '讓左右驅動輪一起出力，甩尾與出彎較容易控制'),
      toggle(a, '尾翼', () => s.spoiler, (v) => (s.spoiler = v)),
      toggle(a, '排氣噴火', () => s.flames, (v) => (s.flames = v), '高轉收油時偶爾從排氣管噴出火焰'),
    ],
  };
}

/** 輔助駕駛：開關在暫停選單與按鍵，這裡也可以調風格 */
function pilotPage(a: GameActions): MenuPage {
  const s = a.settings;
  const styles = Object.keys(PILOT_STYLES) as PilotStyle[];
  const mode = a.pilot.mode();
  const start = (m: 'auto' | 'cruise') => () => {
    a.resume();
    a.pilot.toggle(m);
  };
  return {
    title: '輔助駕駛',
    items: [
      ...(mode === null ? [] : [
        { label: mode === 'auto' ? '關閉自動駕駛' : '自動駕駛', hint: '照導航路線開，會看紅綠燈、跟車、換車道、讓行人；沒有導航就沿著路開。轉方向盤或踩煞車就還給你', confirm: start('auto') },
        { label: mode === 'cruise' ? '關閉定速跟車' : '定速跟車', hint: '保持現在的車速，前面有車會自動保持距離，方向盤由你控制', confirm: start('cruise') },
      ]),
      { label: '自動駕駛風格', hint: '保守：比速限慢、離前車遠。積極：比速限快一點、過彎較快。開著時用升檔、降檔鍵（E、Q）可以再加減速', value: () => PILOT_STYLES[s.pilot].label, change: (d) => { s.pilot = cycle(styles, s.pilot, d); a.apply(); } },
      toggle(a, '自動緊急煞車', () => s.aeb, (v) => (s.aeb = v), '自己開的時候，快撞上前車或行人就自動煞到底'),
    ],
  };
}

function lookPage(a: GameActions): MenuPage {
  const s = a.settings.input.look;
  const step = (label: string, key: 'x' | 'y' | 'returnDelay' | 'deadzone', by: number, lo: number, hi: number, show: (v: number) => string, hint: string): MenuItem => ({
    label,
    hint,
    value: () => show(s[key]),
    change: (d) => {
      s[key] = clamp(Math.round((s[key] + d * by) * 100) / 100, lo, hi);
      a.apply();
    },
  });
  return {
    title: '視角',
    live: (el) => {
      const pad = a.input.gamepad.pad;
      if (!pad) {
        el.textContent = '未偵測到搖桿。用滑鼠時，按住右鍵拖曳可以轉動視角。';
        return;
      }
      const [x, y] = [pad.axes[2] ?? 0, pad.axes[3] ?? 0];
      const out = lookCurve(x, y, s.deadzone);
      el.innerHTML = `<svg viewBox="-55 -55 110 110" aria-hidden="true"><circle r="50"/><circle r="${50 * s.deadzone}" class="dead"/><circle cx="${x * 50}" cy="${y * 50}" r="5" class="dot"/></svg>
        <p>右類比 ${Math.hypot(x, y).toFixed(2)}<br>轉動 ${Math.hypot(out.x, out.y).toFixed(2)}</p>`;
    },
    items: [
      step('水平靈敏度', 'x', 0.1, 0.3, 2.5, (v) => v.toFixed(1), '左右轉動視角的速度'),
      step('垂直靈敏度', 'y', 0.1, 0.3, 2.5, (v) => v.toFixed(1), '上下轉動視角的速度'),
      toggle(a, '垂直反轉', () => s.invertY, (v) => (s.invertY = v), '開：往上推變成往下看'),
      step('自動回正', 'returnDelay', 0.5, 0, 5, (v) => (v ? `${v.toFixed(1)} 秒後` : '不回正'), '車外視角放開右類比後，多久轉回車子後方'),
      step('右類比死區', 'deadzone', 0.01, 0, 0.4, (v) => v.toFixed(2), '放開右類比時視角仍會自己轉就調大'),
      toggle(a, '甩尾時看向彎內', () => s.apex, (v) => (s.apex = v), '車內視角：車尾滑出時，頭會自動看向車子行進的方向'),
    ],
  };
}

function padPage(a: GameActions): MenuPage {
  const s = a.settings.input;
  return {
    title: '搖桿',
    live: (el) => {
      const pad = a.input.gamepad.pad;
      if (!pad) {
        el.textContent = '未偵測到搖桿。接上後按任一按鈕。';
        return;
      }
      const [x, y] = [pad.axes[0] ?? 0, pad.axes[1] ?? 0];
      const out = steerCurve(applyDeadzone(x, s.deadzone), s.steerSensitivity);
      el.innerHTML = `<svg viewBox="-55 -55 110 110" aria-hidden="true"><circle r="50"/><circle r="${50 * s.deadzone}" class="dead"/><circle cx="${x * 50}" cy="${y * 50}" r="5" class="dot"/></svg>
        <p>原始 ${x.toFixed(2)}<br>轉向 ${out.toFixed(2)}</p>`;
    },
    items: [
      { label: '搖桿死區', hint: '放開搖桿時仍會偏轉就調大', value: () => s.deadzone.toFixed(2), change: (d) => { s.deadzone = clamp(Math.round(s.deadzone * 100 + d * 2) / 100, 0, 0.4); a.apply(); } },
      { label: '轉向靈敏度', hint: '越高，小幅推動搖桿的反應越大', value: () => s.steerSensitivity.toFixed(1), change: (d) => { s.steerSensitivity = clamp(Math.round(s.steerSensitivity * 10 + d) / 10, 0.5, 1.5); a.apply(); } },
      toggle(a, '震動', () => s.vibration, (v) => { s.vibration = v; if (v) a.input.haptics.rumble(0.5, 0.5, 250); }),
      ...ACTIONS.map(([action, label]): MenuItem => ({
        label,
        hint: action === 'reset' && s.pad.reset < 0 ? '目前是長按車機鍵。按確認可以指定單獨的按鈕。' : '按確認後，再按新的按鈕。重複時會與原本的動作對調。',
        value: () => action === 'reset' && s.pad.reset < 0 ? `長按 ${padGlyph(a.input.device === 'ps' ? 'ps' : 'xbox', s.pad.unit)}` : padGlyph(a.input.device === 'ps' ? 'ps' : 'xbox', s.pad[action]),
        confirm: () => capture(a, 'pad', label, (r) => r.device === 'pad' && bindPad(s.pad, action, r.button)),
      })),
      { label: '恢復預設按鈕', confirm: () => { s.pad = defaultPad(); a.apply(); a.menu.refresh(); } },
    ],
  };
}

/** 賽車方向盤：即時預覽、校正、角度、按鈕、H 檔把 */
function wheelPage(a: GameActions): MenuPage {
  const { wheel } = a.input;
  const s = a.settings.input.wheel;
  const change = (f: (p: WheelProfile) => void) => {
    const p = wheel.edit();
    if (!p) return;
    f(p);
    a.apply();
    a.menu.refresh();
  };
  const step = (key: 'range' | 'lock', d: number) => {
    s[key] = RANGES[clamp(RANGES.findIndex((r) => r === s[key]) + d, 0, RANGES.length - 1)];
    a.apply();
  };
  const listen = (label: string, bind: (b: number) => void) => capture(a, 'wheel', label, (r) => r.device === 'wheel' && bind(r.button));
  const gears = () => wheel.profile?.gears ?? [];
  return {
    title: '方向盤',
    live: (el) => {
      if (!wheel.pad) return void (el.textContent = '未偵測到方向盤。接上 USB 後轉一下，或按任一按鈕。認不出來的裝置可以按「校正」。');
      const d = wheel.drive;
      const deg = wheel.turn * (s.range / 2);
      const bar = (x: number, v: number, name: string) => `<rect x="${x}" y="-45" width="12" height="80" fill="none" stroke="#cdd3d0"/><rect x="${x}" y="${35 - 80 * v}" width="12" height="${80 * v}" class="dot"/><text x="${x + 6}" y="50" text-anchor="middle" font-size="11" fill="#cdd3d0">${name}</text>`;
      el.innerHTML = `<svg viewBox="-55 -55 190 110" style="width:190px" aria-hidden="true"><g transform="rotate(${deg.toFixed(1)})"><circle r="44" stroke-width="6"/><path d="M-41 0H41M0 0V41" stroke="#cdd3d0" stroke-width="6"/><rect x="-4" y="-49" width="8" height="10" class="dot"/></g>${bar(68, d.clutch, '離')}${bar(90, d.brake, '煞')}${bar(112, d.throttle, '油')}</svg>
        <p>${wheel.profile ? `${escape(wheelName(wheel.pad.id))}<br>轉了 ${deg.toFixed(0)}°，前輪 ${(d.steer * 100).toFixed(0)}%` : '這一款還沒有設定，請先校正'}</p>`;
    },
    items: [
      { label: '校正', hint: '第一次使用先做一次：左右打到底、依序踩踏板、按撥片，約半分鐘', confirm: () => a.menu.push(() => calibratePage(a)) },
      { label: '方向盤的旋轉範圍', hint: '驅動程式（G HUB、Thrustmaster 控制台…）裡設定的角度，兩邊要一樣', value: () => `${s.range}°`, change: (d) => step('range', d) },
      { label: '前輪打到底的角度', hint: '遊戲裡要轉多少前輪才會打到底。小：靈敏、好反打。大：接近真車', value: () => `${s.lock}°`, change: (d) => step('lock', d) },
      ...ACTIONS.filter(([action]) => !['throttle', 'brake', 'clutch'].includes(action)).map(([action, label]): MenuItem => ({
        label, hint: '按確認後，再按方向盤上的按鈕。重複時會與原本的動作對調。', value: () => padGlyph('wheel', wheel.profile?.buttons[action] ?? -1),
        confirm: () => listen(label, (b) => change((p) => bindPad(p.buttons, action, b))),
      })),
      ...['倒檔', '1 檔', '2 檔', '3 檔', '4 檔', '5 檔', '6 檔', '7 檔'].map((label, i): MenuItem => ({
        label: `H 檔把 ${label}`, hint: '有 H 檔把才需要：按確認後排進這個檔位。設定 → 車輛要改成手排', value: () => padGlyph('wheel', gears()[i] ?? -1),
        confirm: () => listen(`H 檔把 ${label}`, (b) => change((p) => {
          while (p.gears.length <= i) p.gears.push(-1);
          p.gears = p.gears.map((g) => (g === b ? -1 : g));
          p.gears[i] = b;
          // 內建配置裡同一顆按鈕的動作讓給檔把
          for (const k of Object.keys(p.buttons) as PadAction[]) if (p.buttons[k] === b) p.buttons[k] = -1;
        })),
      })),
      ...(gears().some((g) => g >= 0) ? [{ label: '不使用 H 檔把', confirm: () => change((p) => (p.gears = [])) }] : []),
      ...(wheel.pad && wheelKey(wheel.pad.id) in s.profiles ? [{ label: '清除這支方向盤的設定', confirm: () => { delete s.profiles[wheelKey(wheel.pad!.id)]; a.apply(); a.menu.refresh(); } }] : []),
    ],
  };
}

/** 校正精靈：一步一步做，停住半秒自動記下來 */
function calibratePage(a: GameActions): MenuPage {
  // 認不出來的裝置也可以校正：拿第一支有動作的
  const pad = a.input.wheel.pad ?? [...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected) ?? null;
  if (!pad) return { title: '校正', body: '<p>沒有偵測到任何裝置。接上方向盤、按一下上面的按鈕，再回來這裡。</p>', items: [] };
  const id = pad.id;
  const run = new Calibration(a.input.wheel.profile);
  let before: boolean[] | null = null;
  let at = performance.now();
  let skip = false;
  return {
    title: '校正方向盤',
    leave: () => (a.input.wheel.quiet = false),
    live: (el) => {
      a.input.wheel.quiet = true;
      const now = [...(navigator.getGamepads?.() ?? [])].find((p) => p?.id === id && p.connected);
      if (!now) return void (el.textContent = '方向盤斷線了');
      const t = performance.now();
      const dt = Math.min(0.25, (t - at) / 1000);
      at = t;
      const buttons = now.buttons.map((b) => b.pressed || b.value > 0.5);
      const pressed = before ? buttons.flatMap((v, i) => (v && !before![i] ? [i] : [])) : [];
      before = buttons;
      run.update(now.axes, pressed, skip, dt);
      skip = false;
      if (run.done) {
        a.settings.input.wheel.profiles[wheelKey(id)] = run.result;
        a.apply();
        a.input.wheel.quiet = false;
        a.menu.back();
        return;
      }
      const { now: step, progress } = run;
      el.innerHTML = `<div><p><b>${run.step + 1}／${CALIBRATION.length}　${step.title}</b></p><p>${step.text}</p><div style="height:6px;background:#333;margin-top:10px"><div style="height:6px;width:${(progress.hold * 100).toFixed(0)}%;background:var(--amber)"></div></div></div>`;
    },
    items: [{ label: '下一步／跳過', hint: '「準備」要按這裡繼續；沒有離合器或撥片時按這裡跳過', confirm: () => (skip = true) }],
  };
}

function keyboardPage(a: GameActions): MenuPage {
  const s = a.settings.input;
  return {
    title: '鍵盤',
    items: [
      ...KEYS.map(([action, label]): MenuItem => ({
        label,
        hint: '按確認後，再按新的按鍵',
        value: () => s.keys[action].map(keyGlyph).join(' '),
        confirm: () => capture(a, 'keyboard', label, (r) => r.device === 'keyboard' && bindKey(s.keys, action, r.code)),
      })),
      { label: '恢復預設按鍵', confirm: () => { s.keys = defaultKeys(); a.apply(); a.menu.refresh(); } },
    ],
  };
}

type Captured = NonNullable<Parameters<Parameters<InputManager['capture']>[1]>[0]>;

function capture(a: GameActions, device: 'pad' | 'keyboard' | 'wheel', label: string, bind: (r: Captured) => void): void {
  if (device === 'pad' && !a.input.gamepad.pad) return;
  if (device === 'wheel' && !a.input.wheel.pad) return;
  a.menu.push(() => ({
    title: label,
    body: `<p>請按下新的${device === 'pad' ? '搖桿按鈕' : device === 'wheel' ? '方向盤按鈕' : '按鍵'}…</p><p>按 Esc 取消，6 秒後自動取消。</p>`,
    items: [],
  }));
  a.input.capture(device, (r) => {
    if (r) {
      bind(r);
      a.apply();
    }
    a.menu.back();
  });
}

function explorePage(found: ReadonlySet<string>): MenuPage {
  return {
    title: `探索進度　${LANDMARKS.filter((l) => found.has(l.id)).length}／${LANDMARKS.length}`,
    body: LANDMARKS.map((l) => (found.has(l.id) ? `<h3>${l.name}　${l.elevation} m</h3><p>${l.intro}</p>` : `<h3>${l.name}</h3><p>還沒去過</p>`)).join(''),
    items: [],
  };
}

function aboutPage(): MenuPage {
  return {
    title: '關於',
    body: `<p>台灣山路是在瀏覽器執行的 3D 駕駛遊戲。武嶺、國道與各城市關卡以真實地理資料產生，所有車輛皆為虛構車款。</p>
      <h3>資料來源</h3>
      <p>道路與地標位置：© OpenStreetMap contributors（ODbL）</p>
      <p>駕駛的人物模型：改自 VRoid Project（pixiv）的範例模型 AvatarSample_A、B、C</p>
      <p>服裝庫的服裝名稱與搭配：<a href="https://github.com/anhao/ai-pose-gallery-zh" target="_blank" rel="noreferrer">AI 姿勢圖庫中文版</a>（Anhao，MIT），原始資料來自 ギア（@giaaibusi）、たき AI（@taki_auto）CharaDB、shisei（CC0）。遊戲只用文字標籤，衣服由程式產生，不含圖庫的圖片。</p>
      <p>武嶺亭石牌的字形：Yuji Boku（Kinuta Font Factory）、霞鶩文楷 TC（LXGW），SIL Open Font License 1.1</p>
      <p>出發地點的地址查詢：<a href="https://nominatim.openstreetmap.org/" target="_blank" rel="noreferrer">Nominatim</a>，© OpenStreetMap contributors（ODbL）。只有按下「搜尋」、而且遊戲內建的門牌找不到時才會連線。</p>
      <p>地形高程：內政部地政司 20m DTM（政府資料開放授權條款第1版）</p>
      <p>各城市與國道兩旁的道路、建築與土地使用：Overture Maps Foundation、© OpenStreetMap contributors（ODbL）；部分建築輪廓與樓高來自 Zenodo 8174931（CC BY 4.0）；地表覆蓋來自 ESA WorldCover（CC BY 4.0）</p>
      <p>城市地形與樓高：內政部 20 公尺網格數值地形模型 DTM、DSM（2026 年版，政府資料開放授權條款第 1 版）；範圍外：NASA SRTM（公有領域）；大雪山北側官方資料空白處：Mapzen／AWS Terrain Tiles（SRTM 等公開高程，USGS 提供）</p>
      <p>門牌：臺北市、新北市、桃園市、臺中市、彰化縣、臺南市、高雄市、屏東縣、新竹市、新竹縣、苗栗縣政府門牌資料，由 OpenAddresses 與 Overture Maps 整理（CC BY 4.0）；地點名稱：Overture Maps（CDLA-Permissive-2.0）</p>
      <p>即時天氣：<a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Weather data by Open-Meteo.com</a>（CC BY 4.0）</p>
      <h3>YouTube</h3>
      <p>車機的影片功能使用 YouTube API 服務，播放影片即表示你同意 <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube 服務條款</a>，並適用 <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google 隱私權政策</a>。第一次播放影片時才會連線到 YouTube。</p>
      <h3>其他網址</h3>
      <p>貼上其他網址時，會直接連線到該網站，內容與隱私由該網站負責。</p>`,
    items: [],
  };
}

const escape = (t: string): string => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
