import { N8AOPostPass } from 'n8ao';
import {
  BlendFunction,
  BloomEffect,
  DepthOfFieldEffect,
  EffectComposer,
  EffectPass,
  FXAAEffect,
  GodRaysEffect,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import {
  CubeCamera,
  HalfFloatType,
  LinearMipmapLinearFilter,
  NoToneMapping,
  PCFShadowMap,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLCubeRenderTarget,
  WebGLRenderer,
  type Mesh,
  type MeshPhysicalMaterial,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
} from 'three';
import type { Environment } from '../env/Environment';
import type { Grade } from '../env/presets';
import { ColorGrade, ExposureFlare, Lens, Sharpen, SpeedBlur, WetReflection } from './effects';
import { FrameTimer, PassTimers } from './PassTimers';
import { BounceLight, ContactShadows } from './screenLight';
import { TemporalAA } from './Taa';
import { Volumetrics } from './volumetrics';
import { clamp, smoothstep } from './math';
import type { Quality } from './quality';
import { sharpness } from './resolution';

export interface PhotoLook {
  /** 曝光補償（EV） */
  exposure: number;
  /** 對焦距離（公尺）與光圈大小 0~5 */
  focus: number;
  aperture: number;
  grade: Grade | null;
  vignette: number;
}

export class Renderer {
  readonly gl: WebGLRenderer;
  private composer: EffectComposer | null = null;
  private quality: Quality | null = null;
  private env: Environment | null = null;
  private rays: GodRaysEffect | null = null;
  private blur: SpeedBlur | null = null;
  private volume: Volumetrics | null = null;
  /** 只有需要時才跑的步驟：濕路面反射 */
  private wetPass: EffectPass | null = null;
  private blurPass: EffectPass | null = null;
  private focus: DepthOfFieldEffect | null = null;
  private exposure = new ExposureFlare();
  private grade = new ColorGrade();
  private taa: TemporalAA | null = null;
  private contact: ContactShadows | null = null;
  private lens: Lens | null = null;
  /** 玩家的車，TAA 用來追蹤它的位移 */
  car: Object3D | null = null;
  /** 車內視角：擋風玻璃會眩光 */
  cockpit = false;
  /** 照片模式的調整；null 為一般畫面 */
  photo: PhotoLook | null = null;
  private sharpen: Sharpen | null = null;
  private sharpenPass: EffectPass | null = null;
  /** 渲染像素比，由 resolution.ts 決定，和畫質等級無關 */
  private ratio = 1;
  private cpu = 0;
  private frame: FrameTimer;
  private timers: PassTimers | null = null;
  private cube: { target: WebGLCubeRenderTarget; camera: CubeCamera; face: number; tick: number } | null = null;
  /** 是否量測各後製步驟的 GPU 時間（除錯面板開啟時） */
  timing = false;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
  ) {
    this.gl = new WebGLRenderer({ canvas, antialias: false, stencil: false, powerPreference: 'high-performance' });
    this.gl.debug.checkShaderErrors = import.meta.env.DEV; // 正式版不等編譯訊息，換材質時才不會卡住
    this.frame = new FrameTimer(this.gl);
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = PCFShadowMap; // 新版 three 的 PCF 即為柔邊，PCFSoft 已棄用
    this.gl.outputColorSpace = SRGBColorSpace;
    this.gl.toneMapping = NoToneMapping; // 交給後製處理，才能在 HDR 下做 bloom
    window.addEventListener('resize', () => this.resize());
  }

  /** 依畫質重建後製。換關卡或改畫質時呼叫。 */
  configure(q: Quality, env: Environment, ratio: number): void {
    this.composer?.dispose();
    this.composer = null;
    this.timers = null;
    this.taa = null;
    this.contact = null;
    this.lens = null;
    this.quality = q;
    this.env = env;
    this.ratio = ratio;
    if (!q.carReflection) this.dropReflections();
    const cam = this.camera;
    const c = (this.composer = new EffectComposer(this.gl, { frameBufferType: HalfFloatType }));
    c.addPass(new RenderPass(this.scene, cam));
    this.wetPass = q.ssrSteps ? new EffectPass(cam, new WetReflection(cam, q.ssrSteps)) : null;
    if (this.wetPass) c.addPass(this.wetPass);
    this.contact = q.contactShadows ? new ContactShadows(cam) : null;
    // 合成一個步驟：少一次全螢幕的讀寫
    const near = [...(q.ssgi ? [new BounceLight(cam)] : []), ...(this.contact ? [this.contact] : [])];
    if (near.length) c.addPass(new EffectPass(cam, ...near));
    if (q.ao !== 'off') {
      const ao = new N8AOPostPass(this.scene, cam);
      ao.setQualityMode(q.ao === 'half' ? 'Medium' : 'High');
      Object.assign(ao.configuration, { aoRadius: 1.6, distanceFalloff: 0.6, intensity: 2.6, gammaCorrection: false, halfRes: q.ao === 'half' });
      c.addPass(ao);
    }
    if (q.fogSteps || q.cloudSteps || q.cloudSeaSteps)
      c.addPass((this.volume = new Volumetrics(cam, { fog: q.fogSteps, clouds: q.cloudSteps, sea: q.cloudSeaSteps, glow: !!env.glow }, q.aa === 'taa')));
    else this.volume = null;
    // 景深要在 TAA 之前：讀的深度和畫面是同一次抖動，樹梢邊緣才不會有碎點
    if (q.depthOfField || this.photo) {
      this.focus = new DepthOfFieldEffect(cam, { focusDistance: 0, focusRange: 1, bokehScale: 1.6, resolutionScale: 0.5 });
      c.addPass(new EffectPass(cam, this.focus));
    } else this.focus = null;
    this.taa = q.aa === 'taa' ? new TemporalAA(cam, () => this.car) : null;
    if (this.taa) c.addPass(this.taa);
    this.blur = q.motionBlur ? new SpeedBlur() : null;
    this.blurPass = this.blur ? new EffectPass(cam, this.blur) : null;
    if (this.blurPass) c.addPass(this.blurPass);
    this.rays = q.godRays
      ? new GodRaysEffect(cam, env.sunDisc, {
          blendFunction: BlendFunction.ADD,
          samples: 48,
          density: 0.95,
          decay: 0.94,
          weight: 0.32,
          exposure: 0.22,
          clampMax: 1,
          resolutionScale: 0.4,
        })
      : null;
    if (this.rays) {
      // 晚上、陰天或背對太陽時沒有光芒，不必先畫遮罩再模糊
      const { rays } = this;
      const update = rays.update.bind(rays);
      rays.update = (...args) => void (rays.blendMode.opacity.value > 0.002 && update(...args));
    }
    this.exposure = new ExposureFlare();
    this.grade = new ColorGrade();
    const tone = [new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }), this.grade];
    if (q.bloom) {
      c.addPass(new EffectPass(cam, ...(this.rays ? [this.rays] : []), this.exposure));
      // 門檻高於一般受光面，只有太陽、車燈、路燈會發光暈
      c.addPass(new EffectPass(cam, new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.7, luminanceSmoothing: 0.4, intensity: 0.75 }), ...tone));
    } else c.addPass(new EffectPass(cam, this.exposure, ...tone)); // 低畫質：曝光、色調映射、調色一次做完
    // 抗鋸齒要在色調映射之後：看到的是最後的明暗，亮部邊緣才磨得平
    if (q.aa !== 'taa') c.addPass(new EffectPass(cam, q.aa === 'smaa' ? new SMAAEffect({ preset: SMAAPreset.HIGH }) : new FXAAEffect()));
    this.lens = q.lens ? new Lens() : null;
    if (this.lens) c.addPass(new EffectPass(cam, this.lens));
    // 解析度低於螢幕時才啟用
    this.sharpen = new Sharpen();
    c.addPass((this.sharpenPass = new EffectPass(cam, this.sharpen)));
    this.timers = new PassTimers(this.gl, c.passes, this.scene);
    this.resize();
  }

  /** 照片模式開關：需要景深，所以重建後製 */
  setPhoto(look: PhotoLook | null): void {
    const { quality, env } = this;
    if (!!look === !!this.photo) return void (this.photo = look);
    this.photo = look;
    if (quality && env) this.configure(quality, env, this.ratio);
  }

  /** 以指定寬度拍一張：連續畫多幀讓 TAA 收斂，再讀出畫面 */
  async capture(width: number): Promise<Blob | null> {
    const before = this.ratio;
    this.setRatio(width / Math.max(1, window.innerWidth));
    for (let i = 0; i < (this.taa ? 32 : 2); i++) this.draw(0, 0, 10);
    const blob = new Promise<Blob | null>((done) => this.gl.domElement.toBlob(done, 'image/png'));
    this.setRatio(before);
    return blob;
  }

  setRatio(ratio: number): void {
    this.ratio = ratio;
    this.resize();
  }

  get resolution(): string {
    const v = this.gl.getDrawingBufferSize(new Vector2());
    return `${v.x}×${v.y}　像素比 ${this.ratio.toFixed(2)}（螢幕 ${devicePixelRatio.toFixed(2)}）${this.sharpenPass?.enabled ? '　銳化' : ''}`;
  }

  get passTimes(): [string, number][] {
    return this.timers?.results ?? [];
  }

  /** 顯示卡重設後：量測用的查詢與反射貼圖都失效了 */
  revive(): void {
    this.dropReflections();
    this.frame = new FrameTimer(this.gl);
  }

  /** 車身的即時環境反射：每 carReflection 幀更新 cube 的一面。 */
  updateReflections(q: Quality, car: Object3D): void {
    // 車子收起來時（「角色」頁）不用算，更不可以把它又打開
    if (!q.carReflection || !car.visible) return;
    if (!this.cube) {
      const target = new WebGLCubeRenderTarget(256, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter });
      this.cube = { target, camera: new CubeCamera(0.5, 1500, target), face: 0, tick: 0 };
      this.scene.add(this.cube.camera);
      for (let i = 0; i < 6; i++) this.cubeFace(car);
      target.texture.needsPMREMUpdate = true;
      car.traverse((o) => {
        const m = (o as Mesh).material as MeshPhysicalMaterial | undefined;
        if (m && /^(paint_|glass)/.test(m.name)) {
          m.envMap = target.texture;
          m.envMapIntensity = 0.7;
          m.needsUpdate = true;
        }
      });
    }
    const c = this.cube;
    if (++c.tick % q.carReflection) {
      // 六面都更新後才重算粗糙度層級；和畫面分在不同幀做，每幀的時間才平均
      if (c.face === 5 && c.tick % q.carReflection === 1) c.target.texture.needsPMREMUpdate = true;
      return;
    }
    this.cubeFace(car);
    if (q.carReflection === 1 && c.face === 5) c.target.texture.needsPMREMUpdate = true;
  }

  private cubeFace(car: Object3D): void {
    const c = this.cube!;
    c.camera.position.copy(car.position);
    c.camera.position.y += 0.6;
    if (c.camera.coordinateSystem !== this.gl.coordinateSystem) {
      c.camera.coordinateSystem = this.gl.coordinateSystem;
      c.camera.updateCoordinateSystem();
    }
    c.camera.updateMatrixWorld();
    const f = (c.face = (c.face + 1) % 6);
    const before = this.gl.getRenderTarget();
    const shadows = this.gl.shadowMap.autoUpdate;
    this.gl.shadowMap.autoUpdate = false;
    car.visible = false;
    c.target.texture.generateMipmaps = f === 5;
    this.gl.setRenderTarget(c.target, f);
    this.gl.render(this.scene, c.camera.children[f] as PerspectiveCamera);
    this.gl.setRenderTarget(before);
    car.visible = true;
    this.gl.shadowMap.autoUpdate = shadows;
  }

  /** 主畫面之前的準備（關卡自己的反射） */
  before(draw: (gl: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) => void): void {
    draw(this.gl, this.scene, this.camera);
  }

  /** 移除車身反射；換車後下一幀會重新套用 */
  dropReflections(): void {
    if (!this.cube) return;
    this.scene.traverse((o) => {
      const m = (o as Mesh).material as MeshPhysicalMaterial | undefined;
      if (m?.envMap === this.cube!.target.texture) {
        m.envMap = null;
        m.envMapIntensity = 1;
        m.needsUpdate = true;
      }
    });
    this.scene.remove(this.cube.camera);
    this.cube.target.dispose();
    this.cube = null;
  }

  /** 量得到 GPU 時間；量不到時只能看幀間隔，會受螢幕更新率限制 */
  get measured(): boolean {
    return this.frame.ms !== null;
  }

  /** 這一幀實際需要的時間（秒）；瀏覽器不能量 GPU 時就用幀間隔 */
  cost(elapsed: number): number {
    const gpu = this.timing ? this.passTimes.reduce((s, [n, ms]) => s + (n.startsWith('·') ? 0 : ms), 0) : this.frame.ms;
    return gpu ? Math.min(elapsed, (Math.max(gpu, this.cpu) * 1.15) / 1000) : elapsed;
  }

  /** carDistance：鏡頭到車子的距離，用於對焦 */
  render(dt: number, speed: number, carDistance: number): void {
    const start = performance.now();
    const draw = () => this.draw(dt, speed, carDistance);
    // 計時查詢不能巢狀：量各步驟時就不量整幀
    if (this.timing && this.timers) draw();
    else this.frame.run(draw);
    this.cpu += (performance.now() - start - this.cpu) * 0.1;
  }

  private draw(dt: number, speed: number, carDistance: number): void {
    const env = this.env;
    if (!env) return;
    this.gl.info.autoReset = false;
    this.gl.info.reset();
    if (!this.composer) return;
    if (this.taa) this.taa.jitter();
    this.volume?.set(env);
    if (this.volume) this.volume.enabled = this.volume.active;
    const e = env.preset;
    if (this.wetPass) this.wetPass.enabled = !!env.glow || Math.max(e.wet, e.rain, e.snow) > 0.02;
    this.contact?.set(env.light.dir, 0.62 * (1 - env.preset.overcast * 0.75) * (1 - env.mist * 0.7) * (1 - env.light.night * 0.5));
    if (this.focus) {
      // 焦點放在車子，前景與遠山略微失焦；車速越快景深越淺
      this.focus.cocMaterial.focusDistance = carDistance + 6;
      this.focus.cocMaterial.focusRange = 900;
      this.focus.bokehScale = 1.6;
      if (this.photo) {
        this.focus.cocMaterial.focusDistance = this.photo.focus;
        this.focus.cocMaterial.focusRange = 2 + (this.photo.focus * 6) / (0.4 + this.photo.aperture);
        this.focus.bokehScale = this.photo.aperture;
      }
    }
    if (this.timers) {
      this.timers.enabled = this.timing;
      this.timers.begin();
    }
    const p = env.sunDir.clone().multiplyScalar(5000).add(this.camera.position).project(this.camera);
    const facing = env.sunDir.dot(this.camera.getWorldDirection(new Vector3()));
    const onScreen = facing > 0 ? 1 - smoothstep(0.75, 1.35, Math.max(Math.abs(p.x), Math.abs(p.y))) : 0;
    const strength = env.godRays;
    if (this.rays) this.rays.blendMode.opacity.value = strength * smoothstep(0.35, 0.8, facing);
    this.exposure.set(
      env.light.exposure * 2 ** (this.photo?.exposure ?? 0),
      this.quality?.flare ? strength * onScreen * (1 - env.mist * 0.8) : 0,
      new Vector2(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5),
      env.sunDisc.material.color,
    );
    const fast = clamp((speed - 12) / 30, 0, 1);
    if (this.blur && this.blurPass) {
      this.blur.amount = fast * 1.6;
      this.blurPass.enabled = fast > 0.01;
    }
    this.lens?.set(new Vector2(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5), this.cockpit ? 0.32 * strength * onScreen * (1 - env.mist * 0.8) : 0);
    this.grade.set(this.photo?.grade ?? env.preset.grade, this.photo?.vignette ?? 0.3 + fast * 0.15);
    this.composer.render(dt);
    env.sun.restore();
  }

  private resize(): void {
    if (!this.quality) return;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.gl.setPixelRatio(this.ratio);
    this.composer?.setSize(w, h);
    const sharp = sharpness(this.ratio, devicePixelRatio || 1);
    if (this.sharpen) this.sharpen.amount = sharp;
    if (this.composer && this.sharpenPass) {
      // 最後一個啟用的步驟才畫到畫面上，停用銳化時要交給前一個
      const { passes } = this.composer;
      const on = (this.sharpenPass.enabled = sharp > 0.02);
      this.sharpenPass.renderToScreen = on;
      passes[passes.length - 2].renderToScreen = !on;
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
