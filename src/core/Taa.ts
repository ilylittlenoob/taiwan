import { CopyMaterial, Pass } from 'postprocessing';
import {
  HalfFloatType,
  LinearFilter,
  Matrix4,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type DepthTexture,
  type Object3D,
  type PerspectiveCamera,
  type Texture,
  type WebGLRenderer,
} from 'three';

const halton = (i: number, b: number) => {
  let f = 1;
  let r = 0;
  for (let n = i; n > 0; n = Math.floor(n / b)) r += (f /= b) * (n % b);
  return r;
};
const JITTER = Array.from({ length: 16 }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5]);

/** 車子的範圍（車身座標）。車子和鏡頭一起動，要用自己的位移找歷史畫面，否則會有殘影。 */
const CAR_BOX = new Vector3(1.15, 1.1, 2.5);

/**
 * 時間性抗鋸齒：鏡頭每幀偏移不到一個像素，再把前面幾幀依位移對齊後平均。
 * 細草、護欄邊緣與光線步進的雜點都靠它穩定下來。
 */
export class TemporalAA extends Pass {
  private readonly history = [0, 1].map(() => new WebGLRenderTarget(1, 1, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false }));
  private readonly resolve: ShaderMaterial;
  private readonly copy = new CopyMaterial();
  private frame = 0;
  private valid = false;
  private readonly clean = new Matrix4();
  private readonly prev = new Matrix4();
  private readonly prevCar = new Matrix4();
  private readonly size = new Vector2(1, 1);

  constructor(
    private readonly view: PerspectiveCamera,
    private readonly car: () => Object3D | null,
  ) {
    super('TAA');
    this.needsDepthTexture = true;
    this.resolve = new ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tNow: { value: null }, tPast: { value: null }, tDepth: { value: null },
        uTexel: { value: new Vector2() }, uUnproject: { value: new Matrix4() }, uNow: { value: new Matrix4() }, uPast: { value: this.prev },
        uCarInv: { value: new Matrix4() }, uCarPast: { value: this.prevCar }, uCarBox: { value: CAR_BOX }, uBlend: { value: 1 },
      },
      vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D tNow, tPast, tDepth;
        uniform vec2 uTexel;
        uniform mat4 uUnproject, uNow, uPast, uCarInv, uCarPast;
        uniform vec3 uCarBox;
        uniform float uBlend;
        // 壓縮亮度，太陽與車燈才不會在邊緣閃爍
        vec3 squeeze(vec3 c) { c = min(c, vec3(60.0)); return c / (1.0 + max(c.r, max(c.g, c.b))); }
        vec3 expand(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.01); }
        vec3 toY(vec3 c) { return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
        vec3 toRgb(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
        vec3 past(vec2 uv) {
          // 5 次取樣的 Catmull-Rom，歷史畫面反覆取樣也不會越來越糊
          vec2 at = uv / uTexel, c = floor(at - 0.5) + 0.5, f = at - c;
          vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
          vec2 w12 = w1 + w2, p0 = (c - 1.0) * uTexel, p3 = (c + 2.0) * uTexel, p12 = (c + w2 / w12) * uTexel;
          vec4 s = vec4(texture2D(tPast, vec2(p12.x, p0.y)).rgb, 1.0) * w12.x * w0.y + vec4(texture2D(tPast, vec2(p0.x, p12.y)).rgb, 1.0) * w0.x * w12.y
                 + vec4(texture2D(tPast, p12).rgb, 1.0) * w12.x * w12.y + vec4(texture2D(tPast, vec2(p3.x, p12.y)).rgb, 1.0) * w3.x * w12.y
                 + vec4(texture2D(tPast, vec2(p12.x, p3.y)).rgb, 1.0) * w12.x * w3.y;
          return max(s.rgb / s.a, 0.0);
        }
        void main() {
          vec3 now = squeeze(max(texture2D(tNow, vUv).rgb, 0.0));
          vec3 mean = vec3(0.0), square = vec3(0.0);
          float near = 1.0;
          vec2 at = vUv;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec2 p = vUv + vec2(x, y) * uTexel;
            vec3 c = toY(squeeze(max(texture2D(tNow, p).rgb, 0.0)));
            mean += c;
            square += c * c;
            // 用周圍最近的深度，物體邊緣才會跟著前景移動
            float d = texture2D(tDepth, p).r;
            if (d < near) { near = d; at = p; }
          }
          mean /= 9.0;
          vec3 spread = sqrt(max(square / 9.0 - mean * mean, 0.0)) * 1.25;
          vec4 w = uUnproject * vec4(vec3(at, near) * 2.0 - 1.0, 1.0);
          w /= w.w;
          vec4 before = w;
          vec4 inCar = uCarInv * w;
          if (all(lessThan(abs(inCar.xyz - vec3(0.0, 0.15, 0.0)), uCarBox))) before = uCarPast * inCar;
          vec4 a = uNow * w, b = uPast * before;
          vec2 uv = vUv + (b.xy / b.w - a.xy / a.w) * 0.5;
          float blend = uBlend;
          if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || b.w <= 0.0) blend = 1.0;
          vec3 old = toY(squeeze(past(uv)));
          // 歷史顏色超出目前鄰近範圍就往回夾
          vec3 off = old - mean;
          vec3 over = abs(off) / max(spread, vec3(1e-4));
          old = mean + off / max(1.0, max(over.x, max(over.y, over.z)));
          float moved = length((uv - vUv) / uTexel);
          blend = max(blend, mix(0.07, 0.16, clamp(moved / 12.0, 0.0, 1.0)));
          gl_FragColor = vec4(expand(toRgb(mix(old, toY(now), blend))), 1.0);
        }`,
    });
  }

  override setDepthTexture(depth: Texture): void {
    this.resolve.uniforms.tDepth.value = depth as DepthTexture;
  }

  /** 繪製場景之前呼叫：記下未偏移的矩陣，再把投影偏移不到一個像素 */
  jitter(): void {
    const cam = this.view;
    cam.updateProjectionMatrix();
    this.clean.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const [x, y] = JITTER[this.frame++ % JITTER.length];
    cam.projectionMatrix.elements[8] += (x * 2) / this.size.x;
    cam.projectionMatrix.elements[9] += (y * 2) / this.size.y;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  }

  /** 傳送或切換鏡頭時清掉歷史 */
  reset(): void {
    this.valid = false;
  }

  override render(renderer: WebGLRenderer, input: WebGLRenderTarget, output: WebGLRenderTarget | null): void {
    const u = this.resolve.uniforms;
    const cam = this.view;
    const [write, read] = this.frame % 2 ? this.history : [this.history[1], this.history[0]];
    u.tNow.value = input.texture;
    u.tPast.value = read.texture;
    u.uUnproject.value.multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse);
    u.uNow.value.copy(this.clean);
    u.uBlend.value = this.valid ? 0 : 1;
    const car = this.car();
    if (car) u.uCarInv.value.copy(car.matrixWorld).invert();
    this.fullscreenMaterial = this.resolve;
    renderer.setRenderTarget(write);
    renderer.render(this.scene, this.camera);
    this.copy.inputBuffer = write.texture;
    this.fullscreenMaterial = this.copy;
    renderer.setRenderTarget(this.renderToScreen ? null : output);
    renderer.render(this.scene, this.camera);
    this.prev.copy(this.clean);
    if (car) this.prevCar.copy(car.matrixWorld);
    this.valid = true;
  }

  override setSize(w: number, h: number): void {
    this.size.set(w, h);
    this.resolve.uniforms.uTexel.value.set(1 / w, 1 / h);
    for (const t of this.history) t.setSize(w, h);
    this.valid = false;
  }

  override dispose(): void {
    for (const t of this.history) t.dispose();
    this.resolve.dispose();
    this.copy.dispose();
    super.dispose();
  }
}
