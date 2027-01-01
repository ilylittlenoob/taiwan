import { describe, expect, it } from 'vitest';
import { cruise, guard, leadOf } from '../src/nav/pilot';
import type { Me, Obstacle } from '../src/nav/pilot';

const box = { hl: 2.2, hw: 0.9 };
const me = (v: number, yawRate = 0): Me => ({ x: 0, y: 0, z: 0, yaw: 0, v, yawRate, ...box });
const at = (x: number, z: number, vz = 0): Obstacle => ({ x, y: 0, z, yaw: 0, vx: 0, vz, ...box });

/** 一直線上跟車，回傳最近的距離與最後的車速 */
function follow(v: number, set: number, gap: number, other: (t: number) => number): { near: number; v: number; gap: number } {
  let near = gap;
  for (let t = 0; t < 60; t += 0.02) {
    const o = other(t);
    v = Math.max(0, v + cruise(v, set, { gap, v: o }, 1.5) * 0.02);
    gap += (o - v) * 0.02;
    near = Math.min(near, gap);
  }
  return { near, v, gap };
}

describe('輔助駕駛', () => {
  it('前面有沒有車：同車道才算，旁邊車道與後面的不算', () => {
    expect(leadOf(me(20), [at(0, 30, 10)], 80)!.gap).toBeCloseTo(25.6, 0);
    expect(leadOf(me(20), [at(3.4, 30), at(0, -12)], 80)).toBeNull();
    // 正在右彎：右前方的車才擋路
    expect(leadOf(me(20, 0.2), [at(0, 50)], 80)).toBeNull();
  });
  it('定速：到設定的速度就維持', () => {
    let v = 10;
    for (let i = 0; i < 4000; i++) v += cruise(v, 27.8, null, 1.5) * 0.02;
    expect(v).toBeGreaterThan(26);
    expect(v).toBeLessThan(28);
  });
  it('定速跟車：跟著慢車、前車急煞停下來都不撞', () => {
    const slow = follow(30, 30, 80, () => 20);
    expect(slow.near).toBeGreaterThan(3);
    expect(slow.v).toBeCloseTo(20, 0);
    const stop = follow(27, 30, 45, (t) => Math.max(0, 27 - 7 * Math.max(0, t - 2)));
    expect(stop.near).toBeGreaterThan(0.5);
    expect(stop.v).toBeLessThan(0.3);
  });
  it('自動緊急煞車：來不及了才踩，踩了就停得住；旁邊有車不亂踩', () => {
    for (const v of [6, 14, 25, 35]) {
      let [z, speed, on] = [0, v, false];
      for (let i = 0; i < 2000 && speed > 0; i++) {
        on ||= guard({ ...me(speed), z }, [at(0, 120)], 1);
        if (on) speed -= 8.5 * 0.01;
        z += speed * 0.01;
        if (z > 130) break;
      }
      expect(on, `${v}`).toBe(true);
      expect(z + 4.4, `${v}`).toBeLessThan(120);
      expect(z, `${v} 太早煞`).toBeGreaterThan(120 - 4.4 - v * 0.6 - 5);
    }
    expect(guard(me(30), [at(3.2, 20), at(-3.2, 15, -30)], 1)).toBe(false);
  });
});
