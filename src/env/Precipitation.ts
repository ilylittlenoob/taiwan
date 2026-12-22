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
  };

  constructor(count: number, kind: 'rain' | 'snow') {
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
        uniform vec3 motion;
        varying float vA;
        void main() {
          vec3 box = vec3(${rain ? '26.0, 16.0, 26.0' : '30.0, 14.0, 30.0'});
          vec3 fall = ${rain ? 'vec3(1.2, -15.0, 0.8)' : 'vec3(1.6, -1.6, 1.0)'};
          vec3 p = position * box + fall * time;
          ${rain ? '' : 'p.xz += vec2(sin(time * 1.3 + tail * 40.0), cos(time * 1.1 + tail * 31.0)) * 0.6;'}
          p = mod(p - cameraPosition, box) - box * 0.5 + cameraPosition;
          ${rain ? 'p += (fall - motion) * tail * 0.022; // 雨絲沿相對速度拉長' : ''}
          vec4 v = viewMatrix * vec4(p, 1.0);
          vA = smoothstep(0.4, 2.0, -v.z) * smoothstep(15.0, 7.0, length(p - cameraPosition));
          gl_Position = projectionMatrix * v;
          ${rain ? '' : 'gl_PointSize = clamp(60.0 / max(-v.z, 0.5), 1.5, 12.0);'}
          if (fract(position.x * 91.7) > amount) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 light;
        varying float vA;
        void main() {
          gl_FragColor = vec4(light, vA * ${rain ? '0.3' : 'smoothstep(0.5, 0.15, length(gl_PointCoord - 0.5)) * 0.85'});
        }`,
    });
    this.mesh = rain ? new THREE.LineSegments(g, mat) : new THREE.Points(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 40;
    this.mesh.visible = false;
  }

  update(dt: number, amount: number, light: THREE.Color, velocity: THREE.Vector3): void {
    this.mesh.visible = amount > 0.01;
    this.uniforms.time.value += dt;
    this.uniforms.amount.value = amount;
    this.uniforms.light.value.copy(light);
    this.uniforms.motion.value.copy(velocity);
  }
}
