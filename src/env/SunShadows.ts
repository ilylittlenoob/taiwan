import * as THREE from 'three';
import type { Quality } from '../core/quality';

/**
 * 多級陰影：每一級是一盞方向相同的平行光，涵蓋鏡頭前方越來越遠的範圍。
 * 由 atmosphere.ts 改寫過的光照 shader 挑選要用哪一級。
 */
/** 各級陰影 [每幾幀更新一次, 第幾幀] */
const TURN = [[1, 0], [2, 0], [4, 1], [4, 3]];

export class SunShadows {
  readonly root = new THREE.Group();
  readonly lights: THREE.DirectionalLight[];
  private readonly radii: number[];
  private readonly centers: number[];
  private frame = 0;
  /** 低畫質：靜態物體的陰影一次畫好一張，走一段路、太陽移動或載入新的景物才重畫 */
  private readonly baked: THREE.DirectionalLight | null = null;
  private bake = { at: new THREE.Vector3(Infinity, 0, 0), dir: new THREE.Vector3(), objects: -1, time: -99 };
  /** 會動的東西不可以留在烘焙的陰影裡 */
  movers: () => (THREE.Object3D | null | undefined)[] = () => [];
  private hidden: THREE.Object3D[] = [];

  constructor(q: Quality) {
    // 第一級固定很小，車子附近的影子才會銳利；其餘以等比級數拉遠
    const near = 16;
    const ends = Array.from({ length: q.cascades }, (_, i) =>
      q.cascades === 1 ? q.shadowFar : near * (q.shadowFar / near) ** (i / (q.cascades - 1)),
    );
    this.centers = ends.map((e) => e * 0.5);
    this.radii = ends.map((e) => e * 0.72);
    this.lights = ends.map((end, i) => {
      const l = new THREE.DirectionalLight();
      const size = q.shadowMap;
      const r = this.radii[i];
      l.castShadow = true;
      l.shadow.mapSize.set(size, size);
      const c = l.shadow.camera;
      c.left = c.bottom = -r;
      c.right = c.top = r;
      c.near = 1;
      c.far = 2 * r + 900 + end;
      const texel = (2 * r) / size;
      // 只有一級時每格較大，偏移也要大一點，車身才不會有條紋
      const coarse = q.cascades === 1 ? 2 : 1;
      l.shadow.normalBias = 0.02 + texel * 1.2 * coarse;
      l.shadow.bias = -0.00012 - texel * 0.00006 * coarse;
      l.shadow.radius = i === 0 ? q.shadowRadius : 1;
      l.shadow.autoUpdate = false;
      this.root.add(l, l.target);
      return l;
    });
    if (q.bakedShadow) {
      const l = (this.baked = new THREE.DirectionalLight());
      const r = q.bakedShadow;
      const texel = (2 * r) / 2048;
      l.castShadow = true;
      l.shadow.mapSize.set(2048, 2048);
      Object.assign(l.shadow.camera, { left: -r, bottom: -r, right: r, top: r, near: 1, far: 2 * r + 900 });
      Object.assign(l.shadow, { normalBias: 0.02 + texel * 1.2, bias: -0.00012 - texel * 0.00006, radius: 1, autoUpdate: false });
      // 排在最後一盞：three 依序畫陰影，畫到它時才把車子藏起來，近處的即時陰影不受影響
      const update = l.shadow.updateMatrices.bind(l.shadow);
      l.shadow.updateMatrices = (light) => {
        update(light);
        for (const o of this.movers())
          if (o?.visible) {
            o.visible = false;
            this.hidden.push(o);
          }
      };
      this.radii.push(r);
      this.lights.push(l);
      this.root.add(l, l.target);
    }
  }

  /** 畫完一幀後呼叫，把烘焙時藏起來的車子放回來 */
  restore(): void {
    for (const o of this.hidden) o.visible = true;
    this.hidden = [];
  }

  setLight(color: THREE.Color, intensity: number): void {
    for (const l of this.lights) {
      l.color.copy(color);
      l.intensity = intensity;
    }
  }

  /** objects：場景裡的模型數，用來發現新載入的景物 */
  update(camera: THREE.PerspectiveCamera, dir: THREE.Vector3, time = 0, objects = 0): void {
    const first = this.frame++ === 0;
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const m = new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
    const inv = m.clone().invert();
    this.lights.forEach((l, i) => {
      if (l === this.baked) {
        const b = this.bake;
        const stale = b.at.distanceTo(camera.position) > 70 || b.dir.dot(dir) < 0.9998 || (b.objects !== objects && time - b.time > 6);
        if (!stale) return;
        this.bake = { at: camera.position.clone(), dir: dir.clone(), objects, time };
      }
      // 車子附近每幀更新；其他變化慢，輪流更新，每一幀最多多畫一級
      if (!first && l !== this.baked && this.frame % TURN[i][0] !== TURN[i][1]) return;
      const texel = (2 * this.radii[i]) / l.shadow.mapSize.x;
      const p = camera.position.clone().addScaledVector(forward, this.centers[i] ?? 0).applyMatrix4(inv);
      // 對齊陰影貼圖的格子，邊緣才不會閃爍
      p.x = Math.round(p.x / texel) * texel;
      p.y = Math.round(p.y / texel) * texel;
      p.applyMatrix4(m);
      l.target.position.copy(p);
      l.position.copy(p).addScaledVector(dir, this.radii[i] + 800);
      l.shadow.needsUpdate = true;
    });
  }

  dispose(): void {
    for (const l of this.lights) l.dispose();
  }
}
