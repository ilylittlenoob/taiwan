import * as THREE from 'three';
import { assemble } from '../src/driver/assemble';
import { lookOf, OUTFITS } from '../src/driver/look';
import { Standing } from '../src/driver/Studio';
import { dressed, type Dress } from '../src/driver/wardrobe/options';
import { installAtmosphere } from '../src/env/atmosphere';

/**
 * 一次看很多套衣服：/debug/wear.html?sets=[{"tn":"shirt","bk":"pleat"},…]&cols=8&who=sora&yaw=0.4&lod=1&view=all|top|head|feet&pose=stand|walk
 * 每一套可以加 who（角色碼）、name。
 */
installAtmosphere();
const q = new URLSearchParams(location.search);
const sets = JSON.parse(q.get('sets') ?? '[{}]') as (Dress & { who?: string; name?: string })[];
const cols = Math.min(Number(q.get('cols') ?? 8), sets.length);
const rows = Math.ceil(sets.length / cols);
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x6c7682);
scene.add(new THREE.HemisphereLight(0xdfe8f5, 0x8d8578, 2.6));
const sun = new THREE.DirectionalLight(0xfff2df, 3.2);
sun.position.set(1.6, 3, 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -1.2, right: 1.2, top: 2.2, bottom: -1.2, near: 0.1, far: 9 });
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.012;
scene.add(sun);
const ground = new THREE.Mesh(new THREE.CircleGeometry(1.5, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x7c8590 }));
ground.receiveShadow = true;
scene.add(ground);
const [w, h] = [innerWidth / cols, innerHeight / rows];
const view = q.get('view') ?? 'all';
const [mid, span] = ({ all: [0.86, 1.95], top: [1.25, 0.85], head: [1.52, 0.5], feet: [0.2, 0.55], low: [0.5, 1.15] } as Record<string, number[]>)[view];
const camera = new THREE.PerspectiveCamera(20, w / h, 0.1, 50);
const yaw = Number(q.get('yaw') ?? 0.35);
renderer.setScissorTest(true);
for (const [i, set] of sets.entries()) {
  const base = lookOf(set.who ?? q.get('who') ?? 'sora');
  const look = { ...base, outfit: OUTFITS.findIndex((o) => o.id === 'mix'), ...dressed(set) };
  const lod = Number(q.get('lod') ?? 1);
  const p = new Standing(await assemble(look, lod), look, lod < 2, null);
  const pose = q.get('pose');
  if (pose) p.motion = [{ clip: pose as 'walk', t: 0.3, weight: 1 }];
  p.update(0);
  p.root.rotation.y = yaw;
  scene.add(p.root);
  const d = span / 2 / Math.tan((10 * Math.PI) / 180);
  camera.position.set(0, mid + d * 0.08, d);
  camera.lookAt(0, mid, 0);
  const [x, y] = [(i % cols) * w, Math.floor(i / cols) * h];
  renderer.setViewport(x, innerHeight - y - h, w, h);
  renderer.setScissor(x, innerHeight - y - h, w, h);
  renderer.render(scene, camera);
  const t = document.createElement('i');
  t.textContent = set.name ?? Object.entries(set).filter(([k]) => k !== 'who').map(([k, v]) => `${k}=${v}`).join(' ');
  t.style.cssText = `left:${x + 4}px;top:${y + 3}px;max-width:${w - 8}px`;
  document.body.append(t);
  p.dispose();
}
document.title = 'ready';
