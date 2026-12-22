import { BlendFunction, Effect, EffectAttribute } from 'postprocessing';
import { Matrix4, Uniform, Vector3, type PerspectiveCamera } from 'three';

/** 兩種螢幕空間光照共用的函式：由深度還原位置與法線，以及每幀不同的抖動（交給 TAA 平均） */
const COMMON = /* glsl */ `
uniform mat4 uProj, uInvProj;
uniform float uFrame;
vec3 viewAt(vec2 p) { vec4 v = uInvProj * vec4(vec3(p, readDepth(p)) * 2.0 - 1.0, 1.0); return v.xyz / v.w; }
vec3 facing(vec2 p, vec3 P) {
  // 取深度差較小的一側，邊緣的法線才不會糊掉
  vec3 r = viewAt(p + vec2(texelSize.x, 0.0)) - P, l = P - viewAt(p - vec2(texelSize.x, 0.0));
  vec3 u = viewAt(p + vec2(0.0, texelSize.y)) - P, d = P - viewAt(p - vec2(0.0, texelSize.y));
  return normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
}
float dither(vec2 p) { return fract(52.9829189 * fract(dot(p + uFrame * 5.588238, vec2(0.06711056, 0.00583715)))); }
`;

abstract class ViewEffect extends Effect {
  private frame = 0;

  constructor(
    name: string,
    protected readonly view: PerspectiveCamera,
    body: string,
    extra: [string, Uniform][] = [],
  ) {
    super(name, COMMON + body, {
      blendFunction: BlendFunction.SRC,
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, Uniform>([['uProj', new Uniform(new Matrix4())], ['uInvProj', new Uniform(new Matrix4())], ['uFrame', new Uniform(0)], ...extra]),
    });
  }

  override update(): void {
    this.frame = (this.frame + 1) % 16;
    this.uniforms.get('uProj')!.value.copy(this.view.projectionMatrix);
    this.uniforms.get('uInvProj')!.value.copy(this.view.projectionMatrixInverse);
    this.uniforms.get('uFrame')!.value = this.frame;
  }
}

/** 螢幕空間全域光照：收集周圍約 2.5 m 內受光表面反彈過來的光，例如路面照亮車底與護欄。 */
export class BounceLight extends ViewEffect {
  constructor(view: PerspectiveCamera) {
    super(
      'SSGI',
      view,
      /* glsl */ `
      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
        vec3 col = inputColor.rgb;
        vec3 P = viewAt(uv);
        float away = -P.z;
        if (depth < 1.0 && away < 70.0) {
          vec3 N = facing(uv, P);
          vec2 reach = min(vec2(uProj[0][0], uProj[1][1]) * 0.5 * 2.5 / away, vec2(0.3));
          float turn = dither(gl_FragCoord.xy) * 6.2831853;
          vec3 sum = vec3(0.0);
          for (int i = 0; i < 12; i++) {
            float k = (float(i) + 0.5) / 12.0;
            float a = turn + float(i) * 2.399963;
            vec2 s = uv + vec2(cos(a), sin(a)) * sqrt(k) * reach;
            if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) continue;
            vec3 to = viewAt(s) - P;
            float d2 = dot(to, to);
            float form = max(dot(N, to) / sqrt(d2 + 1e-5) - 0.05, 0.0) / (0.6 + d2);
            sum += min(texture2D(inputBuffer, s).rgb, vec3(3.0)) * form * step(d2, 9.0);
          }
          // 沒有 G-buffer，表面顏色由畫面顏色的比例估計
          float l = dot(col, vec3(0.3, 0.55, 0.15));
          vec3 albedo = clamp(col / (l + 0.05), 0.0, 1.6) * 0.45;
          col += albedo * sum * 0.17 * smoothstep(70.0, 40.0, away);
        }
        outputColor = vec4(col, inputColor.a);
      }`,
    );
  }
}

/** 接觸陰影：朝太陽方向短距離步進，補上陰影貼圖解析度不夠的輪胎、草根與護欄柱腳。 */
export class ContactShadows extends ViewEffect {
  private readonly sun = new Vector3();

  constructor(view: PerspectiveCamera) {
    super(
      '接觸陰影',
      view,
      /* glsl */ `
      uniform vec3 uSun;
      uniform float uStrength;
      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
        vec3 col = inputColor.rgb;
        vec3 P = viewAt(uv);
        float away = -P.z;
        if (depth < 1.0 && away < 45.0 && uStrength > 0.0) {
          vec3 N = facing(uv, P);
          float reach = 0.22 + away * 0.016;
          vec3 q = P + N * (0.006 + away * 0.0012);
          vec3 stride = uSun * reach / 12.0;
          q += stride * dither(gl_FragCoord.xy);
          float dark = 0.0;
          for (int i = 0; i < 12; i++) {
            q += stride;
            vec4 c = uProj * vec4(q, 1.0);
            float gap = viewAt(c.xy / c.w * 0.5 + 0.5).z - q.z;
            if (gap > 0.004 + away * 0.0008 && gap < 0.22) { dark = 1.0 - float(i) / 14.0; break; }
          }
          col *= 1.0 - dark * uStrength * smoothstep(0.0, 0.15, dot(N, uSun)) * smoothstep(45.0, 25.0, away);
        }
        outputColor = vec4(col, inputColor.a);
      }`,
      [['uSun', new Uniform(new Vector3())], ['uStrength', new Uniform(0)]],
    );
  }

  set(sun: readonly [number, number, number], strength: number): void {
    this.sun.set(...sun).transformDirection(this.view.matrixWorldInverse);
    this.uniforms.get('uSun')!.value.copy(this.sun);
    this.uniforms.get('uStrength')!.value = strength;
  }
}
