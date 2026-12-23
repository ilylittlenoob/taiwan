import * as THREE from 'three';
import { rng } from '../core/math';
import type { VehicleSim } from './VehicleSim';

const MAX = 220;

/** 輪胎煙與冷車排氣：面向鏡頭的柔邊煙團，數量依畫質增減 */
export class Smoke {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly count: number;
  private readonly at: THREE.InstancedBufferAttribute;
  private readonly look: THREE.InstancedBufferAttribute;
  private readonly speed: Float32Array;
  private readonly life: Float32Array;
  private readonly tyre: Uint8Array;
  private next = 0;
  private debt = [0, 0, 0, 0, 0];
  private readonly r = rng(311);

  /** amount：0~1 */
  constructor(amount: number) {
    const n = (this.count = Math.max(8, Math.round(MAX * amount)));
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.setIndex(quad.index);
    g.setAttribute('position', quad.attributes.position);
    // 中心 xyz、直徑
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    // 不透明度、旋轉
    this.look = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aAt', this.at);
    g.setAttribute('aLook', this.look);
    this.speed = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.tyre = new Uint8Array(n);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      // 不可改到畫面的 alpha
      blending: THREE.CustomBlending,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      uniforms: { uLight: { value: new THREE.Color() } },
      vertexShader: /* glsl */ `
        attribute vec4 aAt;
        attribute vec2 aLook;
        varying vec2 vAt;
        varying float vFade;
        void main() {
          float c = cos(aLook.y), s = sin(aLook.y);
          vAt = position.xy * 2.0;
          vFade = aLook.x;
          vec4 p = viewMatrix * vec4(aAt.xyz, 1.0);
          p.xy += mat2(c, s, -s, c) * position.xy * aAt.w;
          // 貼近鏡頭時淡掉，不會整片糊住畫面
          vFade *= smoothstep(0.6, 2.2, -p.z);
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uLight;
        varying vec2 vAt;
        varying float vFade;
        void main() {
          float r = length(vAt);
          float lump = 0.75 + 0.25 * sin(vAt.x * 5.0 + vAt.y * 3.0) * sin(vAt.y * 6.0 - vAt.x * 2.0);
          float a = smoothstep(1.0, 0.15, r) * lump * vFade;
          if (a < 0.004) discard;
          gl_FragColor = vec4(uLight, a);
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.userData.timer = '煙霧';
  }

  /** tips：排氣管口（世界座標）；light：周圍的亮度；cold：天冷時排氣才看得見 0~1 */
  update(dt: number, car: VehicleSim, tips: readonly THREE.Vector3[], light: THREE.Color, wet: number, cold: number): void {
    const { at, look, speed, life } = this;
    if (dt > 0) {
      car.wheels.forEach((w, k) => {
        const slide = w.grounded ? Math.max(0, w.slideSpeed - 2.5) * w.slip * (1 - wet * 0.85) : 0;
        this.emit(k, Math.min(1, slide / 9) * 60 * dt, () => {
          this.put(w.contact.x, w.contact.y + 0.15, w.contact.z, car.velocity.x * 0.25, 0.5, car.velocity.z * 0.25, 0.4, true);
        });
      });
      const idle = Math.max(0, 1 - Math.abs(car.speed) / 14) * cold;
      if (tips.length) this.emit(4, idle * 14 * dt, () => {
        const p = tips[Math.floor(this.r() * tips.length)];
        this.put(p.x, p.y, p.z, car.velocity.x * 0.5, 0.25, car.velocity.z * 0.5, 0.12, false);
      });
    }
    let live = 0;
    for (let i = 0; i < this.count; i++) {
      if (life[i] <= 0) {
        look.array[i * 2] = 0;
        at.array[i * 4 + 3] = 0;
        continue;
      }
      live++;
      const long = this.tyre[i] ? 1.5 : 0.9;
      life[i] -= dt / long;
      const t = 1 - Math.max(0, life[i]);
      const drag = Math.exp(-dt * 1.8);
      for (let k = 0; k < 3; k++) {
        at.array[i * 4 + k] += speed[i * 3 + k] * dt;
        if (k !== 1) speed[i * 3 + k] *= drag;
      }
      at.array[i * 4 + 3] += dt * (this.tyre[i] ? 1.7 : 0.7);
      look.array[i * 2] = (this.tyre[i] ? 0.34 : 0.16) * Math.min(1, t * 8) * (1 - t) ** 1.4;
    }
    this.mesh.visible = live > 0;
    if (!live) return;
    at.needsUpdate = look.needsUpdate = true;
    this.mesh.material.uniforms.uLight.value.copy(light);
  }

  /** 浮動原點換段：跟著車子平移 */
  shift(dx: number, dy: number, dz: number): void {
    for (let i = 0; i < this.count; i++) {
      this.at.array[i * 4] += dx;
      this.at.array[i * 4 + 1] += dy;
      this.at.array[i * 4 + 2] += dz;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  private emit(k: number, n: number, one: () => void): void {
    // 畫質越低放得越少
    this.debt[k] = Math.min(4, this.debt[k] + n * (this.count / MAX));
    for (; this.debt[k] >= 1; this.debt[k]--) one();
  }

  private put(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, tyre: boolean): void {
    const i = this.next;
    this.next = (i + 1) % this.count;
    const j = () => (this.r() - 0.5) * (tyre ? 0.7 : 0.15);
    this.at.array.set([x + j() * 0.4, y, z + j() * 0.4, size], i * 4);
    this.look.array.set([0, this.r() * 6.28], i * 2);
    this.speed.set([vx + j(), vy * (0.6 + this.r()), vz + j()], i * 3);
    this.life[i] = 1;
    this.tyre[i] = tyre ? 1 : 0;
  }
}
