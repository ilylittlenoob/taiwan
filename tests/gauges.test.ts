import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CarVisual } from '../src/vehicle/CarVisual';
import { hoodPosition } from '../src/vehicle/buildCar';
import { CARS, groundOf } from '../src/vehicle/cars';

describe('儀表指針', () => {
  it('錶面朝後又傾斜時，指針繞著錶面轉，靜止指在 0', () => {
    // Blender 車款的指針節點：本身帶著朝向駕駛的角度
    const rest = new THREE.Quaternion(0, -0.99255, -0.12187, 0);
    const node = new THREE.Object3D();
    node.quaternion.copy(rest);
    const tip = (rpm: number) => {
      const self = { nodes: new Map([['needle_rpm', node]]), needle: rpm, car: CARS[0], wetness: 0, wipe: 0, surface: { uPhase: { value: 0 }, uSweep: { value: new THREE.Vector2() } } };
      (CarVisual.prototype as unknown as { instruments(this: unknown, dt: number, sim: unknown): void }).instruments.call(self, 0, { rpm, speed: 0, boost: 0 });
      // 換回錶面上看：x 往右、y 往上
      return new THREE.Vector3(0, 1, 0).applyQuaternion(node.quaternion).applyQuaternion(rest.clone().invert());
    };
    const zero = tip(0);
    expect(zero.y).toBeLessThan(-0.5); // 0 在左下
    expect(zero.z).toBeCloseTo(0, 5); // 不離開錶面
    const full = tip(1e6);
    expect(full.y).toBeLessThan(-0.5);
    expect(Math.sign(full.x)).toBe(-Math.sign(zero.x));
    expect(tip(0).distanceTo(zero)).toBeLessThan(1e-6); // 重複更新不會累加
  });
});

describe('引擎蓋視角', () => {
  it.each(CARS.map((c) => [c.id, c] as const))('%s 的鏡頭在擋風玻璃外面', (_, car) => {
    const { front, back } = hoodPosition(car);
    const top = Math.max(...car.shape.roof.map((p) => p[1]));
    expect(front[2]).toBeGreaterThan(car.shape.cowl);
    expect(front[1] - groundOf(car)).toBeGreaterThan(car.cabin?.doors === 'none' ? 0.85 : 0.95); // 單座賽車沒有擋風玻璃，車身也矮
    expect(back[1] - groundOf(car)).toBeGreaterThan(top);
  });
});
