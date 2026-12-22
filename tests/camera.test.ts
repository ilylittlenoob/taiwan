import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { mergeSettings } from '../src/core/Settings';
import { defaultInputSettings, restorePad, type LookSettings } from '../src/input/bindings';
import { InputManager, type LookInput } from '../src/input/InputManager';
import { CameraBlock } from '../src/levels/CameraBlock';
import { ROAD, RoadPath } from '../src/levels/RoadPath';
import type { EdgeKind, EdgePlan } from '../src/levels/roadside';
import { ChaseCamera } from '../src/vehicle/ChaseCamera';
import { lookCurve, wrap } from '../src/vehicle/lookMath';

const DT = 1 / 60;
const RAD = Math.PI / 180;
const button = (v: number) => ({ pressed: v > 0, touched: v > 0, value: v });

function setup() {
  const pad = { id: 'Xbox', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => button(0)) };
  const input = new InputManager(defaultInputSettings(), () => [pad as unknown as Gamepad]);
  const win = new EventTarget() as unknown as Window;
  input.attach(win);
  input.update(DT);
  return { pad, input, win };
}
const mouse = (win: Window, type: string, o: object) => win.dispatchEvent(Object.assign(new Event(type), o));

describe('視角輸入', () => {
  it('死區內不動、小推動慢、推到底全速，方向不變', () => {
    expect(lookCurve(0.1, 0.1, 0.15)).toEqual({ x: 0, y: 0 });
    expect(lookCurve(0.5, 0, 0.15).x).toBeLessThan(0.2);
    expect(lookCurve(-1, 0, 0.15).x).toBe(-1);
    const d = lookCurve(0.6, 0.3, 0.15);
    expect(d.x / d.y).toBeCloseTo(2);
  });

  it('右類比：往右與往上為正，可反轉', () => {
    const { pad, input } = setup();
    pad.axes = [0, 0, 1, 0];
    input.update(DT);
    expect([input.lookX, input.view.by]).toEqual([1, 'stick']);
    pad.axes = [0, 0, 0, -1];
    input.update(DT);
    expect(input.lookY).toBe(1);
    input.settings.look.invertY = true;
    input.update(DT);
    expect(input.lookY).toBe(-1);
    expect(input.drive.steer).toBe(0);
  });

  it('按住滑鼠右鍵拖曳才會轉，太快的位移留到下一幀', () => {
    const { input, win } = setup();
    mouse(win, 'pointermove', { buttons: 0, movementX: 50, movementY: 0 });
    input.update(DT);
    expect(input.lookX).toBe(0);
    mouse(win, 'pointerdown', { button: 2, buttons: 2 });
    mouse(win, 'pointermove', { buttons: 2, movementX: 20, movementY: 5 });
    input.update(DT);
    expect(input.lookX).toBe(1);
    expect(input.lookY).toBeLessThan(0);
    input.update(DT);
    expect(input.lookX).toBeGreaterThan(0.5);
    input.update(DT);
    expect([input.lookX, input.view.by]).toEqual([0, 'drag']);
    mouse(win, 'pointerup', { button: 2, buttons: 0 });
    input.update(DT);
    expect(input.view.by).toBeNull();
  });

  it('R3 按住看後方；View 短按開車機、長按回到路上', () => {
    const { pad, input } = setup();
    pad.buttons[11] = button(1);
    input.update(DT);
    expect([input.view.back, input.wasPressed('reset')]).toEqual([true, false]);
    pad.buttons[11] = button(0);
    const press = (seconds: number) => {
      const got = { unit: 0, reset: 0 };
      for (let t = 0; t < seconds + 0.2; t += DT) {
        pad.buttons[8] = button(t < seconds ? 1 : 0);
        input.update(DT);
        if (input.wasPressed('unit')) got.unit++;
        if (input.wasPressed('reset')) got.reset++;
      }
      return got;
    };
    expect(press(0.15)).toEqual({ unit: 1, reset: 0 });
    expect(press(1)).toEqual({ unit: 0, reset: 1 });
    input.settings.pad.reset = 16;
    pad.buttons[8] = button(1);
    input.update(DT);
    expect(input.wasPressed('unit')).toBe(true); // 有單獨按鈕時不用等放開
  });

  it('舊存檔的 R3 讓給看後方；使用者自己指定的 R3 不搶走', () => {
    const base = { ...defaultInputSettings().pad } as Record<string, number | undefined>;
    delete base.lookBack;
    expect(restorePad({ ...base, reset: 11 })).toMatchObject({ lookBack: 11, reset: -1 });
    expect(restorePad({ ...base, reset: 10, diff: 11 })).toMatchObject({ lookBack: -1, reset: 10, diff: 11 });
    expect(mergeSettings({ input: { look: { x: 9, returnDelay: 0, invertY: true } } }).input.look).toMatchObject({ x: 1, returnDelay: 0, invertY: true });
  });
});

/** 直路，往 +Z；車在 z=100 的車道上 */
const straight = new RoadPath([[0, 0, 0], [0, 0, 100], [0, 0, 200]], false);
const plan = (kind: EdgeKind, wall = 0): EdgePlan => ({ kinds: Array(straight.samples.length).fill(kind), wall: Array(straight.samples.length).fill(wall) });
const right = -1.75; // 右側車道在 -X
const HINT = straight.nearest(right, 100).index;

function drive(o: { block?: CameraBlock; look?: Partial<LookSettings>; view?: number } = {}) {
  const cam = new ChaseCamera();
  const pos = new Vector3(right, 0.5, 100);
  const rot = new Quaternion();
  const input: LookInput = { x: 0, y: 0, by: null, back: false };
  for (let i = 0; i < (o.view ?? 0); i++) cam.next();
  cam.snap(pos, rot);
  const settings = { ...defaultInputSettings().look, ...o.look };
  const steps: number[] = [];
  const run = (seconds: number, set: Partial<LookInput> = {}) => {
    Object.assign(input, { x: 0, y: 0, by: null, back: false }, set);
    for (let t = 0; t < seconds - 1e-6; t += DT) {
      const last = cam.camera.position.clone();
      cam.update(DT, pos, rot, new Vector3(), 0, { input, settings, sliding: 0, clear: (a, b) => o.block?.clear(a, b, HINT) ?? 1 });
      steps.push(last.distanceTo(cam.camera.position));
    }
    const rel = cam.camera.position.clone().sub(pos);
    const dir = cam.camera.getWorldDirection(new Vector3());
    return { rel, dir, yaw: Math.atan2(-dir.x, dir.z) / RAD, distance: rel.length() };
  };
  run(0.5);
  steps.length = 0;
  return { cam, run, pos, steps };
}

describe('追尾鏡頭', () => {
  it('往右推時看向右邊、可以轉整圈，放開 1.5 秒後走最短方向回正', () => {
    const { run, steps } = drive();
    expect(run(0.3, { x: 1, by: 'stick' }).yaw).toBeGreaterThan(20);
    let turned = 0;
    let last = run(DT, { x: 1, by: 'stick' }).yaw;
    for (let i = 0; i < 180; i++) {
      const y = run(DT, { x: 1, by: 'stick' }).yaw;
      turned += wrap((y - last) * RAD) / RAD;
      last = y;
    }
    expect(turned).toBeGreaterThan(360);
    const held = run(0.5).yaw;
    expect(run(0.7).yaw).toBeCloseTo(held, 0); // 還沒到時間，停在原處
    expect(Math.abs(run(3.5).yaw)).toBeLessThan(1);
    expect(Math.max(...steps)).toBeLessThan(0.45); // 沒有跳動
  });

  it('仰角限制在 -10° 到 60°，也可以不回正', () => {
    const { run } = drive({ look: { returnDelay: 0 } });
    const angle = (rel: Vector3) => Math.atan2(rel.y - 0.75, Math.hypot(rel.x, rel.z)) / RAD;
    expect(angle(run(3, { y: -1, by: 'stick' }).rel)).toBeCloseTo(60, 0);
    expect(angle(run(3, { y: 1, by: 'stick' }).rel)).toBeCloseTo(-10, 0);
    expect(angle(run(20).rel)).toBeCloseTo(-10, 0);
  });

  it('看後方立刻切換，放開立刻回到前方；換視角時歸零', () => {
    const { run, cam } = drive();
    expect(Math.abs(run(DT, { back: true }).yaw)).toBeCloseTo(180, 0);
    expect(run(DT).yaw).toBeCloseTo(0, 0);
    run(0.5, { x: 1, by: 'stick' });
    for (let i = 0; i < 4; i++) cam.next();
    expect(run(DT).yaw).toBeCloseTo(0, 0);
  });

  it('不會鑽進路面、駁坎與隧道牆，也不會跑進車身', () => {
    const cases = {
      路面: new CameraBlock(straight, null, { [-1]: plan('rail'), 1: plan('rail') }),
      駁坎: new CameraBlock(straight, null, { [-1]: plan('wall', 3.4), 1: plan('wall', 3.4) }),
      隧道: new CameraBlock(straight, null, { [-1]: plan('rail'), 1: plan('rail') }, [[40, 160]]),
    };
    for (const [name, block] of Object.entries(cases))
      for (const view of [0, 1]) {
        const { run, cam, pos } = drive({ block, view });
        for (let i = 0; i < 420; i++) {
          const { rel } = run(DT, { x: 1, y: Math.sin(i / 40), by: 'stick' });
          const p = cam.camera.position;
          const at = `${name} 視角${view} 第${i}幀 ${p.toArray().map((v) => v.toFixed(2))}`;
          expect(p.y, at).toBeGreaterThan(0.25);
          if (name === '駁坎' && p.y < 3.4) expect(Math.abs(p.x), at).toBeLessThan(ROAD.rail);
          if (name === '隧道') expect(Math.abs(p.x), at).toBeLessThan(ROAD.edge + 0.5);
          const inCar = Math.abs(rel.x) < 0.9 && Math.abs(rel.z) < 2.2 && p.y < pos.y + 0.8;
          expect(inCar, at).toBe(false);
        }
      }
  });

  it('護欄看得過去：鏡頭高於護欄時不會被擋，低於時會靠近', () => {
    const block = new CameraBlock(straight, null, { [-1]: plan('rail'), 1: plan('rail') });
    const from = { x: right, y: 1.2, z: 100 };
    expect(block.clear(from, { x: right - 6, y: 2.4, z: 100 }, HINT)).toBe(1);
    const t = block.clear(from, { x: right - 6, y: 0.7, z: 100 }, HINT);
    expect(Math.abs(right - 6 * t)).toBeLessThan(ROAD.rail);
    expect(t).toBeGreaterThan(0.4);
  });
});

describe('車內視角', () => {
  it('左右 120°、上下 40°，放開後回正前方', () => {
    const { run, steps } = drive({ view: 3 });
    expect(run(2, { x: 1, by: 'stick' }).yaw).toBeCloseTo(120, 0);
    expect(run(2, { x: -1, by: 'stick' }).yaw).toBeCloseTo(-120, 0);
    expect(Math.asin(run(2, { y: 1, by: 'stick' }).dir.y) / RAD).toBeCloseTo(40 - 4.3, 0);
    expect(run(DT).yaw).not.toBeCloseTo(90);
    expect(Math.abs(run(1.2).yaw)).toBeLessThan(1);
    expect(Math.max(...steps)).toBeLessThan(0.02);
  });
});
