import * as THREE from 'three';
import type { Quality } from '../core/quality';

/** 兩盞頭燈：聚光燈照亮路面，另有霧或雨中才看得見的光束。掛在車身底下，車頭朝 +Z。 */
export class Headlights {
  readonly root = new THREE.Group();
  private readonly lamps: THREE.SpotLight[] = [];
  private readonly cones: THREE.Mesh[] = [];
  private readonly beam = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    // 只加顏色、不動 alpha：畫面的 alpha 超過 1 時後製會把那一塊變暗
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    side: THREE.DoubleSide,
    uniforms: { strength: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vN, vV;
      varying float vD;
      void main() {
        vec4 v = modelViewMatrix * vec4(position, 1.0);
        vN = normalMatrix * normal;
        vV = -v.xyz;
        vD = position.z;
        gl_Position = projectionMatrix * v;
      }`,
    fragmentShader: /* glsl */ `
      uniform float strength;
      varying vec3 vN, vV;
      varying float vD;
      void main() {
        // 邊緣淡、中央濃，沿光束距離衰減
        float rim = pow(abs(dot(normalize(vN), normalize(vV))), 2.2);
        float a = strength * rim * exp(-vD * 0.16) * smoothstep(0.0, 0.4, vD);
        gl_FragColor = vec4(vec3(1.0, 0.92, 0.74) * a, 1.0);
      }`,
  });

  /** at：光源在車身座標中的位置，左右對稱 */
  constructor(q: Quality, at: { x: number; y: number; z: number }) {
    const len = 22;
    const cone = new THREE.CylinderGeometry(3.4, 0.09, len, 28, 12, true).rotateX(Math.PI / 2).translate(0, 0, len / 2);
    for (const x of [at.x, -at.x]) {
      const l = new THREE.SpotLight(0xfff0d0, 0, 95, 0.44, 0.65, 1.7);
      l.position.set(x, at.y, at.z);
      l.target.position.set(x * 1.25, -0.55, 16);
      l.castShadow = q.lampShadows;
      l.shadow.mapSize.set(1024, 1024);
      l.shadow.camera.near = 0.6;
      l.shadow.bias = -0.0008;
      l.shadow.normalBias = 0.03;
      l.shadow.autoUpdate = false;
      this.lamps.push(l);
      const c = new THREE.Mesh(cone, this.beam);
      c.position.copy(l.position);
      c.rotation.x = 0.07;
      c.renderOrder = 35;
      this.cones.push(c);
      this.root.add(l, l.target, c);
    }
  }

  /** on：0~1；mist：空氣中水氣的程度 0~1；night：環境越暗光束越明顯 */
  update(on: number, mist: number, night: number): void {
    const lit = on > 0.85;
    for (const l of this.lamps) {
      l.intensity = lit ? 520 : 0; // 光源數固定不變，開關燈才不會重編 shader
      l.shadow.needsUpdate = lit;
    }
    this.beam.uniforms.strength.value = mist * (0.05 + 0.3 * night);
    for (const c of this.cones) c.visible = lit && mist > 0.02;
  }

  dispose(): void {
    for (const l of this.lamps) l.dispose();
  }
}
