import * as THREE from 'three';
import { setTraffic } from '../traffic/baked';
import { checkModels } from '../traffic/modelCheck';
import { MODEL_LIST, MODELS } from '../traffic/models';
import { checkDriver } from '../driver/check';
import { buildCar } from './buildCar';
import { CARS, groundOf, type CarSpec } from './cars';
import { checkPairs, checkWheels, dressed } from './custom/check';
import { FIELDS, randomBuild } from './custom/parts';
import { modelPath, parseGlbCar } from './glbCar';

/**
 * 車輛模型的穿模檢查（npm run scan-cars；tests/carCheck.test.ts 要求紅色 0）。
 * 不用畫面：組出車身，在車身座標裡檢查
 * - 輪胎：壓縮 3 cm（紅）、8 cm（黃）時（前輪含打滿方向）不可插進車身外殼
 * - 排氣管：尾端要露出後保險桿，數量要和噴火的節點一致
 * - 內裝：座椅、儀表板、方向盤、防滾籠不可穿出車身側面與車頂
 * - 駕駛：手握得到、手指不插進方向盤、膝蓋不穿過儀表板，最矮與最高的角色都要過（driver/check.ts）
 * - 後照鏡：要貼著車身，不可浮在空中
 */

export interface CarIssue {
  car: string;
  /** red 一定要修；yellow 只在極端狀況（避震觸底）才會看到 */
  level: 'red' | 'yellow';
  kind: 'wheel' | 'exhaust' | 'interior' | 'mirror' | 'model' | 'driver';
  part: string;
  detail: string;
}

/** 輪子與卡鉗放到靜止時的位置（遊戲裡由 CarVisual 依懸吊行程放） */
export function placeWheels(model: THREE.Object3D, car: CarSpec): void {
  const g = groundOf(car);
  model.position.y = -g;
  for (const [name, x, z] of [['FL', 1, 1], ['FR', -1, 1], ['RL', 1, -1], ['RR', -1, -1]] as const)
    for (const kind of ['wheel', 'caliper']) model.getObjectByName(`${kind}_${name}`)?.position.set((x * car.track) / 2, g + car.wheelRadius, (z * car.wheelBase) / 2);
}

/** Node 沒有 canvas：給貼圖產生器一個什麼都不畫的假畫布 */
export function stubCanvas(): void {
  const g = globalThis as { document?: unknown };
  if (g.document) return;
  const ctx = new Proxy(
    {},
    {
      get: (_t, key) => {
        if (key === 'measureText') return () => ({ width: 10 });
        if (key === 'createLinearGradient' || key === 'createRadialGradient' || key === 'createPattern') return () => ({ addColorStop() {} });
        if (key === 'getImageData' || key === 'createImageData') return (_x: number, _y: number, w = 1, h = 1) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
        return () => {};
      },
      set: () => true,
    },
  );
  g.document = { createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => ctx }) };
}

/** 外殼：輪胎與內裝不可穿過的面 */
const SHELL = /^(body_shell|door_[LR]|(windshield|rear_glass|(door|quarter)_glass_[LR]|rear_window_[LR])|rear_door_[LR]|roof_skin|t_top_[LR]|rear_lower|fuel_door|body_upper|body_lower|front_bumper|rear_bumper|side_skirt|arch_lip|hood|rear_deck|cowl_panel|shoulder|roof|door_window|pillar|b_pillar|c_pillar|windshield|hatch_glass|soft_top|headliner|p_\w+_(front|rear|hood|roof)\d)$/;
/** 開放輪的賽車：前後翼、底板、端板也要離輪胎夠遠 */
const OPEN_SHELL = /^(body_shell|engine_fin|nose_tip|pod_side_[LR]|ext_(carbon|paint_(upper|lower)))$/;
/** 內裝：不可穿出外殼 */
const INTERIOR = /^(cabin_|seat_|headrest|dashboard|binnacle|console|steering_|roll_cage|tunnel|armrest|door_trim|rear_seat|shift|handbrake)/;

function points(root: THREE.Object3D, test: RegExp): { name: string; v: THREE.Vector3 }[] {
  const out: { name: string; v: THREE.Vector3 }[] = [];
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const m = new THREE.Matrix4();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !test.test(mesh.name)) return;
    m.multiplyMatrices(inv, mesh.matrixWorld);
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) out.push({ name: mesh.name, v: new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(m) });
  });
  return out;
}

/** 表面上的取樣點：比 step 大的三角形再切細，頂點很疏的低面數模型才不會漏掉中間的面 */
function surfacePoints(root: THREE.Object3D, test: RegExp, step: number): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !test.test(mesh.name)) return;
    const m = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
    const p = mesh.geometry.attributes.position;
    const all = Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(m));
    for (const v of all) out.push(v);
    const index = mesh.geometry.index;
    const n = index ? index.count : p.count;
    const at = (i: number) => all[index ? index.getX(i) : i];
    for (let i = 0; i + 2 < n; i += 3) {
      const [a, b, c] = [at(i), at(i + 1), at(i + 2)];
      const k = Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / step);
      for (let x = 0; k > 1 && x <= k; x++) for (let y = 0; x + y <= k; y++) out.push(a.clone().multiplyScalar(1 - (x + y) / k).addScaledVector(b, x / k).addScaledVector(c, y / k));
    }
  });
  return out;
}

/** 一個網格節點底下所有頂點在 root 座標的範圍 */
function boundsOf(root: THREE.Object3D, node: THREE.Object3D, test = /./): THREE.Box3 {
  const box = new THREE.Box3();
  const inv = root.matrixWorld.clone().invert();
  const m = new THREE.Matrix4();
  node.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !test.test(mesh.name)) return;
    m.multiplyMatrices(inv, mesh.matrixWorld);
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) box.expandByPoint(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(m));
  });
  return box;
}

/** model：外部模型（.glb）由呼叫端先載入；沒有給就用車身產生器 */
export function checkCar(car: CarSpec, model: THREE.Object3D = generated(car)): CarIssue[] {
  placeWheels(model, car);
  model.position.set(0, 0, 0);
  model.updateMatrixWorld(true);
  const issues: CarIssue[] = [];
  const add = (level: CarIssue['level'], kind: CarIssue['kind'], part: string, detail: string) => issues.push({ car: car.id, level, kind, part, detail });
  const skin = car.cabin?.doors === 'none' ? OPEN_SHELL : SHELL;
  const shell = points(model, skin);

  // ── 輪胎 ──
  for (const name of ['FL', 'FR', 'RL', 'RR']) {
    const node = model.getObjectByName(`wheel_${name}`);
    if (!node) {
      add('red', 'wheel', name, '找不到輪子');
      continue;
    }
    const tyre = boundsOf(model, node, /^tyre\d*$/);
    const R = (tyre.max.y - tyre.min.y) / 2;
    const W = tyre.max.x - tyre.min.x;
    const c = tyre.getCenter(new THREE.Vector3());
    const front = name.startsWith('F');
    const angles = front ? [0, car.steer.max, -car.steer.max] : [0];
    for (const [bump, level] of [[0.03, 'red'], [0.08, 'yellow']] as const) {
      let worst = 0;
      let part = '';
      for (const a of angles) {
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        for (const { name: pn, v } of shell) {
          const dx = v.x - c.x;
          const dy = v.y - (c.y + bump);
          const dz = v.z - c.z;
          // 轉到輪子的座標（繞 y 軸轉 a）
          const lx = dx * cos - dz * sin;
          const lz = dx * sin + dz * cos;
          if (Math.abs(lx) > W / 2 - 0.01) continue;
          const depth = R - Math.hypot(dy, lz);
          if (depth > worst) {
            worst = depth;
            part = pn;
          }
        }
      }
      if (worst > 0.008) {
        add(level, 'wheel', name, `壓縮 ${(bump * 100).toFixed(0)} cm 時輪胎插進 ${part} ${(worst * 100).toFixed(1)} cm`);
        break;
      }
    }
  }

  // ── 排氣管 ──
  const pipes = car.shape.exhausts.length;
  for (let i = 0; i < pipes; i++) {
    const tipName = i ? `exhaust_${i + 1}` : 'exhaust';
    const tip = model.getObjectByName(tipName);
    if (!tip) {
      add('red', 'exhaust', tipName, '沒有噴火節點');
      continue;
    }
    const p = tip.getWorldPosition(new THREE.Vector3());
    // 尾管口（噴火節點前 1 cm）要在附近車殼的最後面之後
    const mouth = p.z + 0.01;
    let back = Infinity;
    // 只看尾管附近 25 cm：管子在保險桿下方時，那裡沒有車殼
    for (const { name, v } of shell) if (!name.startsWith('ext_') && v.z < p.z + 0.25 && Math.abs(v.x - p.x) < 0.05 && Math.abs(v.y - p.y) < 0.05) back = Math.min(back, v.z);
    if (back < Infinity && mouth > back + 0.005) add('red', 'exhaust', tipName, `尾管口藏在保險桿裡 ${((mouth - back) * 100).toFixed(1)} cm`);
    else if (back < Infinity && mouth < back - 0.12) add('yellow', 'exhaust', tipName, `尾管伸出太長 ${((back - mouth) * 100).toFixed(0)} cm`);
  }

  // ── 內裝 ──
  // 外殼在每個 (z, y) 格子的最大 |x|，以及每個 (z, x) 格子的最高 y
  const cell = 0.05;
  const key = (a: number, b: number) => `${Math.round(a / cell)},${Math.round(b / cell)}`;
  const side = new Map<string, number>();
  const top = new Map<string, number>();
  // 鈑件上的散熱口底下有內襯（ext_liner）蓋著，也算外殼
  for (const v of [...surfacePoints(model, skin, cell * 0.8), ...surfacePoints(model, /^ext_liner$/, cell * 0.8)]) {
    const k1 = key(v.z, v.y);
    side.set(k1, Math.max(side.get(k1) ?? 0, Math.abs(v.x)));
    const k2 = key(v.z, Math.abs(v.x));
    top.set(k2, Math.max(top.get(k2) ?? -Infinity, v.y));
  }
  const near = (map: Map<string, number>, a: number, b: number) => {
    let best = -Infinity;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) best = Math.max(best, map.get(key(a + i * cell, b + j * cell)) ?? -Infinity);
    return best;
  };
  const poked = new Map<string, { d: number; at: string }>();
  for (const { name, v } of points(model, INTERIOR)) {
    const sx = near(side, v.z, v.y);
    const ty = near(top, v.z, Math.abs(v.x));
    let d = 0;
    if (sx > -Infinity) d = Math.max(d, Math.abs(v.x) - sx);
    if (ty > -Infinity && !car.shape.open) d = Math.max(d, v.y - ty);
    if (d > Math.max(0.01, poked.get(name)?.d ?? 0)) poked.set(name, { d, at: v.toArray().map((n) => n.toFixed(2)).join(', ') });
  }
  for (const [name, { d, at }] of poked) add('red', 'interior', name, `穿出車身 ${(d * 100).toFixed(1)} cm，在 (${at})`);

  // ── 後照鏡 ──
  for (const g of model.children.filter((o) => o.children.some((c) => c.name === 'mirror_glass'))) {
    const box = boundsOf(model, g, /^(mirror|mirror_stem|mirror_base)$/);
    const inner = Math.min(Math.abs(box.min.x), Math.abs(box.max.x));
    const sx = near(side, (box.min.z + box.max.z) / 2, box.min.y);
    if (sx > -Infinity && inner > sx + 0.02) add('red', 'mirror', 'mirror', `後照鏡離車身 ${((inner - sx) * 100).toFixed(1)} cm`);
  }
  return issues;
}

function generated(car: CarSpec): THREE.Object3D {
  stubCanvas();
  return buildCar(car);
}

/** 改裝車：零件兩兩搭配、500 種亂數組合的輪子，再挑幾組完整檢查 */
async function checkZero(car: CarSpec, read: (file: string) => Promise<Uint8Array>): Promise<CarIssue[]> {
  const out: CarIssue[] = [];
  const red = (kind: CarIssue['kind'], part: string, detail: string) => out.push({ car: car.id, level: 'red', kind, part, detail });
  for (const lod of (process.env.ZLOD ?? '0,1,2,3').split(',').map(Number)) {
    const raw = await read(modelPath(car, lod));
    const model = await parseGlbCar(car, raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
    // 零件檢查用的座標：y = 0 是地面，車身在原本的高度
    model.getObjectByName('glb_body')!.position.y = groundOf(car);
    placeWheels(model, car);
    for (const i of checkPairs(model)) red('model', i.part, `第 ${lod} 級：${i.detail}`);
    // 每一級各 500 種（亂數種子不同，總共 2000 種）
    for (const i of checkWheels(model, 500, 2087 + lod).issues) red('wheel', i.part, `第 ${lod} 級：${i.detail}`);
    // 每種零件都至少出現一次的幾組，跑一般車的全部檢查
    for (let k = 0; k < 8; k++) {
      const b = { ...randomBuild(() => 0.5), ...Object.fromEntries(FIELDS.filter((f) => f.page === 'body' || f.page === 'cabin' || f.key === 'rim').map((f) => [f.key, k % f.options!.length])), ride: 3, et: 10, engine: 0, tyreWidth: 4 };
      const d = dressed(model, b);
      const tag = (i: CarIssue): CarIssue => ({ ...i, detail: `第 ${k + 1} 套零件，${i.detail}` });
      out.push(...checkCar(d.car, d.model).map(tag), ...checkGlb(d.car, d.model, lod).map(tag));
      if (lod === 2 && k < 6) for (const i of await checkDriver(d.model, d.car.driver!, d.car.gears.length, d.car.shiftTime, read)) out.push(tag({ car: car.id, kind: 'driver', ...i }));
    }
  }
  return out;
}

/** Blender 的車四級都檢查；read 讀 public/ 下的檔案（Node） */
export async function checkFull(car: CarSpec, read: (file: string) => Promise<Uint8Array>): Promise<CarIssue[]> {
  if (!car.modelUrl) return checkCar(car);
  if (car.custom) return checkZero(car, read);
  const out: CarIssue[] = [];
  for (const lod of [0, 1, 2, 3]) {
    const raw = await read(modelPath(car, lod));
    const model = await parseGlbCar(car, raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
    out.push(...checkCar(car, model), ...checkGlb(car, model, lod));
    if (car.driver && lod === 2) for (const i of await checkDriver(model, car.driver, car.gears.length, car.shiftTime, read, car.yoke)) out.push({ car: car.id, kind: 'driver', ...i });
  }
  return out;
}

/** 外部模型：會動的節點齊全、面數在範圍內、沒有破面（法線不是數字、面積為零的比例過高） */
function checkGlb(car: CarSpec, model: THREE.Object3D, lod: number): CarIssue[] {
  const issues: CarIssue[] = [];
  const add = (part: string, detail: string, level: CarIssue['level'] = 'red') => issues.push({ car: car.id, level, kind: 'model', part, detail: `第 ${lod} 級：${detail}` });
  const extra = { jet: ['wing', 'yoke_screen'], street: ['needle_rpm', 'needle_speed', 'needle_boost', 'needle_oil', 'needle_volt', 'ground_glow'], volt: car.custom ? [] : ['wing', 'ground_glow'], race: [], crt: [], mil: ['holo_screen'], analog: ['needle_rpm', 'needle_speed'], formula: ['yoke_screen', 'helmet', 'arms_FL', 'arms_FR', 'arms_RL', 'arms_RR'] }[car.cabin!.screen];
  // 單座賽車沒有車門、玻璃、雨刷與中控台
  const closed = car.cabin!.doors === 'none' ? [] : ['door_L_hinge', 'door_R_hinge', 'wiper_0', 'wiper_1', 'unit_screen', ...(car.cabin!.screen === 'analog' ? [] : ['pano_screen']), 'windshield'];
  for (const n of ['steering_wheel', ...closed, ...(car.shape.popup ? ['headlight_L', 'headlight_R'] : []), ...(car.shape.wing && car.cabin!.screen === 'analog' ? ['spoiler'] : []), ...extra]) if (!model.getObjectByName(n)) add(n, '缺少節點');
  let tris = 0;
  model.traverse((o) => {
    const g = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).geometry : null;
    if (!g) return;
    tris += (g.index?.count ?? 0) / 3;
    const n = g.attributes.normal;
    for (let i = 0; i < n.count; i++) {
      const l = Math.hypot(n.getX(i), n.getY(i), n.getZ(i));
      if (l > 0.5 && l < 1.5) continue;
      add(o.name, `法線壞掉（頂點 ${i}）`);
      break;
    }
  });
  // 最低一級不能再少：減面誤差要小於 2 mm，貼在車身上的零件才不會穿出來
  const [min, max] = [[300_000, 500_000], [100_000, 240_000], [40_000, 115_000], [15_000, 90_000]][lod];
  if (tris < min || tris > max) add('面數', `${Math.round(tris / 1000)}k，應該在 ${min / 1000}k～${max / 1000}k`);
  return issues;
}

export async function checkAll(read: (file: string) => Promise<Uint8Array>, cars = CARS): Promise<CarIssue[]> {
  return (await Promise.all(cars.map((c) => checkFull(c, read)))).flat();
}

/** npm run scan-cars */
export async function main(read: (file: string) => Promise<Uint8Array>, only?: string[]): Promise<number> {
  const cars = CARS.filter((c) => !only || only.includes(c.id));
  const issues = await checkAll(read, cars);
  const red = issues.filter((i) => i.level === 'red').length;
  for (const c of cars) {
    const mine = issues.filter((i) => i.car === c.id);
    console.log(`${mine.some((i) => i.level === 'red') ? '✗' : '✓'} ${c.name}（${c.id}）${mine.length ? '' : '：沒有問題'}`);
    for (const i of mine) console.log(`    ${i.level === 'red' ? '紅' : '黃'} ${i.kind} ${i.part}：${i.detail}`);
  }
  // 路上的 AI 車款
  const { gunzipSync } = await import('node:zlib');
  const raw = gunzipSync(await read('models/traffic.bin.gz'));
  setTraffic(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length) as ArrayBuffer);
  const models = checkModels();
  console.log('\nAI 車');
  for (const id of MODEL_LIST) {
    const mine = models.filter((i) => i.model === id);
    console.log(`${mine.some((i) => i.level === 'red') ? '✗' : '✓'} ${MODELS[id].name}（${id}）${mine.length ? '' : '：沒有問題'}`);
    for (const i of mine) console.log(`    ${i.level === 'red' ? '紅' : '黃'} ${i.kind}：${i.detail}`);
  }
  const total = red + models.filter((i) => i.level === 'red').length;
  console.log(`\n紅色 ${total}，黃色 ${issues.length + models.length - total}`);
  return total ? 1 : 0;
}
