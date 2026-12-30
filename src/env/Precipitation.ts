import * as THREE from 'three';
import { rng } from '../core/math';

/** 圍繞鏡頭的雨絲或雪花，位置在 shader 內循環，CPU 不必逐顆更新。 */
export class Precipitation {
  readonly mesh: THREE.LineSegments | THREE.Points;
  private readonly uniforms = {
    time: { value: 0 },
    amount: { value: 0 },
    light: { value: new THREE.Color() },
    motion: { value: new THREE.Vector3() },
    fall: { value: new THREE.Vector3() },
    drift: { value: new THREE.Vector3() },
    glowTex: { value: null as THREE.Data3DTexture | null },
    glowMin: { value: new THREE.Vector3() },
    glowSize: { value: new THREE.Vector3(1, 1, 1) },
  };
  /** 風力倍率：風越大雨越斜 */
  wind = 1;

  constructor(count: number, private readonly kind: 'rain' | 'snow') {
    const rain = kind === 'rain';
    const r = rng(rain ? 91 : 92);
    const per = rain ? 2 : 1;
    const pos = new Float32Array(count * per * 3);
    const tail = new Float32Array(count * per);
    for (let i = 0; i < count; i++) {
      const p = [r(), r(), r()];
      for (let j = 0; j < per; j++) {
        pos.set(p, (i * per + j) * 3);
        tail[i * per + j] = rain ? j : r();
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('tail', new THREE.BufferAttribute(tail, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        attribute float tail;
        uniform float time, amount;
        uniform vec3 motion, fall, drift;
        varying float vA;
        #ifdef GLOW
        uniform highp sampler3D glowTex;
        uniform vec3 glowMin, glowSize;
        varying vec3 vGlow;
        #endif
        void main() {
          vec3 box = vec3(${rain ? '26.0, 16.0, 26.0' : '30.0, 14.0, 30.0'});
          vec3 p = position * box + drift;
          ${rain ? '' : 'p.xz += vec2(sin(time * 1.3 + tail * 40.0), cos(time * 1.1 + tail * 31.0)) * 0.6;'}
          p = mod(p - cameraPosition, box) - box * 0.5 + cameraPosition;
          ${rain ? 'p += (fall - motion) * tail * 0.022; // 雨絲沿相對速度拉長' : ''}
          #ifdef GLOW
          vGlow = textureLod(glowTex, (p - glowMin) / glowSize, 0.0).rgb;
          #endif
          vec4 v = viewMatrix * vec4(p, 1.0);
          vA = smoothstep(0.4, 2.0, -v.z) * smoothstep(15.0, 7.0, length(p - cameraPosition));
          gl_Position = projectionMatrix * v;
          ${rain ? '' : 'gl_PointSize = clamp(60.0 / max(-v.z, 0.5), 1.5, 12.0);'}
          if (fract(position.x * 91.7) > amount) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 light;
        varying float vA;
        #ifdef GLOW
        varying vec3 vGlow;
        #endif
        void main() {
          vec3 c = light;
          #ifdef GLOW
          c += vGlow * 0.16;
          #endif
          gl_FragColor = vec4(c, vA * ${rain ? '0.3' : 'smoothstep(0.5, 0.15, length(gl_PointCoord - 0.5)) * 0.85'});
        }`,
    });
    this.mesh = rain ? new THREE.LineSegments(g, mat) : new THREE.Points(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 40;
    this.mesh.visible = false;
  }

  /** 雨絲飄過招牌前面時染上它的顏色 */
  light(glow: { tex: THREE.Data3DTexture; min: [number, number, number]; size: [number, number, number] }): void {
    const u = this.uniforms;
    u.glowTex.value = glow.tex;
    u.glowMin.value.set(...glow.min);
    u.glowSize.value.set(...glow.size);
    const m = this.mesh.material as THREE.ShaderMaterial;
    if (!m.defines.GLOW) m.needsUpdate = true;
    m.defines.GLOW = 1;
  }

  update(dt: number, amount: number, light: THREE.Color, velocity: THREE.Vector3): void {
    this.mesh.visible = amount > 0.01;
    this.uniforms.time.value += dt;
    const w = this.kind === 'rain' ? 0.35 + 0.65 * this.wind ** 1.6 : 1;
    if (this.kind === 'rain') this.uniforms.fall.value.set(1.2 * w * 1.4, -15, 0.8 * w * 1.4);
    else this.uniforms.fall.value.set(1.6, -1.6, 1);
    // 累加位移：風力改變時雨絲不會整片跳動
    this.uniforms.drift.value.addScaledVector(this.uniforms.fall.value, dt);
    this.uniforms.amount.value = amount;
    this.uniforms.light.value.copy(light);
    this.uniforms.motion.value.copy(velocity);
  }
}
