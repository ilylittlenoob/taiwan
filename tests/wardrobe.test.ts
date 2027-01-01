import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { assemble, bareParts } from '../src/driver/assemble';
import { encodeLook, decodeLook, FIELDS, lookOf, MIX, sizeOf, type Look } from '../src/driver/look';
import { findOutfits, loadLibrary, wear, wearing, type Rack } from '../src/driver/wardrobe/library';
import { BOTTOMS, dressed, OUTERS, optionsOf, packDress, SLEEVES, SLOT_KEYS, unpackDress } from '../src/driver/wardrobe/options';

const read = bareParts((f) => readFile(`public/${f}`));

/** 組起來，回傳衣服的網格；數值不可無效、也不可飛出去 */
async function sewn(l: Look, lod = 2): Promise<THREE.SkinnedMesh[]> {
  const body = await assemble({ ...l, outfit: MIX }, lod, read);
  const out: THREE.SkinnedMesh[] = [];
  body.root.traverse((o) => { const m = o as THREE.SkinnedMesh; if (m.isSkinnedMesh && (m.material as THREE.Material).name.startsWith('weave')) out.push(m); });
  for (const m of out) {
    const { position: p, normal: n, skinWeight: w } = m.geometry.attributes;
    let wrong = 0;
    for (let i = 0; i < p.count; i++) {
      const sum = w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i);
      const ok = Math.abs(p.getX(i)) < 1.1 && Math.abs(p.getZ(i)) < 0.75 && p.getY(i) > -0.05 && p.getY(i) < 2.6 && Number.isFinite(n.getX(i) + n.getY(i) + n.getZ(i)) && Math.abs(sum - 1) < 0.02;
      if (!ok) wrong++;
    }
    expect(wrong, (m.material as THREE.Material).name).toBe(0);
  }
  return out;
}

describe('自由搭配', () => {
  it('編碼來回不變；以前的角色碼還能用', () => {
    const l: Look = { ...lookOf('mio'), outfit: MIX, ...dressed({ ok: 'trench', bk: 'pleat', hk: 'bunny', nc: 'magenta' }) };
    expect(decodeLook(encodeLook(l))).toEqual(l);
    expect(unpackDress(packDress(l))).toEqual(Object.fromEntries(SLOT_KEYS.map((k) => [k, l[k]])));
    const old = encodeLook(lookOf('ren')).slice(0, 2 + (FIELDS.length - SLOT_KEYS.length) * 2);
    expect(decodeLook(old)).toEqual(lookOf('ren'));
  });
  it('每種外套、下身、袖子都做得出來，男女都一樣', async () => {
    for (const who of ['sora', 'ren']) {
      for (const [key, list] of [['ok', OUTERS], ['bk', BOTTOMS], ['ts', SLEEVES]] as const)
        for (const o of list) expect((await sewn({ ...lookOf(who), ...dressed({ [key]: o.id }) })).length, `${who} ${key}=${o.id}`).toBeGreaterThan(0);
    }
  }, 120000);
  it('最瘦小與最高壯的身材也穿得上', async () => {
    for (const v of [0, 10]) for (const who of ['mio', 'ren']) {
      const l: Look = { ...lookOf(who), ...Object.fromEntries(FIELDS.filter((f) => !f.options).map((f) => [f.key, v])) };
      for (const d of [{ ok: 'coat', bk: 'maxi', gk: 'side' }, { tn: 'cross', ts: 'kimono', tl: 'whole', bk: 'kimono', wk: 'obi' }, { ok: 'armor', bk: 'cargo', hk: 'helmet', fk: 'plate' }]) await sewn({ ...l, ...dressed(d) });
    }
  }, 60000);
});

describe('服裝庫', () => {
  let racks: readonly Rack[];
  beforeAll(async () => { racks = await loadLibrary(); });
  it('每一套的代碼都有效，名稱沒有簡體殘留與標籤', () => {
    const all = racks.flatMap((r) => r.outfits);
    expect(all.length).toBeGreaterThan(1400);
    expect(new Set(all.map((o) => o.id)).size).toBe(all.length);
    for (const o of all) {
      expect(o.code).toMatch(/^[0-9a-z]+$/);
      expect(o.code.length).toBe(SLOT_KEYS.length * 2);
      const d = unpackDress(o.code);
      for (const k of SLOT_KEYS) expect(d[k], `${o.id} ${k}`).toBeLessThan(optionsOf(k).length);
      expect(o.name).not.toMatch(/[<>&裤袜衬针绿蓝]/);
    }
  });
  it('穿上只換衣服；搜尋要每個字詞都有', () => {
    const o = racks[0].outfits[3];
    const l = wear(lookOf('mio'), o, MIX);
    expect(wearing(l, o, MIX)).toBe(true);
    expect([l.base, l.hair, l.height]).toEqual([lookOf('mio').base, lookOf('mio').hair, lookOf('mio').height]);
    for (const f of FIELDS) expect(l[f.key]).toBeLessThan(sizeOf(f));
    const hit = findOutfits(racks, '紅色 大衣');
    expect(hit.length).toBeGreaterThan(0);
    expect(hit.every((x) => x.name.includes('紅色') && x.name.includes('大衣'))).toBe(true);
  });
  it('抽樣組起來：沒有飛出去的布', async () => {
    const all = racks.flatMap((r) => r.outfits);
    for (let i = 5; i < all.length; i += 37) await sewn(wear(lookOf(['sora', 'mio', 'ren'][i % 3]), all[i], MIX));
  }, 60000);
});
