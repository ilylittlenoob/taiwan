/**
 * 駕駛動作檢視：慢動作播放每個換檔、換手、手煞車。
 * http://localhost:5173/debug/driver.html?car=kaze86&view=cockpit&height=1.75
 * 截圖用：&act=1-2&at=0.15（播放動作並停在第幾秒）；act：a-b 換檔、wheel:角度、brake、throttle、handbrake
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DriverVisual } from '../src/driver/DriverVisual';
import type { DriverInput } from '../src/driver/Driver';
import { placeWheels } from '../src/vehicle/carCheck';
import { CARS } from '../src/vehicle/cars';
import { cabinGlow, loadGlbCar } from '../src/vehicle/glbCar';

const q = new URLSearchParams(location.search);
const cars = CARS.filter((c) => c.driver && c.modelUrl);
const car = cars.find((c) => c.id === q.get('car')) ?? cars[0];
const [hx, hy, hz] = car.driver!.hip;
type View = { pos: [number, number, number]; at: [number, number, number]; fov: number };
const VIEWS: Record<string, View | null> = {
  cockpit: null,
  look: null,
  over: { pos: [hx - 0.75, hy + 0.85, hz - 0.15], at: [hx - 0.05, hy + 0.25, hz + 0.42], fov: 55 },
  hands: { pos: [hx - 0.1, hy + 0.62, hz + 0.02], at: [hx - 0.02, hy + 0.26, hz + 0.56], fov: 55 },
  rim: { pos: [hx + 0.42, hy + 0.5, hz + 0.25], at: [hx + 0.17, hy + 0.27, hz + 0.54], fov: 38 },
  knob: { pos: [hx - 0.85, hy + 0.55, hz + 0.35], at: [0, hy + 0.17, hz + 0.4], fov: 32 },
  feet: { pos: [hx - 0.45, hy + 0.25, hz + 0.35], at: [hx, hy - 0.1, hz + 0.95], fov: 55 },
  side: { pos: [hx + 2.0, hy + 0.4, hz + 0.25], at: [hx, hy + 0.2, hz + 0.3], fov: 42 },
  inner: { pos: [hx - 1.9, hy + 0.4, hz + 0.25], at: [hx, hy + 0.2, hz + 0.3], fov: 42 },
  front: { pos: [hx - 0.15, hy + 0.85, hz + 1.9], at: [hx, hy + 0.4, hz], fov: 32 },
  face: { pos: [hx - 0.12, hy + 0.66, hz + 0.72], at: [hx, hy + 0.60, hz - 0.12], fov: 27 },
  bust: { pos: [hx + 0.25, hy + 0.62, hz + 1.0], at: [hx, hy + 0.45, hz - 0.1], fov: 36 },
  outside: { pos: [3.6, 1.5, 2.8], at: [0.1, 0.75, -0.1], fov: 30 },
};
const name = q.get('view') ?? 'cockpit';
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9aa4ac);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const sun = new THREE.DirectionalLight(0xfff2e0, 1.7);
sun.position.set(3, 7, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.normalBias = 0.01;
Object.assign(sun.shadow.camera, { left: -2.5, right: 2.5, top: 2.5, bottom: -2.5 });
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x6b6e70, roughness: 0.9 }));
ground.receiveShadow = true;
scene.add(ground);

const model = await loadGlbCar(car, Number(q.get('lod') ?? 1), cabinGlow(car));
placeWheels(model, car);
const paint = car.paints[0];
model.traverse((o) => {
  const m = (o as THREE.Mesh).material as THREE.MeshPhysicalMaterial | undefined;
  if (m?.name === 'paint_upper') m.color.setHex(paint.upper);
  if (m?.name === 'paint_lower') m.color.setHex(paint.lower);
  if (m?.name === 'glass') m.opacity = 0.12;
  // 側面看動作時拿掉車殼
  if (!['cockpit', 'look', 'outside', 'front'].includes(name) && /^(body_shell|door|roof|headliner|glass|windshield|rear_glass|quarter|pillar|cabin_door|liner|mirror|fuel|.*window)/.test(o.name)) o.visible = false;
});
scene.add(model);
const person = await DriverVisual.load(model.getObjectByName('glb_body')!, car.driver!, Number(q.get('human') ?? 0), null, q.get('who') ?? 'sora', q.has('height') ? Number(q.get('height')) : undefined);
const steering = model.getObjectByName('steering_wheel')!;
const inside = name === 'cockpit' || name === 'look';
person.headless = inside;

const view = VIEWS[name];
const camera = new THREE.PerspectiveCamera(view?.fov ?? 68, innerWidth / innerHeight, 0.03, 100);
let orbit: OrbitControls | null = null;
if (view) {
  camera.position.set(...view.pos);
  orbit = new OrbitControls(camera, renderer.domElement);
  orbit.target.set(...view.at);
  orbit.update();
} else {
  const e = person.driver.eye.clone();
  camera.position.copy(e);
  camera.lookAt(e.x - (name === 'look' ? 0.12 : 0), e.y - (name === 'look' ? 0.62 : 0.075), e.z + 1);
}

const T = car.shiftTime;
const input: DriverInput = { wheel: 0, throttle: 0.3, brake: 0, clutch: null, handbrake: false, gear: 1, shiftTime: T, speed: 15, lateral: 0, accel: 0 };
let clock = 0;
let act: { name: string; t: number } | null = null;
/** 動作的腳本：t 是開始後幾秒 */
function script(name: string, t: number, dt: number): void {
  const [a, b] = name.split('-').map((v) => (v === 'R' ? -1 : Number(v)));
  if (name.startsWith('wheel:')) {
    const to = (Number(name.slice(6)) * Math.PI) / 180;
    const v = 5 * dt;
    const goal = t < 2.2 ? to : 0;
    input.wheel += Math.max(-v, Math.min(v, goal - input.wheel));
    input.lateral = input.wheel * 1.6;
  } else if (name === 'brake') input.brake = t < 1.2 ? Math.min(1, t * 4) : 0;
  else if (name === 'throttle') input.throttle = t < 1.2 ? 1 : 0.2;
  else if (name === 'handbrake') input.handbrake = t < 1.3;
  else if (!Number.isNaN(b)) input.gear = b;
  void a;
}
function tick(dt: number): void {
  if (act) {
    act.t += dt;
    script(act.name, act.t, dt);
  }
  person.update(dt, input);
  steering.rotation.z = input.wheel;
}
function start(name: string): void {
  const from = name.split('-')[0];
  if (name.includes('-') && !name.startsWith('wheel')) {
    input.gear = from === 'R' ? -1 : Number(from);
    for (let i = 0; i < 180; i++) person.update(1 / 60, input);
  }
  act = { name, t: 0 };
}
for (let i = 0; i < 180; i++) person.update(1 / 60, input);
const at = q.get('at');
if (q.get('act')) start(q.get('act')!);
if (at) for (let t = 0; t < Number(at) - 1e-6; t += 1 / 240) tick(1 / 240);

const bar = document.getElementById('bar')!;
const button = (label: string, f: () => void) => {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = f;
  bar.append(b);
};
let slow = Number(q.get('slow') ?? 0.25);
if (!q.get('clean')) {
  for (const v of Object.keys(VIEWS)) button(v, () => (q.set('view', v), (location.search = q.toString())));
  const top = car.gears.length;
  for (let g = 1; g < top; g++) button(`${g}→${g + 1}`, () => start(`${g}-${g + 1}`));
  for (let g = top; g > 1; g--) button(`${g}→${g - 1}`, () => start(`${g}-${g - 1}`));
  button('1→R', () => start('1-R'));
  button('打方向盤 240°', () => start('wheel:240'));
  button('反方向', () => start('wheel:-240'));
  button('煞車', () => start('brake'));
  button('手煞車', () => start('handbrake'));
  for (const s of [1, 0.25, 0.1]) button(`${s}×`, () => (slow = s));
  for (const h of ['1.50', '1.75', '1.95']) button(`${h} m`, () => (q.set('height', h), (location.search = q.toString())));
}
const info = document.getElementById('info')!;
let last = 0;
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - last) / 1000) * slow;
  last = now;
  if (!at) {
    clock += dt;
    tick(dt);
  }
  orbit?.update();
  if (inside) camera.position.copy(person.driver.eyeNow);
  renderer.render(scene, camera);
  const c = person.driver.controls;
  if (!q.get('clean')) info.textContent = `${person.driver.state}　${act ? `${act.name} ${act.t.toFixed(2)} 秒` : ''}\n離合器 ${c.clutch.toFixed(2)}　煞車 ${c.brake.toFixed(2)}　油門 ${c.throttle.toFixed(2)}　速度 ${slow}×`;
  (window as unknown as { ready: number }).ready = ((window as unknown as { ready?: number }).ready ?? 0) + 1;
});
