import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { motorway, RoadPath } from '../src/levels/RoadPath';
import type { LevelDefinition } from '../src/levels/types';
import { checkModel, checkModels } from '../src/traffic/modelCheck';
import { bakedGeometry, bakedLamps } from '../src/traffic/baked';
import { Traffic } from '../src/traffic/Traffic';

describe('AI 車模型', () => {
  it('每個車款紅色 0', () => {
    expect(checkModels().filter((i) => i.level === 'red').map((i) => `${i.model} ${i.kind}：${i.detail}`)).toEqual([]);
  }, 60000);

  it('檢查本身抓得到問題：面反了、破洞、少了燈、懸空', () => {
    const flipped = bakedGeometry('sedan', 1);
    const n = flipped.attributes.normal.array as Int8Array;
    for (let i = 0; i < n.length * 0.4; i++) n[i] = -n[i];
    expect(checkModel('sedan', 1, flipped).map((i) => i.kind)).toContain('normal');

    const holed = bakedGeometry('truck', 1);
    const p = holed.attributes.position;
    const keep = [...holed.index!.array].filter((_, k, all) => {
      const t = k - (k % 3);
      const mid = (at: (i: number) => number) => (at(all[t]) + at(all[t + 1]) + at(all[t + 2])) / 3;
      return mid((i) => p.getY(i)) < 1.4 || mid((i) => p.getZ(i)) > 0; // 貨廂後半整個挖空，剩下邊框
    });
    holed.setIndex(keep);
    expect(checkModel('truck', 1, holed).length).toBeGreaterThan(0);

    const dark = bakedGeometry('bus', 0);
    const m = dark.attributes.aMat;
    dark.setAttribute('aMat', new THREE.BufferAttribute(new Uint8Array(m.count * 4), 4, true));
    expect(checkModel('bus', 0, dark).map((i) => i.detail).join()).toContain('沒有尾燈');

    const high = bakedGeometry('hatch', 0).translate(0, 0.2, 0);
    expect(checkModel('hatch', 0, high).map((i) => i.kind)).toContain('size');
  }, 60000);

  it('尾燈夜間會亮，煞車時更亮，遠處另有放大的光點貼著車尾', async () => {
    await RAPIER.init();
    const pts: [number, number, number][] = Array.from({ length: 801 }, (_, i) => [0, 0, i * 5]);
    const road = new RoadPath(pts, false, motorway(3));
    const def = { motorway: { leg: { route: 'n3n' }, exits: [] } } as unknown as LevelDefinition;
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const traffic = new Traffic(road, def, world);
    traffic.step(1 / 60, 8, { s: 2000, offset: 9, v: 27 });
    world.step();
    const { fleet } = traffic as unknown as { fleet: { lamps: THREE.InstancedMesh; models: Record<string, { lods: { lamp: THREE.InstancedBufferAttribute; mesh: THREE.InstancedMesh }[] }> } };
    // 玩家附近的車才有剛體
    const v = [...traffic.vehicles].sort((a, b) => Math.abs(a.s - 2000) - Math.abs(b.s - 2000))[0];
    v.signal = 0;
    const t = v.crash.body.translation();
    const look = (night: boolean, braking: boolean, away: number) => {
      v.braking = braking;
      traffic.render(night, new THREE.Vector3(t.x + away, t.y, t.z));
      return fleet.models[v.model].lods;
    };
    const red = (night: boolean, braking: boolean) => look(night, braking, 5)[0].lamp.getX(0);
    expect(red(true, false)).toBeGreaterThan(red(false, false) * 2);
    expect(red(false, true)).toBeGreaterThan(red(false, false) * 2);
    expect(red(true, true)).toBeGreaterThan(red(true, false) * 2);
    // 遠近換精細度
    expect(look(true, false, 5)[0].mesh.count).toBeGreaterThan(0);
    look(true, false, 400);
    const m = new THREE.Matrix4();
    let best = Infinity;
    const l = bakedLamps(v.model).tail;
    for (let i = 0; i < fleet.lamps.count; i++) {
      fleet.lamps.getMatrixAt(i, m);
      const at = new THREE.Vector3().setFromMatrixPosition(m);
      if ((at.z - t.z) * v.dir < 0) best = Math.min(best, Math.abs(Math.hypot(at.x - t.x, at.z - t.z) - Math.hypot(l.x, l.z)));
    }
    expect(best).toBeLessThan(0.1);
    traffic.dispose();
  }, 30000);
});
