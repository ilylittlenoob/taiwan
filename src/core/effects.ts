import { BlendFunction, Effect, EffectAttribute } from 'postprocessing';
import { Color, Matrix4, Uniform, Vector2, Vector3, type PerspectiveCamera } from 'three';
import type { Grade } from '../env/presets';

/** 濕路面與冰面的螢幕空間反射。材質把「1 - 反射程度」寫在 alpha，沒寫的都是 1。 */
export class WetReflection extends Effect {
  constructor(private readonly view: PerspectiveCamera, steps: number) {
    super(
      'WetReflection',
      /* glsl */ `
      uniform mat4 uProj, uInvProj;
      vec3 viewAt(vec2 p, float d) { vec4 v = uInvProj * vec4(vec3(p, d) * 2.0 - 1.0, 1.0); return v.xyz / v.w; }
      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
        float amount = clamp(1.0 - inputColor.a, 0.0, 1.0);
        vec3 col = inputColor.rgb;
        vec3 P = viewAt(uv, depth);
        vec3 N = normalize(cross(dFdx(P), dFdy(P)));
        if (amount > 0.03 && depth < 1.0) {
          vec3 V = normalize(P);
          vec3 R = reflect(V, N);
          float fres = 0.04 + 0.96 * pow(1.0 - max(dot(-V, N), 0.0), 5.0);
          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float len = 0.25;
          vec3 q = P + N * 0.05 + R * len * jitter;
          for (int i = 0; i < ${steps}; i++) {
            q += R * len;
            len *= 1.17;
            vec4 c = uProj * vec4(q, 1.0);
            vec2 s = c.xy / c.w * 0.5 + 0.5;
            if (c.w <= 0.0 || s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) break;
            float d = readDepth(s);
            float gap = viewAt(s, d).z - q.z;
            if (d < 1.0 && gap > 0.0 && gap < len * 2.0) {
              float edge = smoothstep(0.0, 0.12, s.x) * smoothstep(1.0, 0.88, s.x) * smoothstep(1.0, 0.85, s.y);
              vec3 hit = min(texture2D(inputBuffer, s).rgb, vec3(12.0));
              col = mix(col, hit, clamp(amount * (fres + 0.12), 0.0, 0.85) * edge);
              break;
            }
          }
        }
        outputColor = vec4(col, 1.0);
      }`,
      {
        blendFunction: BlendFunction.SRC,
        attributes: EffectAttribute.DEPTH,
        uniforms: new Map([['uProj', new Uniform(new Matrix4())], ['uInvProj', new Uniform(new Matrix4())]]),
      },
    );
  }

  override update(): void {
    this.uniforms.get('uProj')!.value.copy(this.view.projectionMatrix);
    this.uniforms.get('uInvProj')!.value.copy(this.view.projectionMatrixInverse);
  }
}

/** 依車速在畫面邊緣做徑向動態模糊，中央保持清楚。 */
export class SpeedBlur extends Effect {
  constructor() {
    super(
      'SpeedBlur',
      /* glsl */ `
      uniform float uAmount;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec2 d = uv - vec2(0.5, 0.52);
        float edge = smoothstep(0.22, 0.75, length(d * vec2(1.0, 0.8)));
        vec2 stride = d * edge * uAmount * 0.012;
        float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec3 sum = vec3(0.0);
        for (int i = 0; i < 8; i++) sum += texture2D(inputBuffer, uv - stride * (float(i) + j - 3.5)).rgb;
        outputColor = vec4(sum / 8.0, inputColor.a);
      }`,
      { blendFunction: BlendFunction.SRC, attributes: EffectAttribute.CONVOLUTION, uniforms: new Map([['uAmount', new Uniform(0)]]) },
    );
  }

  set amount(v: number) {
    this.uniforms.get('uAmount')!.value = v;
  }
}

/** 曝光與鏡頭光暈，在色調映射之前（HDR）。 */
export class ExposureFlare extends Effect {
  constructor() {
    super(
      'ExposureFlare',
      /* glsl */ `
      uniform float uExposure, uFlare;
      uniform vec2 uSun;
      uniform vec3 uTint;
      float blob(vec2 p, vec2 c, float r) { return smoothstep(r, r * 0.55, length(p - c)); }
      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
        vec3 col = inputColor.rgb;
        if (uFlare > 0.0) {
          // 太陽周圍取樣深度，被山或車擋住時光暈漸弱
          float seen = 0.0;
          for (int i = 0; i < 8; i++) {
            float a = float(i) * 0.785;
            seen += step(0.99999, readDepth(uSun + vec2(cos(a) / aspect, sin(a)) * 0.012));
          }
          float k = uFlare * seen / 8.0;
          vec2 asp = vec2(aspect, 1.0);
          vec2 p = (uv - 0.5) * asp;
          vec2 s = (uSun - 0.5) * asp;
          vec3 f = vec3(1.0, 0.55, 0.3) * blob(p, -s * 0.45, 0.07) * 0.05;
          f += vec3(0.4, 0.8, 1.0) * blob(p, -s * 0.95, 0.12) * 0.03;
          f += vec3(0.6, 1.0, 0.6) * blob(p, s * 0.42, 0.035) * 0.05;
          f += vec3(1.0, 0.7, 0.9) * blob(p, -s * 1.5, 0.2) * 0.018;
          vec2 q = p - s;
          f += uTint * (0.02 / (length(q) + 0.06) + 0.012 / (abs(q.y) * 60.0 + 0.4) * smoothstep(0.9, 0.0, abs(q.x)));
          // 光圈葉片造成的星芒
          float ray = atan(q.y, q.x);
          f += uTint * pow(abs(cos(ray * 4.0 + 0.4)), 60.0) * 0.02 / (length(q) * 6.0 + 0.12) * smoothstep(0.55, 0.0, length(q));
          col += f * k;
        }
        // 只要有一個像素不是數字，光暈就會把它擴散成整片黑畫面
        if (!(dot(col, vec3(1.0)) < 1e7)) col = vec3(0.0);
        outputColor = vec4(max(col, 0.0) * uExposure, inputColor.a);
      }`,
      {
        blendFunction: BlendFunction.SRC,
        attributes: EffectAttribute.DEPTH,
        uniforms: new Map<string, Uniform>([
          ['uExposure', new Uniform(1)],
          ['uFlare', new Uniform(0)],
          ['uSun', new Uniform(new Vector2())],
          ['uTint', new Uniform(new Color())],
        ]),
      },
    );
  }

  set(exposure: number, flare: number, sun: Vector2, tint: Color): void {
    this.uniforms.get('uExposure')!.value = exposure;
    this.uniforms.get('uFlare')!.value = flare;
    this.uniforms.get('uSun')!.value.copy(sun);
    this.uniforms.get('uTint')!.value.copy(tint);
  }
}

/** 鏡頭：輕微色差、底片顆粒、銳化（補回 TAA 的柔化），以及車內視角的擋風玻璃眩光。放在最後。 */
export class Lens extends Effect {
  constructor() {
    super(
      '鏡頭',
      /* glsl */ `
      uniform float uTime, uGrain, uFringe, uVeil;
      uniform vec2 uSun;
      float noise(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec2 d = uv - 0.5;
        vec2 shift = d * dot(d, d) * uFringe;
        vec3 c = vec3(texture2D(inputBuffer, uv + shift).r, inputColor.g, texture2D(inputBuffer, uv - shift).b);
        vec3 around = texture2D(inputBuffer, uv + vec2(texelSize.x, 0.0)).rgb + texture2D(inputBuffer, uv - vec2(texelSize.x, 0.0)).rgb
                    + texture2D(inputBuffer, uv + vec2(0.0, texelSize.y)).rgb + texture2D(inputBuffer, uv - vec2(0.0, texelSize.y)).rgb;
        c = max(c + clamp((c - around * 0.25) * 0.55, -0.06, 0.06), 0.0);
        if (uVeil > 0.0) {
          // 玻璃上的灰塵與雨刷刮痕，太陽直射時泛白
          vec2 p = (uv - uSun) * vec2(aspect, 1.0);
          float glow = 0.1 / (dot(p, p) * 5.0 + 0.25);
          float smear = 0.75 + 0.5 * noise(floor(vec2(length(uv - vec2(0.3, -0.35)) * 260.0, 3.0)));
          c += vec3(1.0, 0.92, 0.8) * uVeil * glow * smear * (0.8 + 0.4 * noise(floor(uv * 420.0)));
        }
        float l = dot(c, vec3(0.25, 0.6, 0.15));
        c += (noise(uv * resolution + uTime * 61.7) - 0.5) * uGrain * sqrt(l + 0.004) * (1.0 - 0.6 * l);
        outputColor = vec4(max(c, 0.0), inputColor.a);
      }`,
      {
        blendFunction: BlendFunction.SRC,
        attributes: EffectAttribute.CONVOLUTION,
        uniforms: new Map<string, Uniform>([
          ['uTime', new Uniform(0)], ['uGrain', new Uniform(0.035)], ['uFringe', new Uniform(0.0045)], ['uVeil', new Uniform(0)], ['uSun', new Uniform(new Vector2())],
        ]),
      },
    );
  }

  override update(_r: unknown, _b: unknown, dt = 0): void {
    const u = this.uniforms.get('uTime')!;
    u.value = (u.value + dt) % 10;
  }

  /** veil：擋風玻璃眩光強度 */
  set(sun: Vector2, veil: number): void {
    this.uniforms.get('uSun')!.value.copy(sun);
    this.uniforms.get('uVeil')!.value = veil;
  }
}

/** 色調映射之後的調色與暗角，每個關卡有自己的 Grade。 */
export class ColorGrade extends Effect {
  constructor() {
    super(
      'ColorGrade',
      /* glsl */ `
      uniform vec3 uShadows, uHighlights;
      uniform float uSaturation, uContrast, uVignette;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 c = inputColor.rgb;
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c *= mix(uShadows, uHighlights, smoothstep(0.05, 0.6, l));
        c = mix(vec3(l), c, uSaturation);
        c = 0.18 * pow(max(c, 0.0) / 0.18, vec3(uContrast)); // 以中灰為支點，暗部不會被截成全黑
        vec2 d = uv - 0.5;
        c *= 1.0 - uVignette * smoothstep(0.15, 0.62, dot(d, d) * 1.4);
        outputColor = vec4(c, inputColor.a);
      }`,
      {
        blendFunction: BlendFunction.SRC,
        uniforms: new Map<string, Uniform>([
          ['uShadows', new Uniform(new Vector3(1, 1, 1))],
          ['uHighlights', new Uniform(new Vector3(1, 1, 1))],
          ['uSaturation', new Uniform(1)],
          ['uContrast', new Uniform(1)],
          ['uVignette', new Uniform(0.35)],
        ]),
      },
    );
  }

  set(g: Grade, vignette: number): void {
    this.uniforms.get('uShadows')!.value.set(...g.shadows);
    this.uniforms.get('uHighlights')!.value.set(...g.highlights);
    this.uniforms.get('uSaturation')!.value = g.saturation;
    this.uniforms.get('uContrast')!.value = g.contrast;
    this.uniforms.get('uVignette')!.value = vignette;
  }
}

/** 銳化（對比自適應，做法同 AMD CAS）：解析度比螢幕低時補回邊緣，平坦處與已經很銳利的邊緣不動。 */
export class Sharpen extends Effect {
  constructor() {
    super(
      '銳化',
      /* glsl */ `
      uniform float uAmount;
      vec3 tap(vec2 p) { return sqrt(clamp(texture2D(inputBuffer, p).rgb, 0.0, 1.0)); }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 c = sqrt(clamp(inputColor.rgb, 0.0, 1.0));
        vec3 n = tap(uv + vec2(0.0, texelSize.y)), s = tap(uv - vec2(0.0, texelSize.y));
        vec3 e = tap(uv + vec2(texelSize.x, 0.0)), w = tap(uv - vec2(texelSize.x, 0.0));
        vec3 lo = min(c, min(min(n, s), min(e, w)));
        vec3 hi = max(c, max(max(n, s), max(e, w)));
        vec3 room = sqrt(clamp(min(lo, 1.0 - hi) / max(hi, 1e-3), 0.0, 1.0));
        vec3 k = room * mix(-0.125, -0.2, uAmount) * smoothstep(0.0, 0.25, uAmount);
        c = clamp((c + (n + s + e + w) * k) / (1.0 + 4.0 * k), 0.0, 1.0);
        outputColor = vec4(c * c, inputColor.a);
      }`,
      { blendFunction: BlendFunction.SRC, attributes: EffectAttribute.CONVOLUTION, uniforms: new Map<string, Uniform>([['uAmount', new Uniform(0)]]) },
    );
  }

  set amount(v: number) {
    this.uniforms.get('uAmount')!.value = v;
  }
}
