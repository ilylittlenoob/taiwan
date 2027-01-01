import { Color, Matrix4, Vector2, Vector3, type Material, type MeshPhysicalMaterial } from 'three';

/** 車身表面的即時狀態，全部車漆與玻璃共用 */
export function carUniforms() {
  return {
    uToCar: { value: new Matrix4() },
    uGround: { value: 0 },
    /** 髒污 0~1 */
    uDirt: { value: 0 },
    /** 金屬片強度，依塗裝的金屬感 */
    uFlake: { value: 0 },
    /** 水珠 0~1 */
    uWet: { value: 0 },
    uClock: { value: 0 },
    /** 兩支雨刷的軸心（車身座標）、沿玻璃往上的方向、[起始角, 結束角]、一次來回的相位 */
    uWiper: { value: [new Vector3(), new Vector3()] },
    uGlassUp: { value: new Vector3(0, 1, 0) },
    uSweep: { value: new Vector2(0.06, 1.75) },
    uPhase: { value: 0 },
    /** 改裝車的貼膜：樣式（0 沒有）與顏色 */
    uWrap: { value: 0 },
    uWrapColor: { value: new Color(0xffffff) },
  };
}
export type CarUniforms = ReturnType<typeof carUniforms>;

const DECL = /* glsl */ `
uniform float uGround, uDirt, uFlake, uWet, uClock, uPhase;
uniform vec3 uWiper[2], uGlassUp;
uniform vec2 uSweep;
varying vec3 vCar, vCarN;
float cHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
`;

/** 貼膜：依車身座標算圖案，不用貼圖。p.y 從地面起算 */
const WRAP = /* glsl */ `
uniform float uWrap;
uniform vec3 uWrapColor;
float wBand(float x, float a, float b) { float w = max(fwidth(x), 0.0005); return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
float wHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1097)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
vec3 wrapped(vec3 base, vec3 p, vec3 n) {
  float side = smoothstep(0.35, 0.6, abs(n.x)), k = 0.0;
  if (uWrap < 1.5) k = wBand(abs(p.x), 0.09, 0.25) + wBand(abs(p.x), 0.275, 0.29);
  else if (uWrap < 2.5) {
    float f = p.y - 0.40 - 0.13 * p.z;
    k = (wBand(f, 0.0, 0.085 + 0.02 * p.z) + wBand(f, 0.115, 0.13)) * side * smoothstep(1.35, 1.0, p.z);
  } else if (uWrap < 3.5) k = 1.0 - smoothstep(-0.002, 0.002, p.y - 0.47 - 0.05 * p.z);
  else if (uWrap < 4.5) {
    vec2 q = (abs(n.y) > 0.7 ? p.xz : vec2(p.z, p.y * 1.25)) * 5.2;
    q += vec2(q.y * 0.5, 0.0);
    vec2 cell = floor(q), f = fract(q);
    float tri = wHash(cell + (f.x + f.y > 1.0 ? 37.0 : 0.0));
    k = tri > 0.62 ? 1.0 : tri > 0.34 ? 0.45 : 0.0;
  } else if (uWrap < 5.5) k = smoothstep(0.9, -1.1, p.z);
  else if (uWrap < 6.5) {
    vec2 q = (abs(n.y) > 0.7 ? p.xz : vec2(p.z, p.y)) * 9.0;
    vec2 cell = floor(q), f = fract(q) - 0.5;
    float h = wHash(cell), d = h < 0.5 ? abs(f.y) : abs(abs(f.x + (h < 0.75 ? f.y : -f.y)) - 0.5) * 0.707;
    k = (1.0 - smoothstep(0.035, 0.05, d)) + (h > 0.9 ? 1.0 - smoothstep(0.10, 0.12, length(f)) : 0.0);
  } else {
    vec2 q = (abs(n.y) > 0.7 ? p.xz : vec2(p.z, p.y)) * 9.0;
    k = mod(floor(q.x) + floor(q.y), 2.0) * smoothstep(-0.1, -1.0, p.z + 0.35 * wHash(floor(q)));
  }
  return mix(base, uWrapColor, clamp(k, 0.0, 1.0));
}
`;
const WRAP_USE = '#include <color_fragment>\n if (uWrap > 0.5) diffuseColor.rgb = wrapped(diffuseColor.rgb, vec3(vCar.x, vCar.y - uGround, vCar.z), normalize(vCarN));';

/** 沒有車身細節的畫質：只加貼膜 */
export function wrapPaint(mat: Material, uniforms: CarUniforms): void {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uToCar;\nvarying vec3 vCar, vCarN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n vCar = (uToCar * modelMatrix * vec4(transformed, 1.0)).xyz;\n vCarN = mat3(uToCar) * mat3(modelMatrix) * normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uGround;\nvarying vec3 vCar, vCarN;${WRAP}`).replace('#include <color_fragment>', WRAP_USE);
  };
  mat.customProgramCacheKey = () => 'car-wrap';
  mat.needsUpdate = true;
}

/** 讓車漆有金屬片與髒污、玻璃有流動的水珠。粗略依材質名稱套用，換成 .glb 也適用。 */
export function detailCarSurface(mat: MeshPhysicalMaterial, uniforms: CarUniforms, kind: 'paint' | 'trim' | 'glass', wrap = false): void {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uToCar;\nvarying vec3 vCar, vCarN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n vCar = (uToCar * modelMatrix * vec4(transformed, 1.0)).xyz;\n vCarN = mat3(uToCar) * mat3(modelMatrix) * objectNormal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${DECL}`);
    if (kind === 'glass') return glass(s);
    if (wrap) s.fragmentShader = s.fragmentShader.replace('varying vec3 vCar, vCarN;', `varying vec3 vCar, vCarN;${WRAP}`).replace('#include <color_fragment>', WRAP_USE);
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        // 泥沙從輪拱往後噴，越低越髒
        float high = vCar.y - uGround;
        float grime = atmoNoise(vCar.zy * vec2(9.0, 14.0) + vCar.x) * 0.6 + atmoNoise(vCar.zy * 41.0) * 0.4;
        float dirt = clamp(uDirt * (0.22 + 1.5 * smoothstep(0.85, 0.1, high)) * smoothstep(0.75 - uDirt * 0.75, 1.0 - uDirt * 0.35, grime + 0.25 * smoothstep(0.7, 0.2, high)), 0.0, 0.94);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.165, 0.132, 0.092) * (0.75 + 0.5 * grime), dirt);`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.95, dirt);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor *= 1.0 - dirt;');
    if (kind !== 'paint') return;
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        // 清漆底下的金屬片：每片朝向略有不同，近看才看得到
        float close = smoothstep(11.0, 2.5, length(vViewPosition)) * uFlake;
        if (close > 0.01) {
          vec3 fp = floor(vCar * 330.0);
          vec3 flake = vec3(cHash(fp), cHash(fp + 17.0), cHash(fp + 43.0)) - 0.5;
          normal = normalize(normal + flake * 0.55 * close);
          roughnessFactor = mix(roughnessFactor, 0.24, close * step(0.55, cHash(fp + 5.0)));
        }`,
      )
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n #ifdef USE_CLEARCOAT\n material.clearcoat *= 1.0 - dirt;\n#endif');
  };
  mat.customProgramCacheKey = () => `car-${kind}${wrap ? '-wrap' : ''}`;
  mat.needsUpdate = true;
}

function glass(s: { fragmentShader: string }): void {
  s.fragmentShader = s.fragmentShader.replace(
    '#include <normal_fragment_maps>',
    /* glsl */ `#include <normal_fragment_maps>
    if (uWet > 0.01) {
      vec3 cn = normalize(vCarN);
      bool side = abs(cn.x) > 0.6;
      vec2 at = side ? vCar.zy : vec2(vCar.x, vCar.y - vCar.z * 0.35);
      float amount = uWet;
      if (!side && vCar.z > uWiper[0].z - 0.9 && cn.z * sign(cn.y + 0.001) > 0.15) {
        // 雨刷刮過的扇形：剛刮過是乾淨的，之後水珠再慢慢長回來
        for (int i = 0; i < 2; i++) {
          vec3 rel = vCar - uWiper[i];
          vec2 q = vec2(-rel.x, dot(rel, uGlassUp));
          float a = clamp((atan(q.y, q.x) - uSweep.x) / (uSweep.y - uSweep.x), -1.0, 2.0);
          if (length(q) < 0.52 && a > 0.0 && a < 1.0) {
            float hit = acos(1.0 - 2.0 * a) / 6.2831853;
            float age = uPhase > 1.0 - hit ? uPhase - 1.0 + hit : uPhase > hit ? uPhase - hit : uPhase + hit;
            amount = min(amount, uWet * age * 0.9);
          }
        }
      }
      // 靜止的水珠
      vec2 g = at * 75.0, cell = floor(g);
      vec2 spot = vec2(cHash(vec3(cell, 1.0)), cHash(vec3(cell, 2.0))) * 0.6 + 0.2;
      vec2 off = fract(g) - spot;
      float size = 0.3 * cHash(vec3(cell, 3.0));
      float bead = step(cHash(vec3(cell, 4.0)), amount * 0.9) * smoothstep(size, size * 0.5, length(off));
      // 沿玻璃往下流的水痕
      float lane = at.x * 17.0 + sin(at.y * 23.0) * 0.18, id = floor(lane);
      float run = fract(at.y * 1.6 + uClock * (0.12 + 0.35 * cHash(vec3(id, 7.0, 0.0))) + cHash(vec3(id, 9.0, 0.0)) * 7.0);
      float across = fract(lane) - 0.5;
      float trail = step(cHash(vec3(id, floor(uClock * 0.11 + id * 0.37), 11.0)), amount * 0.65) * smoothstep(0.16, 0.05, abs(across)) * smoothstep(0.0, 0.05, run) * smoothstep(0.75, 0.05, run);
      float water = max(bead, trail);
      vec2 tilt = bead > trail ? off / max(size, 0.05) : vec2(across * 5.0, 0.3);
      normal = normalize(normal + vec3(tilt * water * 0.9, 0.0));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.55, 0.58), water * 0.6);
      diffuseColor.a = mix(diffuseColor.a, 0.62, water * 0.65);
    }`,
  );
}

/** 每輪自己的胎壁變形：接地處壓平，胎壁往兩側鼓起 */
export function tyreUniforms(radius: number) {
  return { uSquash: { value: 0 }, uRadius: { value: radius }, uUpAxis: { value: new Vector3(0, 1, 0) } };
}
export type TyreUniforms = ReturnType<typeof tyreUniforms>;

export function deformTyre(mat: MeshPhysicalMaterial, uniforms: TyreUniforms): void {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uSquash, uRadius;\nuniform vec3 uUpAxis;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          mat3 turn = mat3(modelMatrix);
          vec3 w = turn * transformed;
          vec3 axle = normalize(turn[0]);
          float down = -dot(w, uUpAxis);
          float side = dot(w, axle);
          w += uUpAxis * max(down - (uRadius - uSquash), 0.0);
          w += axle * side * smoothstep(uRadius * 0.6, uRadius * 0.92, down) * uSquash * 9.0;
          transformed = transpose(turn) * w;
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'car-tyre';
}
