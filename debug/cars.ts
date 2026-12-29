/**
 * 開發用的車輛檢視：所有車排成一格一格，切換視角比對外型。
 * http://localhost:5173/debug/cars.html?view=front&car=raijin80
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { cabinGlow, loadGlbCar } from '../src/vehicle/glbCar';
import { buildCar, eyePosition } from '../src/vehicle/buildCar';
import { MODEL_LIST, MODELS, modelGeometry } from '../src/traffic/models';
import { placeWheels } from '../src/vehicle/carCheck';
import { CARS, groundOf } from '../src/vehicle/cars';

const VIEWS: Record<string, { pos: [number, number, number]; target: [number, number, number]; fov: number }> = {
  front: { pos: [4.6, 1.7, 5.8], target: [0, 0.55, 0], fov: 32 },
  rear: { pos: [-4.4, 1.6, -5.8], target: [0, 0.6, 0], fov: 32 },
  side: { pos: [8.4, 0.75, 0], target: [0, 0.6, 0], fov: 32 },
  top: { pos: [0.01, 8, 0], target: [0, 0, 0], fov: 38 },
  nose: { pos: [0, 0.75, 6.4], target: [0, 0.6, 0], fov: 26 },
  tail: { pos: [0, 0.85, -6.4], target: [0, 0.6, 0], fov: 26 },
  inside: { pos: [-2.2, 2.6, -1.6], target: [0.1, 0.55, 0.3], fov: 34 },
  cabin: { pos: [0.36, 1.12, 0.05], target: [0.2, 0.85, 1.5], fov: 70 },
  wheel: { pos: [2.6, 0.45, 2.6], target: [0.85, 0.35, 1.25], fov: 30 },
};
const q = new URLSearchParams(location.search);
const view = VIEWS[q.get('view') ?? 'front'] ?? VIEWS.front;
const only = q.get('car');
const list = only ? CARS.filter((c) => only.split(',').includes(c.id)) : CARS;

const bar = document.getElementById('bar')!;
for (const v of Object.keys(VIEWS)) {
  const b = document.createElement('button');
  b.textContent = v;
  b.onclick = () => {
    q.set('view', v);
    location.search = q.toString();
  };
  bar.append(b);
}

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
document.body.append(renderer.domElement);
const pmrem = new THREE.PMREMGenerator(renderer);

const cols = Math.ceil(Math.sqrt(list.length * (innerWidth / innerHeight)));
const rows = Math.ceil(list.length / cols);
const w = innerWidth / cols;
const h = (innerHeight - 30) / rows;

// ?traffic=1：路上 AI 車的車款
const traffic = q.get('traffic') === '1';
const TRAFFIC_PAINTS = [0xe8e8e6, 0x8c9196, 0x2b3d5e, 0xf2c21b, 0x7a1c1c, 0xf4f4f2, 0x2a6db5, 0xd84c2a];
/** ?double=1 兩面都畫（破圖時用來判斷是不是面的方向反了）；?lit=1 車燈亮 */
function trafficCar(id: (typeof MODEL_LIST)[number], paint: number): THREE.Object3D {
  const { paint: body, trim, lamps } = modelGeometry(id);
  const side = q.get('double') === '1' ? THREE.DoubleSide : THREE.FrontSide;
  const root = new THREE.Group();
  const add = (g: THREE.BufferGeometry, color: number) => {
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ side, vertexColors: true, roughness: 0.45, metalness: 0.3, color }));
    m.castShadow = true;
    root.add(m);
  };
  add(body, MODELS[id].paint ?? paint);
  add(trim, 0xffffff);
  const lit = q.get('lit') === '1';
  for (const k of [-1, 1])
    for (const [l, color] of [[lamps.tail, lit ? 0xff2a1a : 0x6a0c08], ...(lit ? [[lamps.head, 0xfff4dc]] : [])] as [typeof lamps.tail, number][]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(l.w, l.h, l.d), new THREE.MeshBasicMaterial({ color, toneMapped: false }));
      m.position.set(k * l.x, l.y, l.z);
      root.add(m);
    }
  return root;
}
const scenes = await Promise.all((traffic ? (MODEL_LIST as unknown as typeof list) : list).map(async (car, i) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8d969e);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(4, 8, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 });
  scene.add(sun, new THREE.HemisphereLight(0xdfe8f0, 0x50483e, 0.6));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(30, 30).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x6b6e70, roughness: 0.9 }));
  ground.receiveShadow = true;
  scene.add(ground);
  const id = car as unknown as (typeof MODEL_LIST)[number];
  const model: THREE.Object3D = traffic
    ? trafficCar(id, TRAFFIC_PAINTS[i % TRAFFIC_PAINTS.length])
    : car.modelUrl
      ? await loadGlbCar(car, Number(q.get('lod') ?? 0), cabinGlow(car))
      : buildCar(car);
  if (traffic) model.scale.setScalar(4.5 / Math.max(4.5, MODELS[id].length));
  else placeWheels(model, car);
  // 剖面：拿掉車頂與玻璃看內裝
  if (q.get('view') === 'inside') {
    const cut = /^(roof|headliner|hatch_|windshield|pillar|c_pillar|b_pillar|door_window|window_frame|targa|visor|mirror_inner|soft_top)/;
    model.traverse((o) => {
      if (cut.test(o.name)) o.visible = false;
    });
  }
  const paint = traffic ? { upper: 0, lower: 0 } : car.paints[0];
  if (!traffic) model.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshPhysicalMaterial | undefined;
    if (!m) return;
    if (m.name === 'paint_upper') m.color.setHex(paint.upper);
    if (m.name === 'paint_lower') m.color.setHex(paint.lower);
  });
  scene.add(model);
  const camera = new THREE.PerspectiveCamera(view.fov, w / h, 0.02, 100);
  if (q.get('view') === 'cabin' && !traffic) {
    // 駕駛的眼睛（車身座標；模型整體抬高了 -groundOf）
    const e = eyePosition(car);
    const g = groundOf(car);
    camera.position.set(e.x, e.y - g, e.z);
    camera.lookAt(e.x - 0.25, e.y - g - 0.22, e.z + 1);
  } else {
    camera.position.set(...view.pos);
    camera.lookAt(...view.target);
  }
  const label = document.createElement('div');
  label.className = 'label';
  label.textContent = traffic ? `${MODELS[id].name}（${id}）` : `${car.name}（${car.id}）`;
  label.style.left = `${(i % cols) * w + 6}px`;
  label.style.top = `${30 + Math.floor(i / cols) * h + 4}px`;
  document.body.append(label);
  return { scene, camera };
}));

renderer.setScissorTest(true);
scenes.forEach(({ scene, camera }, i) => {
  const x = (i % cols) * w;
  const y = innerHeight - 30 - (Math.floor(i / cols) + 1) * h;
  renderer.setViewport(x, y, w, h);
  renderer.setScissor(x, y, w, h);
  renderer.render(scene, camera);
});
(window as unknown as { ready: boolean }).ready = true;
