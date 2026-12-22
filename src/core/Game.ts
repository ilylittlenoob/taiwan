import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Scene, Vector3 } from 'three';
import { CarSense } from '../audio/CarSense';
import { GameAudio } from '../audio/GameAudio';
import { installAtmosphere } from '../env/atmosphere';
import { Environment } from '../env/Environment';
import { WeatherService } from '../env/WeatherService';
import { Headlights } from '../env/Headlights';
import { neutralInput } from '../input/bindings';
import { InputManager } from '../input/InputManager';
import { buildGroundCollision, buildRoadCollision } from '../levels/RoadCollision';
import { Level, LEVELS, loadLevel, type LevelEntry } from '../levels/Level';
import { ROAD } from '../levels/RoadPath';
import type { LevelMode } from '../levels/types';
import { MusicPlayer } from '../media/MusicPlayer';
import { DebugPanel } from '../ui/DebugPanel';
import { ScanOverlay } from '../ui/ScanOverlay';
import { Hud } from '../ui/Hud';
import type { UnitFrame } from '../ui/headunit/frame';
import { HeadUnit } from '../ui/headunit/HeadUnit';
import { Menu } from '../ui/Menu';
import { MiniMap } from '../ui/MiniMap';
import { newPhoto, photoPage, type PhotoState } from '../ui/photo';
import { pausePage, titlePage, type GameActions } from '../ui/pages';
import { CarStatus } from '../vehicle/CarStatus';
import { CarVisual } from '../vehicle/CarVisual';
import { eyePosition, lampPosition } from '../vehicle/buildCar';
import { carById, diffLabel, DIFF_MODES, groundOf } from '../vehicle/cars';
import { FreeCamera } from '../vehicle/FreeCamera';
import { ChaseCamera } from '../vehicle/ChaseCamera';
import { Turntable } from '../vehicle/Turntable';
import { VehicleSim } from '../vehicle/VehicleSim';
import { FpsProbe } from './autoQuality';
import { cheapen } from './cheapen';
import { STEP, startLoop } from './Loop';
import { approach, clamp, damp, lerp } from './math';
import { needsScene, resolveQuality, QUALITY_ORDER, ResolutionGovernor, type Quality, type QualityId } from './quality';
import { Renderer } from './Renderer';
import { loadSettings, saveSettings } from './Settings';

const START_INDEX = 8;
/** 距離道路盡頭這麼多取樣點就算抵達 */
const FINISH_MARGIN = 20;
/** 右側車道中央（靠右行駛） */
const LANE_CENTER = 1.75;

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

export class Game {
  readonly settings = loadSettings();
  readonly input = new InputManager(this.settings.input);
  readonly scene = new Scene();
  readonly chase = new ChaseCamera();
  readonly audio = new GameAudio();
  readonly renderer: Renderer;
  readonly menu: Menu;
  session: Session | null = null;
  state: 'loading' | 'title' | 'driving' | 'paused' | 'unit' = 'loading';

  readonly music = new MusicPlayer();
  readonly weather = new WeatherService();
  readonly unit: HeadUnit;
  private status = new CarStatus();
  /** 中控台螢幕亮度，隨環境平滑變化 */
  private glow = 0.9;

  private readonly hud: Hud;
  private readonly map: MiniMap;
  private readonly debug: DebugPanel;
  private readonly scan: ScanOverlay;
  private readonly loading = document.createElement('p');
  private readonly fps = document.createElement('p');
  private readonly actions: GameActions;
  private visual!: CarVisual;
  private readonly turntable = new Turntable();
  /** 車庫開啟時車子放在轉盤上 */
  private garage = false;
  private photo: PhotoState | null = null;
  private readonly free = new FreeCamera();
  private carJob = 0;
  private quality: Quality;
  private governor: ResolutionGovernor;
  private probe: FpsProbe | null = null;

  private roadIndex = START_INDEX;
  private finished = false;
  private stuckTime = 0;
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
    if (picked) this.settings.quality = picked;
    installAtmosphere(); // 要在任何材質之前
    this.quality = resolveQuality(this.settings.quality, this.settings.graphics);
    this.governor = new ResolutionGovernor(this.quality);
    this.renderer = new Renderer(canvas, this.scene, this.chase.camera);

    ui.replaceChildren();
    this.hud = new Hud(ui);
    this.map = new MiniMap(ui);
    this.debug = new DebugPanel(ui);
    this.scan = new ScanOverlay(ui, () => this.session?.level ?? null);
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
    }, this.music, this.weather);
    this.loading.className = 'loading';
    this.fps.className = 'fps';
    this.fps.hidden = true;
    ui.append(this.fps, this.loading);

    this.actions = {
      settings: this.settings,
      input: this.input,
      menu: this.menu,
      play: (level, mode) => void this.play(level, mode),
      resume: () => this.resume(),
      backToRoad: () => {
        this.resetCar();
        this.resume();
      },
      restart: () => {
        this.restart();
        this.resume();
      },
      toTitle: () => this.showTitle(),
      photo: () => this.openPhoto(ui),
      showGarage: (on) => this.showGarage(on),
      surroundNote: () => {
        const mix = this.audio.mix;
        if (!mix) return '進入遊戲後會偵測音效卡的聲道數';
        return mix.outputs > 2 ? `目前輸出 ${mix.outputs === 8 ? '7.1' : '5.1'}（${mix.outputs} 聲道）` : `音效裝置只有 ${mix.maxChannels} 聲道，目前以立體聲輸出。請先在 Windows 音效設定把喇叭設為 5.1 或 7.1`;
      },
      apply: () => this.applySettings(),
    };

    this.input.attach(window);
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
    window.addEventListener('blur', () => this.pause());
    document.addEventListener('visibilitychange', () => document.hidden && this.pause());
  }

  /** probe：第一次開遊戲時量 5 秒 fps，不夠就降一級畫質 */
  async start(probe: boolean): Promise<void> {
    this.scene.add(this.turntable.root);
    await this.loadCar();
    const params = new URLSearchParams(location.search);
    const id = params.get('level');
    const entry = LEVELS.find((l) => l.id === id) ?? LEVELS[0];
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

  private async play(entry: LevelEntry, mode: LevelMode): Promise<void> {
    try {
      if (this.session?.entry !== entry || this.session.mode !== mode) await this.load(entry, mode);
      this.restart();
      this.resume();
      this.unit.restart();
      this.weather.start();
      this.hud.toast(this.music.pending ? '上次的音樂資料夾需要重新授權，請打開車機（M）' : `${entry.name}　${mode.name}`);
      if (!this.audio.ready && this.input.device !== 'keyboard') this.hud.toast('瀏覽器尚未允許聲音，請按一下鍵盤或滑鼠');
    } catch (err) {
      console.error(err);
      this.loading.hidden = true;
      this.state = 'title';
      this.hud.toast(err instanceof Error ? err.message : '關卡載入失敗');
    }
  }

  private async load(entry: LevelEntry, mode: LevelMode): Promise<void> {
    this.state = 'loading';
    this.audio.setMuted(true);
    this.loading.textContent = `載入 ${entry.name}…`;
    this.loading.hidden = false;
    const def = await loadLevel(entry);
    await new Promise((r) => setTimeout(r, 30)); // 讓載入畫面先畫出來

    this.unload();
    this.governor = new ResolutionGovernor(this.quality);
    const env = new Environment(this.scene, this.renderer.gl, mode.env, this.quality);
    const level = new Level(def);
    level.build(this.quality, this.renderer.gl);
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = STEP;
    const barriers = buildRoadCollision(world, level.road);
    const ground = level.groundGeometries();
    buildGroundCollision(world, ground);
    for (const g of ground) g.dispose();
    const car = this.createSim(world);
    world.step(); // 建立射線查詢結構
    const lamps = new Headlights(this.quality, lampPosition(car.car));
    this.visual.root.add(lamps.root);
    this.scene.add(level.root, this.visual.root);
    this.session = { entry, mode, level, env, world, events: new RAPIER.EventQueue(true), barriers, car, lamps };
    this.renderer.configure(this.quality, env, this.governor.scale);
    this.chase.camera.far = this.quality.viewDistance + 4000;
    this.map.setRoad(level.road);
    this.audio.setStreams(level.streams);
    this.applyCarOptions();
    this.lights = env.light.night > 0.5 || mode.env.rain > 0.3;
    this.restart();
    this.loading.hidden = true;
  }

  private unload(): void {
    const s = this.session;
    if (!s) return;
    this.scan.reset();
    this.scene.remove(s.level.root);
    s.level.clear();
    s.env.dispose();
    s.lamps.root.removeFromParent();
    s.lamps.dispose();
    s.events.free();
    s.world.free();
    this.session = null;
  }

  private showTitle(): void {
    this.state = 'title';
    this.garage = false;
    this.audio.setMuted(true);
    this.music.pause();
    this.unit.web.stop();
    this.hud.visible = false;
    this.restart();
    this.menu.open(() => titlePage(this.actions));
  }

  private showGarage(on: boolean): void {
    this.garage = on;
    this.orbit = 0;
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
    this.garage = false;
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
    const reveal = () => {
      ui.classList.remove('bare');
      for (const e of ['keydown', 'contextmenu'] as const) window.removeEventListener(e, reveal, true);
    };
    this.menu.push(() =>
      photoPage(p, {
        shoot: () => void this.shoot(p),
        hide: () => {
          ui.classList.add('bare');
          // 等這次按鍵放開後才開始等下一個按鍵
          setTimeout(() => { for (const e of ['keydown', 'contextmenu'] as const) window.addEventListener(e, reveal, true); }, 250);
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
    if (carById(this.settings.car) !== this.visual.car) void this.loadCar();
    else this.applyLook();
    this.applyCarOptions();
    const next = resolveQuality(this.settings.quality, this.settings.graphics);
    if (JSON.stringify(next) !== JSON.stringify(this.quality)) this.applyQuality(next);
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
    if (this.session) this.session.car.options = { transmission, clutch, lsd, esc, counter };
  }

  private applyQuality(next: Quality): void {
    const old = this.quality;
    this.quality = next;
    this.applyAudio();
    this.governor = new ResolutionGovernor(next);
    const s = this.session;
    if (!s) return;
    const hour = s.env.hour;
    s.env.dispose();
    s.env = new Environment(this.scene, this.renderer.gl, { ...s.mode.env, hour }, next);
    s.lamps.root.removeFromParent();
    s.lamps.dispose();
    if (old.cheapMaterials !== next.cheapMaterials || old.carDetail !== next.carDetail) void this.loadCar();
    s.lamps = new Headlights(next, lampPosition(s.car.car));
    this.visual.root.add(s.lamps.root);
    if (needsScene(old, next)) s.level.build(next, this.renderer.gl);
    this.chase.camera.far = next.viewDistance + 4000;
    this.renderer.configure(next, s.env, this.governor.scale);
  }

  /** 依設定建立車子的外型與物理；換車、切換材質等級時都走這裡。 */
  private async loadCar(): Promise<void> {
    const job = ++this.carJob;
    const spec = carById(this.settings.car);
    const visual = await CarVisual.create(spec);
    if (job !== this.carJob) return visual.dispose(); // 快速切換時只留最後一台
    if (this.quality.cheapMaterials) cheapen(visual.root);
    visual.rebind();
    if (this.quality.carDetail && !this.quality.cheapMaterials) visual.enableDetail();
    const eye = eyePosition(spec);
    this.chase.eye.set(eye.x, eye.y, eye.z);
    const old = this.visual as CarVisual | undefined;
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
      if (s.car.car !== spec) {
        s.car.dispose();
        s.car = this.createSim(s.world);
        this.applyCarOptions();
        this.resetCar();
      }
    }
    old?.dispose();
  }

  // ── 主迴圈 ────────────────────────────────────

  private begin(dt: number, elapsed: number): boolean {
    const sim = this.session?.car;
    this.input.keyboard.slide = sim ? Math.sign(sim.slipAngle) * sim.sliding : 0;
    this.input.update(dt);
    if (this.menu.isOpen && this.state !== 'loading') this.menu.update(this.input.menu);
    // 同一次按鍵不能既關選單又開選單
    else if (this.state === 'driving') this.controls();
    else if (this.state === 'unit') {
      if (this.input.wasPressed('unit')) this.closeUnit();
      else this.media((a) => this.input.keyboard.wasPressed(a)); // 十字鍵此時用來選按鈕
    }

    if (this.probe && this.state !== 'loading') {
      const verdict = this.probe.update(elapsed, this.renderer.cost(elapsed), this.quality.targetFps);
      if (verdict) this.probe = null;
      const i = QUALITY_ORDER.indexOf(this.settings.quality);
      if (verdict === 'slow' && i > 0) {
        this.settings.quality = QUALITY_ORDER[i - 1];
        this.applySettings();
        this.hud.toast(`已依實測效能調整畫質為「${this.quality.label}」`);
      }
    } else if (!this.photo && this.governor.update(this.renderer.cost(elapsed))) this.renderer.setScale(this.governor.scale);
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
    if (input.wasPressed('unit')) return this.openUnit();
    this.media((a) => input.wasPressed(a));
    if (input.wasPressed('pause')) return this.pause();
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
      if (!car.requestShift(dir, input.drive.clutch) && car.options.transmission === 'manual' && car.options.clutch === 'manual' && input.drive.clutch < 0.5) this.hud.toast('踩住離合器才能換檔');
    }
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
    this.prevPos.copy(car.position);
    this.prevRot.copy(car.rotation);
    car.gripScale = this.grip();
    car.altitude = (level.def.baseAltitude ?? 0) + car.position.y;
    car.step(this.input.drive, dt);
    s.world.step(s.events);
    car.sync();
    this.sense.step(car, dt);

    let impact = 0;
    let wall = -1;
    s.events.drainContactForceEvents((e) => {
      const hit = [e.collider1(), e.collider2()].find((h) => s.barriers.has(h));
      if (hit === undefined || e.totalForceMagnitude() <= impact) return;
      impact = e.totalForceMagnitude();
      wall = hit;
    });
    this.hitCooldown -= dt;
    const touch = wall >= 0 ? this.sense.contact(car, s.world.getCollider(wall)) : null;
    if (impact > 0 && this.hitCooldown <= 0) {
      const strength = clamp(impact / 90000, 0.15, 1);
      this.input.haptics.rumble(strength, strength * 0.6, 120 + strength * 180);
      this.chase.addShake(strength);
      if (touch) this.audio.impact(touch, strength);
      this.hitCooldown = 0.25;
    }

    const road = level.road;
    const q = road.nearest(car.position.x, car.position.z, this.roadIndex);
    this.roadIndex = q.index;
    if (Math.abs(q.offset) + 0.8 > ROAD.lane && Math.abs(car.speed) > 3)
      this.input.haptics.rumble(0.08, clamp(Math.abs(car.speed) / 60, 0.12, 0.4), 120);
    // 輪胎打滑：輕微而持續的震動
    const slip = Math.max(...car.wheels.map((w) => w.slip));
    this.slipRumble -= dt;
    if (slip > 0.12 && this.slipRumble <= 0) {
      this.input.haptics.rumble(0.04, clamp(slip * 0.4, 0.08, 0.3), 90);
      this.slipRumble = 0.07;
    }
    this.backfire(dt);

    if (!this.finished && !road.closed && q.index >= road.samples.length - FINISH_MARGIN) {
      this.finished = true;
      this.hud.toast(`抵達終點：${level.def.name}`);
    }

    // 翻車或掉出道路時自動放回
    const lost = car.uprightness < 0.3 || Math.abs(q.offset) > ROAD.edge + 2 || car.position.y < q.sample.y - 4;
    this.stuckTime = lost ? this.stuckTime + dt : 0;
    if (this.stuckTime > 1.5) this.resetCar();
  }

  /** 路面抓地倍率：濕、積雪，以及背陽處的冰 */
  private grip(): number {
    const { level, mode } = this.session!;
    const e = mode.env;
    const ice = e.snow * level.ice[this.roadIndex];
    return lerp((1 - 0.24 * Math.max(e.wet, e.rain)) * (1 - 0.25 * e.snow), 0.5, ice);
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
    const time = this.state === 'paused' || this.state === 'unit' ? 0 : dt;
    // 暫停或開著車機時，鏡頭仍留在車內
    const inside = (running || this.state === 'paused' || this.state === 'unit') && !this.photo && this.chase.cockpit;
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
      this.orbit += dt * 0.45;
      const at = level.road.at(this.roadIndex);
      const [x, y, z] = level.road.point(this.roadIndex, LANE_CENTER);
      this.turntable.root.position.set(x, y + 0.06, z);
      root.position.set(x, y + 0.06 + Turntable.HEIGHT - groundOf(this.visual.car), z);
      root.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(at.fx, at.fz) + 1.2 + this.orbit);
      this.pos.copy(root.position);
    }
    this.visual.wetness = Math.max(s.mode.env.rain, s.mode.env.wet * 0.5);
    this.visual.update(time, car, this.lights);
    s.lamps.update(this.visual.headlights, env.mist, env.light.night);

    if (running)
      this.chase.update(dt, this.pos, this.rot, car.velocity, car.speed, {
        input: this.input.view, settings: this.settings.input.look, sliding: car.sliding,
        clear: (from, to) => level.block.clear(from, to, this.roadIndex),
      });
    else if (this.garage) {
      const [x, y, z] = level.road.point(this.roadIndex + 5, 0.8);
      this.chase.showcase(this.pos, new Vector3(x, y + 1.65, z));
    } else if (this.state === 'title') {
      this.orbit += dt * 0.12;
      this.chase.orbit(this.pos, this.rot, this.orbit);
    }
    const cam = this.chase.camera;
    if (this.photo) {
      const floor = (p: Vector3) => {
        const near = level.road.nearest(p.x, p.z);
        return Math.abs(near.offset) < ROAD.edge && Math.abs(p.x - near.sample.x) + Math.abs(p.z - near.sample.z) < 12 ? near.sample.y : (level.terrain?.sample(p.x, p.z).height ?? 0);
      };
      this.free.update(dt, this.input.look, cam, this.photo.fov, this.pos, floor);
    } else if (this.state === 'title') this.keepCameraAboveGround();
    cam.updateMatrixWorld();

    const road = level.road;
    const at = road.at(this.roadIndex).s;
    env.update(time, { camera: cam, velocity: running ? car.velocity : new Vector3(), s: at, remaining: road.closed ? Infinity : road.length - at });
    level.update(time, cam.position);
    this.renderer.car = root;
    this.renderer.cockpit = inside;
    this.visual.cockpit = this.renderer.cockpit;
    this.visual.showParts(this.renderer.cockpit || !!this.photo);
    this.updateUnit(dt, at, inside);
    this.renderer.updateReflections(this.quality, root);
    this.renderer.render(dt, running ? Math.abs(car.speed) : 0, cam.position.distanceTo(this.pos));

    this.updateSound(dt, at, running);
    const def = level.def;
    const altitude = def.baseAltitude === undefined ? null : def.baseAltitude + this.pos.y;
    const km = this.place(at);
    this.hud.update(car, {
      device: this.input.device, input: this.settings.input, manual: this.settings.transmission === 'manual',
      altitude, place: km, hour: env.hour, lights: this.lights, song: this.unit.nowPlaying, cockpit: this.chase.cockpit,
    });
    this.scan.update(cam, innerWidth, innerHeight);
    this.debug.update(dt, this.input, this.renderer, car, this.quality.label + (Object.keys(this.settings.graphics).length ? '（自訂）' : ''));
    this.renderer.timing = this.debug.visible;
    this.map.visible = this.debug.visible;
    if (this.debug.visible) {
      const f = new Vector3(0, 0, 1).applyQuaternion(this.rot);
      this.map.update(this.pos.x, this.pos.z, Math.atan2(f.x, f.z), `${km}${altitude === null ? '' : `　${Math.round(altitude)} m`}`);
    }
    if (this.settings.showFps) this.fps.textContent = `${this.debug.fps.toFixed(0)} FPS`;
  }

  /** 車機、車況與中控台螢幕 */
  private updateUnit(dt: number, at: number, inside: boolean): void {
    const { car, level, env, entry } = this.session!;
    const { def, road } = level;
    const altitude = def.baseAltitude === undefined ? null : def.baseAltitude + this.pos.y;
    const night = env.light.night;
    const tunnel = level.tunnelAt(at);
    if (this.state === 'driving') {
      const air = entry.id === 'wuling' && this.weather.current ? this.weather.current.temperature : 24 - (altitude ?? 0) * 0.006;
      this.status.update(dt, car, car.car, air);
    }
    const f = new Vector3(0, 0, 1).applyQuaternion(this.rot);
    const frame: UnitFrame = {
      hour: env.hour, night, tunnel, altitude, place: this.place(at), level: def.name, road, index: this.roadIndex,
      x: this.pos.x, z: this.pos.z, yaw: Math.atan2(f.x, f.z),
      stops: [...(def.lots ?? []), ...(def.trailheads ?? [])],
      spec: car.car, sim: car, status: this.status, windowOpen: this.windowOpen,
    };
    // 車內視角：網址播放的畫面直接貼在中控台螢幕上
    const dash = inside && this.state !== 'unit' ? this.visual.dashQuad(this.chase.camera, innerWidth, innerHeight) : null;
    this.unit.update(dt, frame, inside, dash);
    // 白天亮、晚上與隧道內調暗
    this.glow = damp(this.glow, lerp(0.95, 0.42, Math.max(night, tunnel * 0.7)), 1.5, dt);
    this.visual.setScreen(this.unit.screen.texture, this.glow);
  }

  /** 里程，例如「台14甲 29.3K」 */
  private place(at: number): string {
    const { def } = this.session!.level;
    return def.kmStart === undefined ? `${(at / 1000).toFixed(1)} km` : `${def.route ?? ''} ${(def.kmStart + at / 1000).toFixed(1)}K`;
  }

  private updateSound(dt: number, at: number, running: boolean): void {
    const { car, level, mode, env } = this.session!;
    const open = !!this.visual.car.shape.open;
    this.windowAt = approach(this.windowAt, open || this.windowOpen ? 1 : 0, dt / 1.2);
    const cabin = this.renderer.cockpit ? 1 : 0;
    const tunnel = level.tunnelAt(at);
    const cam = this.chase.camera;
    this.audio.update(dt, {
      view: cam.matrixWorldInverse, body: this.visual.root.matrixWorld,
      place: { tunnel, canyon: level.echo[this.roadIndex] * (1 - tunnel) },
      cabin, window: this.windowAt, playing: this.music.playing || this.unit.web.inCabin,
      car: running ? this.sense.read(car, level.road, this.roadIndex, { tunnel, cabin, wet: mode.env.rain > 0.3 ? 0.4 : 1 }) : null,
      ambience: running
        ? { camera: cam.position, altitude: (level.def.baseAltitude ?? 0) + this.pos.y, hour: env.hour, rain: mode.env.rain, snow: mode.env.snow, tunnel, cabin }
        : null,
    });
  }

  /** 標題畫面的環繞鏡頭：別讓它鑽進山坡。駕駛時由 ChaseCamera 自己處理。 */
  private keepCameraAboveGround(): void {
    const terrain = this.session!.level.terrain;
    if (!terrain) return;
    const p = this.chase.camera.position;
    const { height, distance } = terrain.sample(p.x, p.z);
    if (distance > ROAD.rail) p.y = Math.max(p.y, height + 0.7);
  }

  private restart(): void {
    this.roadIndex = START_INDEX;
    this.finished = false;
    this.resetCar();
  }

  /** 把車移到道路里程 s（公尺）前一點的位置 */
  private jumpTo(s: number): void {
    const road = this.session?.level.road;
    if (!road || !Number.isFinite(s)) return;
    const per = road.length / road.segments;
    this.roadIndex = Math.max(START_INDEX, Math.min(road.segments - START_INDEX - 2, Math.round((s - 25) / per)));
    this.finished = false;
    this.resetCar();
  }

  /** 放回目前路段的右側車道，車頭朝行進方向。 */
  private resetCar(): void {
    const s = this.session;
    if (!s) return;
    const p = s.level.road.at(this.roadIndex);
    const [x, y, z] = s.level.road.point(this.roadIndex, LANE_CENTER);
    s.car.place(x, y, z, Math.atan2(p.fx, p.fz));
    // 先讓懸吊沉到定位，畫面才不會從輪胎陷進路面開始
    for (let i = 0; i < 90; i++) {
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
