import type RAPIER from '@dimforge/rapier3d-compat';
import { CityLevel } from '../city/CityLevel';
import { CityTraffic, type PlayerCar, type Walker } from '../city/CityTraffic';
import { clamp } from '../core/math';
import type { DriveInput } from '../input/bindings';
import type { Level } from '../levels/Level';
import { Traffic, type RoadPlayer } from '../traffic/Traffic';
import type { VehicleSim } from '../vehicle/VehicleSim';
import { cruise, guard, Hands, leadOf, PILOT_STYLES, type Me, type Obstacle, type PilotStyle } from './pilot';

/** off：自己開；auto：全自動；cruise：定速跟車（方向盤自己握） */
export type PilotMode = 'off' | 'auto' | 'cruise';

/** 每一步由 Game 給：現在的車、路、車流 */
export interface Scene {
  car: VehicleSim;
  world: RAPIER.World;
  level: Level;
  traffic: Traffic | CityTraffic | null;
  /** 玩家登記給車流的樣子 */
  box: PlayerCar;
  road: RoadPlayer;
  input: DriveInput;
  hour: number;
  /** 路線關卡的速限（km/h） */
  limit: number;
  /** 要先靠到哪個車道（快要下交流道）；null 不指定 */
  wish: number | null;
  style: PilotStyle;
  aeb: boolean;
}

/** 手動介入的門檻：方向盤、煞車 */
const GRAB = { steer: 0.3, time: 0.12, brake: 0.15 };
/** 找不到路多久就交還給玩家（秒） */
const LOST = 2;

/**
 * 輔助駕駛：全自動、定速跟車、自動緊急煞車。
 * 判斷沿用 AI 車流的那一套（影子車），油門、煞車、方向盤由 Hands 操作，車子還是真正的物理。
 */
export class Copilot {
  mode: PilotMode = 'off';
  /** 定速的速度（m/s） */
  set = 0;
  /** 全自動：速限的幾倍（玩家另外調整的部分） */
  extra = 1;
  /** 自動緊急煞車正在作用 */
  saving = false;
  private readonly hands = new Hands();
  private net: Traffic | CityTraffic | null = null;
  private road: unknown = null;
  private solo: { level: Level; road: unknown; traffic: Traffic } | null = null;
  private lost = 0;
  /** 動不了多久、倒車調整過幾次 */
  private stuck = 0;
  private leaving = false;
  private tries = 0;
  private back: { time: number; steer: number } | null = null;
  private grabbed = 0;
  private rest = 0;
  private why = '';
  private signal = 0;
  private aim = 0;

  constructor(
    private readonly say: (text: string) => void,
    /** 開始或結束：變速箱要換成自排、換回來 */
    private readonly changed: (on: boolean) => void,
  ) {}

  /** 畫面上的一行字；沒有作用時是空字串 */
  get label(): string {
    const kmh = (v: number) => Math.round(v * 3.6);
    if (this.mode === 'cruise') return `定速跟車　${kmh(this.set)} km/h${this.why ? `　${this.why}` : ''}`;
    if (this.mode === 'auto') return `自動駕駛　${this.signal ? (this.signal < 0 ? '← ' : '→ ') : ''}${this.why || '巡航'}　${kmh(this.aim)} km/h${this.extra === 1 ? '' : `（速限 ${Math.round(this.extra * 100)}%）`}`;
    return '';
  }

  toggle(mode: 'auto' | 'cruise', s: Scene): void {
    if (this.mode === mode) return this.off(mode === 'auto' ? '自動駕駛關閉' : '定速跟車關閉');
    if (s.car.uprightness < 0.7) return this.say('車子翻了，先回到路上');
    this.rest = s.input.direct ? s.input.steer : 0;
    this.grabbed = this.lost = 0;
    if (mode === 'auto') {
      const no = this.board(s, true);
      if (no === 'off' && this.leave(s)) this.leaving = true;
      else if (no) return this.say(no === 'off' ? '先把車開到路上，再打開自動駕駛' : '這裡是逆向，先把車頭轉過來');
      this.extra = 1;
      const level = s.level;
      this.say(`自動駕駛開啟${level instanceof CityLevel ? (level.guiding ? `：${level.goal ? `前往${level.goal.name}` : '照導航路線開'}` : '：沒有導航，沿著路一直開') : ''}。轉方向盤或踩煞車就還給你`);
    } else {
      this.drop();
      this.set = clamp(Math.round((Math.abs(s.car.speed) * 3.6) / 5) * 5, 30, 400) / 3.6;
      this.say(`定速跟車 ${Math.round(this.set * 3.6)} km/h，方向盤由你控制。踩煞車就關閉`);
    }
    this.why = '';
    this.hands.reset(s.car.speed);
    const was = this.mode;
    this.mode = mode;
    if (was === 'off') this.changed(true);
  }

  off(text = ''): void {
    if (this.mode === 'off') return;
    this.mode = 'off';
    this.drop();
    this.changed(false);
    if (text) this.say(text);
  }

  /** 加減速度：定速 5 km/h、全自動是速限的 5% */
  nudge(dir: 1 | -1): void {
    if (this.mode === 'cruise') this.set = clamp(this.set * 3.6 + dir * 5, 10, 400) / 3.6;
    else this.extra = clamp(Math.round((this.extra + dir * 0.05) * 20) / 20, 0.5, 2);
  }

  /** 每個物理步：回傳真正要給車子的輸入 */
  drive(s: Scene, dt: number): DriveInput {
    const { input, car } = s;
    this.saving = false;
    if (this.mode !== 'off') {
      const pull = Math.abs(input.steer - this.rest) > GRAB.steer;
      this.grabbed = pull ? this.grabbed + dt : 0;
      if (input.brake > GRAB.brake || input.handbrake || (this.mode === 'auto' && this.grabbed > GRAB.time)) this.off('換你開');
    }
    if (this.mode === 'auto') {
      const out = this.auto(s, dt);
      if (out) return out;
    } else if (this.mode === 'cruise') {
      const me = meOf(s);
      const lead = leadOf(me, obstacles(s), clamp(me.v * 4 + 15, 20, 160), 0.2);
      this.why = lead && lead.v < this.set ? '跟車' : '';
      const a = cruise(me.v, this.set, lead, PILOT_STYLES[s.style].gap);
      const out = this.hands.drive(car, me.yaw, NONE, 0, a, dt);
      return this.save(s, me, { ...out, steer: input.steer, direct: input.direct, throttle: Math.max(out.throttle, input.throttle) });
    }
    return s.aeb ? this.save(s, meOf(s), input) : input;
  }

  /** 自動緊急煞車 */
  private save(s: Scene, me: Me, out: DriveInput): DriveInput {
    if (!s.aeb || me.v < 2.5 || !guard(me, obstacles(s), s.car.gripScale)) return out;
    this.saving = true;
    return { ...out, throttle: 0, brake: 1, handbrake: false };
  }

  private auto(s: Scene, dt: number): DriveInput | null {
    const { traffic, level, car } = s;
    const now = traffic ?? this.net;
    const city = now instanceof CityTraffic ? now : null;
    if (this.leaving) {
      const out = this.driveOut(s, dt);
      if (out) return out;
    }
    // 換了地圖、導航重新規劃、離開原本的路徑：重新上路
    if (!this.net || (traffic && traffic !== this.net) || level.road !== this.road || city?.adrift || !now?.pilot) {
      const no = this.board(s, false);
      this.lost = no ? this.lost + dt : 0;
      if (this.lost > LOST) {
        this.off('找不到路，換你開');
        return null;
      }
      if (no) {
        this.why = '找路';
        return this.hands.drive(car, s.box.yaw!, NONE, 0, -2, dt);
      }
    }
    if (this.back) return this.reverse(s, this.back, dt);
    const nerve = PILOT_STYLES[s.style].nerve * this.extra;
    const net = this.net!;
    let pedal: number;
    let path: Float32Array;
    let points: number;
    if (net instanceof CityTraffic) {
      const v = net.pilot!;
      v.nerve = nerve;
      [pedal, path, points] = [v.a, v.path, v.points];
      [this.why, this.signal, this.aim] = [v.why, v.signal, v.target];
      if (v.why === '抵達目的地' && v.v < 0.2 && v.wait > 0.5) {
        this.off('已抵達，自動駕駛關閉');
        return { ...this.hands.drive(car, s.box.yaw!, path, 0, -2, dt), handbrake: true };
      }
    } else {
      const v = net.pilot!;
      v.v0 = (s.limit / 3.6) * nerve;
      net.wish = s.wish;
      if (this.solo?.traffic === net) net.step(dt, s.hour, s.road);
      [pedal, path, points] = [v.a, net.path, 46];
      [this.why, this.signal, this.aim] = [v.why, v.target === v.pos ? 0 : v.target > v.pos ? 1 : -1, v.aim];
      if (v.why === '路的盡頭' && v.v < 0.3) {
        this.off('到終點了，自動駕駛關閉');
        return null;
      }
    }
    // 第一次判斷之前還沒有路徑
    if (!points || (path[3] === 0 && path[0] === 0 && path[2] === 0)) return this.hands.drive(car, s.box.yaw!, NONE, 0, 0, dt);
    const out = this.hands.drive(car, s.box.yaw!, path, points, pedal, dt);
    // 想往前卻動不了（彎太急、頂到東西）：倒車調整一下再走
    this.stuck = pedal > 0.25 && Math.abs(car.speed) < 0.25 && s.input.throttle < 0.1 ? this.stuck + dt : Math.max(0, this.stuck - dt * 0.5);
    if (car.speed > 4) this.tries = 0;
    if (this.stuck > 2.5) {
      this.stuck = 0;
      if (++this.tries > 5) {
        this.off('前面過不去，換你開');
        return null;
      }
      this.back = { time: 3.2, steer: -Math.sign(out.steer) * Math.min(1, Math.abs(out.steer) * 2) };
    }
    // 玩家踩油門可以再快一點，不用關掉
    if (s.input.throttle > 0.1) Object.assign(out, { throttle: Math.max(out.throttle, s.input.throttle), brake: 0, handbrake: false });
    return out;
  }

  /** 還在車庫裡（或路旁）：導航路線從腳下開始，就照著開出去。回傳路徑，開不出去是 null */
  private leave({ level, box }: Scene): Float32Array | null {
    if (!(level instanceof CityLevel)) return null;
    const { road, world } = level;
    const q = road.nearest(box.x, box.z);
    const dir = q.sample.fx * Math.sin(box.yaw!) + q.sample.fz * Math.cos(box.yaw!);
    if (Math.hypot(box.x - q.sample.x, box.z - q.sample.z) > 2.5 || dir < 0.3) return null;
    const per = road.length / road.segments;
    const path = new Float32Array(24 * 5);
    for (let i = 0; i < 24; i++) {
      const p = road.at(Math.min(road.segments, q.index + Math.round(i / per)));
      const on = world.city.nearest(p.x, p.z, p.y, 6);
      // 到了路上就靠右
      const off = on && on.distance < 1 ? (on.edge.oneway ? 0 : Math.min(on.half * 0.5, 1.8)) : 0;
      path.set([p.x + p.rx * off, p.y, p.z + p.rz * off, Math.atan2(p.fx, p.fz), i], i * 5);
    }
    return path;
  }

  /** 慢慢開出車庫；車頭順著路了就交給一般的自動駕駛 */
  private driveOut(s: Scene, dt: number): DriveInput | null {
    const { box, car, level } = s;
    const city = (level as CityLevel).world.city;
    const q = city.nearest(box.x, box.z, box.y, 12);
    if (q && q.distance < q.half && Math.abs(Math.sin(box.yaw!) * q.dx + Math.cos(box.yaw!) * q.dz) > 0.85) {
      this.leaving = false;
      return null;
    }
    const path = this.leave(s);
    if (!path) {
      this.leaving = false;
      return null;
    }
    const me = meOf(s);
    const a = cruise(me.v, 2.6, leadOf(me, obstacles(s), 12, 0.3, true), 1.5);
    [this.why, this.aim, this.signal] = ['開出車庫', 2.6, 0];
    return this.hands.drive(car, box.yaw!, path, 24, a, dt);
  }

  /** 倒車：後面有東西就停 */
  private reverse(s: Scene, back: { time: number; steer: number }, dt: number): DriveInput {
    const { car } = s;
    const me = meOf(s);
    this.why = '倒車調整';
    back.time -= dt;
    const blocked = leadOf({ ...me, yaw: me.yaw + Math.PI, v: 0, yawRate: 0 }, obstacles(s), 1.6, 0.1);
    if (back.time < 0.5 || blocked) {
      if (Math.abs(car.speed) < 0.2 || back.time < 0) {
        this.back = null;
        this.road = null; // 從新的位置重新上路
        this.hands.reset(0);
      }
      return { throttle: 0, brake: 0, steer: 0, handbrake: true, clutch: 0, direct: true };
    }
    return { throttle: 0, brake: car.speed > -1.8 ? 0.35 : 0, steer: back.steer, handbrake: false, clutch: 0, direct: true };
  }

  private drop(): void {
    if (this.net) this.net.pilot = null;
    this.net = null;
    this.road = null;
    this.solo?.traffic.dispose();
    this.solo = null;
    this.signal = this.stuck = this.tries = 0;
    this.back = null;
    this.leaving = false;
  }

  /** 在現在這條路上登記影子車。plan：重新規劃導航（剛打開時，從車頭的方向出發） */
  private board(s: Scene, plan: boolean): '' | 'off' | 'wrong' {
    const { level, traffic } = s;
    if (this.net && this.net !== traffic && this.net !== this.solo?.traffic) this.net.pilot = null;
    if (traffic instanceof CityTraffic) {
      if (!(level instanceof CityLevel)) {
        this.net = traffic;
        this.road = level.road;
        return traffic.board(s.box, null, null);
      }
      level.heading = s.box.yaw;
      if (plan && level.guiding && level.shoulder(s.box.x, s.box.y, s.box.z) < 1) level.navigate(level.goal, s.car.position);
      this.net = traffic;
      this.road = level.road;
      const { steps, finish } = level.world;
      return traffic.board(s.box, level.guiding ? steps : null, level.guiding ? finish : null);
    }
    let net = traffic;
    if (!net) {
      // 沒有車流（設定關掉、測試環道）：自己準備一份空的，只用來看路
      if (this.solo?.road !== level.road) {
        this.solo?.traffic.dispose();
        const empty = new Traffic(level.road, level.def, s.world, 0);
        empty.vacant = true;
        this.solo = { level, road: level.road, traffic: empty };
      }
      net = this.solo!.traffic;
    }
    this.net = net;
    this.road = level.road;
    const no = net.board(s.road);
    if (!no && net === this.solo?.traffic) net.step(1 / 120, s.hour, s.road);
    return no;
  }
}

const NONE = new Float32Array(0);

function meOf({ box, car }: Scene): Me {
  return { x: box.x, y: box.y, z: box.z, yaw: box.yaw!, hl: box.length! / 2, hw: box.width! / 2, v: car.speed, yawRate: car.yawRate };
}

function obstacles({ traffic, level }: Scene): Obstacle[] {
  const out: Obstacle[] = [];
  const add = (p: { x: number; y: number; z: number; yaw: number }, v: number, hl: number, hw: number) => out.push({ x: p.x, y: p.y, z: p.z, yaw: p.yaw, hl, hw, vx: Math.sin(p.yaw) * v, vz: Math.cos(p.yaw) * v });
  if (traffic instanceof CityTraffic) for (const o of traffic.vehicles) add(o.pose, o.v, o.length / 2, o.width / 2);
  else if (traffic) for (const o of traffic.vehicles) {
    const [l, w] = traffic.sizeOf(o);
    add(o.at, o.v, l / 2, w / 2);
  }
  if (level instanceof CityLevel) for (const w of level.walkers as readonly Walker[]) out.push({ ...w, yaw: 0, hl: 0.35, hw: 0.35 });
  return out;
}
