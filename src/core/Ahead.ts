import { crowdLook } from '../crowd/Crowd';
import { fleetLook } from '../traffic/Fleet';
import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3, type Mesh, type Object3D, type WebGLRenderer } from 'three';
import { CityLevel } from '../city/CityLevel';
import { NeonLevel } from '../neon/NeonLevel';
import { NeonTown } from '../neon/town/NeonTown';
import { CityTraffic } from '../city/CityTraffic';
import { Level, levelParts, loadLevel, type LevelEntry } from '../levels/Level';
import type { LevelMode } from '../levels/types';
import { Traffic } from '../traffic/Traffic';
import { STEP } from './Loop';
import type { Quality } from './quality';

/** 車子要放的地方：區域座標與朝向 */
export interface Landing {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

interface Host {
  quality: Quality;
  gl: WebGLRenderer;
  /** 國道要不要有車流 */
  traffic: boolean;
  /** 編譯 shader、上傳貼圖；回傳要先畫一次的網格，編譯好（compiled）才可以畫 */
  prime(level: Level): { list: Object3D[]; compiled: Promise<void> };
  /** 畫一小批到看不見的畫布 */
  upload(list: Object3D[], level: Level): void;
}

/**
 * 下一張地圖：快到交流道時在背景載入，連物理世界、車流都另外建一份。
 * 準備好之後 Game 直接把車子搬過去，不必停下來等載入畫面。
 */
export class Ahead {
  level: Level | null = null;
  world: RAPIER.World | null = null;
  barriers = new Set<number>();
  traffic: Traffic | CityTraffic | null = null;
  ready = false;
  failed = false;
  private spot: Landing | null = null;
  private uploads: Object3D[] | null = null;
  private compiling = false;
  private tick = 0;
  private dead = false;
  private readonly sent = new WeakSet<Object3D>();

  constructor(
    /** 辨識用：同一個目的地不重複載入 */
    readonly key: string,
    readonly entry: LevelEntry,
    readonly mode: LevelMode,
    private readonly host: Host,
    /** 車子大概會到哪裡，先把那附近建好 */
    private readonly landing: (level: Level) => Landing | null,
  ) {
    void this.load().catch((err) => {
      console.error(err);
      this.failed = true;
    });
  }

  /** 開車時每個物理步呼叫一次：每次只做一小件事 */
  step(): void {
    const { level, spot } = this;
    if (!level || !spot || this.ready || this.compiling || ++this.tick % 6) return;
    if (this.uploads) {
      if (this.uploads.length) this.host.upload(this.uploads, level);
      else this.ready = true;
      return;
    }
    if (level instanceof CityLevel) {
      const at = new Vector3(spot.x, spot.y, spot.z);
      level.update(0, at, at);
      const loaded = level.stream!.stats().loaded;
      if (!level.ready(spot.x, spot.z) || (loaded < 9 && this.tick < 1800)) return;
    } else if (!level.warm(spot.x, spot.z)) return;
    // 往前移一點而已，附近都已經送上顯示卡
    let fresh = false;
    level.root.traverse((o) => (fresh ||= !!(o as Mesh).geometry && !this.sent.has(o)));
    if (!fresh) {
      this.ready = true;
      return;
    }
    this.compiling = true;
    const { list, compiled } = this.host.prime(level);
    void compiled.then(() => {
      this.compiling = false;
      this.uploads = list.filter((o) => !this.sent.has(o));
      for (const o of this.uploads) this.sent.add(o);
    });
  }

  /** 車子會到的地方改了（一路開過去還沒換）：那附近也要建好 */
  aim(to: Landing): void {
    if (!this.spot || Math.hypot(to.x - this.spot.x, to.z - this.spot.z) < 60) return;
    this.spot = to;
    this.uploads = null;
    this.ready = false;
  }

  /** 沒用到就丟掉 */
  dispose(): void {
    this.dead = true;
    this.traffic?.dispose();
    this.level?.root.removeFromParent();
    this.level?.clear();
    this.world?.free();
    this.level = this.world = this.traffic = null;
    this.ready = false;
  }

  private async load(): Promise<void> {
    const def = await loadLevel(this.entry);
    await this.pause();
    if (this.dead) return;
    const parts = levelParts(def);
    let core = parts.next();
    for (; !core.done; core = parts.next()) {
      await this.pause();
      if (this.dead) return;
    }
    const level = def.city ? new (def.neon ? NeonTown : CityLevel)(def, core.value) : def.neon ? new NeonLevel(def, core.value) : new Level(def, core.value);
    await this.pause();
    for (const steps = level.steps(this.host.quality, this.host.gl); !steps.next().done; ) {
      await this.pause();
      if (this.dead) return level.clear();
    }
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = STEP;
    this.barriers = level.physics(world);
    this.world = world;
    this.level = level;
    await this.pause();
    if (this.dead) return;
    const { quality, traffic } = this.host;
    if (level instanceof CityLevel) this.traffic = new CityTraffic(level.world.city, world, quality.traffic, fleetLook(quality), crowdLook(quality));
    else if (def.motorway && traffic) this.traffic = new Traffic(level.road, def, world, quality.traffic, fleetLook(quality));
    this.spot = this.landing(level);
    if (!this.spot) this.failed = true;
  }

  private pause(): Promise<void> {
    return new Promise((r) => setTimeout(r, 16));
  }
}
