import * as THREE from 'three';
import { cheapen } from '../core/cheapen';
import type { Quality } from '../core/quality';
import { weathered } from '../env/atmosphere';
import { loader } from '../vehicle/glbCar';
import type { Flock } from './Flock';

/**
 * 用 Blender 建模的房子，一個景點一組：清境的民宿與綿羊（tools/blender/qingjing.py）、翠峰派出所與管制點（cuifeng.py）。
 * 車子接近 1.4 公里才下載；夜裡窗戶、門燈、燈籠會亮。
 */
/** 各級從幾公尺開始換 */
const SWITCH = [0, 32, 85, 300];
const LOAD = 1400;
/** 夜裡會亮的材質與亮度 */
const LIT: Record<string, number> = { glass: 0.85, glow: 2.6, signs: 0.35, room: 0.5 };

export class Lodges {
  private asked = false;
  private readonly lit: { mat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial; power: number }[] = [];
  private night = -1;

  constructor(
    /** public/models/ 的檔名 */
    private readonly set: string,
    private readonly root: THREE.Group,
    private readonly homes: Map<string, THREE.Group>,
    private readonly flock: Flock | null,
    private readonly q: Quality,
  ) {}

  update(eye: THREE.Vector3, night: number): void {
    if (!this.asked && [...this.homes.values()].some((h) => h.position.distanceTo(eye) < LOAD)) {
      this.asked = true;
      void this.load().catch((e) => console.error(`${this.set} 的模型載入失敗`, e));
    }
    if (this.night === night) return;
    this.night = night;
    for (const l of this.lit) l.mat.emissiveIntensity = l.power * night;
  }

  private async load(): Promise<void> {
    const { q, root } = this;
    const url = `${import.meta.env.BASE_URL}models/${this.set}`;
    const [main, near] = await Promise.all([loader().loadAsync(`${url}.glb`), q.carLod < 2 ? loader().loadAsync(`${url}-fine.glb`) : null]);
    if (root.userData.gone) return;
    const mats = new Map<string, THREE.MeshStandardMaterial>();
    const swapped = new Map<THREE.Material, THREE.Material>();
    const use = (o: THREE.Object3D, cast: boolean): THREE.Object3D => {
      o.traverse((m) => {
        if (!(m instanceof THREE.Mesh)) return;
        const own = m.material as THREE.MeshStandardMaterial;
        let mat = mats.get(own.name);
        if (!mat) mats.set(own.name, (mat = dress(own, q)));
        m.material = mat;
        m.receiveShadow = true;
        m.castShadow = cast && mat.name !== 'pane';
      });
      if (q.cheapMaterials) cheapen(o, swapped);
      return o;
    };
    for (const [id, home] of this.homes) {
      const lod = new THREE.LOD();
      const levels = [1, 2, 3].map((k) => use(main.scene.getObjectByName(`${id}_${k}`)!, k < 3));
      const fine = near?.scene.getObjectByName(`${id}_0`);
      if (fine) lod.addLevel(use(fine, true), 0);
      levels.forEach((o, k) => lod.addLevel(o, near || k ? SWITCH[k + 1] : 0));
      home.add(lod);
    }
    for (const [name, power] of Object.entries(LIT)) {
      const from = mats.get(name);
      const mat = from && ((swapped.get(from) ?? from) as THREE.MeshStandardMaterial);
      if (mat) this.lit.push({ mat, power });
    }
    this.night = -1;
    if (!this.flock) return;
    const sheep = [near?.scene.getObjectByName('sheep_0'), main.scene.getObjectByName('sheep_1'), main.scene.getObjectByName('sheep_2')] as (THREE.Mesh | undefined)[];
    this.flock.dress(sheep.map((m) => m ?? null), mats.get('wool') ?? dress(sheep[1]!.material as THREE.MeshStandardMaterial, q));
  }
}

function dress(own: THREE.MeshStandardMaterial, q: Quality): THREE.MeshStandardMaterial {
  const mat = weathered(own, 'object');
  for (const t of [mat.map, mat.normalMap]) if (t) t.anisotropy = q.anisotropy;
  if (mat.name === 'pane') {
    mat.transparent = true;
    mat.opacity = 0.24;
    mat.depthWrite = false;
    mat.roughness = 0.04;
  }
  if (mat.name in LIT) {
    mat.emissive.setHex(mat.name === 'glass' || mat.name === 'room' ? 0xffc98a : 0xffffff);
    mat.emissiveMap = mat.map;
    mat.emissiveIntensity = 0;
    // 燈籠是紅的、門燈是暖黃的、室內的家具各有顏色：發光也乘上頂點顏色
    if (mat.name === 'glow' || mat.name === 'room') {
      const patch = (to: THREE.Material) => {
        const before = to.onBeforeCompile;
        const key = to.customProgramCacheKey.bind(to);
        to.customProgramCacheKey = () => `${key()}-glow`;
        to.onBeforeCompile = (s, r) => {
          before.call(to, s, r);
          s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n totalEmissiveRadiance *= vColor.rgb;\n#endif\n#ifdef USE_COLOR_ALPHA\n totalEmissiveRadiance *= vColor.rgb;\n#endif');
        };
      };
      patch(mat);
      mat.userData.patch = patch;
    }
  }
  return mat;
}
