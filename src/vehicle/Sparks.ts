import * as THREE from 'three';
import { rng } from '../core/math';
import type { VehicleSim } from './VehicleSim';

const MAX = 160;
/** 底板磨地的位置：車身中線兩側的金屬滑塊（x、z） */
const SKIDS = [[0.085, 0.62], [-0.085, 0.62], [0.085, -0.1], [-0.085, -0.1], [0.085, -0.95], [-0.085, -0.95]];

/** 底板磨到路面的火花：沿著飛行方向拉長的亮條，落地彈一下就熄滅。數量依畫質增減 */
export class Sparks {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly count: number;
  private readonly at: THREE.InstancedBufferAttribute;
  private readonly go: THREE.InstancedBufferAttribute;
  private readonly floor: Float32Array;
  private next = 0;
  private debt = 0;
  private readonly r = rng(733);
  private readonly p = new THREE.Vector3();

  /** amount：0~1 */
  constructor(amount: number) {
    const n = (this.count = Math.max(12, Math.round(MAX * amount)));
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.setIndex(quad.index);
    g.setAttribute('position', quad.attributes.position);
    // 位置、剩下的壽命 0~1
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.go = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aAt', this.at);
    g.setAttribute('aGo', this.go);
    this.floor = new Float32Array(n);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      // 只加光，不可改到畫面的 alpha
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      uniforms: { uBase: { value: new THREE.Vector3() } },
      vertexShader: /* glsl */ `
        attribute vec4 aAt;
        attribute vec3 aGo;
        uniform vec3 uBase;
        varying vec2 vAt;
        varying float vLife;
        void main() {
          vAt = position.xy * 2.0;
          vLife = aAt.w;
          vec4 p = viewMatrix * vec4(aAt.xyz, 1.0);
          // 殘影：一格快門裡飛過的距離，相對於跟著車子跑的鏡頭
          vec3 v = mat3(viewMatrix) * (aGo - uBase * 0.85);
          float l = length(v);
          vec3 along = l > 0.01 ? v / l : vec3(1.0, 0.0, 0.0);
          vec3 across = normalize(cross(along, normalize(p.xyz)) + vec3(1e-5));
          p.xyz += along * position.x * (0.03 + l * 0.022) + across * position.y * 0.014 * step(0.001, aAt.w);
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vAt;
        varying float vLife;
        void main() {
          float a = (1.0 - vAt.y * vAt.y) * smoothstep(1.0, 0.2, abs(vAt.x)) * smoothstep(0.0, 0.35, vLife);
          gl_FragColor = vec4(mix(vec3(4.0, 0.7, 0.08), vec3(9.0, 5.2, 2.0), vLife) * a, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.name = 'sparks';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
  }

  /** ground：車身座標裡地面的高度（groundOf） */
  update(dt: number, car: VehicleSim, ground: number): void {
    const { at, go } = this;
    const v = Math.abs(car.speed);
    if (dt > 0 && car.scrape > 200 && v > 12) {
      this.debt = Math.min(24, this.debt + Math.min(1, car.scrape / 9000) * 420 * dt * (this.count / MAX));
      for (; this.debt >= 1; this.debt--) {
        const [x, z] = SKIDS[Math.floor(this.r() * SKIDS.length)];
        this.p.set(x + (this.r() - 0.5) * 0.04, ground + 0.012, z).applyQuaternion(car.rotation).add(car.position);
        const i = this.next;
        this.next = (i + 1) % this.count;
        const keep = 0.25 + this.r() * 0.5; // 火花被路面拖住，比車子慢
        at.array.set([this.p.x, this.p.y, this.p.z, 1], i * 4);
        go.array.set([car.velocity.x * keep + (this.r() - 0.5) * 5, car.velocity.y + 0.6 + this.r() * 3.4, car.velocity.z * keep + (this.r() - 0.5) * 5], i * 3);
        this.floor[i] = this.p.y;
      }
    }
    let live = false;
    for (let i = 0; i < this.count; i++) {
      if (at.array[i * 4 + 3] <= 0) continue;
      live = true;
      at.array[i * 4 + 3] = Math.max(0, at.array[i * 4 + 3] - dt / (0.35 + (i % 5) * 0.09));
      go.array[i * 3 + 1] -= 9.81 * dt;
      for (let k = 0; k < 3; k++) at.array[i * 4 + k] += go.array[i * 3 + k] * dt;
      if (at.array[i * 4 + 1] < this.floor[i] && go.array[i * 3 + 1] < 0) go.array[i * 3 + 1] *= -0.4;
    }
    this.mesh.visible = live;
    if (!live) return;
    at.needsUpdate = go.needsUpdate = true;
    this.mesh.material.uniforms.uBase.value.copy(car.velocity);
  }

  /** 浮動原點換段：跟著車子平移 */
  shift(dx: number, dy: number, dz: number): void {
    for (let i = 0; i < this.count; i++) {
      this.at.array[i * 4] += dx;
      this.at.array[i * 4 + 1] += dy;
      this.at.array[i * 4 + 2] += dz;
      this.floor[i] += dy;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
