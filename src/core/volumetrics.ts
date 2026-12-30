import { Pass } from 'postprocessing';
import { Color, Data3DTexture, HalfFloatType, LinearFilter, Matrix4, NearestFilter, RedFormat, RepeatWrapping, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget, type PerspectiveCamera, type Texture, type WebGLRenderer } from 'three';
import type { Environment } from '../env/Environment';
import { rng } from './math';

/** 可重複的 3D 數值雜訊。預先算好放進貼圖，比在 shader 裡逐次雜湊快得多。 */
function noiseVolume(): Data3DTexture {
  const n = 32;
  const r = rng(7171);
  const data = Uint8Array.from({ length: n ** 3 }, () => r() * 256);
  const t = new Data3DTexture(data, n, n, n);
  t.format = RedFormat;
  t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
  t.minFilter = t.magFilter = LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

export interface VolumeSteps {
  fog: number;
  clouds: number;
  sea: number;
  /** 關卡有自己的光（招牌照亮霧氣） */
  glow: boolean;
}

const FULLSCREEN = 'void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }';

/**
 * 光線步進的體積霧（濃淡不均的霧團）、體積雲與雲海。步進次數由畫質決定，0 為關閉。
 * 雲霧本身是模糊的，每 2×2 像素算一次（四分之一的量），再依深度放大疊回原解析度的畫面，物體邊緣不受影響。
 */
export class Volumetrics extends Pass {
  private readonly noise: Data3DTexture;
  private readonly half = new WebGLRenderTarget(1, 1, { type: HalfFloatType, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
  private readonly march: ShaderMaterial;
  private readonly blend: ShaderMaterial;
  private frame = 0;

  constructor(private readonly view: PerspectiveCamera, private readonly steps: VolumeSteps, private readonly animate: boolean) {
    super('體積雲霧');
    this.needsDepthTexture = true;
    this.noise = noiseVolume();
    this.blend = new ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: { tNow: { value: null }, tDepth: { value: null }, tHalf: { value: this.half.texture }, uNear: { value: view.near } },
      vertexShader: FULLSCREEN,
      fragmentShader: /* glsl */ `
      uniform sampler2D tNow, tHalf;
      uniform highp sampler2D tDepth;
      uniform float uNear;
      // 1 / 距離（天空是 0）
      float inv(float d) { return (1.0 - d) / uNear; }
      void main() {
        ivec2 at = ivec2(gl_FragCoord.xy), last = textureSize(tHalf, 0) - 1;
        float here = inv(texelFetch(tDepth, at, 0).r);
        vec2 p = (gl_FragCoord.xy - 0.5) * 0.5;
        ivec2 c = ivec2(floor(p));
        vec2 f = p - vec2(c);
        vec4 sum = vec4(0.0);
        float all = 0.0;
        for (int i = 0; i < 4; i++) {
          ivec2 o = ivec2(i & 1, i >> 1), q = min(c + o, last);
          float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y) + 0.01;
          float there = inv(texelFetch(tDepth, q * 2, 0).r);
          w /= 0.02 + abs(there - here) / max(max(there, here), 1e-5);
          sum += texelFetch(tHalf, q, 0) * w;
          all += w;
        }
        sum /= all;
        gl_FragColor = vec4(texelFetch(tNow, at, 0).rgb * sum.a + sum.rgb, 1.0);
      }`,
    });
    this.march = new ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      vertexShader: FULLSCREEN,
      fragmentShader: /* glsl */ `
      uniform highp sampler2D tDepth;
      uniform vec2 uFull;
      uniform mat4 uInvViewProj;
      uniform vec3 uEye, uSun, uSunColor, uSky, uAmbient;
      uniform vec2 uSea;
      uniform float uTime, uMist, uCover, uSeaTime, uHaze, uFrame;
      uniform sampler2D uSeaNoise;
      uniform highp sampler3D uNoise;
      ${steps.glow ? 'uniform highp sampler3D uGlow;\n uniform vec3 uGlowMin, uGlowSize;' : ''}
      float n3(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        // 指定層級：不需要導數，GPU 才能真的跳過不必算的迴圈
        return textureLod(uNoise, (i + f + 0.5) / 32.0, 0.0).r;
      }
      float puff(vec3 p) {
        vec3 q = p * 0.0011 + vec3(uTime * 0.006, 0.0, uTime * 0.003);
        float shape = n3(q) * 0.6 + n3(q * 2.7) * 0.27 + n3(q * 7.1) * 0.13;
        float slab = smoothstep(1000.0, 1200.0, p.y) * smoothstep(2000.0, 1450.0, p.y);
        return max(0.0, shape - (1.0 - uCover)) * slab;
      }
      // 前向散射為主，加一點背向：逆光的雲緣會亮
      float phase(float c) { return mix(0.55 / pow(1.55 - 1.5 * c * 0.7, 1.5), 0.35, 0.45); }
      float seaLod = 0.0;
      float seaShape(vec2 p) {
        vec2 drift = vec2(uSeaTime * 0.9, uSeaTime * 0.35);
        return textureLod(uSeaNoise, (p + drift) * 0.00042, max(seaLod - 2.2, 0.0)).r * 0.65 + textureLod(uSeaNoise, (p + drift * 1.8) * 0.0019, seaLod).r * 0.35;
      }
      float seaDensity(vec3 p) {
        float h = (p.y - uSea.x) / (uSea.y - uSea.x);
        float cut = 0.2 + h * 0.44;
        float d = seaShape(p.xz);
        if (d < cut - 0.1) return 0.0;
        // 細碎的邊緣：雲頂翻湧的小團
        d += (n3(p * vec3(0.021, 0.034, 0.021) + vec3(uSeaTime * 0.012, -uSeaTime * 0.006, 0.0)) - 0.5) * 0.17 + (n3(p * 0.075) - 0.5) * 0.06;
        return smoothstep(cut, cut + 0.13, d);
      }
      void main() {
        // 疊上去時：畫面 × veil + col
        ivec2 at = ivec2(gl_FragCoord.xy) * 2;
        vec2 uv = (vec2(at) + 0.5) / uFull;
        float depth = texelFetch(tDepth, at, 0).r;
        float veil = 1.0;
        vec4 far = uInvViewProj * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
        vec3 ray = far.xyz / far.w - uEye;
        float dist = depth >= 1.0 ? 1e6 : length(ray);
        vec3 dir = normalize(ray);
        vec3 col = vec3(0.0);
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy + uFrame * 5.588238, vec2(0.06711056, 0.00583715))));
        float cosSun = dot(dir, uSun);
        float toSun = max(cosSun, 0.0);
        ${
          steps.sea
            ? /* glsl */ `
        if (uSea.y > uSea.x) {
          float slope = abs(dir.y) < 1e-4 ? 1e-4 : dir.y;
          float ta = (uSea.y - uEye.y) / slope, tb = (uSea.x - uEye.y) / slope;
          float from = max(min(ta, tb), 0.0), to = min(max(ta, tb), min(dist, 9000.0));
          if (to > from) {
            float through = 1.0;
            vec3 glow = vec3(0.0);
            float glare = phase(cosSun) * 0.32;
            // 近處步伐小、遠處大
            float t = from;
            for (int i = 0; i < ${steps.sea}; i++) {
              float k0 = (float(i) + jitter) / ${steps.sea}.0;
              float next = from + (to - from) * k0 * k0;
              float stride = max(next - t, 0.0);
              t = next;
              vec3 p = uEye + dir * t;
              seaLod = max(log2(t * 0.001), 0.0);
              float d = seaDensity(p);
              if (d <= 0.001) continue;
              // 自陰影：朝太陽方向看還有多少雲
              float shade = exp(-(seaDensity(p + uSun * 14.0) * 1.1 + seaDensity(p + uSun * 42.0) * 1.7));
              float h = clamp((p.y - uSea.x) / (uSea.y - uSea.x), 0.0, 1.0);
              vec3 lit = uAmbient * (0.5 + 0.42 * h) + uSunColor * shade * (0.12 + glare);
              lit = mix(lit, uSky, max(1.0 - exp(-t * 0.00034), uHaze));
              float k = 1.0 - exp(-d * stride * 0.05);
              glow += through * k * lit;
              through *= 1.0 - k;
              if (through < 0.02) break;
            }
            // 雲海底部以下看不穿
            if (dir.y < 0.0 && tb < min(dist, 9000.0) && tb > 0.0) {
              glow += through * mix(uAmbient * 0.62, uSky, max(1.0 - exp(-tb * 0.00034), uHaze));
              through = 0.0;
            }
            col = col * through + glow;
            veil *= through;
          }
        }`
            : ''
        }
        ${
          steps.clouds
            ? /* glsl */ `
        if (uCover > 0.0 && dir.y > 0.035 && depth >= 1.0) {
          float a = max(0.0, 1000.0 / dir.y);
          float b = min(2000.0 / dir.y, a + 9000.0);
          float stride = (b - a) / ${steps.clouds}.0;
          float through = 1.0;
          vec3 glow = vec3(0.0);
          float glare = phase(cosSun) * 0.3;
          for (int i = 0; i < ${steps.clouds}; i++) {
            vec3 p = dir * (a + stride * (float(i) + jitter));
            p.xz += uEye.xz;
            float d = puff(p);
            if (d <= 0.0) continue;
            float depthIn = puff(p + uSun * 110.0) + puff(p + uSun * 260.0);
            // Beer 衰減加上多次散射的近似，厚雲不會死黑
            float shade = max(exp(-depthIn * 7.0), 0.35 * exp(-depthIn * 1.8));
            float k = 1.0 - exp(-d * stride * 0.022);
            glow += through * k * (uSky * 0.72 + uSunColor * shade * (0.16 + glare));
            through *= 1.0 - k;
            if (through < 0.02) break;
          }
          float shown = smoothstep(0.035, 0.16, dir.y);
          col = mix(col, col * through + glow, shown);
          veil *= mix(1.0, through, shown);
        }`
            : ''
        }
        ${
          steps.fog
            ? /* glsl */ `
        if (uMist > 0.02) {
          float reach = min(dist, 260.0);
          float stride = reach / ${steps.fog}.0;
          float sum = 0.0;
          vec3 neon = vec3(0.0);
          for (int i = 0; i < ${steps.fog}; i++) {
            vec3 p = uEye + dir * stride * (float(i) + jitter);
            vec3 q = p * 0.028 + vec3(uTime * 0.09, -uTime * 0.03, uTime * 0.05);
            float here = max(0.0, n3(q) * 0.65 + n3(q * 2.6) * 0.35 - 0.42);
            sum += here * stride;
            ${steps.glow ? 'neon += textureLod(uGlow, (p - uGlowMin) / uGlowSize, 0.0).rgb * (0.35 + here * 3.0) * stride * exp(-sum * uMist * 0.055);' : ''}
          }
          float k = 1.0 - exp(-sum * uMist * 0.055);
          col = mix(col, uSky * 0.8 + uSunColor * (0.03 + 0.14 * pow(toSun, 6.0)), k);
          veil *= 1.0 - k;
          ${steps.glow ? 'col += neon * uMist * (1.0 - 0.5 * uMist) * 0.0012;' : ''}
        }`
            : ''
        }
        gl_FragColor = vec4(col, veil);
      }`,
      uniforms: {
        tDepth: { value: null }, uFull: { value: new Vector2(1, 1) },
        uInvViewProj: { value: new Matrix4() }, uEye: { value: new Vector3() }, uSun: { value: new Vector3() }, uSunColor: { value: new Color() },
        uSky: { value: new Color() }, uAmbient: { value: new Color() }, uTime: { value: 0 }, uMist: { value: 0 }, uCover: { value: 0 },
        uSea: { value: new Vector2() }, uSeaTime: { value: 0 }, uSeaNoise: { value: null }, uHaze: { value: 0 }, uFrame: { value: 0 }, uNoise: { value: this.noise },
        ...(steps.glow ? { uGlow: { value: null }, uGlowMin: { value: new Vector3() }, uGlowSize: { value: new Vector3(1, 1, 1) } } : {}),
      },
    });
  }

  set(env: Environment): void {
    const u = (n: string) => this.march.uniforms[n];
    const l = env.light;
    u('uInvViewProj').value.multiplyMatrices(this.view.matrixWorld, this.view.projectionMatrixInverse);
    u('uEye').value.copy(this.view.position);
    u('uSun').value.set(...l.dir);
    u('uSunColor').value.setRGB(...l.color).multiplyScalar(l.intensity);
    u('uSky').value.setRGB(...l.horizon);
    u('uAmbient').value.setRGB(...l.hemiSky).multiplyScalar(l.hemi * 1.05);
    u('uTime').value = env.elapsed;
    u('uMist').value = env.mist;
    u('uCover').value = 0.3 + env.preset.cloudCover * 0.32;
    // 雜點每幀不同，由 TAA 平均；沒有 TAA 時固定，才不會閃爍
    if (this.animate) u('uFrame').value = this.frame = (this.frame + 1) % 16;
    if (this.steps.glow && env.glow) {
      u('uGlow').value = env.glow.tex;
      u('uGlowMin').value.set(...env.glow.min);
      u('uGlowSize').value.set(...env.glow.size);
    }
    const sea = env.sea;
    if (!sea) return;
    u('uSea').value.set(sea.bottom, sea.top);
    u('uSeaTime').value = sea.time;
    u('uSeaNoise').value = sea.noise;
    u('uHaze').value = sea.haze;
  }

  /** 這個畫面有沒有東西要畫；沒有就整個略過 */
  get active(): boolean {
    const u = (n: string) => this.march.uniforms[n].value;
    return (!!this.steps.fog && u('uMist') > 0.02) || (!!this.steps.clouds && u('uCover') > 0) || (!!this.steps.sea && u('uSea').y > u('uSea').x);
  }

  override setDepthTexture(depth: Texture): void {
    this.march.uniforms.tDepth.value = this.blend.uniforms.tDepth.value = depth;
  }

  override setSize(w: number, h: number): void {
    this.march.uniforms.uFull.value.set(w, h);
    this.half.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
  }

  override render(gl: WebGLRenderer, input: WebGLRenderTarget, output: WebGLRenderTarget | null): void {
    this.fullscreenMaterial = this.march;
    gl.setRenderTarget(this.half);
    gl.render(this.scene, this.camera);
    this.blend.uniforms.tNow.value = input.texture;
    this.fullscreenMaterial = this.blend;
    gl.setRenderTarget(this.renderToScreen ? null : output);
    gl.render(this.scene, this.camera);
  }

  override dispose(): void {
    this.noise.dispose();
    this.half.dispose();
    this.march.dispose();
    this.blend.dispose();
    super.dispose();
  }
}
