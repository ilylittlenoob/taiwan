import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../src/vehicle/cars';
import { eyePosition } from '../src/vehicle/buildCar';
import { bytes, CHECK_HUMAN, HEIGHTS, seatIn } from '../src/driver/check';
import { groundOf } from '../src/vehicle/cars';
import { modelPath, parseGlbCar } from '../src/vehicle/glbCar';

/** Blender 車款：車內視角在 16:9 看得到整個車機螢幕，而且左緣不和方向盤重疊（網址影片是 HTML，會畫在方向盤前面） */
describe('車內視角的車機螢幕', () => {
  // 有駕駛的車，鏡頭在角色的眼睛：最矮到最高都要看得到
  for (const [car, height] of CARS.filter((c) => c.modelUrl).flatMap((c) => (c.driver ? HEIGHTS : [0]).map((h) => [c, h] as const))) {
    it(`${car.name}${height ? ` ${height} m` : ''}`, async () => {
      const raw = await readFile(`public/${modelPath(car, 3)}`);
      const model = await parseGlbCar(car, raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
      model.updateMatrixWorld(true);
      const cam = new THREE.PerspectiveCamera(72, 16 / 9, 0.05, 100);
      if (height) {
        const { eye } = (await seatIn(model, car.driver!, bytes(await readFile(`public/${CHECK_HUMAN}`)), height)).driver;
        cam.position.set(eye.x, eye.y + groundOf(car), eye.z);
      } else cam.position.copy(eyePosition(car));
      cam.lookAt(cam.position.clone().add(new THREE.Vector3(0, -0.075, 1)));
      cam.updateMatrixWorld(true);
      if (car.cabin?.screen === 'formula') {
        // 沒有車機：換成檢查方向盤上的螢幕整塊看得到
        const box = new THREE.Box3().setFromObject(model.getObjectByName('yoke_screen')!);
        for (const x of [box.min.x, box.max.x])
          for (const y of [box.min.y, box.max.y]) {
            const p = new THREE.Vector3(x, y, (box.min.z + box.max.z) / 2).project(cam);
            expect(Math.max(Math.abs(p.x), Math.abs(p.y)), '方向盤螢幕出了畫面').toBeLessThan(0.98);
          }
        return;
      }
      const screen = model.getObjectByName('unit_screen')!;
      const quad = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([x, y]) => {
        const p = screen.localToWorld(new THREE.Vector3(x * 0.125, y * 0.07325, 0)).project(cam);
        expect(Math.abs(p.x), '螢幕左右出了畫面').toBeLessThan(0.98);
        expect(Math.abs(p.y), '螢幕上下出了畫面').toBeLessThan(0.98);
        return p;
      });
      // 方向盤上落在螢幕高度範圍裡的點，都要在螢幕左緣的左邊
      const [a, d] = [quad[0], quad[3]];
      const v = new THREE.Vector3();
      let over = -Infinity;
      model.getObjectByName('steering_wheel')!.traverse((o) => {
        const pos = (o as THREE.Mesh).geometry?.getAttribute('position');
        if (!pos) return;
        for (let i = 0; i < pos.count; i++) {
          o.localToWorld(v.fromBufferAttribute(pos, i)).project(cam);
          if (v.y <= a.y && v.y >= d.y) over = Math.max(over, v.x - (d.x + ((a.x - d.x) * (v.y - d.y)) / (a.y - d.y)));
        }
      });
      expect(over, '方向盤和螢幕重疊').toBeLessThan(0);
    });
  }
});
