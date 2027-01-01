import * as THREE from 'three';
import type { CarUniforms } from '../carSurface';
import type { CarSpec } from '../cars/types';
import { optionOf, valueOf, type ZeroBuild } from './parts';

/** 改裝車的模型：全部零件都在同一個檔案裡，依改裝內容顯示其中一組，並調整輪子、車漆 */

const PART = /^part_([a-z]+)_(\d+)/;
/** 模型裡的輪圈半徑與寬度（tools/blender/zero_parts.py 的 rims） */
const RIM = { r: 0.235, w: 0.245 };
/** 各項目在模型裡的名稱 → 改裝表的欄位（同名的不用列） */
const WHEELS = ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR'];

const rimRadius = (b: ZeroBuild) => (valueOf(b, 'rimSize') * 0.0254) / 2;

/** 輪胎剖面：胎壁到輪圈，加上三條排水溝 */
function tyreShape(R: number, r: number, width: number, fine: boolean): THREE.BufferGeometry {
  const w = width / 2;
  const k = R - r;
  const side: [number, number][] = [[r + 0.004, -w * 0.8], [r + k * 0.1, -w * 0.95], [r + k * 0.32, -w], [r + k * 0.64, -w * 1.01], [r + k * 0.84, -w * 0.97], [r + k * 0.95, -w * 0.9], [R - 0.0012, -w * 0.8]];
  const tread = fine ? [-0.5, 0, 0.5].flatMap((c): [number, number][] => [[R, (c - 0.05) * w], [R - 0.008, (c - 0.04) * w], [R - 0.008, (c + 0.04) * w], [R, (c + 0.05) * w]]) : [];
  const points = [...side, ...tread, ...side.map(([a, x]): [number, number] => [a, -x]).reverse()].map(([a, x]) => new THREE.Vector2(a, x));
  const g = new THREE.LatheGeometry(points, fine ? 64 : 32);
  // 車床的軸是 y，輪子的軸是 x
  return g.rotateZ(-Math.PI / 2);
}

export const isCustom = (car: CarSpec): car is CarSpec & { custom: ZeroBuild } => !!car.custom;

/** 依改裝內容整理模型；可以重複呼叫。root 是 assembleGlb 的結果 */
export function mountParts(root: THREE.Object3D, car: CarSpec, fine = true): void {
  const b = car.custom!;
  const named: [THREE.Object3D, RegExpExecArray][] = [];
  root.traverse((o) => {
    const m = PART.exec(o.name);
    if (m) named.push([o, m]);
  });
  const pick = (o: THREE.Object3D, on: boolean) => {
    o.visible = on;
    o.matrixWorldAutoUpdate = on;
    if (on) o.updateWorldMatrix(true, true);
  };
  for (const [o, m] of named) {
    const [, slot, n] = m;
    if (slot === 'rim') {
      pick(o, false);
      continue;
    }
    const on = b[slot] === Number(n) - 1 && !(slot === 'exhaust' && car.electric);
    // 尾管口、指針：選中的改回遊戲認得的名字
    o.traverse((c) => {
      const plain = (c.userData.plain ??= c.name) as string;
      const tip = /^tip_\d+_(\d+)$/.exec(plain);
      const needle = /^(needle_[a-z]+|pano_screen)__\d+/.exec(plain);
      if (tip) c.name = !on ? plain : tip[1] === '0' ? 'exhaust' : `exhaust_${Number(tip[1]) + 1}`;
      else if (needle) c.name = on ? needle[1] : plain;
    });
    pick(o, on);
  }

  // ── 輪子 ──
  const r = rimRadius(b);
  const source = named.find(([, m]) => m[1] === 'rim' && Number(m[2]) === b.rim + 1)?.[0];
  const tyre = tyreShape(car.wheelRadius, r, car.wheelWidth, fine);
  WHEELS.forEach((name, i) => {
    const hub = root.getObjectByName(name);
    if (!hub) return;
    for (const c of hub.children.filter((o) => o.name === 'rim')) hub.remove(c);
    hub.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !/^tyre/.test(o.name)) return;
      if (o.userData.made) o.geometry.dispose();
      o.userData.made = true;
      o.geometry = i ? tyre.clone() : tyre;
    });
    if (!source) return;
    const rim = new THREE.Group();
    rim.name = 'rim';
    for (const c of source.children) {
      const copy = c.clone();
      copy.visible = true;
      rim.add(copy);
    }
    rim.scale.set(car.wheelWidth / RIM.w, r / RIM.r, r / RIM.r);
    if (i % 2) rim.rotation.y = Math.PI;
    hub.add(rim);
  });
  paint(root, b);

  // 底盤燈
  const glow = root.getObjectByName('ground_glow') as THREE.Mesh | undefined;
  if (glow) {
    glow.visible = !!car.cabin?.under;
    if (car.cabin?.under) (glow.material as THREE.ShaderMaterial).uniforms.uColor?.value.setRGB(...car.cabin.under);
  }
}

/** 漆面、輪框與飾板的顏色 */
export function paint(root: THREE.Object3D, b: ZeroBuild): void {
  const hex = (key: string) => optionOf(b, key).color!;
  const seen = new Set<THREE.Material>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.MeshPhysicalMaterial;
    if (seen.has(m)) return;
    seen.add(m);
    if (m.name === 'rim_paint') m.color?.setHex(hex('rimColor'));
    else if (m.name === 'accent') m.color?.setHex(hex('trim'));
    else if (m.name === 'paint_upper' && m.isMeshPhysicalMaterial) {
      const matte = b.finish === 1;
      m.roughness = matte ? 0.62 : b.finish === 2 ? 0.34 : 0.26;
      m.clearcoat = matte ? 0 : 1;
      // 珍珠漆是淡淡的干涉色，變色漆整個換色
      m.iridescence = b.finish === 3 ? 0.45 : b.finish === 4 ? 1 : 0;
      m.iridescenceIOR = b.finish === 4 ? 2.1 : 1.5;
      m.iridescenceThicknessMinimum = m.iridescenceThicknessMaximum = b.finish === 4 ? 420 : 260;
      m.needsUpdate = true;
    }
  });
}

/** 貼膜的參數，加進車身材質的 uniform */
export function wrapUniforms(u: CarUniforms, b: ZeroBuild | undefined): void {
  u.uWrap.value = b?.wrap ?? 0;
  if (b) u.uWrapColor.value.setHex(optionOf(b, 'wrapColor').color!);
}
