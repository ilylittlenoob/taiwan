import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { lerp } from '../core/math';
import type { EnvironmentPreset } from './presets';
import { GALACTIC_CENTER, GALACTIC_POLE } from './stars';

/** three 的 Sky（Preetham 散射 + 雲），加上與霧銜接的地平線、星空與陰天。 */
export function makeSky(p: EnvironmentPreset, flatClouds: boolean): Sky {
  const sky = new Sky();
  sky.scale.setScalar(12000);
  sky.frustumCulled = false;
  sky.renderOrder = -2;
  const m = sky.material;
  const u = m.uniforms;
  u.turbidity.value = p.turbidity;
  u.rayleigh.value = p.rayleigh;
  u.mieCoefficient.value = 0.004;
  u.mieDirectionalG.value = 0.82;
  u.cloudCoverage.value = flatClouds ? lerp(p.cloudCover, 0.85, p.rain) : 0; // 體積雲開啟時不重複畫
  u.cloudDensity.value = 0.5;
  Object.assign(u, { horizon: { value: new THREE.Color() }, haze: { value: 0 }, night: { value: 0 }, overcast: { value: 0 }, moonlit: { value: 0 }, skyTurn: { value: new THREE.Matrix4() }, milkyPole: { value: GALACTIC_POLE }, milkyCenter: { value: GALACTIC_CENTER } });

  const tail = 'gl_FragColor = vec4( texColor, 1.0 );';
  const disc = '760.0 * sundisc';
  if (!m.fragmentShader.includes(tail) || !m.fragmentShader.includes(disc))
    throw new Error('three 的 Sky shader 已改變，請更新 skyDome.ts');
  m.fragmentShader = m.fragmentShader
    .replace('void main() {', /* glsl */ `uniform vec3 horizon, milkyPole, milkyCenter;
uniform float haze, night, overcast, moonlit;
uniform mat4 skyTurn;
float mHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float mNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(mHash(i), mHash(i + vec3(1, 0, 0)), f.x), mix(mHash(i + vec3(0, 1, 0)), mHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(mHash(i + vec3(0, 0, 1)), mHash(i + vec3(1, 0, 1)), f.x), mix(mHash(i + vec3(0, 1, 1)), mHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// 銀河：盤面上的亮帶，往銀心變寬變亮，中間有暗塵帶
vec3 milkyWay(vec3 dir) {
  vec3 d = transpose(mat3(skyTurn)) * dir;
  float lat = dot(d, milkyPole);
  float core = dot(d, milkyCenter) * 0.5 + 0.5;
  float n = mNoise(d * 6.0) * 0.5 + mNoise(d * 15.0) * 0.3 + mNoise(d * 37.0) * 0.2;
  float width = 0.1 + 0.12 * pow(core, 6.0);
  float band = exp(-pow((lat + (n - 0.5) * 0.09) / width, 2.0));
  float dust = smoothstep(0.46, 0.62, mNoise(d * 9.0 + 4.0) * 0.55 + n * 0.45) * exp(-pow((lat - 0.015) / 0.055, 2.0));
  float glow = band * (0.32 + 0.9 * pow(core, 4.0)) * (0.55 + 0.9 * n);
  return mix(vec3(0.62, 0.72, 1.0), vec3(1.0, 0.83, 0.64), pow(core, 5.0)) * glow * (0.7 + 0.6 * mNoise(d * 170.0) * mNoise(d * 260.0) * 2.0) * (1.0 - 0.78 * dust);
}
void main() {`)
    .replace(disc, '1.6 * sundisc')
    .replace(
      tail,
      /* glsl */ `
      texColor = min(texColor, vec3(60.0));
      // Preetham 模型在太陽很低時天頂近乎全黑，補上多次散射的藍
      texColor += (1.0 - night) * vec3(0.07, 0.17, 0.36) * mix(0.75, 0.15, smoothstep(0.1, 0.6, vSunDirection.y));
      float up = max(direction.y, 0.0);
      texColor += night * vec3(0.004, 0.0075, 0.02) * (1.0 - up * 0.5);
      if (night > 0.01 && showSunDisc > 0.5) texColor += night * milkyWay(direction) * 0.16 * smoothstep(0.0, 0.35, up) * (1.0 - overcast) * (1.0 - 0.8 * moonlit);
      // 太陽附近的天空亮度可以到好幾倍，直接進光暈會把整個畫面洗白：超過 0.75 的部分壓縮，上限約 1.25
      float skyLum = max(texColor.r, max(texColor.g, texColor.b));
      if (skyLum > 0.75 && skyLum < 25.0) texColor *= (0.75 + 0.5 * (1.0 - exp((0.75 - skyLum) * 1.4))) / skyLum;
      texColor = mix(texColor, horizon * mix(0.85, 1.15, up), overcast * 0.6);
      // 地平線附近融入霧色，遠山與天空才接得起來
      texColor = mix(texColor, horizon + texColor * 0.12, exp(-up * 9.0) * 0.85);
      texColor = mix(texColor, horizon, haze);
      // 烘焙環境光時降低彩度，陰影中的路面才不會偏藍
      if (showSunDisc < 0.5) texColor = mix(texColor, vec3(dot(texColor, vec3(0.3, 0.55, 0.15))), 0.45);
      gl_FragColor = vec4( texColor, 1.0 );`,
    );
  return sky;
}

/** 月亮：永遠畫在天空最遠處，明暗面由太陽的方向決定。比真實大一倍，遊戲的視角廣，太小看不出月相 */
export function makeMoon(): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    // 只加顏色、不動 alpha：畫面的 alpha 超過 1 時後製會把那一塊變暗
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    uniforms: { dir: { value: new THREE.Vector3(0, -1, 0) }, sun: { value: new THREE.Vector3(1, 0, 0) }, fade: { value: 1 } },
    vertexShader: /* glsl */ `
      uniform vec3 dir;
      varying vec3 vN;
      void main() {
        vN = normalize(position);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (dir + position * 0.0095), 1.0);
        gl_Position.z = gl_Position.w * 0.99999;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 dir, sun;
      uniform float fade;
      varying vec3 vN;
      float h(vec3 p) { return sin(p.x * 5.1 + 1.0) * sin(p.y * 4.3 + 2.2) * sin(p.z * 6.2) + 0.5 * sin(p.x * 11.0 + p.y * 7.0) * sin(p.z * 13.0 + p.y * 9.0); }
      void main() {
        if (dot(vN, dir) > 0.0) discard;
        float lit = smoothstep(-0.05, 0.25, dot(vN, sun));
        float sea = 1.0 - 0.28 * smoothstep(0.0, 0.5, h(vN));
        gl_FragColor = vec4(vec3(1.0, 0.95, 0.86) * (lit * sea * 1.5 + 0.012) * fade * smoothstep(-0.01, 0.05, dir.y), 1.0);
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), mat);
  m.frustumCulled = false;
  m.renderOrder = -1;
  return m;
}

/** 三層山脈剪影，越遠越接近天色。沒有遠景地形的關卡使用。 */
export function makeMountains(): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] {
  const layers = [
    { radius: 620, height: 130, shade: 0.42 },
    { radius: 1100, height: 290, shade: 0.62 },
    { radius: 1900, height: 560, shade: 0.8 },
  ];
  return layers.map(({ radius, height, shade }, layer) => {
    const n = 360;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      let h = 0.55; // 只用整數頻率，環形首尾才接得起來
      for (const [f, amp] of [[3, 0.22], [7, 0.16], [13, 0.1], [29, 0.05], [61, 0.025], [97, 0.012]])
        h += Math.sin(a * f + f * 1.7 + layer * 2.3) * amp;
      const x = Math.cos(a) * radius - 130;
      const z = Math.sin(a) * radius + 40;
      pos.push(x, -5, z, x, Math.max(0.12, h) * height, z);
      if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ fog: false, side: THREE.DoubleSide }));
    mesh.userData.shade = shade;
    return mesh;
  });
}
