import * as THREE from 'three';
import { lightOf, walkOf, type Light } from './junctions';
import { SIGNAL_LAMPS, type CityKit } from './kit';
import type { Post, Spots } from './tile';

const COLOR = { red: 0xff2414, yellow: 0xffb010, green: 0x18f070 } as const;
/** 左轉箭頭、行人燈在桿子上的位置（桿子的本地座標） */
const ARROW = [-2.02, 5.6] as const;
const WALK_Y = 2.62;
/** 行人燈只在這個距離內更新 */
const NEAR = 130;

const CELL = 64;
/** 行人燈的圖：0～9、站著的紅人、走路的綠人四格 */
function atlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = CELL * 16;
  c.height = CELL;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.strokeStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `bold ${CELL * 0.98}px "Arial Narrow", Arial, sans-serif`;
  for (let i = 0; i < 10; i++) g.fillText(String(i), CELL * (i + 0.5), CELL * 0.56, CELL * 0.8);
  g.lineCap = g.lineJoin = 'round';
  g.lineWidth = CELL * 0.11;
  const man = (i: number, lines: number[][]) => {
    const at = (x: number, y: number): [number, number] => [CELL * (i + 0.5 + x), CELL * y];
    g.beginPath();
    g.arc(...at(0.02, 0.15), CELL * 0.085, 0, Math.PI * 2);
    g.fill();
    for (const l of lines) {
      g.beginPath();
      for (let k = 0; k < l.length; k += 2) g.lineTo(...at(l[k], l[k + 1]));
      g.stroke();
    }
  };
  man(10, [[0, 0.32, 0, 0.6], [-0.08, 0.6, -0.08, 0.92], [0.08, 0.6, 0.08, 0.92], [0, 0.33, -0.17, 0.45, -0.17, 0.62], [0, 0.33, 0.17, 0.45, 0.17, 0.62]]);
  // 小綠人走路的四格
  for (const [i, k] of [0.24, 0.1, -0.08, 0.12].entries()) {
    const s = Math.abs(k);
    man(11 + i, [[0, 0.32, -0.02, 0.6], [-0.02, 0.6, k * 0.6 + 0.05, 0.75, k, 0.93], [-0.02, 0.6, -k * 0.3 + 0.06, 0.76, -k, 0.9], [0, 0.34, -k * 0.7, 0.47, -k * 0.7 + s * 0.5, 0.58], [0, 0.34, k * 0.7, 0.48, k * 0.7 + s * 0.5, 0.56]]);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 整個城市共用的材質與形狀 */
export class SignalKit {
  readonly glyphs: THREE.MeshBasicMaterial;
  readonly quad = new THREE.PlaneGeometry(1, 1);
  readonly arrow: THREE.ShapeGeometry;
  readonly plate = new THREE.BoxGeometry(0.46, 0.44, 0.2);
  readonly box = new THREE.BoxGeometry(0.16, 0.66, 0.36);
  readonly dark = new THREE.MeshStandardMaterial({ color: 0x1c2422, roughness: 0.7 });
  constructor() {
    const s = new THREE.Shape();
    for (const [i, [x, y]] of [[-0.13, 0], [0, 0.12], [0, 0.045], [0.13, 0.045], [0.13, -0.045], [0, -0.045], [0, -0.12]].entries()) i ? s.lineTo(x, y) : s.moveTo(x, y);
    this.arrow = new THREE.ShapeGeometry(s);
    this.glyphs = new THREE.MeshBasicMaterial({ map: atlas(), transparent: true, depthWrite: false, toneMapped: false });
    // 每個實例各用圖上的一格
    this.glyphs.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aCell;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = vec2((uv.x + aCell) / 16.0, uv.y);');
    };
  }
  dispose(): void {
    this.glyphs.map!.dispose();
    for (const o of [this.glyphs, this.quad, this.arrow, this.plate, this.box, this.dark]) o.dispose();
  }
}

/** 一格街區的號誌燈：三色燈、左轉箭頭、行人倒數 */
export class SignalLights {
  private readonly lamps: THREE.InstancedMesh;
  private readonly arrows: THREE.InstancedMesh | null = null;
  private readonly walks: THREE.InstancedMesh;
  private readonly turning: number[] = [];
  private readonly cells: THREE.InstancedBufferAttribute;
  private state = '';
  private signs = '';

  constructor(g: THREE.Group, kit: CityKit, shared: SignalKit, private readonly data: Spots, private readonly posts: Post[], private readonly gone: (i: number) => boolean) {
    const n = posts.length;
    const m = new THREE.Matrix4();
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, count: number) => {
      const o = new THREE.InstancedMesh(geo, mat, count);
      geo.userData.shared = true;
      o.userData.timer = '街景';
      g.add(o);
      return o;
    };
    this.lamps = add(kit.geo.bulb, kit.bulbs, n);
    this.lamps.setColorAt(0, new THREE.Color());
    for (let i = 0; i < n; i++) this.lamps.setMatrixAt(i, this.at(m, i, ...SIGNAL_LAMPS.green));
    this.lamps.computeBoundingSphere();
    posts.forEach((p, i) => p.approach.arrow && this.turning.push(i));
    if (this.turning.length) {
      const plates = add(shared.plate, shared.dark, this.turning.length);
      this.arrows = add(shared.arrow, kit.bulbs, this.turning.length);
      this.arrows.setColorAt(0, new THREE.Color());
      this.turning.forEach((i, k) => {
        plates.setMatrixAt(k, this.at(m, i, ARROW[0], ARROW[1], 0.05));
        this.arrows!.setMatrixAt(k, this.at(m, i, ARROW[0], ARROW[1], 0.16));
      });
      plates.computeBoundingSphere();
      this.arrows.computeBoundingSphere();
    }
    // 行人燈朝向馬路對面
    const boxes = add(shared.box, shared.dark, n);
    const quad = shared.quad.clone();
    this.cells = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 1);
    quad.setAttribute('aCell', this.cells);
    this.walks = new THREE.InstancedMesh(quad, shared.glyphs, n * 3);
    this.walks.userData.timer = '街景';
    this.walks.setColorAt(0, new THREE.Color());
    g.add(this.walks);
    const face = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
    for (let i = 0; i < n; i++) {
      boxes.setMatrixAt(i, this.at(m, i, -0.16, WALK_Y, 0));
      for (const [k, [z, y, s]] of ([[-0.075, 0.17, 0.2], [0.075, 0.17, 0.2], [0, -0.14, 0.32]] as const).entries())
        this.walks.setMatrixAt(i * 3 + k, this.at(m, i, -0.245, WALK_Y + y, z).multiply(face).scale(new THREE.Vector3(k < 2 ? s * 0.8 : s, k < 2 ? s * 1.3 : s, 1)));
    }
    boxes.computeBoundingSphere();
    this.walks.computeBoundingSphere();
  }

  private at(m: THREE.Matrix4, i: number, x: number, y: number, z: number): THREE.Matrix4 {
    const [px, py, pz, yaw] = this.data.subarray(i * 5, i * 5 + 4);
    return m.makeRotationY(yaw).setPosition(px + x * Math.cos(yaw) + z * Math.sin(yaw), py + y, pz - x * Math.sin(yaw) + z * Math.cos(yaw));
  }

  /** 狀態改變才重寫；near：鏡頭附近才更新行人燈 */
  update(clock: number, hour: number, eye: THREE.Vector3): void {
    const blink = clock % 1 < 0.5;
    const gone = this.posts.map((_, i) => this.gone(i));
    const main = this.posts.map((p) => lightOf(p.junction, p.approach, 'straight', clock, hour));
    const left = this.turning.map((i) => lightOf(this.posts[i].junction, this.posts[i].approach, 'left', clock, hour) === 'green');
    const on = (l: Light) => !l.startsWith('flash') || blink;
    const state = main.map((l, i) => (gone[i] ? '-' : on(l) ? l.slice(-3) : '.')).join('') + left.map(Number).join('');
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    const none = new THREE.Matrix4().makeScale(0, 0, 0);
    if (state !== this.state) {
      this.state = state;
      main.forEach((l, i) => {
        const k = l.replace('flash-', '') as keyof typeof COLOR;
        this.lamps.setMatrixAt(i, gone[i] || !on(l) ? none : this.at(m, i, ...(SIGNAL_LAMPS[k] as readonly [number, number, number])).scale(new THREE.Vector3(1, 1, 0.35)));
        this.lamps.setColorAt(i, c.set(COLOR[k]).multiplyScalar(1.5));
      });
      this.turning.forEach((i, k) => {
        this.arrows!.setColorAt(k, c.set(COLOR.green).multiplyScalar(left[k] ? 1.5 : 0.03));
        if (gone[i]) this.arrows!.setMatrixAt(k, none);
      });
      for (const o of [this.lamps, this.arrows]) if (o) o.instanceMatrix.needsUpdate = o.instanceColor!.needsUpdate = true;
    }
    const s = this.walks.boundingSphere!;
    this.walks.visible = Math.hypot(s.center.x - eye.x, s.center.z - eye.z) < NEAR + s.radius;
    if (!this.walks.visible) return;
    const walk = this.posts.map((p) => walkOf(p.junction, p.leg, clock, hour));
    // 快結束時小綠人跑得比較快
    const frame = (w: (typeof walk)[number]) => Math.floor(clock * (w.left < 7 ? 8 : 4)) % 4;
    const signs = walk.map((w, i) => (gone[i] || w.off ? '-' : `${w.go ? frame(w) : 'r'}${Math.ceil(w.left)}`)).join();
    if (signs === this.signs) return;
    this.signs = signs;
    walk.forEach((w, i) => {
      const t = Math.min(99, Math.ceil(w.left));
      const dark = gone[i] || w.off;
      c.set(w.go ? COLOR.green : COLOR.red).multiplyScalar(dark ? 0 : 1.8);
      for (const [k, cell] of [Math.floor(t / 10), t % 10, w.go ? 11 + frame(w) : 10].entries()) {
        this.cells.setX(i * 3 + k, cell);
        this.walks.setColorAt(i * 3 + k, c);
      }
    });
    this.cells.needsUpdate = this.walks.instanceColor!.needsUpdate = true;
  }
}
