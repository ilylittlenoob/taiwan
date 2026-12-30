/**
 * 開發用的路人檢視：每種人排成一排。
 * http://localhost:5173/debug/crowd.html?clip=walk|umbrella|stand|phone|ride|pillion|fall|cycle&t=0.2&lod=0..2&yaw=0.5&tint=1&play=1&near=2
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { installAtmosphere } from '../src/env/atmosphere';
import type { Clip } from '../src/crowd/clips';
import { bicycle, crankset, CYCLE } from '../src/crowd/bicycle';
import { Crowd, kinds, loadCrowd, someone, type Extra } from '../src/crowd/Crowd';
import { Scooters } from '../src/crowd/Scooters';
import { loadTraffic } from '../src/traffic/baked';
import { rng } from '../src/core/math';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => Number(q.get(k) ?? d);
installAtmosphere();
await Promise.all([loadTraffic('/models/traffic.bin.gz'), loadCrowd('/models/')]);
const gl = new THREE.WebGLRenderer({ antialias: true });
gl.setPixelRatio(devicePixelRatio);
gl.setSize(innerWidth, innerHeight);
gl.toneMapping = THREE.ACESFilmicToneMapping;
gl.shadowMap.enabled = true;
document.body.append(gl.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fb0c0);
scene.environment = new THREE.PMREMGenerator(gl).fromScene(new RoomEnvironment()).texture;
scene.environmentIntensity = 0.5;
const sun = new THREE.DirectionalLight(0xfff2df, 3);
sun.position.set(3, 6, 5);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 5, bottom: -5 });
const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8a8d90, roughness: 0.95 }));
floor.receiveShadow = true;
scene.add(sun, floor);
const clip = (q.get('clip') ?? 'walk') as Clip;
const lod = num('lod', 0);
const look = { lod: [[99, 100], [0, 99], [0, 0]][lod] as [number, number], cheap: q.get('cheap') === '1' };
const crowd = new Crowd(32, look);
const bikes = new Scooters(32, look);
scene.add(crowd.root, bikes.root);
const r = rng(num('seed', 5));
const list: Extra[] = Array.from({ length: num('n', kinds()) }, (_, i) => {
  const o = someone(r, clip === 'ride' || clip === 'cycle');
  o.kind = num('kind', i % kinds());
  if (q.get('tint') !== '1') Object.assign(o, { top: null, bottom: null, hair: null });
  return o;
});
const gap = clip === 'ride' || clip === 'cycle' ? 1.5 : 0.85;
const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.25 });
const cycles = clip === 'cycle' ? list.map(() => [bicycle(lod === 0), crankset(lod === 0)].map((g) => Object.assign(new THREE.Mesh(g, metal), { castShadow: true, matrixAutoUpdate: false }))) : [];
for (const o of cycles.flat()) scene.add(o);
const span = list.length * gap;
const cam = new THREE.PerspectiveCamera(24, innerWidth / innerHeight, 0.05, 200);
const near = num('near', Math.max((span / 2 + 0.2) / Math.tan(0.2094) / (innerWidth / innerHeight), 4.6));
cam.position.set(num('x', 0), num('y', 1.25), near);
cam.lookAt(num('x', 0), num('ty', 0.86), 0);
const at = new THREE.Matrix4();
const yaw = num('yaw', 0.5);
const colors = [0xe9e9e6, 0x23262b, 0x9c2b2f, 0x3f6f8c, 0xd9c7a0].map((c) => new THREE.Color(c));
gl.setAnimationLoop((ms) => {
  const t = q.get('play') === '1' ? ms / 1000 : num('t', 0);
  crowd.begin(cam.position);
  bikes.begin(cam.position);
  list.forEach((o, i) => {
    at.makeRotationY(yaw).setPosition((i + 0.5) * gap - span / 2, 0, 0);
    if (clip === 'ride') {
      bikes.add(i % 2 ? 'escooter' : 'scooter', at, colors[i % colors.length], { brake: false, night: false, signal: 0 });
      if (q.get('two') === '1') crowd.add({ ...o, kind: (o.kind + 1) % kinds() }, at, 'pillion', 0);
    }
    if (cycles.length) {
      o.helmet = 2;
      cycles[i][0].matrix.copy(at);
      cycles[i][1].matrix.makeRotationX((t + (q.get('play') === '1' ? i * 0.13 : 0)) * Math.PI * 2).setPosition(...CYCLE.crank).premultiply(at);
    }
    crowd.add(o, at, clip, t + (q.get('play') === '1' ? i * 0.13 : 0));
  });
  crowd.end();
  bikes.end();
  gl.render(scene, cam);
});
