import * as THREE from 'three';
import type { DriverInput, Hold } from './Driver';
import { assemble, bareParts } from './assemble';
import { DriverVisual } from './DriverVisual';
import { FIELDS, heightOf, lookOf, MID, MIX, PRESETS, type Look } from './look';
import { dressed } from './wardrobe/options';
import type { DriverMounts } from './types';

/** 最矮、一般、最高的角色各檢查一次 */
export const HEIGHTS = [1.5, 1.75, 1.95];
type Read = (file: string) => Promise<Uint8Array>;
/** 全部滑桿往同一邊推到底 */
const extreme = (id: string, v: number): Look => ({ ...lookOf(id), ...Object.fromEntries(FIELDS.filter((f) => !f.options).map((f) => [f.key, v])) });
/** 誰、多高：男性試三種身高，每個現成的角色用自己的身高，再加上最矮最小與最高最大的體型 */
export const SITTERS: [string, Look, number][] = [
  ...PRESETS.flatMap((p) => (p.id === 'ren' ? HEIGHTS : [heightOf(p.look)]).map((h): [string, Look, number] => [p.id, p.look, h])),
  // 自由搭配：大袖長袍與厚外套最容易碰到車內
  ['大袖長袍', { ...lookOf('sora'), outfit: MIX, ...dressed({ tn: 'cross', ts: 'kimono', tl: 'whole', bk: 'robe', wk: 'obi', fk: 'cloth' }) }, 1.66],
  ['大衣長靴', { ...lookOf('ren'), outfit: MIX, ...dressed({ tn: 'turtle', ts: 'long', ok: 'coat', bk: 'cargo', fk: 'boots', hk: 'beret' }) }, 1.78],
  ['最小', extreme('sora-pilot', 0), 1.45],
  ['最大', extreme('ren', MID * 2), 1.95],
];

export interface DriverIssue {
  level: 'red' | 'yellow';
  part: string;
  detail: string;
}

const cm = (m: number) => `${(m * 100).toFixed(1)} cm`;
const deg = (r: number) => Math.round((r * 180) / Math.PI);
export const bytes = (raw: Uint8Array): ArrayBuffer => raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;

/** 把駕駛放上車（Node 用，不讀貼圖） */
export async function seatIn(model: THREE.Object3D, mounts: DriverMounts, read: Read, height: number, look: Look = lookOf('ren')): Promise<DriverVisual> {
  const v = new DriverVisual(await assemble(look, 1, bareParts(read)), look, model.getObjectByName('glb_body')!, mounts, null, false, null, height);
  model.updateMatrixWorld(true);
  return v;
}

/** 車內不會動的東西（車身座標，y = 0 是地面）：中控台、儀表板、車門，用來檢查膝蓋 */
function cabinPoints(body: THREE.Object3D): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  const inv = body.matrixWorld.clone().invert();
  const moving = new Set(['shift_lever', 'handbrake_lever', 'pedal_clutch', 'pedal_brake', 'pedal_throttle', 'seat_driver', 'steering_wheel', 'driver']);
  const walk = (o: THREE.Object3D): void => {
    if (moving.has(o.name)) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && /^cabin_/.test(mesh.name)) {
      const p = mesh.geometry.attributes.position;
      const m = inv.clone().multiply(mesh.matrixWorld);
      for (let i = 0; i < p.count; i++) out.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(m));
    }
    o.children.forEach(walk);
  };
  walk(body);
  return out;
}

/**
 * 駕駛的檢查（npm run scan-cars）：每個換檔、打滿方向盤、手煞車都播一遍，
 * 看手有沒有搆到、手指有沒有插進握住的東西、手腕有沒有折斷、膝蓋有沒有穿過儀表板與方向盤。
 */
export async function checkDriver(model: THREE.Object3D, mounts: DriverMounts, gears: number, shiftTime: number, read: Read, lock = 4.2): Promise<DriverIssue[]> {
  const issues: DriverIssue[] = [];
  const body = model.getObjectByName('glb_body')!;
  model.updateMatrixWorld(true);
  const solid = cabinPoints(body);
  for (const n of ['pedal_brake', 'pedal_throttle', 'seat_driver', ...(mounts.pedals.clutch ? ['pedal_clutch'] : []), ...(mounts.shift ? ['shift_lever'] : []), ...(mounts.handbrake ? ['handbrake_lever'] : [])])
    if (!model.getObjectByName(n)) issues.push({ level: 'red', part: n, detail: '缺少會動的節點' });
  for (const [who, look, height] of SITTERS) {
    const { driver, rig } = await seatIn(model, mounts, read, height, look).then((v) => ({ driver: v.driver, rig: v.driver.rig }));
    const worst = new Map<string, { v: number; level: 'red' | 'yellow'; text: string }>();
    const note = (part: string, v: number, yellow: number, red: number, text: (v: number) => string) => {
      if (v <= yellow || v <= (worst.get(part)?.v ?? -Infinity)) return;
      worst.set(part, { v, level: v > red ? 'red' : 'yellow', text: text(v) });
    };
    // 手指：握住時至少四根碰得到，而且不能插進去
    const holds: Hold[] = ['rim', ...(mounts.shift ? ['shift' as const] : []), ...(mounts.handbrake ? ['handbrake' as const] : [])];
    const names = { rim: '方向盤', shift: '排檔桿', handbrake: '手煞車' };
    for (const hold of holds)
      for (const s of ['L', 'R'] as const) {
        if (hold !== 'rim' && s !== driver.shiftHand) continue;
        const g = driver.gaps(s, hold);
        note(`手指 ${s} ${names[hold]}`, -Math.min(...g.flat()), 0.002, 0.004, (v) => `插進${names[hold]} ${cm(v)}`);
        const touching = g.filter((f) => Math.min(...f) < 0.004).length;
        // 桿頭很小，三根手指包得住就算握住
        const need = hold === 'shift' ? 3 : 4;
        if (touching < need) worst.set(`握住 ${s} ${names[hold]}`, { v: 1, level: 'red', text: `只有 ${touching} 根手指碰到${names[hold]}` });
      }

    const [seg, q, r] = [new THREE.Line3(), new THREE.Vector3(), new THREE.Vector3()];
    const k = rig.scale;
    const knees = (what: string) => {
      for (const s of ['L', 'R'] as const) {
        const [hip, knee, foot] = [rig.pos('upperleg01' + s), rig.pos('lowerleg01' + s), rig.pos('foot' + s)];
        for (const [a, b, wide, narrow] of [[hip, knee, 0.075, 0.056], [knee, foot, 0.056, 0.042]] as const) {
          seg.set(a.clone().lerp(b, a === hip ? 0.45 : 0), b.clone().lerp(a, a === knee ? 0.35 : 0));
          const depth = (p: THREE.Vector3) => {
            const t = seg.closestPointToPointParameter(p, true);
            return (wide + (narrow - wide) * t) * k - seg.at(t, q).distanceTo(p);
          };
          for (const p of solid) if (Math.abs(p.x - knee.x) < 0.14 && Math.abs(p.z - knee.z) < 0.4) note(`膝蓋 ${s}`, depth(p), 0.012, 0.03, (v) => `${what}時穿進內裝 ${cm(v)}`);
          for (let i = 0; i < 48; i++) {
            const c = (i / 48) * Math.PI * 2;
            r.set(Math.cos(c) * mounts.wheel.r, Math.sin(c) * mounts.wheel.r, 0).applyAxisAngle(new THREE.Vector3(1, 0, 0), (mounts.wheel.lean * Math.PI) / 180).add(driver.wheelAt);
            note(`大腿 ${s}`, depth(r) + mounts.wheel.tube, 0.012, 0.03, (v) => `${what}時碰到方向盤 ${cm(v)}`);
          }
        }
      }
    };
    const input: DriverInput = { wheel: 0, throttle: 0.3, brake: 0, clutch: null, handbrake: false, gear: 1, shiftTime, speed: 15, lateral: 0, accel: 0 };
    const run = (what: string, time: number, step?: (t: number) => void) => {
      for (let t = 0; t < time; t += 1 / 60) {
        step?.(t);
        driver.update(1 / 60, input);
        for (const s of ['L', 'R'] as const) {
          const h = driver.hands[s];
          note(`手臂 ${s}`, h.short, 0.012, 0.03, (v) => `${what}時搆不到，差 ${cm(v)}`);
          note(`手腕 ${s}`, h.busy ? 0 : driver.bend(s), 1.13, 1.4, (v) => `${what}時手腕折了 ${deg(v)}°`);
          note(`前臂 ${s}`, h.busy ? 0 : Math.abs(h.twist), 1.92, 2.3, (v) => `${what}時前臂扭了 ${deg(v)}°`);
        }
      }
      knees(what);
    };
    run('直走', 1);
    if (mounts.shift?.kind === 'manual')
      for (const g of [...Array.from({ length: gears - 1 }, (_, i) => i + 2), ...Array.from({ length: gears - 1 }, (_, i) => gears - 1 - i), -1]) {
        input.gear = g;
        run(g < 0 ? '入倒檔' : `入 ${g} 檔`, 0.7);
        const [x, z] = mounts.shift.gate[g];
        if (Math.abs(driver.controls.lever.x) + Math.abs(driver.controls.lever.z) === 0 && (x || z)) worst.set('檔位', { v: 1, level: 'red', text: `${g} 檔的排檔桿沒有動` });
      }
    input.gear = 1;
    run('回到方向盤', 1.6);
    if (mounts.handbrake) {
      input.handbrake = true;
      run('拉手煞車', 0.8);
      input.handbrake = false;
    }
    run('回到方向盤', 1.2);
    input.brake = 1;
    run('煞車', 0.5);
    input.brake = 0;
    for (const side of [1, -1]) {
      run('打滿方向盤', 1.4, (t) => (input.wheel = side * Math.min(lock, t * 4.5)));
      run('回正', 1.4, (t) => (input.wheel = side * Math.max(0, lock - t * 4.5)));
    }
    for (const [part, { level, text }] of worst) issues.push({ level, part: `${who} ${height.toFixed(2)} m ${part}`, detail: text });
    model.getObjectByName('driver')?.removeFromParent();
  }
  return issues;
}
