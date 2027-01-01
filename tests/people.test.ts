import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { defaultSettings, mergeSettings } from '../src/core/Settings';
import { adopt, findBones, lacking, roleOf, vrmRoles } from '../src/driver/adopt';
import { assemble, bareParts } from '../src/driver/assemble';
import { FACE_MARKS, warpOf, type Frame } from '../src/driver/figure';
import { cleanLook, decodeLook, DEFAULT_LOOK, encodeLook, FACES, FIELDS, lookOf, MID, OUTFITS, PRESETS, randomLook, sameLook, shaped, SHAPES, shapeOf, sizeOf, STYLES, type Look } from '../src/driver/look';
import { bonesOf, skinned } from '../src/driver/measure';
import { readSaved } from '../src/driver/store';
import { Standing } from '../src/driver/Studio';

const read = bareParts((f) => readFile(`public/${f}`));
const sliders = FIELDS.filter((f) => !f.options);
const all = (base: Look, v: number): Look => ({ ...base, ...Object.fromEntries(sliders.map((f) => [f.key, v])) });

describe('角色設定', () => {
  it('編碼來回不變；壞掉的與舊版的都讀得懂', () => {
    for (let i = 0; i < 200; i++) {
      const l = randomLook(i);
      expect(cleanLook(l)).toEqual(l);
      expect(decodeLook(encodeLook(l))).toEqual(l);
    }
    for (const bad of ['', 'nobody', 'P1zzzz', 'P1' + 'zz'.repeat(FIELDS.length), '<b>']) expect(decodeLook(bad)).toBeNull();
    expect(decodeLook(encodeLook(DEFAULT_LOOK).slice(0, 40))).not.toBeNull(); // 以後加項目，舊的編碼仍然能用
    for (const p of PRESETS) expect(decodeLook(p.id)).toEqual(p.look);
  });
  it('設定記得選了誰，不認得的用預設', () => {
    expect(mergeSettings({ driver: 'ren' }).driver).toBe('ren');
    const mine = encodeLook(randomLook(5));
    expect(mergeSettings({ driver: mine }).driver).toBe(mine);
    expect(mergeSettings({ driver: 'nobody' }).driver).toBe(defaultSettings().driver);
  });
  it('身材範本套用後認得出來，不動身高與五官', () => {
    SHAPES.forEach((_, i) => {
      const l = shaped(lookOf('mio'), i);
      expect(shapeOf(l)).toBe(i);
      expect(cleanLook(l)).toEqual(l);
      expect([l.height, l.eye, l.style]).toEqual([lookOf('mio').height, MID, lookOf('mio').style]);
    });
  });
  it('存檔壞掉時略過，名稱去掉標籤', () => {
    expect(readSaved('{')).toEqual([]);
    expect(readSaved(JSON.stringify([{ name: '<i>小明</i>', code: 'ren' }, { name: 'x', code: '?' }, null]))).toEqual([{ name: 'i小明/i', code: 'ren' }]);
  });
});

describe('體型與五官的變形', () => {
  const frame: Frame = { tall: 1.66, foot: 0.151, knee: 0.569, hip: 0.942, chest: 1.27, neck: 1.376, head: [0, 1.447, -0.005], shoulder: [0.085, 1.34, -0.005], elbow: [0.33, 1.335, 0], wrist: [0.572, 1.328, 0.017] };
  it('滑桿在中間時完全不變', () => {
    const warp = warpOf(DEFAULT_LOOK, frame, FACE_MARKS.a);
    for (const p of [[0.1, 1.2, 0.05], [0.04, 1.5, 0.09], [0.4, 1.33, 0], [-0.05, 0.3, 0.02]] as const) warp(p[0], p[1], p[2], [0, 0, 0]).forEach((v, i) => expect(v).toBeCloseTo(p[i], 9));
  });
  it('再極端也不會翻面：外面的衣服變形後還在外面', () => {
    const looks = [all(DEFAULT_LOOK, 0), all(DEFAULT_LOOK, MID * 2), ...Array.from({ length: 24 }, (_, i) => ({ ...DEFAULT_LOOK, ...Object.fromEntries(sliders.map((f, k) => [f.key, ((i * 7919 + k * 104729) >> 3) % 2 ? 10 : 0])) }))];
    const h = 1e-4;
    let least = Infinity;
    for (const l of looks) {
      const warp = warpOf(l, frame, FACE_MARKS.a);
      for (let y = 0.02; y < 1.66; y += 0.021)
        for (let x = -0.62; x < 0.62; x += 0.023) {
          if (Math.abs(x) > 0.2 && Math.abs(y - 1.34) > 0.09) continue;
          for (let z = -0.14; z < 0.16; z += 0.025) {
            const [a, b, c, d] = [[0, 0, 0], [h, 0, 0], [0, h, 0], [0, 0, h]].map((o) => new THREE.Vector3(...warp(x + o[0], y + o[1], z + o[2], [0, 0, 0])));
            const det = b.sub(a).cross(c.sub(a)).dot(d.sub(a)) / h ** 3;
            if (det < least) least = det;
          }
        }
    }
    expect(least).toBeGreaterThan(0.25);
  });
});

describe('組裝', () => {
  it('每張臉、髮型、衣服、三級都組得起來，法線與權重正確', async () => {
    const check = async (look: Look, lod: number) => {
      const body = await assemble(look, lod, read);
      const names = skinned(body.root).map((m) => (m.material as THREE.Material).name);
      for (const n of ['skin', 'skin_head', 'eye', 'lash', 'hair']) expect(names).toContain(n);
      for (const m of skinned(body.root)) {
        const { position, normal, skinWeight } = m.geometry.attributes;
        for (let i = 0; i < position.count; i++) {
          const n = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i));
          const w = skinWeight.getX(i) + skinWeight.getY(i) + skinWeight.getZ(i) + skinWeight.getW(i);
          if (!(Math.abs(n - 1) < 0.01) || !(Math.abs(w - 1) < 0.02) || !Number.isFinite(position.getX(i) + position.getY(i))) throw new Error(`${m.name} ${i}：法線 ${n}、權重 ${w}`);
        }
      }
    };
    const extreme = all(DEFAULT_LOOK, 10);
    for (const base of [0, 1, 2]) for (const lod of [0, 1, 2]) for (let k = 0; k < STYLES.length; k++) await check({ ...extreme, base, style: k, outfit: k % OUTFITS.length }, lod);
  }, 60_000);

  it('站著的時候腳踩在地上，身高就是設定的身高', async () => {
    for (const look of [lookOf('sora'), all(lookOf('mio'), 10), all(lookOf('ren'), 0)]) {
      const s = new Standing(await assemble(look, 1, read), look, false, null);
      s.root.updateMatrixWorld(true);
      const box = new THREE.Box3();
      const v = new THREE.Vector3();
      for (const m of skinned(s.root)) {
        m.skeleton.update();
        for (let i = 0; i < m.geometry.attributes.position.count; i += 3) box.expandByPoint(m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld));
      }
      expect(Math.abs(box.min.y)).toBeLessThan(0.01);
      expect(Math.abs(box.max.y - (145 + look.height) / 100)).toBeLessThan(0.07);
    }
  });
});

describe('匯入自己的模型', () => {
  it('認得 Mixamo、VRM、Unreal、Blender 的骨頭名稱', () => {
    const same: Record<string, string[]> = {
      'upperArm.L': ['mixamorig:LeftArm', 'mixamorigLeftArm', 'J_Bip_L_UpperArm', 'upperarm_l', 'upper_arm.L', 'upperarm01L', 'LeftUpperArm'],
      'lowerArm.R': ['mixamorig:RightForeArm', 'J_Bip_R_LowerArm', 'lowerarm_r', 'forearm.R', 'RightLowerArm'],
      'upperLeg.L': ['mixamorig:LeftUpLeg', 'J_Bip_L_UpperLeg', 'thigh_l', 'thigh.L'],
      'lowerLeg.R': ['mixamorig:RightLeg', 'J_Bip_R_LowerLeg', 'calf_r', 'shin.R'],
      'finger2-3.L': ['mixamorig:LeftHandIndex3', 'J_Bip_L_Index3', 'index_03_l', 'f_index.03.L', 'finger2-3L'],
      'finger5-1.R': ['mixamorig:RightHandPinky1', 'J_Bip_R_Little1', 'pinky_01_r'],
      hips: ['mixamorig:Hips', 'J_Bip_C_Hips', 'pelvis', 'Hips'],
    };
    for (const [role, names] of Object.entries(same)) for (const n of names) expect(roleOf(n), n).toBe(role);
    for (const n of ['LeftHandThumb4', 'skirt_l_01', 'hair_L', 'LeftEye', 'mixamorig:HeadTop_End']) expect(roleOf(n), n).toBeNull();
  });
  it('讀 VRM 0.x 與 1.0 的對照表', () => {
    const old = vrmRoles({ extensions: { VRM: { humanoid: { humanBones: [{ bone: 'leftUpperArm', node: 4 }, { bone: 'rightThumbProximal', node: 7 }] } } } })!;
    expect([old.get('upperArm.L'), old.get('finger1-1.R')]).toEqual([4, 7]);
    const now = vrmRoles({ extensions: { VRMC_vrm: { humanoid: { humanBones: { leftThumbMetacarpal: { node: 2 }, leftIndexDistal: { node: 9 }, hips: { node: 1 } } } } } })!;
    expect([now.get('finger1-1.L'), now.get('finger2-3.L'), now.get('hips')]).toEqual([2, 9, 1]);
  });

  /** 用內建的人做一個 Mixamo 命名、背對、用公分、手臂往下斜的模型 */
  let model: THREE.Group;
  const MIXAMO: [RegExp, string][] = [[/^root$/, 'Hips'], [/^spine04$/, 'Spine'], [/^spine03$/, 'Spine1'], [/^spine01$/, 'Spine2'], [/^neck01$/, 'Neck'], [/^head$/, 'Head'], [/^clavicle(.)$/, 'Shoulder'], [/^upperarm01(.)$/, 'Arm'], [/^lowerarm01(.)$/, 'ForeArm'], [/^wrist(.)$/, 'Hand'], [/^upperleg01(.)$/, 'UpLeg'], [/^lowerleg01(.)$/, 'Leg'], [/^foot(.)$/, 'Foot'], [/^toe1-1(.)$/, 'ToeBase']];
  beforeAll(async () => {
    const body = await assemble(lookOf('ren'), 2, read);
    for (const b of bonesOf(body.root)) {
      const hit = MIXAMO.map(([re, n]) => [re.exec(b.name), n] as const).find(([m]) => m);
      const f = /^finger(\d)-(\d)(.)$/.exec(b.name);
      if (/^upperarm01/.test(b.name)) b.rotateOnWorldAxis(new THREE.Vector3(0, 0, 1), b.name.endsWith('L') ? -0.7 : 0.7);
      if (hit) b.name = `mixamorig${hit[0]![1] ? (hit[0]![1] === 'L' ? 'Left' : 'Right') : ''}${hit[1]}`;
      else if (f) b.name = `mixamorig${f[3] === 'L' ? 'Left' : 'Right'}Hand${['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'][+f[1] - 1]}${f[2]}`;
      else b.name = `extra_${b.name.replace(/\d|[LR]$/g, '')}`;
    }
    body.root.rotation.y = Math.PI;
    body.root.scale.setScalar(100);
    model = new THREE.Group().add(body.root);
    model.updateMatrixWorld(true);
  });
  it('骨架換成駕駛用的，轉正、站直、手臂打平', () => {
    const copy = findBones(model);
    expect(lacking(copy)).toEqual([]);
    const g = adopt(model, copy, '測試');
    if ('error' in g) throw new Error(g.error + g.missing.join());
    expect(g.tall).toBeCloseTo(1.7, 1);
    const at = (n: string) => bonesOf(g.root).find((b) => b.name === n)!.getWorldPosition(new THREE.Vector3());
    g.root.updateMatrixWorld(true);
    expect(at('wristL').x).toBeGreaterThan(0.4);
    expect(Math.abs(at('wristL').y - at('upperarm01L').y)).toBeLessThan(0.03);
    expect(at('toe1-1L').z).toBeGreaterThan(at('footL').z);
    for (const m of skinned(g.root)) expect(m.geometry.index!.count).toBeGreaterThan(0);
    expect(skinned(g.root).map((m) => (m.material as THREE.Material).name)).toContain('own_head');
  });
  it('缺骨頭時說出缺哪些', () => {
    const bare = new THREE.Group();
    const hips = Object.assign(new THREE.Bone(), { name: 'Hips' });
    bare.add(hips);
    expect(lacking(findBones(bare))).toEqual(expect.arrayContaining(['頭', '左上臂', '右手食指（三節）']));
    expect(adopt(bare, findBones(bare))).toMatchObject({ error: expect.stringContaining('沒有綁定骨架') });
  });
  it('匯入的檔案不在這台裝置時改用內建的人', async () => {
    const own = { ...DEFAULT_LOOK, base: FACES.findIndex((f) => f.id === 'own') };
    expect((await assemble(own, 2, read)).foreign).toBe(false);
    expect(sameLook(own, DEFAULT_LOOK)).toBe(false);
    expect(sizeOf(FIELDS[0])).toBe(4);
  });
});
