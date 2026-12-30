import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { defaultSettings, mergeSettings } from '../src/core/Settings';
import { bytes } from '../src/driver/check';
import { humanPath } from '../src/driver/DriverVisual';
import { skinned } from '../src/driver/measure';
import { PEOPLE } from '../src/driver/people';
import { parseBare } from '../src/vehicle/glbCar';

describe('可以選的駕駛', () => {
  for (const p of PEOPLE)
    it(`${p.label}：三級都有，全部的網格都跟著骨架`, async () => {
      for (const lod of [0, 1, 2]) {
        const root = await parseBare(bytes(await readFile(`public/${humanPath(lod, p.id)}`)));
        let loose = 0;
        root.traverse((o) => { if ('isMesh' in o && !('isSkinnedMesh' in o)) loose++; });
        expect(loose, '沒綁骨架的網格會留在原地').toBe(0);
        const names = skinned(root).map((m) => (m.material as { name: string }).name);
        for (const n of ['skin', 'skin_head', 'eye']) expect(names).toContain(n);
      }
    });

  it('設定記得選了誰，不認得的用預設', () => {
    expect(mergeSettings({ driver: 'ren' }).driver).toBe('ren');
    expect(mergeSettings({ driver: 'nobody' }).driver).toBe(defaultSettings().driver);
  });
});
