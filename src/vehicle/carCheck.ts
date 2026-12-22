import * as THREE from 'three';
import { checkModels } from '../traffic/modelCheck';
import { MODEL_LIST, MODELS } from '../traffic/models';
import { buildCar } from './buildCar';
import { CARS, groundOf, type CarSpec } from './cars';

/**
 * 車輛模型的穿模檢查（npm run scan-cars；tests/carCheck.test.ts 要求紅色 0）。
 * 不用畫面：組出車身，在車身座標裡檢查
 * - 輪胎：壓縮 3 cm（紅）、8 cm（黃）時（前輪含打滿方向）不可插進車身外殼
 * - 排氣管：尾端要露出後保險桿，數量要和噴火的節點一致
 * - 內裝：座椅、儀表板、方向盤、防滾籠不可穿出車身側面與車頂
 * - 後照鏡：要貼著車身，不可浮在空中
 */

export interface CarIssue {
  car: string;
  /** red 一定要修；yellow 只在極端狀況（避震觸底）才會看到 */
  level: 'red' | 'yellow';
  kind: 'wheel' | 'exhaust' | 'interior' | 'mirror';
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
const SHELL = /^(body_upper|body_lower|front_bumper|rear_bumper|side_skirt|arch_lip|hood|rear_deck|cowl_panel|shoulder|roof|door_window|pillar|b_pillar|c_pillar|windshield|hatch_glass|soft_top|headliner)$/;
/** 內裝：不可穿出外殼 */
const INTERIOR = /^(seat_|headrest|dashboard|binnacle|console|steering_|roll_cage|tunnel|armrest|door_trim|rear_seat|shift|handbrake)/;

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

export function checkCar(car: CarSpec): CarIssue[] {
  stubCanvas();
  const model = buildCar(car);
  placeWheels(model, car);
  model.position.set(0, 0, 0);
  model.updateMatrixWorld(true);
  const issues: CarIssue[] = [];
  const add = (level: CarIssue['level'], kind: CarIssue['kind'], part: string, detail: string) => issues.push({ car: car.id, level, kind, part, detail });
  const shell = points(model, SHELL);

  // ── 輪胎 ──
  for (const name of ['FL', 'FR', 'RL', 'RR']) {
    const node = model.getObjectByName(`wheel_${name}`);
    if (!node) {
      add('red', 'wheel', name, '找不到輪子');
      continue;
    }
    const tyre = boundsOf(model, node, /^tyre$/);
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
    for (const { v } of shell) if (Math.abs(v.x - p.x) < 0.05 && Math.abs(v.y - p.y) < 0.05) back = Math.min(back, v.z);
    if (back < Infinity && mouth > back + 0.005) add('red', 'exhaust', tipName, `尾管口藏在保險桿裡 ${((mouth - back) * 100).toFixed(1)} cm`);
    else if (back < Infinity && mouth < back - 0.12) add('yellow', 'exhaust', tipName, `尾管伸出太長 ${((back - mouth) * 100).toFixed(0)} cm`);
  }

  // ── 內裝 ──
  // 外殼在每個 (z, y) 格子的最大 |x|，以及每個 (z, x) 格子的最高 y
  const cell = 0.05;
  const key = (a: number, b: number) => `${Math.round(a / cell)},${Math.round(b / cell)}`;
  const side = new Map<string, number>();
  const top = new Map<string, number>();
  for (const { v } of shell) {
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
  const poked = new Map<string, number>();
  for (const { name, v } of points(model, INTERIOR)) {
    const sx = near(side, v.z, v.y);
    const ty = near(top, v.z, Math.abs(v.x));
    let d = 0;
    if (sx > -Infinity) d = Math.max(d, Math.abs(v.x) - sx);
    if (ty > -Infinity && !car.shape.open) d = Math.max(d, v.y - ty);
    if (d > 0.01) poked.set(name, Math.max(poked.get(name) ?? 0, d));
  }
  for (const [name, d] of poked) add('red', 'interior', name, `穿出車身 ${(d * 100).toFixed(1)} cm`);

  // ── 後照鏡 ──
  for (const g of model.children.filter((o) => o.children.some((c) => c.name === 'mirror_glass'))) {
    const box = boundsOf(model, g, /^(mirror|mirror_stem|mirror_base)$/);
    const inner = Math.min(Math.abs(box.min.x), Math.abs(box.max.x));
    const sx = near(side, (box.min.z + box.max.z) / 2, box.min.y);
    if (sx > -Infinity && inner > sx + 0.02) add('red', 'mirror', 'mirror', `後照鏡離車身 ${((inner - sx) * 100).toFixed(1)} cm`);
  }
  return issues;
}

export function checkAll(): CarIssue[] {
  return CARS.flatMap((c) => checkCar(c));
}

/** npm run scan-cars */
export function main(): number {
  const issues = checkAll();
  const red = issues.filter((i) => i.level === 'red').length;
  for (const c of CARS) {
    const mine = issues.filter((i) => i.car === c.id);
    console.log(`${mine.some((i) => i.level === 'red') ? '✗' : '✓'} ${c.name}（${c.id}）${mine.length ? '' : '：沒有問題'}`);
    for (const i of mine) console.log(`    ${i.level === 'red' ? '紅' : '黃'} ${i.kind} ${i.part}：${i.detail}`);
  }
  // 路上的 AI 車款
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
