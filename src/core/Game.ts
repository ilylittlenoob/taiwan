import { crowdLook } from '../crowd/Crowd';
import { fleetLook } from '../traffic/Fleet';
import { Copilot, type Scene as Situation } from '../nav/Copilot';
import RAPIER from '@dimforge/rapier3d-compat';
import { Mesh, PerspectiveCamera, Quaternion, Scene, Texture, Vector3, WebGLRenderTarget, type Light, type Material, type Object3D } from 'three';
import { CarSense } from '../audio/CarSense';
import { GameAudio } from '../audio/GameAudio';
import { installAtmosphere } from '../env/atmosphere';
import { Environment } from '../env/Environment';
import { SkyControl, type SkySettings } from '../env/SkyControl';
import { mountainStation, roadStation, stationAt, type Station } from '../env/stations';
import { WeatherService } from '../env/WeatherService';
import { Headlights } from '../env/Headlights';
import { neutralInput } from '../input/bindings';
import { setWheel } from '../ui/glyphs';
import { wheelName } from '../input/WheelSource';
import { InputManager } from '../input/InputManager';
import { CityLevel } from '../city/CityLevel';
import { NeonLevel } from '../neon/NeonLevel';
import { NeonTown } from '../neon/town/NeonTown';
import { Level, levelParts, LEVELS, loadLevel, type LevelEntry } from '../levels/Level';
import type { Place } from '../city/search';
import { Finder, HOME_RANGE, scout, type Here } from '../nav/Finder';
import { lastExit, MOUNTAIN, planJourney, routeLength, TOWN, type Final, type Hop, type Plan, type Spot } from '../nav/journey';
import { entrance, loadTown, type RouteGoal } from '../levels/cities';
import { legId, loadById, tripEntry } from '../levels/registry';
import { tripLeg } from '../world/trip';
import { loadHighwayOptions, loadHighwaySave, MotorwayTrip, saveHighway, saveHighwayOptions, type HighwaySave } from './MotorwayTrip';
import { HIGHWAY_MODES, legAt, loadLeg, ROUTES } from '../levels/highway';
import { Traffic, type RoadPlayer } from '../traffic/Traffic';
import type { RoadQuery } from '../levels/RoadPath';
import { CityTraffic, type PlayerCar } from '../city/CityTraffic';
import { CITY_IDS, citySetup, isRegion, type CityId } from '../city/landmarks';
import { garagePage } from '../ui/garage';
import { TouchControls } from '../ui/TouchControls';
import type { MenuItem, MenuPage } from '../ui/Menu';
import { TANK } from '../vehicle/CarStatus';
import type { Lot } from '../levels/types';
import { snowAt } from '../env/presets';
import { kmAt, passFog, thinFog, routeAt, type LevelDefinition, type LevelMode } from '../levels/types';
import { LANDMARKS, Landmarks } from './Landmarks';
import { clock, dropSave, RouteTimer, type RunPlan } from './RouteTimer';
import { Atlas, FAR, HIDE, NoMap, toEN, toLatLng, type EN, type Target } from '../nav/atlas';
import { cityLanding, headingOf, roadLanding, type Landing } from '../nav/spawn';
import { rememberSpot } from '../nav/history';
import { StartMap } from '../ui/StartMap';
import { BARRIER_GROUP, CAR_GROUP, DEBRIS_GROUP, END_MARGIN, groups, SOLID } from '../levels/RoadCollision';
import { Budget } from './Budget';
import { MusicPlayer } from '../media/MusicPlayer';
import { DebugPanel } from '../ui/DebugPanel';
import { networkAt } from '../city/cityScan';
import { ScanOverlay } from '../ui/ScanOverlay';
import { TrafficDebug } from '../ui/TrafficDebug';
import { Hud } from '../ui/Hud';
import { metres, type UnitFrame } from '../ui/headunit/frame';
import { HeadUnit } from '../ui/headunit/HeadUnit';
import { Menu } from '../ui/Menu';
import { MiniMap } from '../ui/MiniMap';
import { guidance, straightTo, towards, type Guidance } from '../ui/nav';
import { NavMap } from '../ui/NavMap';
import { skyItems } from '../ui/sky';
import { newPhoto, photoPage, type PhotoState } from '../ui/photo';
import { pausePage, titlePage, type GameActions } from '../ui/pages';
import { CarStatus } from '../vehicle/CarStatus';
import { CarVisual } from '../vehicle/CarVisual';
import { Smoke } from '../vehicle/Smoke';
import { Sparks } from '../vehicle/Sparks';
import { carScreens, type CarScreens } from '../ui/headunit/carScreens';
import { eyePosition, eyeLevel, hoodPosition, lampPosition } from '../vehicle/buildCar';
import { bodyBase, carById, diffLabel, DIFF_MODES, groundOf } from '../vehicle/cars';
import { restoreBuild } from '../vehicle/custom/store';
import { FreeCamera } from '../vehicle/FreeCamera';
import { ChaseCamera } from '../vehicle/ChaseCamera';
import { Turntable } from '../vehicle/Turntable';
import { VehicleSim } from '../vehicle/VehicleSim';
import { Ahead } from './Ahead';
import { FpsProbe } from './autoQuality';
import { cheapen } from './cheapen';
import { assemble } from '../driver/assemble';
import { HUMAN_LOD } from '../driver/DriverVisual';
import { FACES, lookOf } from '../driver/look';
import { AWAY, exits, OnFoot } from '../driver/OnFoot';
import { Standing, Studio } from '../driver/Studio';
import { loadHelmet, undress } from '../driver/wear';
import { clearSight } from '../levels/sight';
import { STEP, startLoop } from './Loop';
import { approach, clamp, damp, lerp } from './math';
import { needsScene, resolveQuality, QUALITY_ORDER, type Quality, type QualityId } from './quality';
import { pixelRatio, readScreen, ResolutionGovernor } from './resolution';
import { Renderer } from './Renderer';
import { loadSettings, saveSettings } from './Settings';

/** 目的地「最近的國道」 */
const NEAREST: Place = { name: '最近的國道', at: [NaN, NaN] };
/** 短版武嶺關卡的起點（鳶峰）在台14甲全程的里程 */
const YUANFENG = MOUNTAIN.find((m) => m.name === '鳶峰')!.s;
const RECENT = 'taiwan-mountain-roads-recent';
/** 下一段路：換段點（目前這段的里程）、該不該準備、到了沒 */
interface Joint {
  id: string;
  transfer: boolean;
  at: number;
  near: boolean;
  now: boolean;
}
/** 換段用：區域座標 (0, 0) 在全島座標的哪裡（x 向東、z 向南） */
const seamOrigin = (def: LevelDefinition): [number, number] => (def.motorway ? def.motorway.leg.origin : [def.origin![0], -def.origin![1]]);

const START_INDEX = 8;
/** 主畫面一律是晴朗的早上；開始駕駛就換回玩家的設定 */
const MORNING: SkySettings = { weather: '晴', time: 'custom', hour: 9, speed: 0 };
/** 95 無鉛汽油每公升價格（新台幣） */
const FUEL_PRICE = 31;
/** 國道環線：一條路線開到底接哪一條 */
const LOOP: Record<string, string> = { n1s: 'n3n', n3n: 'n1s' };
/** 距離道路盡頭這麼多取樣點就算抵達 */
const FINISH_MARGIN = 20;
/** 右側車道中央（靠右行駛） */

/** 傳送時等下載的上限（毫秒）；裝置自己在建場景的時間不算 */
const PATIENCE = 15000;
/** 傳送後這麼久不計碰撞（秒） */
const GRACE = 2;

export interface SpawnOptions {
  /** 玩家直接指定：國道主線、橋上、隧道也可以 */
  special?: boolean;
  /** 最近的道路超過 300 m，玩家已經確認過 */
  far?: boolean;
  /** 車庫 */
  home?: boolean;
  /** 存進「最近的地點」的名稱 */
  name?: string;
  /** 指定地圖（返回上一個位置） */
  on?: Target;
}
export type SpawnResult = { ok: true } | { ok: false; reason: string; distance?: number };

/** 車子現在的位置：傳送失敗要放回去、「返回上一個位置」也用它 */
interface Whereabouts {
  session: Session | null;
  entry: LevelEntry;
  mode: LevelMode;
  target: Target | null;
  at: EN | null;
  heading: number;
  s: number;
  pose: { x: number; y: number; z: number; yaw: number };
  state: Game['state'];
  timer: RouteTimer | null;
  trip: MotorwayTrip | null;
}

/** 一個載入中的關卡：場景、物理世界與車子 */
interface Session {
  entry: LevelEntry;
  mode: LevelMode;
  level: Level;
  env: Environment;
  world: RAPIER.World;
  events: RAPIER.EventQueue;
  barriers: Set<number>;
  car: VehicleSim;
  lamps: Headlights;
}

class TooFar extends Error {
  constructor(readonly distance: number) {
    super(`最近的道路在 ${Math.round(distance)} 公尺外，請在地圖上確認後再出發`);
  }
}

const yawOf = (q: Quaternion): number => {
  const f = new Vector3(0, 0, 1).applyQuaternion(q);
  return Math.atan2(f.x, f.z);
};

export class Game {
  readonly settings = loadSettings();
  readonly input = new InputManager(this.settings.input);
  readonly scene = new Scene();
  readonly chase = new ChaseCamera();
  readonly audio = new GameAudio();
  readonly renderer: Renderer;
  readonly menu: Menu;
  private readonly touch: TouchControls;
  session: Session | null = null;
  state: 'loading' | 'title' | 'driving' | 'paused' | 'unit' | 'map' = 'loading';

  readonly music = new MusicPlayer();
  readonly weather = new WeatherService();
  readonly unit: HeadUnit;
  readonly sky = new SkyControl(() => (this.state === 'title' ? MORNING : this.settings.sky), this.weather);
  private status = new CarStatus();
  /** 中控台螢幕亮度，隨環境平滑變化 */
  private glow = 0.9;

  private readonly hud: Hud;
  private readonly map: MiniMap;
  private readonly navMap: NavMap;
  /** 國道與山路的目的地；s 是整條路線的里程。城市的目的地在 CityLevel.goal */
  private target: { name: string; s: number; route: string; via?: string; rest?: number; back?: boolean; then?: Hop | 'down' } | null = null;
  /** 導航的最後目的地，換地圖時繼續；null 是沒有目的地（城市裡預設帶到最近的國道） */
  private journey: { name: string; to: Final; plan: Plan | null } | null = null;
  private readonly finder = new Finder();
  private scouting = 0;
  /** 下國道時的行程統計，再上國道時接著算 */
  private lastTrip: MotorwayTrip['stats'] | null = null;
  /** 換地圖後，路面載入好時恢復的車速 */
  private rolling = 0;
  private dark = false;
  private readonly debug: DebugPanel;
  private readonly scan: ScanOverlay;
  private readonly flow: TrafficDebug;
  private readonly loading = document.createElement('p');
  private readonly fps = document.createElement('p');
  /** 傳送時的黑幕 */
  private readonly black = document.createElement('div');
  private readonly atlas = new Atlas(() => {
    const level = this.session?.level;
    return level instanceof CityLevel ? { id: level.world.city.info.id, city: level.world.city } : null;
  });
  private readonly startMap: StartMap;
  private moving = false;
  /** 剩下幾秒不計碰撞 */
  private grace = 0;
  private lastPlace: Whereabouts | null = null;
  private readonly actions: GameActions;
  private visual!: CarVisual;
  private readonly turntable = new Turntable();
  private studio: Studio | null = null;
  /** 從車庫進「角色」頁，離開時回到車庫 */
  private studioBack = false;
  /** 車庫鏡頭的俯角與遠近 */
  private tilt = { pitch: 0, zoom: 1 };
  /** 車庫開啟時車子放在轉盤上 */
  private garage = false;
  /** 暫停時換車：轉盤的位置（地面）與車子原本的朝向 */
  private stage: { at: Vector3; yaw: number } | null = null;
  /** 自動駕駛、定速跟車、自動煞車 */
  private readonly copilot = new Copilot((t) => this.hud.toast(t), () => this.applyCarOptions());
  /** 下車走動；在車上時是 null */
  private foot: OnFoot | null = null;
  private footJob = 0;
  /** 下車時車子在路線的哪裡 */
  private carIndex = 0;
  /** 弧形全景螢幕，第一次用到才建立 */
  private pano: CarScreens | null = null;
  private photo: PhotoState | null = null;
  private readonly free = new FreeCamera();
  private carJob = 0;
  private quality: Quality;
  private governor: ResolutionGovernor;
  private smoke: Smoke | null = null;
  private sparks: Sparks | null = null;
  private probe: FpsProbe | null = null;

  private roadIndex = START_INDEX;
  /** 到路面邊緣的距離（城市）；其他關卡為 null */
  private shoulder: number | null = null;
  /** 城市：地圖上的導航路線、出發時的路線、正在換到國道 */
  private navRoad: unknown = null;
  private firstRoad: unknown = null;
  private leaving = false;
  private finished = false;
  /** 國道的下一段：開到換段點前先在背景建好（浮動原點） */
  private nextLeg: { id: string; level: Level | null; delta: [number, number]; failed?: boolean; transfer?: boolean; at?: [number, number]; tick: number; warm: boolean; upload?: Object3D[] } | null = null;
  /** 有檢查點的關卡：分段計時 */
  /** 快到交流道時在背景準備的下一張地圖 */
  private ahead: Ahead | null = null;
  private gateScan = 0;
  private timer: RouteTimer | null = null;
  readonly landmarks = new Landmarks();
  /** 國道：通行費、罰單、行程統計 */
  private trip: MotorwayTrip | null = null;
  /** 國道玩法選項；目前所在的服務區；這一步有沒有撞到護欄；油量警告是否已顯示 */
  private hwOptions = loadHighwayOptions();
  private service: Lot | null = null;
  private traffic: Traffic | CityTraffic | null = null;
  private lastImpact = false;
  private fuelWarned = { low: false, empty: false };
  private stuckTime = 0;
  /** 等前方路面載入的時間 */
  private roadWait = 0;
  /** 上次顯示卡被重設的時間；null 為沒有發生過 */
  private gpuLost: number | null = null;
  private gpuTimer: ReturnType<typeof setTimeout> | undefined;
  private hitCooldown = 0;
  private lights = false;
  /** 車窗：目標與目前開度 0~1 */
  private windowOpen = false;
  private windowAt = 0;
  private readonly sense = new CarSense();
  private lastLoad = 0;
  private popDelay = 0;
  private pops = 0;
  private slipRumble = 0;
  private orbit = 0;
  private readonly prevPos = new Vector3();
  private readonly prevRot = new Quaternion();
  private readonly pos = new Vector3();
  private readonly rot = new Quaternion();

  constructor(canvas: HTMLCanvasElement, ui: HTMLElement, picked: QualityId | null) {
    restoreBuild();
    if (picked) this.settings.quality = picked;
    installAtmosphere(); // 要在任何材質之前
    this.quality = this.wanted();
    this.governor = this.newGovernor();
    this.renderer = new Renderer(canvas, this.scene, this.chase.camera);
    // 手機記憶體不足或顯示卡逾時，系統會收回畫布：畫面全黑。等它還回來後重建場景（three 自己的處理先執行）
    canvas.addEventListener('webglcontextlost', (e) => this.gpuGone(e));
    canvas.addEventListener('webglcontextrestored', () => setTimeout(() => this.gpuBack(), 0));

    ui.replaceChildren();
    this.hud = new Hud(ui);
    this.map = new MiniMap(ui);
    this.navMap = new NavMap(this.hud.corner);
    this.debug = new DebugPanel(ui);
    this.flow = new TrafficDebug(ui, (text) => this.hud.toast(text));
    this.scan = new ScanOverlay(ui, () => this.session?.level ?? null, () => this.session!.car.position);
    this.scan.onJump = (s) => this.jumpTo(s);
    this.menu = new Menu(ui, this.input, (confirm) => this.audio.tick(confirm));
    this.unit = new HeadUnit(ui, {
      input: this.input,
      volume: () => this.settings.groups.music,
      level: () => (this.settings.groups.music * this.settings.volume) / 10000,
      changeVolume: (steps) => this.changeVolume(steps),
      toggleWindow: () => this.toggleWindow(),
      close: () => this.closeUnit(),
      tick: (confirm) => this.audio.tick(confirm),
      nav: {
        hint: () => (this.spot() ? '輸入任何城市的地址或地點' : '搜尋前方的地點'),
        suggest: () => this.destinations(),
        search: (text) => this.findPlaces(text),
        go: (p) => this.navigateTo(p),
        stop: () => this.stopGuiding(),
      },
      sky: () => skyItems(() => this.settings.sky, () => this.applySettings()),
    }, this.music, this.weather);
    this.loading.className = 'loading';
    this.fps.className = 'fps';
    this.fps.hidden = true;
    this.black.className = 'blackout';
    ui.append(this.fps, this.loading, this.black);
    this.startMap = new StartMap(ui, this.input, this.atlas, this.finder, {
      here: () => {
        const w = this.state === 'title' ? null : this.whereabouts();
        return w?.at ? { at: w.at, heading: w.heading } : null;
      },
      go: (lat, lng, heading, o) => void this.spawnAt(lat, lng, heading, o).then((r) => r.ok || this.hud.toast(r.reason)),
      timed: () => !!this.timer && !this.timer.plan.free && !this.finished,
      canReturn: () => !!this.lastPlace,
      goBack: () => void this.goBack(),
      reset: () => void this.resetToRoad(),
      closed: () => {
        if (this.state === 'map') this.resume();
      },
      tick: (confirm) => this.audio.tick(confirm),
    });

    this.actions = {
      settings: this.settings,
      input: this.input,
      menu: this.menu,
      play: (level, mode, run) => {
        this.journey = this.lastTrip = null;
        void this.play(level, mode, run);
      },
      resume: () => this.resume(),
      backToRoad: () => void this.resetToRoad(),
      pickStart: () => this.startMap.open('start'),
      teleport: () => this.startMap.open('teleport'),
      canReturn: () => !!this.lastPlace,
      goBack: () => void this.goBack(),
      restart: () => {
        this.restart();
        this.resume();
      },
      toTitle: () => this.showTitle(),
      photo: () => this.openPhoto(ui),
      showGarage: (on) => this.showGarage(on),
      onFoot: () => !!this.foot,
      explored: () => this.landmarks.found,
      pilot: { mode: () => (this.state === 'title' || this.foot ? null : this.copilot.mode), toggle: (m) => this.assist(m) },
      exit: () => {
        this.resume();
        if (this.foot) this.backInCar();
        else void this.getOut();
      },
      studio: { open: () => this.openStudio(), close: () => this.closeStudio(), shot: (s) => this.studio?.setShot(s), shown: () => this.studio?.shot ?? 0 },
      debugOn: () => this.debug.visible,
      toggleDebug: () => this.debug.toggle(),
      surroundNote: () => {
        const mix = this.audio.mix;
        if (!mix) return '進入遊戲後會偵測音效卡的聲道數';
        return mix.outputs > 2 ? `目前輸出 ${mix.outputs === 8 ? '7.1' : '5.1'}（${mix.outputs} 聲道）` : `音效裝置只有 ${mix.maxChannels} 聲道，目前以立體聲輸出。請先在 Windows 音效設定把喇叭設為 5.1 或 7.1`;
      },
      apply: () => this.applySettings(),
      pauseExtra: () => this.pauseExtra(ui),
      highway: {
        options: this.hwOptions,
        setOptions: () => saveHighwayOptions(this.hwOptions),
        save: () => loadHighwaySave(),
        start: (route, mode, fromSave) => {
          this.journey = this.lastTrip = null;
          void this.startHighway(route, mode, fromSave ? loadHighwaySave() : null);
        },
      },
    };

    this.input.attach(window);
    // 轉向、換螢幕或縮放網頁都會改變像素比
    window.addEventListener('resize', () => !this.photo && this.applyResolution());
    this.touch = new TouchControls(this.input, ui);
    this.audio.attach(window);
    this.audio.onReady = () => this.music.connect(this.audio.mix!.ctx, this.audio.cabin!.input);
    // 電腦裡的影片也走車內音響
    this.unit.web.connect = (el) => {
      const { mix, cabin } = this.audio;
      if (!mix || !cabin) return null;
      const src = mix.ctx.createMediaElementSource(el);
      src.connect(cabin.input);
      return () => src.disconnect();
    };
    this.input.gamepad.onConnect = (p) => this.hud.toast(`搖桿已連接：${p.id.split('(')[0].trim()}`);
    this.input.gamepad.onDisconnect = (_, wasInUse) => {
      this.hud.toast('搖桿已斷線');
      if (wasInUse) this.pause();
    };
    this.input.wheel.onConnect = (p, ready) => {
      setWheel(p.id);
      this.hud.toast(ready ? `方向盤已連接：${wheelName(p.id)}` : `偵測到方向盤：${wheelName(p.id)}。請到「設定 → 方向盤」校正一次`);
    };
    this.input.wheel.onDisconnect = () => {
      this.hud.toast('方向盤已斷線');
      this.pause();
    };
    window.addEventListener('blur', () => this.pause());
    document.addEventListener('visibilitychange', () => document.hidden && this.pause());
  }

  /** probe：第一次開遊戲時量 5 秒 fps，不夠就降一級畫質 */
  async start(probe: boolean): Promise<void> {
    this.scene.add(this.turntable.root);
    await this.loadCar();
    const params = new URLSearchParams(location.search);
    const id = params.get('level');
    const entry = LEVELS.find((l) => l.id === id) ?? (id?.startsWith('trip-') ? tripEntry(id) : LEVELS[0]);
    await this.load(entry, entry.modes[0]);
    this.showTitle();
    // 掃描報告的「在遊戲中開啟」：?level=<id>&at=<里程公尺>&scan=1
    const at = params.get('at');
    if (at !== null) {
      await this.play(entry, entry.modes[0]);
      this.jumpTo(Number(at));
      if (params.get('scan')) void this.scan.open();
    }
    this.applySettings();
    void this.music.restore();
    if (probe) this.probe = new FpsProbe();
    startLoop({
      cap: () => this.quality.fpsCap,
      begin: (dt, elapsed) => this.begin(dt, elapsed),
      step: (dt) => this.step(dt),
      render: (dt, alpha) => this.render(dt, alpha),
    });
  }

  // ── 關卡與狀態 ───────────────────────────────

  private async play(entry: LevelEntry, mode: LevelMode, run?: RunPlan): Promise<boolean> {
    const driving = this.state === 'driving';
    try {
      if (this.session?.entry !== entry || this.session.mode !== mode) await this.load(entry, mode);
      const cps = this.session!.level.def.checkpoints;
      this.trip = this.session!.level.def.motorway ? new MotorwayTrip() : null;
      this.timer = cps ? new RouteTimer(entry.id, mode.id, cps, run ?? { from: 0, to: cps.length - 1, free: false }) : null;
      this.restart();
      this.resume();
      {
        const home = this.session!.level instanceof CityLevel ? this.session!.level.home : null;
        if (home) home.target = 1;
      }
      this.unit.restart();
      this.weather.start();
      this.hud.toast(this.music.pending ? '上次的音樂資料夾需要重新授權，請打開車機（M）' : `${entry.name}　${mode.name}`);
      if (!this.audio.ready && (this.input.device === 'xbox' || this.input.device === 'ps')) this.hud.toast('瀏覽器尚未允許聲音，請按一下鍵盤或滑鼠');
      return true;
    } catch (err) {
      console.error(err);
      this.loading.hidden = true;
      // 換關卡時斷線：還在原本的關卡就繼續開，否則回主選單，不可停在沒有選單的畫面
      if (this.session && driving) this.resume();
      else if (this.session) this.showTitle();
      this.hud.toast(`載入失敗，請檢查網路後再試${err instanceof Error ? `（${err.message}）` : ''}`);
      return false;
    }
  }

  /** budget：快速傳送的時間上限；下載失敗或逾時會丟出錯誤，這時舊的關卡還在 */
  private async load(entry: LevelEntry, mode: LevelMode, budget?: Budget): Promise<void> {
    this.state = 'loading';
    this.audio.setMuted(true);
    this.loading.textContent = `載入 ${entry.name}…`;
    this.loading.hidden = false;
    const def = await (budget ? budget.run(loadLevel(entry)) : loadLevel(entry));
    await new Promise((r) => setTimeout(r, 30)); // 讓載入畫面先畫出來

    this.unload();
    this.governor = this.newGovernor();
    const env = new Environment(this.scene, this.renderer.gl, mode.env, this.quality);
    const level = def.city ? new (def.neon ? NeonTown : CityLevel)(def) : def.neon ? new NeonLevel(def) : new Level(def);
    level.build(this.quality, this.renderer.gl);
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = STEP;
    const barriers = level.physics(world);
    const car = this.createSim(world);
    world.step(); // 建立射線查詢結構
    const lamps = new Headlights(this.quality, lampPosition(car.car));
    this.visual.root.add(lamps.root);
    this.scene.add(level.root, this.visual.root);
    this.session = { entry, mode, level, env, world, events: new RAPIER.EventQueue(true), barriers, car, lamps };
    this.traffic = (def.motorway ? this.hwOptions.traffic : def.traffic && this.hwOptions.hill) ? new Traffic(level.road, def, world, this.quality.traffic, fleetLook(this.quality)) : null;
    if (level.net) this.traffic = new CityTraffic(level.net.city, world, this.quality.traffic, fleetLook(this.quality), crowdLook(this.quality));
    if (this.traffic) this.scene.add(this.traffic.root);
    this.hookTraffic();
    this.newSmoke();
    level.adorn(env, this.guests());
    this.renderer.configure(this.quality, env, this.governor.ratio);
    this.map.setRoad(level.road);
    this.navRoad = this.firstRoad = level.road;
    if (level instanceof CityLevel || (this.target && this.target.route !== (def.motorway?.leg.route ?? def.id))) this.target = null;
    this.audio.setStreams(level.streams);
    this.applyCarOptions();
    this.sky.update(0, env, this.station(level));
    env.update(0, { camera: this.chase.camera, velocity: new Vector3(), s: 0, remaining: Infinity });
    this.dark = this.lights = env.light.night > 0.5 || env.preset.rain > 0.3;
    this.restart();
    for (const until = performance.now() + 8000; !level.settled && performance.now() < until; ) await new Promise((r) => setTimeout(r, 30));
    this.loading.hidden = true;
  }

  private unload(): void {
    const s = this.session;
    if (!s) return;
    this.sit();
    this.scan.reset();
    this.traffic?.dispose();
    this.traffic = null;
    this.scene.remove(s.level.root);
    s.level.clear();
    if (this.nextLeg?.level) this.scene.remove(this.nextLeg.level.root);
    this.nextLeg?.level?.clear();
    this.nextLeg = null;
    this.dropAhead();
    s.env.dispose();
    s.lamps.root.removeFromParent();
    s.lamps.dispose();
    s.events.free();
    s.world.free();
    this.session = null;
  }

  private showTitle(): void {
    this.copilot.off();
    this.closeStudio();
    this.showGarage(false);
    this.state = 'title';
    this.audio.setMuted(true);
    this.music.pause();
    this.unit.web.stop();
    this.hud.visible = false;
    this.restart();
    this.menu.open(() => titlePage(this.actions));
  }

  private showGarage(on: boolean): void {
    this.garage = this.input.showroom = on;
    this.orbit = 0;
    this.tilt = { pitch: 0, zoom: 1 };
    // 開到一半換車：轉盤放在車子現在的位置，路上的車先收起來
    const s = this.session;
    const indoors = s?.level instanceof CityLevel && !!s.level.home?.inside(s.car.position);
    this.stage = on && s && this.state === 'paused' && !indoors ? { at: s.car.position.clone(), yaw: yawOf(s.car.rotation) } : null;
    if (this.stage) {
      this.stage.at.y += groundOf(s!.car.car);
      this.stage.yaw = this.openSide(this.stage.at, this.stage.yaw);
    }
    // 轉盤就在路上：路過的、停著的車和行人都先收起來，才不會和展示的車、人卡在一起
    if (this.traffic) this.traffic.root.visible = !on;
    s?.level.vacate(on);
    if (on) this.renderer.dropReflections();
    if (!on && s && this.state === 'paused') {
      this.pos.copy(s.car.position);
      this.rot.copy(s.car.rotation);
      this.visual.shutDoors();
      this.chase.snap(this.pos, this.rot);
      this.chase.update(0.001, this.pos, this.rot, new Vector3(), 0, { input: this.input.view, settings: this.settings.input.look, sliding: 0, clear: (from, to) => s.level.block.clear(from, to, this.roadIndex) });
    }
  }

  /** 展示台要朝哪一邊，鏡頭前面才沒有牆或護欄：先試車頭方向，再往兩旁找 */
  private openSide(at: Vector3, yaw: number): number {
    const world = this.session!.world;
    const eye = at.clone().setY(at.y + 1.5);
    let [best, far] = [yaw, -1];
    for (const turn of [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, 2.6, -2.6, Math.PI]) {
      const a = yaw + turn;
      const d = Math.min(...[-0.15, 0.25].map((o) => clearSight(world, eye, eye.clone().add(new Vector3(Math.sin(a + o) * 8, 0, Math.cos(a + o) * 8)), groups(SOLID, 0xffff))));
      if (d > far + 0.02) [best, far] = [a, d];
      if (far > 0.97) break;
    }
    return best;
  }

  /** 「角色」頁：人站在轉盤上，車子先收起來 */
  private openStudio(): void {
    this.studio ??= new Studio(() => this.renderer.dropReflections());
    this.scene.add(this.studio.root);
    this.input.studio = true;
    document.documentElement.classList.add('studio');
    this.studioBack = this.garage;
    this.showGarage(true);
    this.dressStudio();
  }

  private closeStudio(): void {
    if (!this.studio) return;
    this.studio.dispose();
    this.studio = null;
    this.input.studio = false;
    document.documentElement.classList.remove('studio');
    this.visual.root.visible = true;
    if (!this.studioBack) this.showGarage(false);
    this.applySettings(); // 車上的駕駛換成新的樣子
  }

  private dressStudio(): void {
    void this.studio?.show(this.settings.driver, this.quality.carLod, (root) => { if (this.quality.cheapMaterials) cheapen(root); });
  }

  private createSim(world: RAPIER.World): VehicleSim {
    const car = new VehicleSim(world, carById(this.settings.car));
    car.power.onLimiter = () => this.audio.fuelCut();
    car.power.onShift = () => {
      this.input.haptics.rumble(0.25, 0.35, 60);
      this.audio.shift();
    };
    return car;
  }

  private resume(): void {
    this.closeStudio();
    if (this.garage) this.showGarage(false);
    this.state = 'driving';
    this.menu.close();
    this.input.leaveMenu();
    this.hud.visible = true;
    this.audio.setMuted(false);
  }

  private pause(): void {
    if (this.state !== 'driving') return;
    this.state = 'paused';
    this.hud.visible = false;
    this.audio.setMuted(true);
    this.menu.open(() => pausePage(this.actions));
  }

  /** 打開車機：遊戲暫停，音樂繼續 */
  private openUnit(): void {
    this.state = 'unit';
    this.hud.visible = false;
    this.audio.setMuted(true);
    this.unit.open();
  }

  private closeUnit(): void {
    this.unit.close();
    this.resume();
  }

  private changeVolume(steps: number): void {
    const g = this.settings.groups;
    g.music = clamp(Math.round(g.music / 5 + steps) * 5, 0, 100);
    this.applyAudio();
    saveSettings(this.settings);
    if (this.state === 'driving') this.hud.toast(`音樂音量 ${g.music}`);
  }

  /** 照片模式：遊戲維持暫停，鏡頭自由移動 */
  private openPhoto(ui: HTMLElement): void {
    const cam = this.chase.camera;
    const p = (this.photo = newPhoto(cam.position.distanceTo(this.pos)));
    this.free.start(cam);
    this.input.freeCamera = true;
    this.unit.concealed = true;
    this.renderer.setPhoto(p);
    const wake = ['keydown', 'contextmenu', 'touchstart'] as const;
    const reveal = () => {
      ui.classList.remove('bare');
      for (const e of wake) window.removeEventListener(e, reveal, true);
    };
    this.menu.push(() =>
      photoPage(p, {
        shoot: () => void this.shoot(p),
        hide: () => {
          ui.classList.add('bare');
          // 等這次按鍵放開後才開始等下一個按鍵
          setTimeout(() => { for (const e of wake) window.addEventListener(e, reveal, true); }, 250);
        },
        leave: () => {
          reveal();
          this.photo = null;
          this.unit.concealed = false;
          this.input.freeCamera = false;
          this.renderer.setPhoto(null);
        },
      }),
    );
  }

  private async shoot(p: PhotoState): Promise<void> {
    const blob = await this.renderer.capture(p.width);
    if (!blob) return this.hud.toast('拍照失敗，請改用較小的圖片寬度');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `台灣山路-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    this.hud.toast(`已儲存 ${p.width} px 照片`);
  }

  /** 套用設定並存檔。只有必要時才重建場景。 */
  private applySettings(): void {
    saveSettings(this.settings);
    this.applyAudio();
    this.fps.hidden = !this.settings.showFps;
    if (this.studio) this.dressStudio(); // 離開「角色」頁才換車上的人
    else if (carById(this.settings.car) !== this.visual.car || (this.visual.driver && this.visual.who !== this.settings.driver)) void this.loadCar();
    else this.applyLook();
    this.applyCarOptions();
    const next = this.wanted();
    if (JSON.stringify(next) !== JSON.stringify(this.quality)) this.applyQuality(next);
    else this.applyResolution();
  }

  private applyAudio(): void {
    const { volume, groups, output } = this.settings;
    this.audio.apply({ volume, groups, mode: output, simple: !this.quality.spatialAudio, voices: this.quality.voices });
  }

  private applyLook(): void {
    const { car } = this.visual;
    const { spoiler, flames, paints } = this.settings;
    this.visual.setLook({ spoiler, flames, paint: car.paints.find((p) => p.id === paints[car.id]) ?? car.paints[0] });
  }

  private applyCarOptions(): void {
    const { transmission, clutch, lsd, esc, counter } = this.settings;
    if (this.session) this.session.car.options = { transmission: this.copilot.mode === 'off' ? transmission : 'auto', clutch, lsd, esc, counter };
  }

  private gpuGone(e: Event): void {
    e.preventDefault();
    this.pause();
    this.loading.textContent = '顯示卡被系統重設，正在恢復畫面…';
    this.loading.hidden = false;
    clearTimeout(this.gpuTimer);
    this.gpuTimer = setTimeout(() => (this.loading.textContent = '畫面無法恢復，請重新整理網頁。設定都已經存好。'), 12000);
  }

  private gpuBack(): void {
    clearTimeout(this.gpuTimer);
    this.loading.hidden = true;
    const again = this.gpuLost !== null && performance.now() - this.gpuLost < 600000;
    this.gpuLost = performance.now();
    this.renderer.revive();
    const i = QUALITY_ORDER.indexOf(this.settings.quality);
    // 十分鐘內又發生一次：這個等級超過裝置的負荷
    if (again && i > 0) {
      this.settings.quality = QUALITY_ORDER[i - 1];
      this.settings.graphics = {};
      saveSettings(this.settings);
    }
    this.applyQuality(this.wanted(), true);
    this.hud.toast(again && i > 0 ? `顯示卡又被重設，畫質已改為「${this.quality.label}」` : '畫面已恢復');
  }

  private wanted(): Quality {
    return resolveQuality(this.settings.quality, this.settings.graphics, readScreen().kind !== 'desktop');
  }

  private newGovernor(): ResolutionGovernor {
    return new ResolutionGovernor(pixelRatio(this.settings.resolution, readScreen()), this.settings.dynamicResolution, this.quality.targetFps);
  }

  /** 解析度設定或視窗、螢幕改變 */
  private applyResolution(): void {
    this.governor = this.newGovernor();
    this.renderer.setRatio(this.governor.ratio);
  }

  /** 不屬於關卡、但要受關卡的燈光照亮的東西 */
  private guests(): Object3D[] {
    return [this.visual.root, ...(this.traffic ? [this.traffic.root] : [])];
  }

  /** 煙霧的數量跟著畫質；烘焙陰影時要避開會動的東西 */
  private newSmoke(): void {
    this.smoke?.dispose();
    this.smoke = new Smoke(this.quality.particles);
    this.sparks?.dispose();
    this.sparks = new Sparks(this.quality.particles);
    this.scene.add(this.smoke.mesh, this.sparks.mesh);
    this.session!.env.sun.movers = () => [this.visual.root, this.studio?.root, this.foot?.person.root, this.traffic?.root, ...(this.session?.level.movers ?? []), this.session?.level instanceof CityLevel ? this.session.level.props?.root : undefined];
  }

  /** force：顯示卡重設後，烘焙出來的貼圖都不見了，整個場景要重建 */
  private applyQuality(next: Quality, force = false): void {
    const old = this.quality;
    this.quality = next;
    this.applyAudio();
    this.governor = this.newGovernor();
    const s = this.session;
    if (!s) return;
    const hour = s.env.hour;
    this.dropAhead(); // 用舊的畫質建的
    s.env.dispose();
    s.env = new Environment(this.scene, this.renderer.gl, { ...s.mode.env, hour }, next);
    s.lamps.root.removeFromParent();
    s.lamps.dispose();
    if (old.cheapMaterials !== next.cheapMaterials || old.carDetail !== next.carDetail || (old.carLod !== next.carLod && carById(this.settings.car).modelUrl)) void this.loadCar();
    s.lamps = new Headlights(next, lampPosition(s.car.car));
    this.visual.root.add(s.lamps.root);
    if (force || needsScene(old, next)) {
      s.level.build(next, this.renderer.gl);
      if (s.level.net) {
        this.traffic?.dispose();
        this.traffic = new CityTraffic(s.level.net.city, s.world, next.traffic, fleetLook(next), crowdLook(next));
        this.scene.add(this.traffic.root);
      }
      this.hookTraffic();
      // 分段載入的關卡連碰撞體一起重建
      if (s.level.stream) {
        s.barriers = s.level.physics(s.world);
        s.level.prepare(s.car.position.x, s.car.position.z);
      }
    }
    if (this.traffic instanceof Traffic) this.traffic.scale = next.traffic;
    this.newSmoke();
    s.level.adorn(s.env, this.guests());
    this.renderer.configure(next, s.env, this.governor.ratio);
  }

  /** 目前車子模型的精細度與駕駛；相同才能沿用 */
  private carLook = '';
  private overheated = false;

  /** 依設定建立車子的外型與物理；換車、切換材質等級時都走這裡。 */
  private async loadCar(): Promise<void> {
    const job = ++this.carJob;
    const spec = carById(this.settings.car);
    // 改裝車換零件：模型不用重新載入，直接換
    const look = `${this.quality.carLod}|${this.quality.cheapMaterials}|${this.quality.carDetail}|${this.settings.driver}|${JSON.stringify(spec.driver ?? null)}`;
    const kept = look === this.carLook && !!this.visual?.restyle(spec);
    const visual = kept ? this.visual : await CarVisual.create(spec, this.quality.carLod);
    if (!kept) {
      await visual.seat(this.quality.carLod, this.settings.driver);
      if (job !== this.carJob) return visual.dispose(); // 快速切換時只留最後一台
      if (this.quality.cheapMaterials) cheapen(visual.root);
      visual.rebind();
      if (this.quality.carDetail && !this.quality.cheapMaterials) visual.enableDetail();
      visual.enableWrap();
      this.carLook = look;
    }
    // 車內鏡頭在駕駛的眼睛
    const seen = visual.driver?.driver.eye;
    const eye = seen ? { x: seen.x, y: eyeLevel(spec, seen.y + bodyBase(spec)), z: seen.z } : eyePosition(spec);
    this.chase.eye.set(eye.x, eye.y, eye.z);
    const hood = hoodPosition(spec);
    this.chase.hood.front.set(...hood.front);
    this.chase.hood.back.set(...hood.back);
    if (!kept) this.sit(); // 車子模型換了，門邊的動作接不起來
    const old = kept ? undefined : (this.visual as CarVisual | undefined);
    this.visual = visual;
    this.applyLook();
    if (old && old.car !== spec) this.status = new CarStatus();
    this.audio.setCar(spec);
    this.hud.setCar(spec);
    this.renderer.dropReflections();

    const s = this.session;
    if (s) {
      s.lamps.root.removeFromParent();
      s.lamps.dispose();
      s.lamps = new Headlights(this.quality, lampPosition(spec));
      visual.root.add(s.lamps.root);
      this.scene.add(visual.root);
      s.level.welcome(visual.root);
      if (s.car.car !== spec) {
        const speed = s.car.speed;
        const [x, y, z] = [s.car.position.x, s.car.position.y + groundOf(s.car.car), s.car.position.z];
        const [f, r] = [new Vector3(0, 0, 1), new Vector3(-1, 0, 0)].map((v) => v.applyQuaternion(s.car.rotation));
        const upright = s.car.uprightness > 0.8;
        s.car.dispose();
        s.car = this.createSim(s.world);
        this.applyCarOptions();
        // 開到一半換車：留在原地，車速不變
        if (upright && this.state === 'paused' && s.level.ready(x, z)) {
          this.put({ x, y, z, yaw: Math.atan2(f.x, f.z), grade: f.y / Math.hypot(f.x, f.z), bank: r.y / Math.hypot(r.x, r.z) });
          this.grace = 0.5;
          if (speed > 2) this.rolling = speed;
        } else this.resetCar();
      }
    }
    old?.dispose();
  }

  // ── 主迴圈 ────────────────────────────────────

  private begin(dt: number, elapsed: number): boolean {
    const sim = this.session?.car;
    this.input.keyboard.slide = sim ? Math.sign(sim.slipAngle) * sim.sliding : 0;
    this.input.update(dt);
    if (this.startMap.isOpen && this.state !== 'loading') this.startMap.update(dt);
    else if (this.menu.isOpen && this.state !== 'loading') this.menu.update(this.input.menu);
    // 同一次按鍵不能既關選單又開選單
    else if (this.state === 'driving') this.controls();
    else if (this.state === 'unit') {
      if (this.input.wasPressed('unit')) this.closeUnit();
      else this.media((a) => this.input.keyboard.wasPressed(a)); // 十字鍵此時用來選按鈕
    }

    if (this.probe && this.state !== 'loading') {
      const verdict = this.probe.update(elapsed, this.renderer.cost(elapsed), this.renderer.measured ? this.quality.targetFps : Math.min(60, this.quality.targetFps));
      if (verdict) this.probe = null;
      const i = QUALITY_ORDER.indexOf(this.settings.quality);
      if (verdict === 'slow' && i > 0) {
        this.settings.quality = QUALITY_ORDER[i - 1];
        this.applySettings();
        this.hud.toast(`已依實測效能調整畫質為「${this.quality.label}」`);
      }
    } else if (!this.photo && this.governor.update(this.renderer.cost(elapsed))) this.renderer.setRatio(this.governor.ratio);
    return this.state === 'driving';
  }

  /** 音量與切歌，等於方向盤上的快捷鍵 */
  private media(pressed: (a: 'volumeUp' | 'volumeDown' | 'trackNext' | 'trackPrev') => boolean): void {
    if (pressed('volumeUp')) this.changeVolume(1);
    if (pressed('volumeDown')) this.changeVolume(-1);
    const skip = (pressed('trackNext') ? 1 : 0) - (pressed('trackPrev') ? 1 : 0);
    if (!skip) return;
    if (!this.music.tracks.length) return this.hud.toast('還沒有選擇音樂，請打開車機');
    if (skip > 0) this.music.next();
    else this.music.previous();
    this.hud.toast(`♪ ${this.music.current?.title ?? ''}`);
  }

  private controls(): void {
    const { input } = this;
    if (this.foot) return this.walkControls(this.foot);
    if (input.wasPressed('exit')) return void this.getOut();
    if (input.wasPressed('pilot')) this.assist('auto');
    if (input.wasPressed('cruise')) this.assist('cruise');
    if (input.wasPressed('unit')) return this.openUnit();
    this.media((a) => input.wasPressed(a));
    if (input.wasPressed('pause')) return this.pause();
    if (input.wasPressed('teleport')) return this.openMap();
    if (input.wasPressed('camera')) this.chase.next();
    if (input.wasPressed('lights')) this.lights = !this.lights;
    if (input.wasPressed('window')) this.toggleWindow();
    const car = this.session?.car;
    if (car?.car.drive.awd && input.wasPressed('diff')) {
      // 有自訂模式的車只在它的模式之間切換
      const modes = car.car.drive.awd.modes ? DIFF_MODES.filter((m) => car.car.drive.awd!.modes![m]) : DIFF_MODES;
      car.diffMode = modes[(modes.indexOf(car.diffMode) + 1) % modes.length];
      this.hud.toast(`${car.car.drive.awd.modes ? '驅動模式' : '中央差速器'}：${diffLabel(car.car, car.diffMode)}`);
    }
    for (const [action, dir] of [['shiftUp', 1], ['shiftDown', -1]] as const) {
      if (!input.wasPressed(action) || !car) continue;
      if (this.copilot.mode !== 'off') {
        this.copilot.nudge(dir);
        continue;
      }
      if (!car.requestShift(dir, input.drive.clutch) && car.options.transmission === 'manual' && car.options.clutch === 'manual' && input.drive.clutch < 0.5) this.hud.toast('踩住離合器才能換檔');
    }
    const slot = input.wheel.slot;
    if (slot !== null && car && this.copilot.mode === 'off' && car.options.transmission === 'manual' && !car.selectGear(slot, input.drive.clutch)) this.hud.toast(car.options.clutch === 'manual' && input.drive.clutch < 0.5 ? '踩住離合器才能換檔' : '這個車速不能排這一檔');
    if (input.wasPressed('reset')) {
      if (this.finished) this.restart();
      else this.resetCar();
    }
  }

  private toggleWindow(): void {
    if (this.visual.car.shape.open) return this.hud.toast('敞篷車沒有車窗');
    this.windowOpen = !this.windowOpen;
    this.hud.toast(this.windowOpen ? '車窗：搖下' : '車窗：關上');
  }

  private step(dt: number): void {
    const s = this.session!;
    const { car, level } = s;
    // 開得比載入快：等路面建好再繼續
    const focus = this.foot?.walker.pos ?? car.position;
    if (!level.ready(focus.x, focus.z)) {
      this.roadWait += dt;
      if (this.roadWait > 1.5) {
        this.roadWait = -3;
        this.hud.toast('正在下載前方的道路…');
      }
      return;
    }
    this.roadWait = 0;
    if (this.rolling) {
      const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation).multiplyScalar(this.rolling);
      car.body.setLinvel({ x: f.x, y: 0, z: f.z }, true);
      this.rolling = 0;
    }
    this.prevPos.copy(car.position);
    this.prevRot.copy(car.rotation);
    car.gripScale = this.grip();
    car.altitude = (level.def.baseAltitude ?? 0) + car.position.y;
    // 國道油量系統：沒油時油門沒有作用
    const frozen = this.foot && !car.body.isEnabled();
    if (!frozen) car.step(this.foot ? { ...neutralInput(), handbrake: true } : this.outOfFuel ? { ...this.input.drive, throttle: 0 } : this.copilot.drive(this.scenery(), dt), dt);
    s.world.step(s.events);
    car.sync();
    if (!frozen) this.sense.step(car, dt);

    let impact = 0;
    let wall = -1;
    const mine = car.body.collider(0).handle;
    const props = level instanceof CityLevel ? level.props : null;
    const hits: { pair: number[]; force: number }[] = [];
    if (this.grace > 0) this.grace -= dt;
    // 剛傳送過來：碰到什麼都不算（不扣分、不撞飛路上的車與東西）
    s.events.drainContactForceEvents((e) => this.grace <= 0 && hits.push({ pair: [e.collider1(), e.collider2()], force: e.totalForceMagnitude() }));
    for (const { pair, force } of hits) {
      // 被撞到的車從這一刻起交給物理引擎；撞飛的車再撞到別台也一樣
      for (const h of pair) if (this.traffic?.handles.has(h)) this.traffic.hit(h);
      if (!pair.includes(mine)) continue;
      for (const h of pair) if (props?.handles.has(h)) props.hit(h, car);
      const hit = pair.find((h) => s.barriers.has(h) || this.traffic?.handles.has(h) || props?.handles.has(h));
      if (hit === undefined || force <= impact) continue;
      impact = force;
      wall = hit;
    }
    props?.step(car);
    this.lastImpact = impact > 0;
    this.hitCooldown -= dt;
    const touch = wall >= 0 ? this.sense.contact(car, s.world.getCollider(wall)) : null;
    if (impact > 0 && this.hitCooldown <= 0) {
      const strength = clamp(impact / 90000, 0.15, 1);
      if (!this.foot) this.input.haptics.rumble(strength, strength * 0.6, 120 + strength * 180);
      if (!this.foot) this.chase.addShake(strength);
      if (touch) this.audio.impact(touch, strength);
      this.hitCooldown = 0.25;
    }

    if (this.foot) return this.walkStep(dt, this.foot);
    const road = level.road;
    const q = level.locate(car.position.x, car.position.y, car.position.z, this.roadIndex);
    this.roadIndex = q.index;
    this.shoulder = level.shoulder(car.position.x, car.position.y, car.position.z);
    if ((this.shoulder ?? Math.abs(q.offset) - road.w.lane) + 0.8 > 0 && Math.abs(car.speed) > 3)
      this.input.haptics.rumble(0.08, clamp(Math.abs(car.speed) / 60, 0.12, 0.4), 120);
    // 輪胎打滑：輕微而持續的震動
    const slip = Math.max(...car.wheels.map((w) => w.slip));
    this.slipRumble -= dt;
    if (slip > 0.12 && this.slipRumble <= 0) {
      this.input.haptics.rumble(0.04, clamp(slip * 0.4, 0.08, 0.3), 90);
      this.slipRumble = 0.07;
    }
    this.backfire(dt);

    this.legs(road.at(q.index).s);
    if (this.traffic instanceof Traffic) this.traffic.step(dt, s.env.hour, this.roadCar(car, q), car);
    this.motorway(dt, car, q.offset);
    if (this.session !== s) return;
    this.connect(level.road.at(this.roadIndex).s);
    if (s.level !== level) return;
    const event = this.timer?.update(dt, road.at(q.index).s);
    if (event?.type === 'split')
      this.hud.toast(`${event.name}　${clock(event.time)}${event.best === null ? '' : `（最佳 ${clock(event.best)}，${event.time < event.best ? '刷新' : `慢 ${(event.time - event.best).toFixed(1)} 秒`}）`}　已存檔`);
    else if (event?.type === 'finish') {
      this.finished = true;
      this.hud.toast(`抵達${event.name}　總時間 ${clock(event.time)}${event.record ? '　新紀錄！' : event.best === null ? '' : `（最佳 ${clock(event.best)}）`}`);
    }
    if (level instanceof CityLevel) {
      level.heading = yawOf(car.rotation);
      return this.cityStep(dt, level, car);
    }
    if (level.open) {
      const { y } = car.position;
      if (this.traffic instanceof CityTraffic) this.traffic.step(dt, s.env.hour, level.net!.clock, this.playerCar(car), car);
      this.stuckTime = car.uprightness < 0.3 || y < -4 ? this.stuckTime + dt : 0;
      if (this.stuckTime > 1.5) this.resetCar();
      return;
    }
    if (!this.finished && !road.closed && !(level.def.leg?.next && (!this.timer || this.timer.plan.free)) && q.index >= road.samples.length - FINISH_MARGIN) {
      this.finished = true;
      this.hud.toast(`抵達終點：${level.def.name}`);
    }

    // 翻車或掉出道路時自動放回
    // 國道服務區的停車場不算開出路外
    const parked = !!level.def.motorway && (level.def.lots ?? []).some((l) => Math.abs(q.sample.s - l.s) < l.length / 2 && q.offset * l.side > 0 && q.offset * l.side < road.w.edge + l.depth + 1);
    // 景點的停車場可以開進去
    const lot = !level.def.city && (this.shoulder ?? 1) < 0;
    const lost = car.uprightness < 0.3 || (!parked && !lot && Math.abs(q.offset) > road.w.edge + 2) || car.position.y < q.sample.y - (lot ? 30 : 4);
    this.stuckTime = lost ? this.stuckTime + dt : 0;
    if (this.stuckTime > 1.5) this.resetCar();
  }

  // ── 下車走動 ─────────────────────────────────

  /** 玩家在哪裡：下車時是人，其他時候是車 */
  private get me(): Vector3 {
    return this.foot?.pos ?? this.pos;
  }

  private stroller(f: OnFoot): { x: number; y: number; z: number; vx: number; vz: number } {
    const { pos, velocity: v } = f.walker;
    return { x: pos.x, y: pos.y, z: pos.z, vx: v.x, vz: v.z };
  }

  /** 下車：車要停好，車門旁邊要站得下人 */
  private async getOut(): Promise<void> {
    const s = this.session;
    const driver = this.visual.driver;
    if (!s || this.foot || this.state === 'title') return;
    if (!driver) return this.hud.toast('這台車現在不能下車');
    if (s.car.velocity.length() > 1) return this.hud.toast('先把車停好再下車');
    if (s.car.uprightness < 0.7) return this.hud.toast('車子翻了，先回到路上');
    this.copilot.off();
    const job = ++this.footJob;
    const look = lookOf(this.settings.driver);
    try {
      const { carLod } = this.quality;
      const lod = HUMAN_LOD[carLod] ?? 1;
      const [body, helmet] = await Promise.all([assemble(look, lod), loadHelmet(look, lod)]);
      const door = job === this.footJob && this.session === s && !this.foot && this.state === 'driving' && s.car.velocity.length() < 1.5 && this.visual.driver ? exits(s.world, s.car, driver.seated.hip.z, body.height) : null;
      if (!door) {
        undress(body.root);
        if (job === this.footJob && this.state === 'driving' && !this.foot) this.hud.toast('車門旁邊沒有空間，換個地方停再下車');
        return;
      }
      const person = new Standing(body, FACES[look.base].id === 'own' && !body.foreign ? { ...look, base: 0 } : look, carLod < 2, helmet);
      if (this.quality.cheapMaterials) cheapen(person.root);
      this.scene.add(person.root);
      s.level.welcome(person.root);
      this.carIndex = this.roadIndex;
      this.foot = new OnFoot(s.world, person, this.visual, s.car, door, {
        step: (at, run) => this.audio.footstep(at, 0.35 + run * 0.4, (this.shoulder ?? -1) > 2),
        door: (at, closing) => this.audio.door(at, closing),
      });
      this.renderer.dropReflections();
    } catch (err) {
      console.error(err);
      this.hud.toast('角色載入失敗，請再試一次');
    }
  }

  /** 坐回車上（直接），或動作做完之後收掉走動的人 */
  private sit(): void {
    this.footJob++;
    const f = this.foot;
    if (!f) return;
    this.foot = null;
    const s = this.session;
    f.dispose();
    if (s) {
      s.car.body.setEnabled(true);
      if (s.level instanceof CityLevel) s.level.afoot = false;
      this.traffic instanceof Traffic && this.traffic.walker(null);
      this.roadIndex = s.level.road.nearest(s.car.position.x, s.car.position.z, this.carIndex).index;
      this.chase.snap(s.car.position, s.car.rotation);
      this.sense.reset(s.car);
      this.stuckTime = 0;
    }
  }

  /** 不用走回去：直接回到車上 */
  private backInCar(): void {
    const s = this.session;
    if (!s || !this.foot) return;
    s.level.prepare(s.car.position.x, s.car.position.z);
    this.sit();
  }

  private walkControls(f: OnFoot): void {
    const { input } = this;
    this.media((a) => input.wasPressed(a));
    if (input.wasPressed('pause')) return this.pause();
    if (input.wasPressed('teleport')) return this.openMap();
    if (input.wasPressed('camera')) f.cycleZoom();
    if (input.wasPressed('unit')) this.hud.toast('車機在車上');
    if (input.wasPressed('reset')) return this.backInCar();
    if (!input.wasPressed('exit') || f.state !== 'walk') return;
    // 手機上同一顆鈕離車遠時寫著「回車上」
    if (!f.near && input.device === 'touch') this.backInCar();
    else if (!f.near) this.hud.toast(`走到車子旁邊才能上車（${Math.round(f.carAway)} 公尺）`);
    else if (!f.enter()) this.hud.toast('車門被擋住了');
  }

  private walkStep(dt: number, f: OnFoot): void {
    const s = this.session!;
    const { level, car } = s;
    const { corridor, terrain } = level;
    f.step(dt, this.input.walk, corridor ? (x, z) => corridor.height(x, z) : terrain ? (x, z) => terrain.sample(x, z).height : () => null);
    const p = f.walker.pos;
    // 走遠了：車子底下的路面可能會收起來，先停在原地不計算
    const far = Math.hypot(p.x - car.position.x, p.z - car.position.z);
    if (car.body.isEnabled() ? far > AWAY : far < AWAY - 15 && level.ready(car.position.x, car.position.z)) car.body.setEnabled(!car.body.isEnabled());
    const q = level.locate(p.x, p.y, p.z, this.roadIndex);
    this.roadIndex = q.index;
    this.shoulder = level.shoulder(p.x, p.y, p.z);
    if (level.road !== this.navRoad) {
      this.navRoad = level.road;
      this.map.setRoad(level.road);
    }
    if (level instanceof CityLevel) level.afoot = true;
    const me = this.stroller(f);
    if (this.traffic instanceof CityTraffic)
      this.traffic.step(dt, s.env.hour, level.net!.clock, far > AWAY ? { ...me, v: f.walker.speed, yaw: f.walker.yaw, length: 0.6, width: 0.6 } : this.playerCar(car), car);
    else if (this.traffic instanceof Traffic) {
      const at = q.sample;
      const vs = me.vx * at.fx + me.vz * at.fz;
      const vo = me.vx * at.rx + me.vz * at.rz;
      this.traffic.walker({ s: at.s, off: q.offset, vs, vo });
      const c = level.road.nearest(car.position.x, car.position.z, this.carIndex);
      this.traffic.step(dt, s.env.hour, far > AWAY ? { s: at.s, offset: q.offset, v: f.walker.speed, along: vs, drift: vo, length: 0.7, width: 0.9, skew: 0 } : this.roadCar(car, c), car);
    }
  }

  /** 每幀：人的動作；坐進車裡就收掉 */
  private walkFrame(dt: number, alpha: number): void {
    const f = this.foot!;
    if (dt > 0) f.render(dt, alpha);
    if (f.done) this.sit();
  }

  /** 玩家的車登記進市區車流 */
  private playerCar(car: VehicleSim): PlayerCar {
    const { x, y, z } = car.position;
    const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation);
    const { halfWidth, front, rear } = car.car.shape;
    const [length, width] = [front - rear, halfWidth * 2];
    return { x, y: y - groundOf(car.car), z, v: Math.abs(car.speed), yaw: Math.atan2(f.x, f.z), vx: car.velocity.x, vz: car.velocity.z, yawRate: car.yawRate, length, width, grip: car.gripScale };
  }

  /** 玩家的車登記進國道、山路的車流：換算成沿路與橫向 */
  private roadCar(car: VehicleSim, q: RoadQuery): RoadPlayer {
    const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation);
    const { sample: p } = q;
    const { x, z } = car.velocity;
    const { halfWidth, front, rear } = car.car.shape;
    const [length, width] = [front - rear, halfWidth * 2];
    return {
      s: p.s, offset: q.offset, v: Math.abs(car.speed), along: x * p.fx + z * p.fz, drift: x * p.rx + z * p.rz,
      length, width, skew: Math.atan2(f.x * p.rx + f.z * p.rz, f.x * p.fx + f.z * p.fz), grip: car.gripScale,
    };
  }

  /** 輔助駕駛看到的現場 */
  private scenery(): Situation {
    const { car, level, env, world } = this.session!;
    const { x, z } = car.position;
    const q = level.road.nearest(x, z, this.roadIndex);
    const { road, def } = level;
    const t = this.target;
    const lanes = road.w.lanes;
    // 快下交流道、快到服務區：先靠外側
    const rest = t && def.motorway ? t.s - def.motorway.leg.from - q.sample.s : Infinity;
    // 服務區、交流道要自己開進去
    if (t && !t.then && rest < 400 && this.copilot.mode === 'auto') this.copilot.off(`快到${t.name}了，換你開`);
    return {
      car, world, level, traffic: this.traffic, box: this.playerCar(car), road: this.roadCar(car, q), input: this.input.drive, hour: env.hour,
      limit: def.motorway ? this.limitAt(q.sample.s) : 50, wish: lanes && rest < 2500 ? lanes.length - 1 : null, style: this.settings.pilot, aeb: this.settings.aeb,
    };
  }

  private assist(mode: 'auto' | 'cruise'): void {
    if (this.session && !this.foot && this.state !== 'title') this.copilot.toggle(mode, this.scenery());
  }

  /** 車流的喇叭聲、行人與車互相看得到 */
  private hookTraffic(): void {
    const t = this.traffic;
    if (!t) return;
    t.onHorn = (p, scooter) => {
      if (Math.hypot(p.x - this.pos.x, p.z - this.pos.z) < 120) this.audio.horn(new Vector3(p.x, p.y + 0.7, p.z), scooter);
    };
    const level = this.session?.level;
    if (t instanceof CityTraffic && level instanceof CityLevel) {
      t.walkers = () => (this.foot ? [...level.walkers, this.stroller(this.foot)] : level.walkers);
      level.cars = () => t.vehicles;
    }
  }

  /** 城市：導航目的地、開上國道、翻車或掉到地下時放回 */
  private cityStep(dt: number, level: CityLevel, car: VehicleSim): void {
    if (level.road !== this.navRoad) {
      this.navRoad = level.road;
      this.map.setRoad(level.road);
      this.finished = false;
      if (level.road !== this.firstRoad && level.guiding && !this.departed) this.hud.toast('重新規劃路線');
      this.departed = false;
    }
    const { x, y, z } = car.position;
    if (this.traffic instanceof CityTraffic) this.traffic.step(dt, this.session!.env.hour, level.clock, this.playerCar(car), car);
    const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation);
    if (!this.finished && level.guiding && level.goal && Array.isArray(level.goal.to) && this.roadIndex >= level.road.samples.length - 12) {
      this.finished = true;
      level.guiding = false;
      this.journey = null;
      this.hud.toast(`抵達${level.goal.name}`);
    }
    this.gateway(level, car, Math.atan2(f.x, f.z));
    if (this.session!.level !== level) return;
    const lost = car.uprightness < 0.3 || (y < level.world.city.ground(x, z).y - 5 && level.shoulder(x, y, z) > 1);
    this.stuckTime = lost ? this.stuckTime + dt : 0;
    if (this.stuckTime > 1.5) this.resetCar();
  }

  /** 城市接國道：快到交流道時先在背景準備國道，開上主線就直接接過去 */
  private gateway(level: CityLevel, car: VehicleSim, yaw: number): void {
    const { x, y, z } = car.position;
    this.ahead?.step();
    this.gateScan -= STEP;
    const gate = level.gateAt(x, y, z, yaw);
    if (this.gateScan <= 0) {
      this.gateScan = 0.7;
      const near = gate ?? level.gateNear(x, y, z, this.roadIndex);
      if (near) void this.prepareLeg(near.route, near.s).catch(console.error);
    }
    if (!gate || this.leaving || Math.abs(car.speed) < 8) return;
    if (this.ahead?.ready && this.enterHighway(this.ahead, level, gate)) return;
    // 還沒準備好：城市地圖上也有國道，先繼續開；快到地圖邊緣還沒好才用載入畫面
    const { bounds } = level.world.city.info;
    const edge = Math.min(x - bounds[0], bounds[2] - x, z - bounds[1], bounds[3] - z);
    if (edge > 160 && !this.ahead?.failed) return;
    this.leaving = true;
    this.hud.toast(`${gate.name}　上國道`);
    const from = this.session;
    const speed = Math.min(28, Math.abs(car.speed));
    void this.startHighway(gate.route, this.modeNow(HIGHWAY_MODES), null, { s: gate.s + 60, keep: false }).then(() => { if (this.session !== from) this.rolling = speed; }).finally(() => setTimeout(() => (this.leaving = false), this.session === from ? 20000 : 0)); // 沒換成就過一會兒再試
  }

  private host() {
    return {
      quality: this.quality, gl: this.renderer.gl, traffic: this.hwOptions.traffic,
      prime: (l: Level) => this.prime(l), upload: (list: Object3D[], l: Level) => this.upload(list, l),
    };
  }

  private dropAhead(): void {
    this.ahead?.dispose();
    this.ahead = null;
  }

  /** 在背景準備國道 route 里程 s 所在的那一段 */
  private async prepareLeg(route: string, s: number): Promise<void> {
    const from = this.session;
    const { leg } = await legAt(route, s);
    if (this.session !== from || !(from?.level instanceof CityLevel)) return;
    const landing = (level: Level) => {
      const { road, def } = level;
      const i = road.nearestS(s - def.motorway!.leg.from);
      const [x, y, z] = road.point(i, road.w.spawn);
      return { x, y, z, yaw: Math.atan2(road.at(i).fx, road.at(i).fz) };
    };
    const ready = this.ahead?.level?.def.motorway?.leg;
    // 每一段前後重疊：已經準備好的那一段還夠用就不換，只把建好的範圍往前移
    if (ready?.route === route && s > ready.from + 50 && s < ready.from + this.ahead!.level!.road.length - 1500) return this.ahead!.aim(landing(this.ahead!.level!));
    const key = legId(route, leg);
    if (this.ahead?.key === key) return;
    this.dropAhead();
    const entry: LevelEntry = { id: key, name: `國道：${ROUTES[route] ?? route}`, description: '', modes: HIGHWAY_MODES, route, load: () => loadLeg(route, leg) };
    this.ahead = new Ahead(key, entry, this.modeNow(HIGHWAY_MODES), this.host(), landing);
  }

  /** 快要下國道：在背景準備那座城市 */
  private prepareCity(id: CityId, route: string, s: number): void {
    const key = `${id}:${route}`;
    if (this.ahead?.key === key) return;
    this.dropAhead();
    const entry = LEVELS.find((l) => l.id === id)!;
    this.ahead = new Ahead(key, entry, this.modeNow(entry.modes), this.host(), (level) => entrance((level as CityLevel).world.city, route, s));
  }

  /** 從城市開上國道：里程照實際位置，橫向位置、車速、車頭方向都不變 */
  private enterHighway(a: Ahead, from: CityLevel, gate: { route: string; s: number; name: string; dir: number; y: number }): boolean {
    const { road, def } = a.level!;
    const m = def.motorway!;
    const s = gate.s - m.leg.from;
    if (s < 30 || s > road.length - 400) return false;
    const { car } = this.session!;
    const o = from.world.city.info.origin;
    const [x, z] = [o.x + car.position.x - 250000 - m.leg.origin[0], 2650000 - o.y + car.position.z - m.leg.origin[1]];
    const i = road.nearestS(s);
    const near = road.nearest(x, z, i);
    const p = Math.hypot(near.sample.x - x, near.sample.z - z) < 40 ? near.sample : road.at(i);
    const lanes = road.w.lanes ?? [road.w.spawn];
    const side = clamp((x - p.x) * p.rx + (z - p.z) * p.rz, lanes[0] - 0.4, lanes[lanes.length - 1] + 0.4);
    // 沿路的位置用投影，不要對齊取樣點，車子才不會往前後跳
    const along = clamp((x - p.x) * p.fx + (z - p.z) * p.fz, -1.5, 1.5);
    const turn = Math.atan2(p.fx, p.fz) - gate.dir;
    this.enter(a, { x: p.x + p.rx * side + p.fx * along, y: p.y + p.bank * side + car.position.y - gate.y, z: p.z + p.rz * side + p.fz * along }, turn);
    this.trip = new MotorwayTrip();
    if (this.journey && this.lastTrip) this.trip.restore(this.lastTrip);
    this.roadIndex = road.nearest(car.position.x, car.position.z, i).index;
    this.hud.toast(`${gate.name}　上${ROUTES[gate.route] ?? '國道'}`);
    if (this.journey) this.follow();
    return true;
  }

  /** 從國道開進城市地圖（還在國道主線上，之後由導航帶下匝道） */
  private enterCity(a: Ahead, route: string, s: number): boolean {
    const old = this.session!.level;
    const m = old.def.motorway!;
    const level = a.level as CityLevel;
    const { city } = level.world;
    const at = entrance(city, route, s);
    if (!at) return false;
    const { car } = this.session!;
    const o = city.info.origin;
    const [x, z] = [250000 + m.leg.origin[0] + car.position.x - o.x, o.y - 2650000 + m.leg.origin[1] + car.position.z];
    const q = city.nearest(x, z, null, 40, (e) => e.gate?.route === route) ?? city.nearest(at.x, at.z, null, 40, (e) => e.gate?.route === route);
    if (!q || !level.ready(q.x, q.z)) return false;
    const p = old.road.at(this.roadIndex);
    const side = clamp((x - q.x) * -q.dz + (z - q.z) * q.dx, -q.half + 1.5, q.half - 1.5);
    const height = car.position.y - (p.y + p.bank * ((car.position.x - p.x) * p.rx + (car.position.z - p.z) * p.rz));
    this.enter(a, { x: q.x - q.dz * side, y: q.y + clamp(height, 0, 0.6), z: q.z + q.dx * side }, Math.atan2(q.dx, q.dz) - Math.atan2(p.fx, p.fz));
    if (this.trip) this.lastTrip = this.trip.stats;
    this.trip = null;
    this.roadIndex = 0;
    return true;
  }

  /** 換到準備好的地圖：車子（引擎、輪胎、車速）、天空、鏡頭都延續，只有路和景物換掉 */
  private enter(a: Ahead, to: { x: number; y: number; z: number }, turn: number): void {
    const s = this.session!;
    const { car } = s;
    const [old, world, traffic] = [s.level, s.world, this.traffic];
    this.ahead = null;
    const [dx, dy, dz] = [to.x - car.position.x, to.y - car.position.y, to.z - car.position.z];
    this.scan.reset();
    this.scene.remove(old.root);
    if (traffic) this.scene.remove(traffic.root);
    if (this.nextLeg?.level) this.scene.remove(this.nextLeg.level.root);
    this.nextLeg?.level?.clear();
    this.nextLeg = null;
    const level = a.level!;
    Object.assign(s, { entry: a.entry, mode: a.mode, level, world: a.world!, barriers: a.barriers });
    level.root.visible = true; // 預先上傳時隱藏
    this.scene.add(level.root);
    this.traffic = a.traffic;
    if (this.traffic) this.scene.add(this.traffic.root);
    this.hookTraffic();
    level.prepare(to.x, to.z);
    car.move(s.world, to, turn);
    s.world.step(); // 建立射線查詢結構
    car.sync();
    const spin = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn);
    this.prevPos.copy(car.position);
    this.pos.add(new Vector3(dx, dy, dz));
    this.prevRot.premultiply(spin);
    this.chase.shift(dx, dy, dz);
    this.smoke?.shift(dx, dy, dz);
    this.sparks?.shift(dx, dy, dz);
    s.env.rebase(a.mode.env);
    this.map.setRoad(level.road);
    this.navRoad = this.firstRoad = level.road;
    this.audio.setStreams(level.streams);
    this.timer = null;
    this.target = null;
    this.service = null;
    this.finished = false;
    this.stuckTime = this.roadWait = 0;
    this.sense.reset(car);
    // 舊地圖過幾幀再釋放，換圖那一幀才不會卡
    setTimeout(() => {
      traffic?.dispose();
      old.clear();
      world.free();
    }, 600);
  }

  private departed = false;

  // ── 導航 ─────────────────────────────────────

  /** 目前位置用哪個天氣觀測點 */
  private station(level: Level): Station {
    const { def } = level;
    const { x, y, z } = this.pos;
    const o = def.city?.city.info.origin;
    const place = o ? stationAt(o.x + x, o.y - z)
      : def.motorway ? stationAt(250000 + def.motorway.leg.origin[0] + x, 2650000 - def.motorway.leg.origin[1] - z)
        : def.neon ? stationAt(247000, 2744000) : def.leg ? roadStation(def.origin![0] + x, def.origin![1] - z, (def.baseAltitude ?? 0) + y) : mountainStation((def.baseAltitude ?? 3000) + y);
    this.weather.move(place);
    return place;
  }

  /** 最接近現在時刻的模式 */
  private modeNow(modes: LevelMode[]): LevelMode {
    const hour = this.session!.env.hour;
    const gap = (m: LevelMode) => Math.min(Math.abs(m.env.hour - hour), 24 - Math.abs(m.env.hour - hour));
    return [...modes].sort((a, b) => gap(a) - gap(b))[0];
  }

  /** 目前在全島的哪裡；測試環道不在地圖上 */
  private spot(): Spot | null {
    const level = this.session?.level;
    if (!level) return null;
    // 自己下載的區域沒有接上任何國道，只能在那一塊裡面導航
    if (level instanceof CityLevel) return isRegion(level.world.city.info.id) ? null : { city: level.world.city.info.id as CityId };
    const s = level.road.at(this.roadIndex).s;
    const leg = level.def.motorway?.leg;
    if (leg) return { route: leg.route, s: leg.from + s };
    return level.def.id === 'wuling-full' ? { mountain: s } : level.def.id === 'wuling' ? { mountain: YUANFENG + s } : null;
  }

  private here(): Here | null {
    const level = this.session!.level;
    if (!(level instanceof CityLevel) || isRegion(level.world.city.info.id)) return null;
    const { home, city, label } = level.world;
    return { city: city.info.id as CityId, at: [this.pos.x, this.pos.z], home: [home.x, home.z], label };
  }

  /** 還沒輸入文字時列出的目的地 */
  private destinations(): Place[] {
    const level = this.session?.level;
    const spot = this.spot();
    if (!level) return [];
    const none: [number, number] = [0, 0];
    const cities: Place[] = CITY_IDS.filter((id) => !spot || !('city' in spot) || spot.city !== id)
      .map((id) => (id === 'hsinchu' ? { name: '家', note: '新竹', at: none, to: { city: id, home: true } } : { name: `${citySetup(id).name}市區`, at: none, to: { city: id, home: true } }));
    if (!spot || !('mountain' in spot)) cities.push({ name: '武嶺', note: '台14甲', at: none, to: { mountain: MOUNTAIN.at(-1)!.s } });
    if (level instanceof CityLevel && !spot) {
      const { home, city } = level.world;
      return [{ name: level.world.label, at: [home.x, home.z] }, ...city.info.places.map((p): Place => ({ name: p.name, at: [p.at[0], p.at[1]] }))];
    }
    if (level instanceof CityLevel) {
      const { home, city } = level.world;
      this.finder.warm(city.info.id as CityId);
      const plain = ({ name, at }: { name: string; at: readonly [number, number] | [number, number] }): Place => ({ name, at: [at[0], at[1]] });
      return [plain({ name: level.world.label, at: [home.x, home.z] }), NEAREST, ...this.recent(), ...cities, ...citySetup(city.info.id).landmarks.map(plain), ...city.info.places.map(plain)];
    }
    // 只有一條路的關卡：前方的交流道、服務區與景點
    const at = level.road.at(this.roadIndex).s;
    const { def } = level;
    const m = def.motorway;
    const map = m?.map.find((r) => r.route === m.leg.route);
    const here = at + (m?.leg.from ?? 0);
    const list = map ? [...map.exits, ...map.services] : [...(def.checkpoints ?? []), ...(def.lots ?? []), ...(def.sites ?? []), ...(def.trailheads ?? [])];
    const seen = new Set<string>();
    const ahead = list.filter((p) => p.name && p.s > here + 300 && !seen.has(p.name) && seen.add(p.name)).sort((a, b) => a.s - b.s)
      .map((p): Place => ({ name: p.name, at: [p.s, NaN], note: metres(p.s - here) }));
    return spot ? [...this.recent(), ...ahead.slice(0, 4), ...cities, ...ahead.slice(4)] : ahead;
  }

  private async findPlaces(text: string): Promise<Place[]> {
    const ahead = this.session!.level instanceof CityLevel && this.spot() ? [] : this.destinations().filter((p) => p.name.includes(text) && !p.to);
    if (!this.spot()) return ahead;
    const found = await this.finder.search(text, this.here());
    return [...ahead.slice(0, 4), ...found].slice(0, 14);
  }

  /** 開始導航；回傳是否找得到路線 */
  private navigateTo(p: Place): boolean {
    const s = this.session;
    if (!s) return false;
    const { level, car } = s;
    this.unit.show('nav');
    const spot = this.spot();
    const before = this.journey;
    if (!spot && level instanceof CityLevel) {
      if (!level.navigate({ name: p.name, to: p.at }, car.position)) return false;
      this.depart(level);
      return true;
    }
    if (!spot) {
      this.target = { name: p.name, s: p.at[0], route: level.def.id };
      return true;
    }
    if (p === NEAREST || (!p.to && Number.isNaN(p.at[0]))) {
      if (!(level instanceof CityLevel) || !level.navigate(null, car.position)) return false;
      this.journey = null;
      this.depart(level);
      return true;
    }
    let to: Final;
    if (p.to) to = p.to;
    else if ('city' in spot) {
      const { home } = (level as CityLevel).world;
      to = Math.hypot(p.at[0] - home.x, p.at[1] - home.z) < HOME_RANGE ? { city: spot.city, home: true } : { city: spot.city, at: p.at };
    } else to = 'route' in spot ? { route: spot.route, s: p.at[0] } : { mountain: p.at[0] + (level.def.id === 'wuling' ? YUANFENG : 0) };
    this.journey = { name: 'home' in to && !p.to ? (level as CityLevel).world.label : p.name, to, plan: null };
    if (!this.follow()) {
      this.journey = before;
      if (before) this.follow();
      return false;
    }
    if ('at' in to && p.name !== '家') this.remember({ name: p.name, at: [0, 0], note: p.note, to });
    return true;
  }

  private depart(level: CityLevel): void {
    const { x, z } = this.session!.car.position;
    level.guiding = true;
    this.departed = true;
    this.finished = false;
    this.roadIndex = level.road.nearest(x, z).index;
  }

  /** 依最後的目的地，決定這張地圖上要開到哪裡。換地圖、換國道後都會再算一次；skip：國道這個里程之前已經沒有路可以下去 */
  private follow(skip = 0): boolean {
    const j = this.journey;
    const from = this.spot();
    const job = ++this.scouting;
    this.target = null;
    if (!j || !from) return false;
    const plan = planJourney('route' in from ? { ...from, s: Math.max(from.s, skip) } : from, j.to);
    if (!plan) return false;
    j.plan = plan;
    const { hop, metres: total } = plan;
    const { level, car } = this.session!;
    if (level instanceof CityLevel) {
      const { home } = level.world;
      let to: RouteGoal;
      if (hop.kind === 'on') to = { route: hop.route, s: hop.before };
      else if ('home' in j.to) to = j.name === '家' && level.world.label !== '家' && this.finder.garage ? this.finder.garage : [home.x, home.z];
      else to = (j.to as { at: [number, number] }).at;
      if (!level.navigate({ name: j.name, to }, car.position)) return false;
      this.depart(level);
      return true;
    }
    if ('route' in from) {
      const { route, s } = from;
      const set = (at: number, via?: string, then?: Hop) => (this.target = { name: j.name, route, s: at, via, rest: Math.max(0, total - (at - s)), then });
      if (hop.kind === 'local') set((j.to as { s: number }).s);
      else if (hop.kind === 'ring') set(routeLength(route), `到底接${ROUTES[LOOP[route]]}`);
      else if (hop.kind === 'mountain') set(hop.s, `${hop.name}　往霧社`, hop);
      else if (hop.kind === 'off') {
        const { city } = hop;
        // 確定從哪個交流道下去之前，先指向最後一個
        this.target = { name: j.name, route, s: lastExit(city, route), via: `往${citySetup(city).name}`, rest: TOWN };
        const next = 'city' in j.to && j.to.city === city ? j.to : planJourney({ city }, j.to)?.hop;
        const goal: RouteGoal | 'home' = next && 'kind' in next ? { route: (next as { route: string }).route, s: (next as { before: number }).before } : next && 'at' in next ? next.at : 'home';
        const more = next && 'kind' in next ? (planJourney({ city }, j.to)?.metres ?? TOWN) - TOWN : 0;
        void this.finder.home().then((g) => scout(city, g, route, Math.max(s, skip) + 900, goal)).then((x) => {
          if (job !== this.scouting) return;
          const now = this.spot();
          if (!x) this.follow(lastExit(city, route));
          else if (now && 'route' in now && now.s > x.s) this.follow();
          else this.target = { name: j.name, route, s: x.s, via: x.name, rest: x.length + more, then: hop };
        }).catch((err) => {
          console.error(err);
          if (job !== this.scouting) return;
          this.hud.toast('路線資料下載失敗，稍後再試');
          setTimeout(() => job === this.scouting && this.follow(skip), 8000);
        });
      }
      return true;
    }
    // 山路：m 是台14甲全程的里程，短版武嶺從鳶峰開始
    const base = level.def.id === 'wuling' ? YUANFENG : 0;
    const m = 'mountain' in from ? from.mountain : 0;
    const goal = hop.kind === 'local' ? (j.to as { mountain: number }).mountain : 0;
    const out = goal < base || hop.kind === 'leave'; // 要離開這一關的地圖
    const s = out ? 0 : goal - base;
    const via = hop.kind === 'leave' ? `到霧社接${ROUTES[hop.route]}` : `往${j.name}`;
    this.target = { name: j.name, route: level.def.id, s: s + (out ? 60 : 0), via: goal < m ? via : undefined, back: goal < m, rest: Math.max(0, total - (m - base)), then: !out ? undefined : base ? 'down' : hop };
    if (!out) this.target.rest = 0;
    return true;
  }

  /** 開到接點：換到下一張地圖 */
  private connect(at: number): void {
    const t = this.target;
    const s = this.session!;
    const leg = s.level.def.motorway?.leg;
    if (!t?.then || this.leaving || t.route !== (leg?.route ?? s.level.def.id)) return;
    const here = at + (leg?.from ?? 0);
    if (leg && typeof t.then === 'object' && t.then.kind === 'off') {
      // 下國道：先在背景準備城市。還沒好就多開一小段再換（離匝道還有 1.4 km）
      const { city } = t.then;
      if (here > t.s - 4500) this.prepareCity(city, t.route, t.s);
      this.ahead?.step();
      if (here < t.s) return;
      if (this.ahead?.ready && this.enterCity(this.ahead, t.route, here)) return this.arrived(city, t.via ?? '');
      if (here < t.s + 700 && !this.ahead?.failed) return;
    }
    if (t.back ? here > t.s : here < t.s) return;
    this.leaving = true;
    void this.take(t.then, t.route, t.s, t.via ?? '').catch(console.error).finally(() => setTimeout(() => (this.leaving = false), this.session === s ? 20000 : 0));
  }

  private async take(hop: Hop | 'down', route: string, s: number, via: string): Promise<void> {
    const speed = Math.min(28, Math.abs(this.session!.car.speed));
    if (this.trip) this.lastTrip = this.trip.stats;
    const open = (id: string, run?: RunPlan) => {
      const entry = LEVELS.find((l) => l.id === id)!;
      return this.play(entry, this.modeNow(entry.modes), run);
    };
    if (hop === 'down' || hop.kind === 'mountain') {
      if (!(await open('wuling-full', { from: 0, to: MOUNTAIN.length - 1, free: true }))) return;
      if (hop === 'down') this.jumpTo(YUANFENG);
      this.follow();
      if (hop !== 'down') this.hud.toast('國6 與台14 還沒有地圖，直接接到霧社');
    } else if (hop.kind === 'leave') await this.startHighway(hop.route, this.modeNow(HIGHWAY_MODES), null, { s: hop.s, keep: false });
    else if (hop.kind === 'off') {
      if (!(await open(hop.city))) return;
      const level = this.session!.level as CityLevel;
      const p = entrance(level.world.city, route, s);
      if (!p) return;
      level.prepare(p.x, p.z);
      this.teleport(p.x, p.y, p.z, p.yaw);
      this.resetCar();
      this.rolling = speed;
      this.arrived(hop.city, via);
    }
  }

  private arrived(city: CityId, via: string): void {
    if (!this.follow()) this.stopGuiding();
    this.hud.toast(`${via}　下國道，進入${citySetup(city).name}`);
  }

  private stopGuiding(): void {
    this.target = this.journey = null;
    this.scouting++;
    if (this.session?.level instanceof CityLevel) this.session.level.guiding = false;
  }

  /** 最近的目的地（不含家），全島共用；舊版各城市分開存的還讀得到 */
  private recent(): Place[] {
    const spot = this.spot();
    const read = (key: string): Place[] => {
      try {
        const v = JSON.parse(localStorage.getItem(key) ?? '[]') as Place[];
        return Array.isArray(v) ? v.filter((p) => typeof p?.name === 'string' && Array.isArray(p.at) && p.at.every(Number.isFinite)) : [];
      } catch {
        return [];
      }
    };
    const all = read(`${RECENT}-all`).filter((p) => p.to && 'at' in p.to && CITY_IDS.includes(p.to.city) && p.to.at.every(Number.isFinite));
    if (!spot || !('city' in spot)) return all.slice(0, 5);
    const old = read(spot.city === 'hsinchu' ? RECENT : `${RECENT}-${spot.city}`).filter((p) => !p.to && !all.some((o) => o.name === p.name));
    return [...all, ...old].slice(0, 5);
  }

  private remember(p: Place): void {
    try {
      const list = this.recent().filter((r) => r.name !== p.name && r.to);
      const note = p.note && !p.note.startsWith('沒有') ? p.note.split('　')[0] : p.to && 'city' in p.to ? citySetup(p.to.city).name : undefined;
      localStorage.setItem(`${RECENT}-all`, JSON.stringify([{ ...p, note }, ...list].slice(0, 5)));
    } catch {
      /* 存不了就算了 */
    }
  }

  /** 目前的指引；at 是道路里程 */
  private guide(at: number): Guidance | null {
    const level = this.session!.level;
    if (level instanceof CityLevel) {
      if (!level.guiding) return null;
      const g = guidance(level.world.turns, at, level.road.length, level.goal?.name ?? NEAREST.name, 30);
      // 目的地在國道上：加上上國道之後的距離與時間
      const plan = this.journey?.plan;
      const more = plan?.hop.kind === 'on' ? Math.max(0, plan.metres - TOWN) : 0;
      return { ...g, remain: g.remain + more, minutes: g.minutes + Math.round(more / 1000 / 95 * 60) };
    }
    const t = this.target;
    if (!t) return null;
    const here = at + (level.def.motorway?.leg.from ?? 0);
    const kmh = level.def.motorway ? 95 : 42;
    if (t.then || (t.via && !t.back)) return towards({ ...t, via: t.via!, rest: t.rest ?? 0 }, here, kmh);
    if (t.back ? here < t.s : here > t.s) {
      this.target = this.journey = null;
      if (this.state === 'driving') this.hud.toast(`到了：${t.name}`);
      return null;
    }
    return t.back ? towards({ ...t, via: t.via!, rest: 0 }, here, kmh) : straightTo(t, here, kmh);
  }

  private goalPoint(level: Level): [number, number] | null {
    if (level instanceof CityLevel) {
      const p = level.road.samples.at(-1)!;
      return [p.x, p.z];
    }
    const s = this.target ? this.target.s - (level.def.motorway?.leg.from ?? 0) : -1;
    if (s < 0 || s > level.road.length) return null;
    const p = level.road.at(level.road.nearestS(s));
    return [p.x, p.z];
  }

  /** 路面抓地倍率：濕、積雪，以及背陽處的冰 */
  private grip(): number {
    const { level, env } = this.session!;
    const e = env.preset;
    const snow = e.snow * snowAt(e, this.pos.y);
    // 靠山壁的那一側冰比較厚，走哪一邊抓地力不同
    const ice = snow && snow * level.iceAt(this.roadIndex, level.def.city ? 0 : level.road.nearest(this.pos.x, this.pos.z, this.roadIndex).offset);
    return lerp((1 - 0.24 * Math.max(e.wet, e.rain)) * (1 - 0.25 * snow), 0.5, ice);
  }

  /** 高轉收油時的回火：聲音與排氣火焰同步 */
  private backfire(dt: number): void {
    const car = this.session!.car;
    if (this.lastLoad > 0.6 && car.load < 0.05 && car.rpm > car.car.engine.redline * 0.62 && Math.random() < car.car.sound.crackle) {
      this.pops = 1 + Math.floor(Math.random() * 3);
      this.popDelay = 0.06;
    }
    this.lastLoad = car.load;
    if (this.pops <= 0) return;
    this.popDelay -= dt;
    if (this.popDelay > 0) return;
    this.pops--;
    this.popDelay = 0.07 + Math.random() * 0.14;
    this.audio.pop(0.5 + Math.random() * 0.5);
    this.visual.backfire();
  }

  private render(dt: number, alpha: number): void {
    const s = this.session;
    if (!s || this.state === 'loading') return;
    const { car, level, env } = s;
    const running = this.state === 'driving';
    const still = this.state === 'paused' || this.state === 'unit' || this.state === 'map';
    const time = still ? 0 : dt;
    // 暫停或開著車機時，鏡頭仍留在車內
    const inside = (running || still) && !this.photo && !this.garage && !this.foot && this.chase.cockpit;
    if (running) {
      this.pos.lerpVectors(this.prevPos, car.position, alpha);
      this.rot.slerpQuaternions(this.prevRot, car.rotation, alpha);
    } else if (this.state === 'title') {
      this.pos.copy(car.position);
      this.rot.copy(car.rotation);
    }
    const root = this.visual.root;
    root.position.copy(this.pos);
    root.quaternion.copy(this.rot);
    this.turntable.root.visible = this.garage;
    if (this.garage) {
      // 車子固定不動，按住右鍵（觸控滑動、右類比）才轉
      if (!this.studio) {
        const { x: turn, y: up, zoom } = this.input.spin;
        this.orbit += turn;
        this.tilt.pitch = clamp(this.tilt.pitch + up, -0.1, 0.75);
        this.tilt.zoom = clamp(this.tilt.zoom * (1 + zoom * 0.1), 0.45, 1.25);
      }
      const st = this.stage;
      const spot = this.state === 'paused' ? START_INDEX : this.roadIndex; // 車子在家裡的車庫：展示台放在門外的路上
      const at = st ? { fx: Math.sin(st.yaw), fz: Math.cos(st.yaw) } : level.road.at(spot);
      const [x, y, z] = st ? st.at.toArray() : level.road.point(spot, level.road.w.spawn);
      this.turntable.root.position.set(x, y + 0.06, z);
      root.position.set(x, y + 0.06 + Turntable.HEIGHT - groundOf(this.visual.car), z);
      root.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(at.fx, at.fz) + 1.2 + this.orbit);
      this.pos.copy(root.position);
      if (this.studio) {
        this.studio.root.position.set(x, y + 0.06 + Turntable.HEIGHT, z);
        this.studio.root.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(at.fx, at.fz));
      }
      root.visible = !this.studio;
    }
    this.visual.wetness = Math.max(env.preset.rain, env.preset.wet * 0.5);
    if (!this.foot) this.visual.doorsOpen = this.garage;
    this.visual.oil = this.status.oil;
    this.visual.wheelTurn = this.input.drive.direct ? (this.settings.input.wheel.lock * Math.PI) / 360 : null;
    this.visual.update(this.garage ? dt : time, car, this.lights);
    if (this.foot) this.walkFrame(running ? dt : 0, alpha);
    if (this.foot && this.garage) this.foot.person.root.visible = false; // 下車走動時換車：自己先退開
    const here = this.me;
    const driver = this.visual.driver?.driver;
    if (driver) {
      // 鏡頭跟著頭；個子矮的墊高到看得見路
      const { car: spec } = this.visual;
      const [eyes, rest] = [driver.eyeNow, driver.eye.y + bodyBase(spec)];
      this.chase.eye.set(eyes.x, eyes.y + bodyBase(spec) + eyeLevel(spec, rest) - rest, eyes.z);
    }
    s.lamps.update(this.visual.headlights, env.mist, env.light.night);
    if (level instanceof CityLevel) level.setNight(env.light.night);
    this.traffic?.look(this.chase.camera);
    this.flow.draw(this.chase.camera, this.traffic);
    this.traffic?.render(env.light.night > 0.4, this.chase.camera.position);
    if (this.session?.level instanceof CityLevel) this.session.level.props?.render();

    if (running && this.foot)
      this.foot.camera(dt, this.chase.camera, this.input.view, this.settings.input.look, (from, to) =>
        Math.min(level.block.clear(from, to, this.roadIndex), clearSight(s.world, from, to, groups(SOLID, 0xffff))));
    else if (running)
      this.chase.update(dt, this.pos, this.rot, car.velocity, car.speed, {
        input: this.input.view, settings: this.settings.input.look, sliding: car.sliding,
        clear: (from, to) => level.block.clear(from, to, this.roadIndex),
      });
    else if (this.garage && this.studio) this.studio.update(dt, this.input.spin, this.chase.camera, this.chase.camera.aspect < 1);
    else if (this.garage) {
      const st = this.stage;
      const [x, y, z] = st ? [st.at.x + Math.sin(st.yaw) * 7.5, st.at.y, st.at.z + Math.cos(st.yaw) * 7.5] : level.road.point((this.state === 'paused' ? START_INDEX : this.roadIndex) + 5, 0.8);
      const eye = new Vector3(x, y + 1.65, z);
      const far = Math.hypot(eye.x - this.pos.x, eye.z - this.pos.z);
      const k = Math.cos(this.tilt.pitch);
      eye.set(this.pos.x + (eye.x - this.pos.x) * k, eye.y + Math.sin(this.tilt.pitch) * far, this.pos.z + (eye.z - this.pos.z) * k);
      this.chase.showcase(this.pos, eye, this.tilt.zoom);
    } else if (this.state === 'title') {
      this.orbit += dt * 0.12;
      this.chase.orbit(this.pos, this.rot, this.orbit);
      if (level instanceof CityLevel && level.home) this.porch(level);
    }
    const cam = this.chase.camera;
    if (this.photo) {
      const floor = (p: Vector3) => {
        const near = level.road.nearest(p.x, p.z);
        return Math.abs(near.offset) < level.road.w.edge && Math.abs(p.x - near.sample.x) + Math.abs(p.z - near.sample.z) < 12 ? near.sample.y : (level.terrain?.sample(p.x, p.z).height ?? 0);
      };
      this.free.update(dt, this.input.look, cam, this.photo.fov, here, floor);
    } else if (this.state === 'title') this.keepCameraAboveGround();
    cam.updateMatrixWorld();

    const road = level.road;
    const at = road.at(this.roadIndex).s;
    this.sky.update(time, env, this.station(level), (angle, distance) => {
      const at2 = new Vector3(cam.position.x + Math.sin(angle) * distance, cam.position.y + 600, cam.position.z + Math.cos(angle) * distance);
      if (running) this.audio.ambience?.thunder(at2, distance);
    });
    const place = running && level.def.sites ? this.landmarks.arrive(level.def.sites, at) : null;
    if (place) this.hud.arrive(place.place.name, place.place.elevation, place.place.intro, `${place.first ? '新發現　' : ''}探索進度 ${this.landmarks.found.size}／${LANDMARKS.length}`);
    else if (this.state === 'title') this.hud.dismiss();
    // 天黑或下起雨時自動開燈，天亮雨停後關掉；中間可以自己切換
    const dark = env.light.night > 0.5 || env.preset.rain > 0.3 || env.preset.fogDensity > 0.006;
    if (dark !== this.dark) this.dark = this.lights = dark;
    env.update(time, { pass: passFog(level.def, at), thin: thinFog(level.def, at), tunnel: level.sheltered(at, cam.position), camera: cam, velocity: running && !this.foot ? car.velocity : new Vector3(), s: at, remaining: Math.min(road.closed ? Infinity : road.length - at, ...(level.def.sites ?? []).map((x) => Math.abs(x.s - at))) });
    // 分段載入跟著車子（照片模式的鏡頭可以飛遠，改跟鏡頭）
    level.update(time, cam.position, this.photo ? null : this.foot ? here : s.car.position);
    const traffic = this.traffic instanceof Traffic ? this.traffic : null;
    level.mood(s.env.preset.snow, (dir) => traffic?.gateLight(dir) ?? 'off', env.light.night);
    this.renderer.car = root;
    this.renderer.cockpit = inside;
    this.visual.cockpit = this.renderer.cockpit;
    this.visual.showParts(this.renderer.cockpit || !!this.photo);
    this.updateUnit(dt, at, inside);
    if (this.foot) this.visual.driver!.away = !this.foot.seatedNow;
    this.smoke?.update(running ? dt : 0, car, this.visual.tips(), env.ambient, Math.max(env.preset.wet, env.preset.rain), env.preset.snow > 0.05 ? 1 : 0.35);
    this.sparks?.update(running ? dt : 0, car, groundOf(car.car));
    this.renderer.updateReflections(this.quality, root);
    this.renderer.before((gl, scene, camera) => level.reflect(gl, scene, camera));
    this.renderer.render(dt, running && !this.foot ? Math.abs(car.speed) : 0, cam.position.distanceTo(here));

    this.updateSound(dt, at, running);
    const def = level.def;
    const altitude = def.baseAltitude === undefined ? null : def.baseAltitude + here.y;
    const km = this.place(at);
    this.hud.update(car, {
      device: this.input.device, input: this.settings.input, manual: this.settings.transmission === 'manual',
      altitude, place: this.timerText(at) + km, hour: env.hour, lights: this.lights, song: this.unit.nowPlaying, cockpit: this.chase.cockpit && !this.foot,
      foot: this.foot && this.foot.near, pilot: this.copilot.label, saving: this.copilot.saving,
    });
    this.touch.update({ driving: running, manual: this.settings.transmission === 'manual', clutch: this.settings.clutch === 'manual', awd: !!car.car.drive.awd, foot: this.foot && this.foot.near });
    this.scan.update(cam, innerWidth, innerHeight);
    this.debug.update(dt, this.input, this.renderer, car, this.quality.label + (Object.keys(this.settings.graphics).length ? '（自訂）' : ''));
    this.renderer.timing = this.debug.visible;
    const stream = level.stream;
    this.debug.extra = stream
      ? () => {
          const s = stream.stats();
          return [`分段載入 ${s.loaded}/${s.total} 段（物理 ${s.physics}）  頂點資料 ${(s.bytes / 1048576).toFixed(0)} MB`];
        }
      : null;
    this.map.visible = this.debug.visible;
    if (this.debug.visible) {
      const f = new Vector3(0, 0, 1).applyQuaternion(this.rot);
      const segment = [...(def.segments ?? [])].reverse().find((g) => g.s <= at)?.name;
      this.map.update(here.x, here.z, Math.atan2(f.x, f.z), `${segment ? `${segment}　` : ''}${km}${altitude === null ? '' : `　${Math.round(altitude)} m`}`);
    }
    if (this.settings.showFps) this.fps.textContent = `${this.debug.fps.toFixed(0)} FPS`;
  }

  /** 這台車的儀表螢幕；換車時版面不同就重建 */
  private screens(kind: CarScreens['kind']): CarScreens {
    if (this.pano?.kind !== kind) {
      this.pano?.dispose();
      this.pano = carScreens(kind);
    }
    return this.pano!;
  }

  /** 車機、車況與中控台螢幕 */
  private updateUnit(dt: number, at: number, inside: boolean): void {
    const { car, level, env, entry } = this.session!;
    const { def, road } = level;
    const altitude = def.baseAltitude === undefined ? null : def.baseAltitude + this.me.y;
    const night = env.light.night;
    const tunnel = level.tunnelAt(at);
    if (this.state === 'driving') {
      const air = (entry.id === 'wuling' || this.settings.sky.weather === 'live') && this.weather.current ? this.weather.current.temperature : 24 - (altitude ?? 0) * 0.006;
      this.status.update(dt, car, car.car, air);
      // 改裝車增壓太高：過熱時提醒一次，降溫後才會再提醒
      if (car.power.hot > 1.08 && !this.overheated) this.hud.toast('引擎過熱，馬力下降：收油讓它降溫');
      this.overheated = car.power.hot > (this.overheated ? 0.95 : 1.08);
    }
    const f = this.foot ? new Vector3(Math.sin(this.foot.walker.yaw), 0, Math.cos(this.foot.walker.yaw)) : new Vector3(0, 0, 1).applyQuaternion(this.rot);
    const frame: UnitFrame = {
      hour: env.hour, night, tunnel, altitude, place: this.place(at), level: def.name, road, index: this.roadIndex,
      x: this.me.x, z: this.me.z, yaw: Math.atan2(f.x, f.z),
      streets: level instanceof CityLevel ? level.streets : undefined,
      guide: this.guide(at), goal: this.goalPoint(level),
      stops: def.city ? [] : [...(def.lots ?? []), ...(def.sites ?? []), ...(def.trailheads ?? [])],
      spec: car.car, sim: car, status: this.status, windowOpen: this.windowOpen,
    };
    // 車內視角：網址播放的畫面直接貼在中控台螢幕上
    const dash = inside && this.state !== 'unit' ? this.visual.dashQuad(this.chase.camera, innerWidth, innerHeight) : null;
    this.unit.update(dt, frame, inside, dash);
    // 白天亮、晚上與隧道內調暗
    this.glow = damp(this.glow, lerp(0.95, 0.42, Math.max(night, tunnel * 0.7)), 1.5, dt);
    this.visual.setScreen(this.unit.screen.texture, this.glow);
    if (this.visual.hasPano) {
      if (inside || this.photo || this.garage) this.screens(car.car.cabin!.screen).update(dt, frame, this.unit.gps, this.unit.nowPlaying || null, this.visual.steerShown(car));
      if (this.pano) this.visual.setPano(this.pano.texture, this.pano.second, this.glow);
    }
    this.navMap.update(dt, this.settings.navMap && this.state === 'driving', frame, this.unit.gps);
  }

/**
   * 國道換段（浮動原點）：開到換段點前 3 km 開始在背景載入下一段，
   * 到換段點時把畫面、碰撞體換成下一段，車子與鏡頭平移到下一段的座標。
   */
  private legs(at: number): void {
    const s = this.session!;
    const { def, road } = s.level;
    const joint = def.motorway ? this.motorwayJoint(at) : this.roadJoint(at);
    // 中途掉頭：另一個方向準備好的那一段不要了
    if (this.nextLeg && joint && joint.id !== this.nextLeg.id) this.dropLeg();
    if (!this.nextLeg && joint?.near) {
      const { id, transfer } = joint;
      const next: NonNullable<Game['nextLeg']> = (this.nextLeg = { id, level: null, delta: [0, 0], transfer, tick: 0, warm: false });
      void loadById(id)
        .then((def) => {
          if (this.nextLeg !== next || this.session !== s) return;
          // 分好幾個工作建，每個之間讓出主執行緒，不要卡住畫面
          const alive = () => this.nextLeg === next && this.session === s;
          const later = (f: () => void) => setTimeout(() => alive() && f(), 16);
          const parts = levelParts(def);
          const plan = () => {
            const p = parts.next();
            if (!p.done) {
              later(plan);
              return;
            }
            const level = new Level(def, p.value);
            const steps = level.steps(this.quality, this.renderer.gl);
            const step = () => {
              if (!steps.next().done) {
                later(step);
                return;
              }
              const [a, b] = [seamOrigin(s.level.def), seamOrigin(def)];
              next.delta = [b[0] - a[0], b[1] - a[1]];
              // 換段點在新一段的座標；先接上物理，之後每幾步預建一點
              const p = next.transfer ? level.road.point(START_INDEX + 10, 0) : road.point(road.nearestS(joint.at), 0);
              next.at = next.transfer ? [p[0], p[2]] : [p[0] - next.delta[0], p[2] - next.delta[1]];
              level.physics(s.world);
              next.level = level;
            };
            later(step);
          };
          later(plan);
        })
        .catch((err) => {
          console.error(err);
          next.failed = true;
        });
    }
    const next = this.nextLeg;
    // 每 8 步（約 15 Hz）預建換段點附近一點
    if (next?.level && next.at && !next.warm && ++next.tick % 8 === 0) {
      next.warm = next.level.warm(next.at[0], next.at[1]);
      if (next.warm) {
        const { list, compiled } = this.prime(next.level);
        void compiled.then(() => (next.upload = list));
      }
    } else if (next?.upload?.length && next.level && ++next.tick % 4 === 0) this.upload(next.upload, next.level);
    if (!next?.level || !joint?.now || joint.id !== next.id) return;
    // 還沒建好就先繼續開，重疊的路還有一公里多，等好了再換，那一幀不會卡
    if (!next.warm && !next.transfer && Math.min(at, road.length - at) > 150) return;
    if (next.transfer) this.transfer(next.level);
    else this.swapLeg(next.level, next.delta);
  }

  /** 國道的下一段：near 該開始準備了，now 到了換段點 */
  private motorwayJoint(at: number): Joint {
    const { def, road } = this.session!.level;
    const leg = def.motorway!.leg;
    const last = leg.index + 1 >= leg.count;
    // 路線終點：國1 高雄端接國3 北上、國3 汐止端接國1 南下（經國10／國88、國1 汐止段，畫面上直接接過去）
    const end = road.length - (END_MARGIN + 20) * (road.length / road.segments);
    return last
      ? { id: legId(LOOP[leg.route] ?? leg.route, 0), transfer: true, at: end, near: at > end - 3000, now: at >= end }
      : { id: legId(leg.route, leg.index + 1), transfer: false, at: leg.handoff, near: at > leg.handoff - 3000, now: at >= leg.handoff };
  }

  /** 雙向的長路線：往前、往回都接得下去。計時挑戰中不換 */
  private roadJoint(at: number): Joint | null {
    const { level, car } = this.session!;
    const { leg } = level.def;
    if (!leg || (this.timer && !this.timer.plan.free) || this.target?.route === level.def.id) return null; // 導航的目的地在這一段裡就不換
    const p = level.road.at(this.roadIndex);
    const v = car.velocity;
    const along = v.x * p.fx + v.z * p.fz;
    const ready = this.nextLeg?.id;
    // 停著或很慢時維持原本的判斷
    const ahead = Math.abs(along) > 2 ? along > 0 : ready ? ready === leg.next?.id : !leg.prev || at > leg.prev.at + 3000;
    const to = ahead ? leg.next : leg.prev;
    if (!to) return null;
    const rest = ahead ? to.at - at : at - to.at;
    return { id: to.id, transfer: false, at: to.at, near: rest < 3000, now: rest <= 0 };
  }

  private dropLeg(): void {
    if (this.nextLeg?.level) {
      this.scene.remove(this.nextLeg.level.root);
      this.nextLeg.level.clear();
    }
    this.nextLeg = null;
  }

  /** 換段前先編譯新一段的 shader、上傳貼圖，換段那一幀才不會卡 */
  private prime(level: Level): { list: Object3D[]; compiled: Promise<void> } {
    const gl = this.renderer.gl;
    const seen = new Set<unknown>();
    level.root.traverse((o) => {
      for (const m of [(o as Mesh).material ?? []].flat() as Material[]) {
        if (seen.has(m)) continue;
        seen.add(m);
        for (const v of [...Object.values(m), ...((m.userData.textures as unknown[]) ?? [])]) if (v instanceof Texture && !seen.has(v)) {
          seen.add(v);
          gl.initTexture(v);
        }
      }
    });
    // 要在離屏畫布的設定下編譯：直接畫到螢幕用的是另一種輸出，編好了也用不到
    const prev = gl.getRenderTarget();
    gl.setRenderTarget(this.uploader.target);
    const compiled = gl.compileAsync(level.root, this.chase.camera, this.scene).then(() => undefined, () => undefined);
    gl.setRenderTarget(prev);
    const list: Object3D[] = [];
    level.root.traverse((o) => (o as Mesh).geometry && list.push(o));
    return { list, compiled };
  }

  private readonly uploader = { target: new WebGLRenderTarget(64, 64), camera: new PerspectiveCamera() };

  /**
   * 用真正的材質與燈光把一批網格畫到 64×64 的畫布：顯示卡驅動程式（ANGLE）要到第一次真的畫才轉換頂點資料，
   * 不先畫一次，換段那一幀會卡 0.3 秒。新的一段平常隱藏；畫的時候只有這一批在圖層 5，鏡頭只看圖層 5。
   */
  private upload(list: Object3D[], next: Level): void {
    const { target, camera } = this.uploader;
    if (!next.root.parent) {
      this.scene.add(next.root);
      this.scene.traverse((o) => (o as Light).isLight && o.layers.enable(5));
    }
    const batch: Mesh[] = [];
    let bytes = 0;
    while (list.length && bytes < 4e6) {
      const o = list.pop() as Mesh;
      batch.push(o);
      o.layers.set(5);
      o.userData.culled = o.frustumCulled;
      o.frustumCulled = false;
      for (const a of Object.values(o.geometry.attributes)) bytes += a.array.byteLength;
    }
    camera.layers.set(5);
    const gl = this.renderer.gl;
    const prev = gl.getRenderTarget();
    next.root.visible = true;
    const shadows = gl.shadowMap.autoUpdate;
    gl.shadowMap.autoUpdate = false;
    gl.setRenderTarget(target);
    gl.render(this.scene, camera);
    gl.setRenderTarget(prev);
    gl.shadowMap.autoUpdate = shadows;
    next.root.visible = false;
    for (const o of batch) {
      o.layers.set(0);
      o.frustumCulled = o.userData.culled as boolean;
    }
  }

  /** 換到另一條國道的起點，車速不變 */
  private transfer(level: Level): void {
    const s = this.session!;
    const speed = Math.abs(s.car.speed);
    this.nextLeg = null;
    this.scene.remove(s.level.root);
    s.level.clear();
    s.level = level;
    level.root.visible = true;
    this.scene.add(level.root);
    s.barriers = level.physics(s.world);
    this.map.setRoad(level.road);
    this.audio.setStreams(level.streams);
    this.trip?.newRoute();
    if (this.traffic instanceof Traffic) this.traffic.reset(level.road, level.def);
    this.roadIndex = START_INDEX + 10;
    this.resetCar();
    const p = level.road.at(this.roadIndex);
    s.car.body.setLinvel({ x: p.fx * speed, y: 0, z: p.fz * speed }, true);
    this.hud.flash();
    this.hud.toast(`接上 ${level.def.motorway!.route}`);
    if (this.journey) this.follow();
  }

  private swapLeg(level: Level, [dx, dz]: [number, number]): void {
    const s = this.session!;
    const old = s.level;
    this.nextLeg = null;
    const was = old.road.at(this.roadIndex).s;
    this.scene.remove(old.root);
    old.clear();
    s.level = level;
    level.root.visible = true; // 預先上傳時隱藏
    this.scene.add(level.root);
    s.barriers = level.physics(s.world);
    // 新座標 = 舊座標 − 兩段原點的差
    s.car.shift(-dx, 0, -dz);
    for (const v of [this.pos, this.prevPos]) {
      v.x -= dx;
      v.z -= dz;
    }
    this.chase.shift(-dx, 0, -dz);
    this.smoke?.shift(-dx, 0, -dz);
    this.sparks?.shift(-dx, 0, -dz);
    level.prepare(s.car.position.x, s.car.position.z);
    s.world.step(); // 更新新碰撞體的查詢結構
    this.roadIndex = level.road.nearest(s.car.position.x, s.car.position.z).index;
    this.map.setRoad(level.road);
    this.audio.setStreams(level.streams);
    if (this.traffic instanceof Traffic) this.traffic.rebase(level.road, level.def, level.road.at(this.roadIndex).s - was);
    if (level.def.leg) {
      // 從選單重新選同一條路時要回到起點，所以目前這一段算是另一個關卡
      s.entry = { ...s.entry, id: level.def.id, name: level.def.name, stops: undefined };
      this.timer = null;
      this.target = null;
      this.finished = false;
      this.navRoad = this.firstRoad = level.road;
    }
  }

/** 國道：門架收費、測速照相 */
  private motorway(dt: number, car: VehicleSim, offset: number): void {
    const s = this.session!;
    const m = s.level.def.motorway;
    if (!m || !this.trip) return;
    const road = s.level.road;
    const base = m.leg.from;
    const local = road.at(this.roadIndex).s;
    const kmh = Math.abs(car.speed) * 3.6;
    const events = this.trip.update(
      dt, base + local, kmh,
      m.gantries.map((g) => ({ s: g.s + base })),
      m.cameras.map((c) => ({ s: c.s + base, limit: c.limit ?? m.speedLimit })),
    );
    if (this.hwOptions.lawful) {
      const lanes = road.w.lanes ?? [];
      const inner = lanes.length > 1 ? lanes[0] - (lanes[1] - lanes[0]) / 2 : 0;
      const lot = this.service !== null;
      events.push(...this.trip.judge(dt, { speedKmh: kmh, limit: this.limitAt(local), shoulder: !lot && (offset > road.w.lane || (offset > 0 && offset < inner)), impact: this.lastImpact }));
    }
    for (const e of events) {
      if (e.type === 'toll') this.hud.toast(`ETC 扣款 NT$ ${e.amount}　累計 NT$ ${e.total}`);
      else if (e.type === 'ticket') {
        this.hud.flash();
        this.hud.toast(`測速照相：${e.speed} km/h（速限 ${e.limit}）　罰鍰 NT$ ${e.fine.toLocaleString()}`);
      } else this.hud.toast(`安全分數 −${e.points}（${e.reason}）　剩 ${e.score} 分`);
    }
    // 服務區：開進停車場
    const lot = (s.level.def.lots ?? []).find((l) => l.kind === 'service' && Math.abs(local - l.s) < l.length / 2 && offset * l.side > road.w.edge + 1) ?? null;
    if (lot && lot !== this.service) this.hud.toast(`${lot.name}：停好車後按暫停，可以加油、存檔、換車與快速移動`);
    this.service = lot;
    // 油量
    this.status.floor = this.hwOptions.fuel ? 0 : TANK * 0.1;
    if (this.hwOptions.fuel) {
      const next = this.nextService();
      if (this.status.level < 0.15 && !this.fuelWarned.low) {
        this.fuelWarned.low = true;
        this.hud.toast(`油量剩 ${Math.round(this.status.level * 100)}%${next ? `，下一個服務區：${next.name} ${(next.distance / 1000).toFixed(1)} km` : ''}`);
      }
      if (this.outOfFuel && !this.fuelWarned.empty) {
        this.fuelWarned.empty = true;
        this.hud.toast('沒油了！按暫停叫拖吊車，拖到下一個服務區');
      }
      if (this.status.level > 0.2) this.fuelWarned = { low: false, empty: false };
    }
  }

/** 國道：從起點、存檔或快速移動的位置出發；keep 時沿用目前的行程與油量 */
  private async startHighway(route: string, mode: LevelMode, save: HighwaySave | null, at?: { s: number; keep: boolean }): Promise<void> {
    const where = save ? { leg: save.leg, s: save.s } : at ? await legAt(route, at.s) : { leg: 0, s: 0 };
    const r = save?.route ?? route;
    const keep = at?.keep ? { trip: this.trip?.stats, fuel: this.status.fuel } : null;
    const entry: LevelEntry = { id: legId(r, where.leg), name: `國道：${ROUTES[r] ?? r}`, description: '', modes: HIGHWAY_MODES, route: r, load: () => loadLeg(r, where.leg) };
    if (save && save.car !== this.settings.car) {
      this.settings.car = save.car;
      this.applySettings();
    }
    if (!(await this.play(entry, mode)) || !this.trip) return;
    const restore = save ? { trip: save.trip, fuel: save.fuel } : keep;
    if (restore?.trip) this.trip.restore(restore.trip);
    if (restore) this.status.fuel = restore.fuel;
    else if (this.journey && this.lastTrip) this.trip.restore(this.lastTrip);
    if (where.s > 0) this.jumpTo(where.s);
    if (this.journey) this.follow();
  }

  /** 暫停選單裡國道才有的項目 */
  private pauseExtra(ui: HTMLElement): MenuItem[] {
    const s = this.session;
    if (s?.level instanceof CityLevel) return this.cityItems(s.level);
    const m = s?.level.def.motorway;
    if (!s || !m || !this.trip) return [];
    const items: MenuItem[] = [];
    const stopped = Math.abs(s.car.speed) < 3;
    if (this.service && stopped) items.push({ label: this.service.name, hint: '加油、存檔、換車、快速移動', confirm: () => this.menu.push(() => this.servicePage(this.service!)) });
    else if (this.service) items.push({ label: this.service.name, hint: '先把車停好（時速 10 km 以下）才能使用服務' });
    if (this.outOfFuel) {
      const next = this.nextService();
      items.push({ label: '叫拖吊車', hint: `拖到${next?.name ?? '最近的服務區'}，拖吊費 NT$ 3,000，加 10 公升油`, confirm: () => void this.tow() });
    }
    const t = this.target;
    if (t && m.leg.from + s.level.road.at(this.roadIndex).s < t.s - 6000)
      items.push({ label: '快轉到交流道前', hint: `直接移到「${t.via ?? t.name}」前 3 公里，導航繼續`, confirm: () => void this.startHighway(m.leg.route, s.mode, null, { s: t.s - 3000, keep: true }) });
    items.push({ label: '全島地圖', hint: '兩條國道、目前位置與前方的服務區', confirm: () => this.menu.push(() => this.mapPage()) });
    items.push({ label: '行程統計', hint: '里程、時間、平均速度、通行費、罰單、油錢', confirm: () => this.menu.push(() => ({ title: '行程統計', body: this.tripHtml(), items: [] })) });
    void ui;
    return items;
  }

  /** 城市的暫停選單：車庫（停在家裡時）、導航目的地 */
  private cityItems(level: CityLevel): MenuItem[] {
    const car = this.session!.car;
    const home = level.home;
    const items: MenuItem[] = [];
    if (home?.inside(car.position)) {
      const shut = home.target === 0;
      items.push({ label: shut ? '打開鐵捲門' : '關上鐵捲門', hint: '約 7 秒', confirm: () => { home.target = shut ? 1 : 0; this.resume(); } });
    }
    const go = (name: string, at: [number, number] | null): MenuItem => ({
      label: name,
      hint: at ? `直線距離 ${(Math.hypot(at[0] - car.position.x, at[1] - car.position.z) / 1000).toFixed(1)} km` : '接上國道，可以一路開到台北或高雄',
      confirm: () => {
        this.hud.toast(this.navigateTo(at ? { name, at } : NEAREST) ? `導航：${name}` : '找不到開得到的路線');
        this.resume();
      },
    });
    const { home: h, city } = level.world;
    const far = this.destinations().filter((p) => p.to && !('at' in p.to)).map((p): MenuItem => ({
      label: p.name,
      hint: `${p.note ? `${p.note}　` : ''}上國道，全程導航`,
      confirm: () => {
        this.hud.toast(this.navigateTo(p) ? `導航：${p.name}` : '找不到開得到的路線');
        this.resume();
      },
    }));
    const spots: MenuItem[] = [...(this.spot() ? [go('最近的國道', null)] : []), go(level.world.label, [h.x, h.z]), ...citySetup(city.info.id).landmarks.map((l) => go(l.name, l.at)), ...(city.info.places ?? []).map((p) => go(p.name, p.at)), ...far];
    items.push({ label: '導航目的地', hint: `目前：${level.goal?.name ?? '最近的國道'}`, confirm: () => this.menu.push(() => ({ title: '導航目的地', items: [{ label: '輸入地址或地點…', hint: '打開車機的導航頁', confirm: () => { this.menu.close(); this.openUnit(); this.unit.show('nav'); } }, ...spots] })) });
    return items;
  }

  private tripHtml(): string {
    const t = this.trip!;
    const rows: [string, string][] = [
      ['里程', `${(t.distance / 1000).toFixed(1)} km`],
      ['駕駛時間', clock(t.time)],
      ['平均速度', `${t.average.toFixed(0)} km/h`],
      ['通行費', `NT$ ${t.toll.toLocaleString()}`],
      ['罰單', `${t.tickets} 張，NT$ ${t.fines.toLocaleString()}`],
      ['油錢', `NT$ ${Math.round(t.fuelCost).toLocaleString()}`],
      ['油量', `${this.status.fuel.toFixed(1)} 公升（${Math.round(this.status.level * 100)}%）`],
      ...(this.hwOptions.lawful ? [['安全分數', String(t.score)] as [string, string]] : []),
    ];
    return `<table class="stats">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>`;
  }

  /** 服務區：加油、存檔、換車、快速移動 */
  private servicePage(lot: Lot): MenuPage {
    const s = this.session!;
    const m = s.level.def.motorway!;
    const need = TANK - this.status.fuel;
    const price = Math.round(need * FUEL_PRICE);
    return {
      title: lot.name,
      body: this.tripHtml(),
      items: [
        ...(this.hwOptions.fuel
          ? [{ label: need < 0.5 ? '油箱是滿的' : `加滿 ${need.toFixed(1)} 公升`, hint: `95 無鉛汽油每公升 NT$ ${FUEL_PRICE}，共 NT$ ${price}`, confirm: () => { if (need < 0.5) return; this.status.fuel = TANK; this.trip!.fuelCost += price; this.hud.toast(`已加滿，NT$ ${price}`); this.menu.back(); } }]
          : []),
        {
          label: '存檔',
          hint: '下次從主選單的國道選「從這裡繼續」',
          confirm: () => {
            saveHighway({ route: m.leg.route, leg: m.leg.index, s: lot.s, place: lot.name, car: this.settings.car, fuel: this.status.fuel, trip: this.trip!.stats, date: Date.now() });
            this.hud.toast(`已存檔：${lot.name}`);
          },
        },
        { label: '換車', hint: `目前：${carById(this.settings.car).name}`, confirm: () => { this.showGarage(true); this.menu.push(() => garagePage(this.actions)); } },
        { label: '快速移動', hint: '到其他服務區（行程與油量保留）', confirm: () => this.menu.push(() => this.travelPage()) },
        { label: '回到路上', confirm: () => this.resume() },
      ],
    };
  }

  private travelPage(): MenuPage {
    const m = this.session!.level.def.motorway!;
    const mode = this.session!.mode;
    return {
      title: '快速移動',
      items: m.map.flatMap((r) =>
        r.services.map((v) => ({
          label: `${ROUTES[r.route]}　${v.name}`,
          hint: `里程 ${(v.s / 1000).toFixed(0)} km`,
          confirm: () => void this.startHighway(r.route, mode, null, { s: v.s, keep: true }),
        })),
      ),
    };
  }

  /** 沒油：拖到前方的服務區，扣拖吊費、加 10 公升 */
  private async tow(): Promise<void> {
    const m = this.session!.level.def.motorway!;
    const next = this.nextService();
    const target = next?.s ?? m.leg.from + this.session!.level.road.at(this.roadIndex).s + 2000;
    await this.startHighway(m.leg.route, this.session!.mode, null, { s: target, keep: true });
    if (!this.trip) return;
    this.trip.fines += 3000;
    this.status.fuel = 10;
    this.hud.toast(`已拖到${next?.name ?? '前方'}，拖吊費 NT$ 3,000`);
  }

  /** 全島地圖：SVG 畫出兩條國道、服務區與目前位置 */
  private mapPage(): MenuPage {
    const m = this.session!.level.def.motorway!;
    const car = this.session!.car.position;
    const me: [number, number] = [car.x + m.leg.origin[0], car.z + m.leg.origin[1]];
    const all = m.map.flatMap((r) => r.outline);
    const [x0, x1] = [Math.min(...all.map((p) => p[0])) - 8000, Math.max(...all.map((p) => p[0])) + 8000];
    const [z0, z1] = [Math.min(...all.map((p) => p[1])) - 8000, Math.max(...all.map((p) => p[1])) + 8000];
    const H = 520;
    const W = Math.round((H * (x1 - x0)) / (z1 - z0));
    // 區域座標的 z 向南，畫面 y 向下；x 向東
    const px = (p: [number, number]) => `${(((p[0] - x0) / (x1 - x0)) * W).toFixed(1)},${(((p[1] - z0) / (z1 - z0)) * H).toFixed(1)}`;
    const colors: Record<string, string> = { n1s: '#3fa66b', n3n: '#4a8fd6' };
    const lines = m.map.map((r) => `<polyline points="${r.outline.map(px).join(' ')}" fill="none" stroke="${colors[r.route] ?? '#ccc'}" stroke-width="3"/>`).join('');
    const along = (r: (typeof m.map)[number], s: number) => r.outline[Math.min(r.outline.length - 1, Math.round((s / r.length) * (r.outline.length - 1)))];
    const dots = m.map.flatMap((r) => r.services.map((v) => `<circle cx="${px(along(r, v.s)).split(',')[0]}" cy="${px(along(r, v.s)).split(',')[1]}" r="3.5" fill="#fff"/>`)).join('');
    const [cx, cy] = px(me).split(',');
    const next = this.nextService();
    return {
      title: '全島地圖',
      body: `<svg class="island-map" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${lines}${dots}<circle cx="${cx}" cy="${cy}" r="7" fill="#f2c230" stroke="#000" stroke-width="2"/></svg>
        <p>${m.map.map((r) => `<span style="color:${colors[r.route]}">━</span> ${ROUTES[r.route]}`).join('　')}　○ 服務區　● 目前位置</p>
        <p>${next ? `下一個服務區：${next.name}，${(next.distance / 1000).toFixed(1)} km` : '前方沒有服務區'}</p>`,
      items: [],
    };
  }

  /** 國道油量系統開啟且油箱見底 */
  private get outOfFuel(): boolean {
    return !!this.trip && this.hwOptions.fuel && this.status.fuel <= 0.01;
  }

  /** 這條路線上前方最近的服務區（路線里程差） */
  private nextService(): { name: string; distance: number; s: number } | null {
    const m = this.session?.level.def.motorway;
    if (!m) return null;
    const here = m.leg.from + this.session!.level.road.at(this.roadIndex).s;
    const route = m.map.find((r) => r.route === m.leg.route);
    const v = route?.services.find((x) => x.s > here + 50);
    return v ? { name: v.name, distance: v.s - here, s: v.s } : null;
  }

  /** 計時中：「⏱ 3:12.4　清境 1.2 km」 */
  private timerText(at: number): string {
    const t = this.timer;
    if (!t || t.time === null) return '';
    const next = t.ahead(at);
    return `⏱ ${clock(t.time)}${next ? `　${next.name} ${(Math.max(0, next.distance) / 1000).toFixed(1)} km` : ''}\n`;
  }

  /** 里程，例如「台14甲 29.3K」 */
/** 國道目前的速限：前方 1 km 內有測速照相時用它的速限 */
  private limitAt(at: number): number {
    const m = this.session!.level.def.motorway!;
    const cam = m.cameras.find((c) => c.s > at - 50 && c.s < at + 1000 && c.limit);
    return cam?.limit ?? m.speedLimit;
  }

  private place(at: number): string {
    const { def } = this.session!.level;
    const level = this.session!.level;
    if (level instanceof CityLevel) {
      const next = level.world.turns.find((t) => t.s > at + 5);
      return `${level.street(this.me.x, this.me.y, this.me.z)}${level.world.city.info.flat ? '　地形非真實' : ''}${next && level.guiding && !this.settings.navMap ? `　${metres(next.s - at)} 後${next.text}` : ''}`;
    }
    if (def.motorway && this.trip)
      return [
        `限速 ${this.limitAt(at)}`, `${def.route ?? ''} ${kmAt(def, at).toFixed(1)}K`, `通行費 NT$ ${this.trip.toll}`,
        this.trip.tickets ? `罰單 ${this.trip.tickets}` : '', this.hwOptions.fuel ? `油 ${Math.round(this.status.level * 100)}%` : '', this.hwOptions.lawful ? `安全 ${this.trip.score}` : '',
      ].filter(Boolean).join('　');
    const street = level.place(this.me.x, this.me.z);
    if (street !== null) return street;
    return def.kmStart === undefined ? `${(at / 1000).toFixed(1)} km` : `${routeAt(def, at)} ${kmAt(def, at).toFixed(1)}K`;
  }

  private updateSound(dt: number, at: number, running: boolean): void {
    const { car, level, env } = this.session!;
    const open = !!this.visual.car.shape.open;
    this.windowAt = approach(this.windowAt, open || this.windowOpen ? 1 : 0, dt / 1.2);
    const cabin = this.renderer.cockpit ? 1 : 0;
    const tunnel = level.tunnelAt(at);
    const cam = this.chase.camera;
    this.audio.update(dt, {
      view: cam.matrixWorldInverse, body: this.visual.root.matrixWorld,
      place: { tunnel, canyon: level.echoAt(this.roadIndex) * (1 - tunnel) },
      cabin, window: this.windowAt, playing: this.music.playing || this.unit.web.inCabin,
      car: running ? { ...this.sense.read(car, level.road, this.roadIndex, { tunnel, cabin, wet: env.preset.rain > 0.3 ? 0.4 : 1, shoulder: this.shoulder }), ...(this.foot ? { rpm: 0, load: 0, boost: 0 } : {}) } : null,
      ambience: running
        ? { camera: cam.position, altitude: (level.def.baseAltitude ?? 0) + this.pos.y, hour: env.hour, rain: env.preset.rain, snow: env.preset.snow, tunnel, cabin }
        : null,
    });
  }

  /** 城市的標題畫面：在巷子裡看著家，車子在車庫 */
  private porch(level: CityLevel): void {
    const cam = this.chase.camera;
    const r = level.home!.root;
    const a = Math.sin(this.orbit) * 0.9;
    cam.position.copy(r.localToWorld(new Vector3(3.1 + a, 1.55, 6.9)));
    cam.lookAt(r.localToWorld(new Vector3(1.4, 2.1, -1)));
    cam.fov = 62;
    cam.updateProjectionMatrix();
  }

  /** 標題畫面的環繞鏡頭：別讓它鑽進山坡。駕駛時由 ChaseCamera 自己處理。 */
  private keepCameraAboveGround(): void {
    const terrain = this.session!.level.terrain;
    if (!terrain) return;
    const p = this.chase.camera.position;
    const { height, distance } = terrain.sample(p.x, p.z);
    if (distance > this.session!.level.road.w.rail) p.y = Math.max(p.y, height + 0.7);
  }

  private restart(): void {
    this.finished = false;
    const timer = this.timer;
    timer?.reset();
    const road = this.session?.level.road;
    // 從檢查點出發：停在檢查點前 25 m
    if (timer && road && timer.plan.from > 0) this.roadIndex = Math.round(((timer.startS - 25) / road.length) * road.segments);
    else this.roadIndex = road && this.session!.level.def.start ? road.nearestS(this.session!.level.def.start) : START_INDEX;
    this.resetCar(true);
    const level = this.session?.level;
    if (level instanceof CityLevel && level.home) {
      level.home.shut();
      if (this.state !== 'title') level.home.target = 1;
    }
  }

  // ── 快速傳送、選擇出發地點 ───────────────────

  /** 駕駛中按 T：全螢幕地圖 */
  private openMap(): void {
    if (this.moving) return;
    this.state = 'map';
    this.hud.visible = false;
    this.audio.setMuted(true);
    this.startMap.open('teleport');
  }

  /** 這張地圖的區域座標 (0, 0) 在 TM2 的哪裡；測試環道沒有 */
  private originOf(level: Level): EN | null {
    const { def } = level;
    const o = def.city?.city.info.origin;
    if (o) return [o.x, o.y];
    const leg = def.motorway?.leg.origin;
    return leg ? [250000 + leg[0], 2650000 - leg[1]] : (def.origin ?? null);
  }

  private whereabouts(): Whereabouts {
    const session = this.session!;
    const { level, car, entry, mode } = session;
    const f = new Vector3(0, 0, 1).applyQuaternion(car.rotation);
    const { x, y, z } = car.position;
    const o = this.originOf(level);
    const s = level.road.at(this.roadIndex).s;
    const leg = level.def.motorway?.leg;
    const hill = level.def.leg?.index;
    const target: Target | null = !o ? null
      : level instanceof CityLevel ? { kind: 'city', city: level.world.city.info.id, name: level.def.name, x, z }
        : leg ? { kind: 'highway', route: leg.route, s: this.service ? leg.from + this.service.s : leg.from + s, service: !!this.service } : { kind: 'mountain', at: [o[0] + x, o[1] - z], leg: hill };
    return {
      session, entry, mode, target, at: o && [o[0] + x, o[1] - z], heading: headingOf(f.x, f.z), s,
      pose: { x, y, z, yaw: Math.atan2(f.x, f.z) }, state: this.state, timer: this.timer, trip: this.trip,
    };
  }

  /**
   * 把車放到某個經緯度附近的道路上。快速傳送、選地址出發、返回上一個位置共用。
   * 淡出 → 停住物理 → 換地圖（座標原點跟著換）→ 等路面的碰撞體建好 → 放車 → 淡入。
   * 失敗或等超過 15 秒就回到原位。heading 是方位角（北 0、東 90），省略時依那一點在路的哪一側決定。
   */
  async spawnAt(lat: number, lng: number, heading?: number, o: SpawnOptions = {}): Promise<SpawnResult> {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, reason: '座標不正確' };
    return this.travel(async (budget) => {
      const at = toEN(lat, lng);
      await budget.run(this.atlas.ready());
      const target = o.on ?? this.atlas.locate(at, o.special);
      if (!o.far) {
        const { landing } = await budget.run(this.atlas.preview(at, heading, !!o.special));
        if (landing.distance > FAR) throw new TooFar(landing.distance);
      }
      return target;
    }, heading, o, () => {
      const home = this.atlas.home;
      const at = toEN(lat, lng);
      if (o.name && !o.home && !(home && Math.hypot(at[0] - home[0], at[1] - home[1]) < HIDE)) rememberSpot({ name: o.name, lat, lng, heading, special: o.special });
    });
  }

  /** 翻車或卡住：放到最近一條路的車道上，車頭方向盡量不變 */
  async resetToRoad(): Promise<void> {
    if (!this.session) return;
    const w = this.whereabouts();
    const r = await this.travel(async () => w.target, w.heading, { special: true, far: true }, undefined, w.pose.y);
    if (!r.ok) this.hud.toast(r.reason);
  }

  async goBack(): Promise<void> {
    const w = this.lastPlace;
    if (!w) return;
    let r: SpawnResult;
    if (w.at && w.target) {
      const [lat, lng] = toLatLng(w.at);
      r = await this.spawnAt(lat, lng, w.heading, { special: true, far: true, on: w.target });
    } else r = await this.travel(async () => ({ entry: w.entry, mode: w.mode, s: w.s }), w.heading, { special: true, far: true });
    this.hud.toast(r.ok ? '已返回上一個位置' : r.reason);
  }

  private fade(on: boolean): Promise<void> {
    this.black.classList.toggle('on', on);
    return new Promise((r) => setTimeout(r, 350));
  }

  private async travel(pick: (b: Budget) => Promise<Target | { entry: LevelEntry; mode: LevelMode; s: number } | null>, heading: number | undefined, o: SpawnOptions, done?: () => void, y?: number): Promise<SpawnResult> {
    if (this.moving || !this.session || this.state === 'loading') return { ok: false, reason: '正在載入，請稍候' };
    this.moving = true;
    const from = this.whereabouts();
    const budget = new Budget(PATIENCE);
    this.startMap.close(true);
    try {
      await this.fade(true);
      this.state = 'loading';
      this.audio.setMuted(true);
      this.hud.visible = false;
      const to = await pick(budget);
      const same = await this.openTarget(to, o, budget);
      const p = await this.land(to, heading, o, budget, y);
      const far = !same || Math.hypot(p.x - from.pose.x, p.z - from.pose.z) > 300;
      this.settleAt(p, far, from);
      if (from.timer && !from.timer.plan.free && from.state !== 'title') {
        this.timer = null;
        dropSave();
      }
      // 不留住舊的關卡，記憶體才放得掉
      if (from.state !== 'title') this.lastPlace = { ...from, timer: null, trip: null, session: null, entry: from.target ? LEVELS[0] : from.entry };
      this.resume();
      if (from.state === 'title') {
        this.journey = this.lastTrip = null;
        this.unit.restart();
        this.weather.start();
      }
      done?.();
      this.grace = GRACE + 0.35;
      await this.fade(false);
      this.hud.toast(from.timer && !from.timer.plan.free && from.state !== 'title' ? `${p.name}　計時挑戰中傳送，這次的成績作廢` : `${p.name}`);
      return { ok: true };
    } catch (err) {
      if (!(err instanceof NoMap || err instanceof TooFar || err instanceof Budget.Expired)) console.error(err);
      await this.putBack(from);
      await this.fade(false);
      // 斷線時瀏覽器給的是英文訊息
      const reason = !(err instanceof Error) ? String(err) : /fetch|network|JSON/i.test(err.message) ? '地圖資料下載失敗，請檢查網路後再試' : err.message;
      return { ok: false, reason: `沒有傳送：${reason}`, distance: err instanceof TooFar ? err.distance : undefined };
    } finally {
      this.moving = false;
      this.atlas.release();
    }
  }

  /** 換到目標所在的地圖；已經在那張地圖上就不動（回傳 true） */
  private async openTarget(to: Target | { entry: LevelEntry; mode: LevelMode; s: number } | null, o: SpawnOptions, budget: Budget): Promise<boolean> {
    const s = this.session!;
    const { def } = s.level;
    let entry: LevelEntry;
    let mode: LevelMode | null = null;
    if (!to) return true;
    if ('entry' in to) {
      if (to.entry === s.entry) return true;
      ({ entry, mode } = to);
    } else if (to.kind === 'city') {
      if (def.city?.city.info.id === to.city && !(o.home && def.city.label !== '家')) return true;
      const id = to.city as CityId;
      const have = this.atlas.peek(id);
      const base = LEVELS.find((l) => l.id === id) ?? { id, name: to.name, description: '', modes: LEVELS.find((l) => l.city)!.modes, city: true };
      entry = { ...base, load: () => loadTown(id, undefined, have) };
    } else if (to.kind === 'highway') {
      const { leg } = await budget.run(legAt(to.route, to.s));
      if (def.motorway?.leg.route === to.route && def.motorway.leg.index === leg) return true;
      entry = { id: legId(to.route, leg), name: `國道：${ROUTES[to.route]}`, description: '', modes: HIGHWAY_MODES, route: to.route, load: () => loadLeg(to.route, leg) };
    } else if (to.leg !== undefined) {
      const id = tripLeg(to.leg);
      if (def.id === id) return true;
      entry = tripEntry(id);
    } else {
      // 短版武嶺只有鳶峰以上；超出範圍就換成全程
      if (def.id === 'wuling-full') return true;
      const here = this.originOf(s.level);
      if (def.id === 'wuling' && here) {
        const { road } = s.level;
        const [x, z] = [to.at[0] - here[0], here[1] - to.at[1]];
        const q = road.nearest(x, z);
        if (q.index > 20 && q.index < road.segments - 20 && Math.hypot(q.sample.x - x, q.sample.z - z) < FAR) return true;
      }
      entry = LEVELS.find((l) => l.id === 'wuling-full')!;
    }
    const keep = def.motorway ? this.trip?.stats : null;
    const next = mode ?? this.modeNow(entry.modes);
    this.timer = null;
    await this.load(entry, next, budget);
    this.state = 'loading';
    this.trip = this.session!.level.def.motorway ? new MotorwayTrip() : null;
    if (keep && this.trip) this.trip.restore(keep);
    return false;
  }

  /** 找到空的車道，並等那裡的路面碰撞體建好 */
  private async land(to: Target | { s: number } | null, heading: number | undefined, o: SpawnOptions, budget: Budget, y?: number): Promise<Landing> {
    const { level, car, world, events } = this.session!;
    const { def, road } = level;
    const nocar = level instanceof CityLevel ? await budget.run(this.atlas.nocar(level.world.city.info.id)) : undefined;
    let [x, z] = [car.position.x, car.position.z];
    if (to && !('kind' in to)) [x, , z] = road.point(road.nearestS(to.s), 0);
    else if (to?.kind === 'highway') [x, , z] = road.point(road.nearestS(to.s - def.motorway!.leg.from), to.service ? road.w.edge + 30 : road.w.spawn);
    else if (to?.kind === 'city') [x, z] = [to.x, to.z];
    else if (to) {
      const here = this.originOf(level)!;
      [x, z] = [to.at[0] - here[0], here[1] - to.at[1]];
    }
    if (o.home && level instanceof CityLevel) {
      const h = level.world.home;
      await this.solid(level, h, budget);
      if (level.home) level.home.target = 1;
      return { x: h.x, y: h.y, z: h.z, yaw: h.yaw, grade: 0, bank: 0, name: level.world.label, heading: headingOf(Math.sin(h.yaw), Math.cos(h.yaw)), oneway: false, distance: 0, room: [2, 2] };
    }
    // 國道主線要玩家指定；目標本身就是國道時已經指定了
    const special = o.special || (!!to && 'kind' in to && to.kind === 'highway');
    const find = (blocked?: (p: Landing) => boolean) =>
      level instanceof CityLevel ? cityLanding(level.world.city, x, z, { heading, special, nocar, blocked, y }) : roadLanding(road, def, x, z, { heading, special, blocked });
    let p = find();
    // 等碰撞體時車子還在原位，不可以被推動
    const { x: cx, y: cy, z: cz } = car.body.translation();
    const turn = car.body.rotation();
    for (let n = 0; p && n < 8; n++) {
      await this.solid(level, p, budget);
      world.step(events); // 更新新碰撞體的查詢結構
      car.body.setTranslation({ x: cx, y: cy, z: cz }, true);
      car.body.setRotation(turn, true);
      const next = find((q) => level.ready(q.x, q.z) && this.occupied(q));
      if (next && Math.hypot(next.x - p.x, next.z - p.z) < 0.5) {
        if (level instanceof CityLevel && Math.hypot(p.x - level.world.home.x, p.z - level.world.home.z) < HIDE) p.name = level.world.label;
        return p;
      }
      p = next;
    }
    throw new NoMap('附近沒有可以放車的空位');
  }

  /** 等那裡的路面碰撞體建好。城市的格子由 worker 產生，要一邊推進串流 */
  private async solid(level: Level, p: { x: number; y: number; z: number }, budget: Budget): Promise<void> {
    level.prepare(p.x, p.z);
    const at = new Vector3(p.x, p.y + 2, p.z);
    while (!level.ready(p.x, p.z)) {
      level.update(0, at, at);
      await budget.run(new Promise((r) => setTimeout(r, 16)));
    }
  }

  /** 這個位置有牆、撞得斷的東西或別的車 */
  private occupied(p: Landing): boolean {
    const { world, car } = this.session!;
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), p.yaw);
    const near = this.traffic instanceof CityTraffic ? this.traffic.vehicles.some((v) => Math.hypot(v.pose.x - p.x, v.pose.z - p.z) < 3.5 + v.length / 2 && Math.abs(v.pose.y - p.y) < 3)
      : this.traffic instanceof Traffic && this.traffic.vehicles.some((v) => Math.hypot(v.at.x - p.x, v.at.z - p.z) < 14);
    return near || !!world.intersectionWithShape({ x: p.x, y: p.y + 0.8, z: p.z }, turn, new RAPIER.Cuboid(0.95, 0.4, 2.35), undefined, groups(CAR_GROUP, BARRIER_GROUP | DEBRIS_GROUP), undefined, car.body);
  }

  /** 放車，並把跟著位置走的系統都接到新位置 */
  private settleAt(p: Landing, far: boolean, from: Whereabouts): void {
    const s = this.session!;
    const { level } = s;
    if (far) this.traffic?.reset(level.road, level.def);
    this.put(p);
    this.rolling = 0;
    this.roadWait = 0;
    this.finished = false;
    this.fuelWarned = { low: false, empty: false };
    this.service = null;
    this.roadIndex = level.road.nearest(p.x, p.z).index;
    // 導航：從新位置重新規劃
    if (from.state !== 'title' && this.journey) this.follow();
    else if (level instanceof CityLevel && level.guiding && level.navigate(level.goal, s.car.position)) this.depart(level);
    this.navRoad = level.road;
    this.map.setRoad(level.road);
  }

  /** 傳送失敗：回到原位 */
  private async putBack(from: Whereabouts): Promise<void> {
    const { entry, mode, pose } = from;
    try {
      if (this.session !== from.session) {
        this.timer = null;
        await this.load(entry, mode);
        this.session!.level.prepare(pose.x, pose.z);
        this.put({ ...pose, y: pose.y + groundOf(this.session!.car.car) });
        this.roadIndex = this.session!.level.road.nearest(pose.x, pose.z).index;
        if (this.journey) this.follow();
      }
      this.timer = from.timer;
      this.trip = from.trip;
    } catch (err) {
      console.error(err);
    }
    this.loading.hidden = true;
    if (from.state === 'title') this.showTitle();
    else this.resume();
  }

  /** 把車移到道路里程 s（公尺）前一點的位置 */
  private jumpTo(s: number): void {
    const road = this.session?.level.road;
    if (!road || !Number.isFinite(s)) return;
    // 城市的里程是整個路網接起來的位置，不是導航路線的
    const city = this.session!.level.def.city?.city;
    if (city) {
      const p = networkAt(city, s);
      this.finished = false;
      this.session!.level.prepare(p.x, p.z);
      this.teleport(p.x, p.y, p.z, p.yaw);
      return this.resetCar();
    }
    const per = road.length / road.segments;
    this.roadIndex = Math.max(START_INDEX, Math.min(road.segments - START_INDEX - 2, Math.round((s - 25) / per)));
    this.finished = false;
    this.resetCar();
  }

  /** 城市：把車移到某個位置（之後 resetCar 會放回最近的街道） */
  private teleport(x: number, y: number, z: number, yaw: number): void {
    this.session!.car.place(x, y, z, yaw);
  }

  /** 放回目前路段的右側車道，車頭朝行進方向。 */
  private resetCar(fresh = false): void {
    const s = this.session;
    if (!s) return;
    const f = new Vector3(0, 0, 1).applyQuaternion(s.car.rotation);
    const { x, y, z, yaw } = s.level.spawn(this.roadIndex, fresh ? null : { position: s.car.position, yaw: Math.atan2(f.x, f.z) });
    this.put({ x, y, z, yaw });
  }

  /** 放車：車速、轉向歸零，打一檔，懸吊沉到定位，鏡頭跟過去 */
  private put({ x, y, z, yaw, grade = 0, bank = 0 }: { x: number; y: number; z: number; yaw: number; grade?: number; bank?: number }): void {
    const s = this.session!;
    this.sit();
    s.level.prepare(x, z);
    s.car.place(x, y, z, yaw, grade, bank);
    // 先讓懸吊沉到定位，畫面才不會從輪胎陷進路面開始
    // 城市裡還沒載入的地方先不模擬，等路面建好
    for (let i = 0; i < 90 && s.level.ready(x, z); i++) {
      s.car.step({ ...neutralInput(), handbrake: true }, STEP);
      s.world.step(s.events);
      s.car.sync();
    }
    this.prevPos.copy(s.car.position);
    this.prevRot.copy(s.car.rotation);
    this.pos.copy(s.car.position);
    this.rot.copy(s.car.rotation);
    this.chase.snap(s.car.position, s.car.rotation);
    this.stuckTime = 0;
    this.sense.reset(s.car);
  }
}
