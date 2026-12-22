import * as THREE from 'three';
import type { Quality } from '../core/quality';

/**
 * 多級陰影：每一級是一盞方向相同的平行光，涵蓋鏡頭前方越來越遠的範圍。
 * 由 atmosphere.ts 改寫過的光照 shader 挑選要用哪一級。
 */
export class SunShadows {
  readonly root = new THREE.Group();
  readonly lights: THREE.DirectionalLight[];
  private readonly radii: number[];
  private readonly centers: number[];
  private frame = 0;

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
      const size = i === 0 ? q.shadowMap : Math.min(2048, q.shadowMap);
      const r = this.radii[i];
      l.castShadow = true;
      l.shadow.mapSize.set(size, size);
      const c = l.shadow.camera;
      c.left = c.bottom = -r;
      c.right = c.top = r;
      c.near = 1;
      c.far = 2 * r + 900 + end;
      const texel = (2 * r) / size;
      l.shadow.normalBias = 0.02 + texel * 1.2;
      l.shadow.bias = -0.00012 - texel * 0.00006;
      l.shadow.radius = i === 0 ? q.shadowRadius : 1;
      l.shadow.autoUpdate = false;
      this.root.add(l, l.target);
      return l;
    });
  }

  setLight(color: THREE.Color, intensity: number): void {
    for (const l of this.lights) {
      l.color.copy(color);
      l.intensity = intensity;
    }
  }

  update(camera: THREE.PerspectiveCamera, dir: THREE.Vector3): void {
    const first = this.frame++ === 0;
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const m = new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
    const inv = m.clone().invert();
    this.lights.forEach((l, i) => {
      // 遠處的級數變化慢，輪流更新以節省繪製
      if (!first && i >= 2 && this.frame % 4 !== i % 4) return;
      const texel = (2 * this.radii[i]) / l.shadow.mapSize.x;
      const p = camera.position.clone().addScaledVector(forward, this.centers[i]).applyMatrix4(inv);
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
