import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { approach, clamp, damp, smoothstep } from '../core/math';
import type { LookSettings } from '../input/bindings';
import type { LookInput } from '../input/InputManager';
import type { CarVisual } from '../vehicle/CarVisual';
import { bodyBase, type CarSpec } from '../vehicle/cars';
import { LOOK } from '../vehicle/lookMath';
import type { Standing } from './Studio';
import { groundBelow, PACE, roomFor, Walker } from './Walker';

/** 下車、上車各幾秒（不含等車門打開） */
const TIME = 1.45;
/** 車門開到多少才開始動 */
const DOOR = 0.55;
/** 離車身多近可以上車（公尺） */
const REACH = 1.3;
/** 離車多遠就把車停在原地、不再計算（公尺）：那裡的路面可能已經收起來 */
export const AWAY = 110;
const ZOOM = [3.3, 5.6, 2.1];
const UP = new THREE.Vector3(0, 1, 0);

type Side = 'L' | 'R';
const signOf = (s: Side) => (s === 'L' ? 1 : -1);

/** 車門旁邊站得下人的地方（世界座標）；兩邊都被擋住時是 null。駕駛座在左邊，優先 */
export function exits(world: RAPIER.World, car: { car: CarSpec; position: THREE.Vector3; rotation: THREE.Quaternion }, seat: number, tall: number): { side: Side; at: THREE.Vector3 } | null {
  const { halfWidth } = car.car.shape;
  for (const side of ['L', 'R'] as const)
    for (const out of [0.55, 0.38]) {
      const at = new THREE.Vector3(signOf(side) * (halfWidth + out), 0, seat + 0.12).applyQuaternion(car.rotation).add(car.position);
      const y = groundBelow(world, { x: at.x, y: at.y + 0.6, z: at.z }, 2.4);
      if (y === null) continue;
      at.y = y;
      if (roomFor(world, at, tall)) return { side, at };
    }
  return null;
}

/**
 * 下車走動：從坐姿站起來、走路與跑步、第三人稱鏡頭、走回車門邊坐進去。
 * 車子照樣停在路上；人的移動在 Walker。
 */
export class OnFoot {
  readonly walker: Walker;
  /** 現在在做什麼：下車、走動、走到車門邊、上車 */
  state: 'out' | 'walk' | 'approach' | 'in' = 'out';
  private time = 0;
  private door: { side: Side; at: THREE.Vector3 };
  private readonly seated: { turns: Map<string, THREE.Quaternion>; hip: THREE.Vector3 };
  /** 上車時從哪裡、面向哪裡開始 */
  private readonly from = { at: new THREE.Vector3(), yaw: 0 };
  private path: THREE.Vector3[] = [];
  private stride = 0;
  private moving = 0;
  private running = 0;
  private readonly prev = new THREE.Vector3();
  /** 人在畫面上的位置（腳底） */
  readonly pos = new THREE.Vector3();
  private yaw = 0;
  private pitch = 0.16;
  private idle = 9;
  private zoom = 0;
  private distance = 1.8;
  private readonly head = new THREE.Vector3();
  private fresh = true;
  private closed = false;

  constructor(
    private readonly world: RAPIER.World,
    readonly person: Standing,
    private readonly visual: CarVisual,
    private readonly car: { car: CarSpec; position: THREE.Vector3; rotation: THREE.Quaternion; velocity: THREE.Vector3 },
    door: { side: Side; at: THREE.Vector3 },
    private readonly hear: { step(at: THREE.Vector3, run: number): void; door(at: THREE.Vector3, closing: boolean): void },
  ) {
    this.door = door;
    this.seated = visual.driver!.seated;
    const out = this.outward(door.side);
    this.walker = new Walker(world, person.body.height, door.at, out);
    this.pos.copy(door.at);
    this.prev.copy(door.at);
    this.yaw = this.heading;
    visual.doorsOpen = door.side;
    hear.door(this.hinge(), false);
  }

  /** 人還坐在車上（座位上的駕駛照常畫） */
  get seatedNow(): boolean {
    return (this.state === 'out' && this.time <= 0) || (this.state === 'in' && this.time >= TIME);
  }

  get done(): boolean {
    return this.state === 'in' && this.time >= TIME && this.visual.doorAt(this.door.side) < 0.02;
  }

  private get heading(): number {
    const f = new THREE.Vector3(0, 0, 1).applyQuaternion(this.car.rotation);
    return Math.atan2(f.x, f.z);
  }

  /** 背對車子、面向外側 */
  private outward(side: Side): number {
    return this.heading + (signOf(side) * Math.PI) / 2;
  }

  private hinge(): THREE.Vector3 {
    return this.local(signOf(this.door.side) * this.car.car.shape.halfWidth, 0.2, this.seated.hip.z);
  }

  private local(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(x, y, z).applyQuaternion(this.car.rotation).add(this.car.position);
  }

  /** 人在車身座標的位置 */
  private relative(): THREE.Vector3 {
    return new THREE.Vector3().copy(this.walker.pos as THREE.Vector3).sub(this.car.position).applyQuaternion(this.car.rotation.clone().invert());
  }

  /** 走得到車門：在車身旁邊 */
  get near(): boolean {
    if (this.state !== 'walk') return false;
    const p = this.relative();
    const { halfWidth, front, rear } = this.car.car.shape;
    return Math.abs(p.y) < 1.6 && Math.hypot(Math.max(0, Math.abs(p.x) - halfWidth), Math.max(0, p.z - front, rear - p.z)) < REACH;
  }

  get carAway(): number {
    return this.pos.distanceTo(this.car.position);
  }

  /** 上車：繞到車門邊，坐進去。擋住了就回傳 false */
  enter(): boolean {
    if (!this.near) return false;
    const door = exits(this.world, this.car, this.seated.hip.z, this.person.body.height);
    if (!door) return false;
    this.door = door;
    const p = this.relative();
    const { halfWidth, front, rear } = this.car.car.shape;
    const side = signOf(door.side);
    this.path = [];
    const gap = halfWidth + 0.5;
    // 在車子另一邊：由近的那一端繞過去
    if (p.x * side < halfWidth) {
      const end = p.z > (front + rear) / 2 ? front + 0.5 : rear - 0.5;
      if (p.x * side < -halfWidth * 0.9 && p.z < front && p.z > rear) this.path.push(this.local(-side * gap, 0, end));
      this.path.push(this.local(side * gap, 0, end));
    }
    this.path.push(door.at);
    this.state = 'approach';
    this.time = 0;
    return true;
  }

  cycleZoom(): void {
    this.zoom = (this.zoom + 1) % ZOOM.length;
  }

  /** 每個物理步 */
  step(dt: number, input: { x: number; y: number; run: boolean }, floor: (x: number, z: number) => number | null): void {
    const { walker } = this;
    this.prev.copy(walker.pos as THREE.Vector3);
    if (this.state === 'walk') {
      const l = Math.hypot(input.x, input.y);
      const v = l < 0.08 ? 0 : input.run ? PACE.run : PACE.walk * Math.min(1, 0.35 + l * 0.65);
      const [s, c] = [Math.sin(this.yaw), Math.cos(this.yaw)];
      const [x, z] = [input.x / (l || 1), input.y / (l || 1)];
      // 畫面的右方是 −X（面向 +Z 時）
      walker.step(dt, (s * z - c * x) * v, (c * z + s * x) * v, floor);
      // 車門：走開後自己關上
      if (!this.closed && this.time > 0.5) this.shut();
      this.time += dt;
    } else if (this.state === 'approach') {
      this.time += dt;
      const to = this.path[0];
      const [dx, dz] = [to.x - walker.pos.x, to.z - walker.pos.z];
      const d = Math.hypot(dx, dz);
      if (d < (this.path.length > 1 ? 0.3 : 0.14)) this.path.shift();
      else {
        const v = Math.min(this.path.length > 1 ? 2.4 : 1.6, d * 6);
        walker.step(dt, (dx / d) * v, (dz / d) * v, floor);
      }
      if (!this.path.length || this.time > 7) this.board();
    } else walker.velocity.x = walker.velocity.z = 0;
  }

  private shut(): void {
    this.closed = true;
    this.visual.doorsOpen = false;
  }

  private board(): void {
    this.state = 'in';
    this.time = -0.45; // 先開門、轉身
    this.from.at.copy(this.walker.pos as THREE.Vector3);
    this.from.yaw = this.walker.yaw;
    if (this.visual.doorsOpen !== this.door.side) this.hear.door(this.hinge(), false);
    this.visual.doorsOpen = this.door.side;
    this.closed = false;
  }

  /** 每幀：動作與位置 */
  render(dt: number, alpha: number): void {
    const { walker, person, visual } = this;
    const { root } = person;
    const was = visual.doorAt(this.door.side);
    if (this.closed && was > 0 && was < dt / 0.9 + 0.001) this.hear.door(this.hinge(), true);
    if (this.state === 'out' || this.state === 'in') {
      const open = was > DOOR || !visual.hasDoors;
      if (this.state === 'out') {
        if (open) this.time += dt;
        this.transfer(clamp(this.time / TIME, 0, 1));
        if (this.time >= TIME) {
          this.state = 'walk';
          this.time = 0;
        }
      } else {
        if (this.time < 0) this.time = Math.min(open ? 1 : -0.001, this.time + dt);
        else this.time += dt;
        this.transfer(1 - clamp(this.time / TIME, 0, 1));
        if (this.time >= TIME && !this.closed) this.shut();
      }
      root.visible = !this.seatedNow;
      return;
    }
    person.sit = null;
    root.visible = true;
    const y = this.pos.y;
    this.pos.lerpVectors(this.prev, walker.pos as THREE.Vector3, alpha);
    // 踏上緣石時不要整個人彈一下
    if (Math.abs(this.pos.y - y) < 0.5) this.pos.y = damp(y, this.pos.y, 22, dt);
    root.position.copy(this.pos);
    root.quaternion.setFromAxisAngle(UP, walker.yaw);
    const v = walker.speed;
    this.moving = damp(this.moving, smoothstep(0.1, 0.9, v), 12, dt);
    this.running = damp(this.running, smoothstep(2.1, 3.6, v), 8, dt);
    const { stride } = person;
    const cycle = stride.walk + (stride.run - stride.walk) * this.running;
    const before = this.stride;
    this.stride = (this.stride + (v * dt) / cycle) % 1;
    person.motion = [{ clip: 'stand', t: 0, weight: 1 - this.moving }, { clip: 'walk', t: this.stride, weight: this.moving * (1 - this.running) }, { clip: 'run', t: this.stride, weight: this.moving * this.running }];
    person.update(dt);
    if (v > 0.3 && Math.floor(before * 2) !== Math.floor(this.stride * 2) && walker.grounded) this.hear.step(this.pos, this.running);
  }

  /** 坐姿與站姿之間：k = 0 坐在座位上，1 站在車門外 */
  private transfer(k: number): void {
    const { person, car, seated, door } = this;
    const open = !!car.car.shape.open || !this.visual.hasDoors;
    const side = signOf(door.side);
    // 先把腳轉出車外，再彎腰站起來
    const turn = smoothstep(0, 0.48, k);
    const rise = open ? smoothstep(0.1, 0.62, k) : smoothstep(0.42, 1, k);
    const shift = open ? smoothstep(0.42, 1, k) : smoothstep(0.26, 0.9, k);
    const pose = smoothstep(0.34, 1, k);
    person.motion = [{ clip: 'stand', t: 0, weight: 1 }];
    person.sit = null;
    const base = bodyBase(car.car);
    const seat = this.local(seated.hip.x, seated.hip.y + base, seated.hip.z);
    const up = person.rig.restAt('root').y * 0.985;
    const feet = this.state === 'in' ? this.from.at : door.at;
    const end = new THREE.Vector3(feet.x, feet.y + up + person.ground, feet.z);
    const hip = new THREE.Vector3(seat.x + (end.x - seat.x) * shift, seat.y + (end.y - seat.y) * rise, seat.z + (end.z - seat.z) * shift);
    if (open) hip.y += Math.sin(Math.PI * smoothstep(0.1, 0.95, k)) * (this.visual.hasDoors ? 0.06 : 0.3);
    // 站起來時車身的傾斜慢慢不見
    const yaw = new THREE.Quaternion().setFromAxisAngle(UP, this.outward(door.side));
    const inside = car.rotation.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, side * turn * (Math.PI / 2)));
    const q = inside.slerp(yaw, pose);
    if (this.state === 'in' && this.time < 0) {
      const a = smoothstep(-0.45, 0, this.time);
      q.slerpQuaternions(new THREE.Quaternion().setFromAxisAngle(UP, this.from.yaw), yaw, a);
    }
    person.sit = { turns: seated.turns, k: pose, hip: new THREE.Vector3(0, up, 0), lean: open ? 0.15 * Math.sin(Math.PI * k) : 0.85 * Math.sin(Math.PI * smoothstep(0.2, 1, k)) };
    person.update(0);
    const { root } = person;
    root.quaternion.copy(q);
    root.position.copy(hip).sub(new THREE.Vector3(0, up + person.ground, 0).applyQuaternion(q));
    this.pos.set(hip.x, feet.y + (hip.y - end.y) * 0.4, hip.z);
    this.walker.yaw = this.outward(door.side);
  }

  /** 第三人稱鏡頭：繞著人轉，被擋住就靠近。clear 回傳前面多少比例沒有東西擋住 */
  camera(dt: number, cam: THREE.PerspectiveCamera, input: LookInput, s: LookSettings, clear: (from: THREE.Vector3, to: THREE.Vector3) => number): void {
    const { walker } = this;
    if (input.by) {
      this.idle = 0;
      this.yaw -= input.x * LOOK.rateX * s.x * dt;
      this.pitch = clamp(this.pitch - input.y * LOOK.rateY * s.y * dt, -0.45, 1.25);
    } else this.idle += dt;
    // 走了一陣子沒有轉視角：鏡頭慢慢繞到背後
    if (this.state === 'walk' && s.returnDelay > 0 && this.idle > s.returnDelay && walker.speed > 0.6) {
      const d = Math.atan2(Math.sin(walker.yaw - this.yaw), Math.cos(walker.yaw - this.yaw));
      // 往鏡頭走過來時不轉，不然會一直打轉
      if (Math.abs(d) < 2.3) this.yaw += d * (1 - Math.exp(-dt * 0.9 * Math.min(1, walker.speed / 2)));
      this.pitch = damp(this.pitch, 0.16, 0.7, dt);
    }
    const tall = this.person.body.height;
    const near = ZOOM[this.zoom];
    const eye = new THREE.Vector3(this.pos.x, this.pos.y + tall * (near < 3 ? 0.88 : 0.8), this.pos.z);
    if (this.fresh) this.head.copy(eye);
    this.head.x = eye.x;
    this.head.z = eye.z;
    this.head.y = damp(this.head.y, eye.y, 12, dt);
    const c = Math.cos(this.pitch);
    const back = input.back ? Math.PI : 0;
    const dir = new THREE.Vector3(-Math.sin(this.yaw + back) * c, Math.sin(this.pitch), -Math.cos(this.yaw + back) * c);
    const want = near + this.running * 0.5;
    const free = clear(this.head, this.head.clone().addScaledVector(dir, want + 0.25)) * (want + 0.25) - 0.25;
    const room = clamp(free, 0.35, want);
    this.distance = this.fresh || room < this.distance ? Math.min(room, this.fresh ? room : approach(this.distance, room, dt * 30)) : damp(this.distance, room, 3.5, dt);
    this.fresh = false;
    cam.up.set(0, 1, 0);
    cam.position.copy(this.head).addScaledVector(dir, this.distance);
    cam.lookAt(this.head);
    cam.fov = 55 + this.running * 4;
    cam.updateProjectionMatrix();
    // 鏡頭被擠到背上時不要畫出頭的裡面
    if (this.distance < 0.55) this.person.root.visible = false;
  }

  dispose(): void {
    this.walker.dispose();
    this.person.dispose();
    this.visual.doorsOpen = false;
    if (this.visual.driver) this.visual.driver.away = false;
  }
}
