import * as THREE from 'three';
import { clamp, damp } from '../core/math';
import { Mover } from '../crowd/clips';
import { assemble, type Body } from './assemble';
import { HUMAN_LOD } from './DriverVisual';
import { amount, FACES, lookOf, type Look } from './look';
import { bonesOf, skinned } from './measure';
import { Rig } from './rig';
import { dress, loadHelmet, undress, wearHelmet } from './wear';

/** 站著用得到的骨頭（clips.ts 的名稱）；其他骨頭跟著父骨頭走 */
const JOINTS = ['root', 'spine04', 'spine03', 'spine01', 'neck02', 'head', ...['L', 'R'].flatMap((s) => ['clavicle', 'upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist', 'fingers', 'upperleg01', 'upperleg02', 'lowerleg01', 'lowerleg02', 'foot', 'toe1-1'].map((n) => `${n}.${s}`))];
const plain = (n: string) => n.replace('.', '');

/** 站著的人：重心偏一邊、呼吸、眨眼、手指自然彎 */
export class Standing {
  readonly root = new THREE.Group();
  readonly rig: Rig;
  private readonly mover: Mover;
  private readonly lids: THREE.Mesh[];
  private readonly heads: THREE.Mesh[];
  private time = 0;
  private blink = 2;
  private ground = 0;

  constructor(readonly body: Body, readonly look: Look, lines: boolean, private readonly helmet: THREE.Object3D | null) {
    const k = body.height / body.tall;
    body.root.updateMatrixWorld(true);
    this.rig = new Rig(bonesOf(body.root), body.root, k, body.tall);
    const at = (n: string) => this.rig.restAt(n.startsWith('fingers') ? `finger3-1${n.slice(-1)}` : plain(n)).toArray();
    this.mover = new Mover(JOINTS, JOINTS.map(at));
    ({ lids: this.lids, heads: this.heads } = dress(body, look, null, lines));
    body.root.scale.setScalar(k);
    this.root.add(body.root);
    if (helmet) {
      helmet.scale.setScalar(k);
      this.root.add(helmet);
      for (const m of this.heads) m.visible = false;
    }
    // 臀部與大腿有多寬：手放在外側
    const knee = this.rig.restAt('lowerleg01L').y;
    const hip = this.rig.restAt('upperleg01L').y;
    let wide = 0;
    for (const m of skinned(body.root)) {
      const p = m.geometry.attributes.position;
      if (!/^(hair|deco)$/.test((m.material as THREE.Material).name)) for (let i = 0; i < p.count; i++) if (p.getY(i) * k > (knee + hip) / 2 && p.getY(i) * k < hip + 0.08) wide = Math.max(wide, Math.abs(p.getX(i)) * k);
    }
    this.mover.spread = Math.max(0, wide + 0.045 * k - this.rig.restAt('upperarm01L').x - 0.06);
    this.update(0);
    // 鞋底貼著地面（各套鞋子的鞋跟高度不同）
    this.root.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    let low = Infinity;
    for (const m of skinned(body.root)) {
      m.skeleton.update();
      for (let i = 0; i < m.geometry.attributes.position.count; i += 2) low = Math.min(low, m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).y);
    }
    body.root.position.y = this.ground = -low;
  }

  update(dt: number): void {
    const { mover, rig } = this;
    this.time = (this.time + dt / 4.6) % 1;
    mover.pose('stand', this.time);
    mover.rig.solve();
    rig.origin.copy(mover.rig.pos('root'));
    for (const n of JOINTS) if (!n.startsWith('fingers')) rig.set(plain(n), mover.rig.turn(n));
    // 手指：T 字姿勢手心朝下，繞前後軸往下彎
    for (const s of ['L', 'R'] as const) {
      const side = s === 'L' ? 1 : -1;
      for (let f = 1; f <= 5; f++) {
        const q = mover.rig.turn(`wrist.${s}`).clone();
        for (let j = 1; j <= 3; j++) {
          q.multiply(f === 1 ? new THREE.Quaternion().setFromAxisAngle(Y, side * 0.2) : new THREE.Quaternion().setFromAxisAngle(Z, -side * (j === 1 ? 0.14 + f * 0.04 : 0.32)));
          rig.set(`finger${f}-${j}${s}`, q);
        }
      }
    }
    rig.solve();
    rig.apply();
    mover.rig.apply();
    this.blink -= dt;
    if (this.blink < -0.16) this.blink = 2.4 + ((this.time * 977) % 1) * 3;
    const lid = this.blink < 0 ? Math.sin((-this.blink / 0.16) * Math.PI) : 0;
    for (const m of this.lids) m.morphTargetInfluences![0] = lid;
    if (this.helmet) {
      wearHelmet(this.helmet, rig);
      this.helmet.position.y += this.ground;
    }
  }

  /** 兩眼中點的高度（公尺） */
  get eye(): number {
    return this.rig.pos('eyeL').y + this.ground;
  }

  dispose(): void {
    this.root.removeFromParent();
    undress(this.body.root);
  }
}
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

export const SHOTS = ['全身', '上半身', '臉'] as const;
export type Shot = 0 | 1 | 2;

/** 「角色」頁的預覽：站在轉盤上，可以轉、縮放，改了馬上看得到 */
export class Studio {
  readonly root = new THREE.Group();
  person: Standing | null = null;
  shot: Shot = 0;
  private job = 0;
  private code = '';
  private yaw = 0;
  private pitch = 0.05;
  private zoom = 1;
  /** 鏡頭目前的高度與距離，切換時平順移動 */
  private aim: { y: number; span: number } | null = null;

  constructor(private readonly done: () => void) {
    this.root.name = 'studio';
  }

  /** 換成這個角色；連續拉滑桿時只做最後一個 */
  async show(code: string, carLod: number, convert: (root: THREE.Object3D) => void): Promise<void> {
    if (code === this.code) return;
    this.code = code;
    const job = ++this.job;
    const look = lookOf(code);
    const lod = HUMAN_LOD[carLod] ?? 1;
    try {
      const [body, helmet] = await Promise.all([assemble(look, lod), loadHelmet(look, lod)]);
      if (job !== this.job) return undress(body.root);
      const next = new Standing(body, FACES[look.base].id === 'own' && !body.foreign ? { ...look, base: 0 } : look, carLod < 2, helmet);
      convert(next.root);
      this.person?.dispose();
      this.person = next;
      this.root.add(next.root);
      this.done();
    } catch (err) {
      this.code = '';
      console.warn('無法載入角色', err);
    }
  }

  setShot(shot: Shot): void {
    this.shot = shot;
    this.zoom = 1;
  }

  update(dt: number, spin: { x: number; y: number; zoom: number }, camera: THREE.PerspectiveCamera, narrow: boolean): void {
    this.person?.update(dt);
    this.yaw -= spin.x;
    this.pitch = clamp(this.pitch + spin.y, -0.25, 0.9);
    this.zoom = clamp(this.zoom * (1 + spin.zoom * 0.12), 0.45, 1.5);
    const tall = this.person?.body.height ?? 1.66;
    const eye = this.person?.eye ?? 1.52;
    const face = 1 + amount(this.person?.look ?? lookOf(''), 'head') * 0.08;
    const want = [{ y: tall * 0.52, span: tall * 1.24 }, { y: eye - 0.2, span: 0.95 }, { y: eye - 0.005, span: 0.4 * face }][this.shot];
    const a = (this.aim ??= { ...want });
    a.y = damp(a.y, want.y, 9, dt);
    a.span = damp(a.span, want.span * this.zoom, 9, dt);
    // 人放在畫面右邊；直的螢幕選單在下面，人放在上面
    const fov = 26;
    const half = Math.tan((fov * Math.PI) / 360);
    const d = a.span / 2 / half * (narrow ? 1.9 : 1);
    const p = this.root.position;
    const c = Math.cos(this.pitch);
    const at = new THREE.Vector3(p.x, p.y + a.y, p.z);
    const dir = new THREE.Vector3(Math.sin(this.yaw + 0.2) * c, Math.sin(this.pitch), Math.cos(this.yaw + 0.2) * c).applyQuaternion(this.root.quaternion);
    camera.up.set(0, 1, 0);
    camera.position.copy(at).addScaledVector(dir, d);
    camera.lookAt(at);
    camera.fov = fov;
    const shift = narrow ? 0 : half * camera.aspect * d * 0.3;
    camera.translateX(-shift);
    if (narrow) camera.translateY(-half * d * 0.45);
    camera.updateProjectionMatrix();
  }

  dispose(): void {
    this.job++;
    this.person?.dispose();
    this.person = null;
    this.root.removeFromParent();
  }
}
