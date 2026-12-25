import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { motorway, RoadPath } from '../src/levels/RoadPath';
import type { LevelDefinition } from '../src/levels/types';
import { checkModel, checkModels } from '../src/traffic/modelCheck';
import { modelGeometry } from '../src/traffic/models';
import { Traffic } from '../src/traffic/Traffic';

describe('AI 車模型', () => {
  it('每個車款紅色 0', () => {
    expect(checkModels().filter((i) => i.level === 'red').map((i) => `${i.model} ${i.kind}：${i.detail}`)).toEqual([]);
  }, 60000);

  it('檢查本身抓得到問題：車尾面反了、少了三角形、尾燈懸空', () => {
    const flipped = modelGeometry('sedan');
    const p = flipped.paint.attributes.position;
    for (let t = 0; t < p.count; t += 3) {
      if (![0, 1, 2].every((i) => p.getZ(t + i) < -2.31)) continue;
      const a = new THREE.Vector3().fromBufferAttribute(p, t);
      const b = new THREE.Vector3().fromBufferAttribute(p, t + 1);
      p.setXYZ(t, b.x, b.y, b.z);
      p.setXYZ(t + 1, a.x, a.y, a.z);
    }
    const kinds = checkModel('sedan', flipped).map((i) => i.kind);
    expect(kinds).toContain('normal');
    expect(kinds).toContain('closed');

    const holed = modelGeometry('sedan');
    holed.paint.setAttribute('position', new THREE.BufferAttribute(holed.paint.attributes.position.array.slice(9), 3));
    holed.paint.setAttribute('color', new THREE.BufferAttribute(holed.paint.attributes.color.array.slice(9), 3));
    expect(checkModel('sedan', holed).map((i) => i.kind)).toContain('closed');

    const floating = modelGeometry('truck');
    floating.lamps.tail.z -= 0.3;
    expect(checkModel('truck', floating).map((i) => i.detail)).toContain('尾燈懸空');
  }, 60000);

  it('尾燈夜間會亮，煞車時更亮，位置貼著車尾', async () => {
    await RAPIER.init();
    const pts: [number, number, number][] = Array.from({ length: 801 }, (_, i) => [0, 0, i * 5]);
    const road = new RoadPath(pts, false, motorway(3));
    const def = { motorway: { leg: { route: 'n3n' }, exits: [] } } as unknown as LevelDefinition;
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const traffic = new Traffic(road, def, world);
    traffic.step(1 / 60, 8, { s: 2000, offset: 9, v: 27 });
    world.step();
    const lamps = (traffic as unknown as { fleet: { lamps: THREE.InstancedMesh } }).fleet.lamps;
    const v = traffic.vehicles[0];
    v.signal = 0;
    const red = (night: boolean, braking: boolean) => {
      v.braking = braking;
      traffic.render(night);
      const c = new THREE.Color();
      lamps.getColorAt(0, c);
      return c.r;
    };
    expect(red(true, false)).toBeGreaterThan(red(false, false) * 2);
    expect(red(false, true)).toBeGreaterThan(red(false, false) * 2);
    expect(red(true, true)).toBeGreaterThan(red(true, false) * 2);
    // 第一個燈（尾燈）到車身中心的距離約是半個車長
    const m = new THREE.Matrix4();
    lamps.getMatrixAt(0, m);
    const at = new THREE.Vector3().setFromMatrixPosition(m);
    const t = v.crash.body.translation();
    const l = modelGeometry(v.model).lamps.tail;
    expect(Math.hypot(at.x - t.x, at.z - t.z)).toBeCloseTo(Math.hypot(l.x, l.z), 1);
    expect((at.z - t.z) * v.dir).toBeLessThan(0);
    traffic.dispose();
  }, 30000);
});
