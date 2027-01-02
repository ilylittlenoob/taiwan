import * as THREE from 'three';
import { clamp, damp, lerp, noise2, smoothstep } from '../core/math';
import type { Quality } from '../core/quality';
import { freeMaterial } from '../levels/geometry';
import { ATMO } from './atmosphere';
import { CloudSea } from './CloudSea';
import { lightAt, type LightState } from './lighting';
import { Precipitation } from './Precipitation';
import { snowAt, type EnvironmentPreset } from './presets';
import { makeMoon, makeMountains, makeSky } from './skyDome';
import { lightHour, moonAt, starTime, sunAt, sunTimes } from './solar';
import { makeStars, MIDNIGHT_LST, skyRotation } from './stars';
import { SunShadows } from './SunShadows';

/** 各季節的 [葉色轉黃, 花期] */
const SEASON = { spring: [0, 1], autumn: [0.85, 0], winter: [0.55, 0] } as const;

export interface FrameInfo {
  camera: THREE.PerspectiveCamera;
  velocity: THREE.Vector3;
  /** 車子沿道路的里程與距終點的公尺數 */
  s: number;
  remaining: number;
  /** 埡口的霧 0~1 */
  pass?: number;
  /** 霧林帶的薄霧：晴天也在（0～1） */
  thin?: number;
  /** 在隧道裡 0~1：沒有雨雪 */
  tunnel?: number;
}

/** 天空、太陽、陰影、霧、雲海與降水，全部由 EnvironmentPreset 與時刻決定。 */
export class Environment {
  readonly root = new THREE.Group();
  /** 光柱與鏡頭光暈的光源：放在極遠處的太陽 */
  readonly sunDisc = new THREE.Mesh(
    new THREE.SphereGeometry(75, 16, 12),
    new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, fog: false }),
  );
  readonly sunDir = new THREE.Vector3();
  /** ray-march 雲海的狀態；沒有雲海時為 null */
  sea: { bottom: number; top: number; time: number; haze: number; noise: THREE.Texture } | null = null;
  light: LightState;
  hour: number;
  /** 真實的日期與地點；null 時用關卡固定的太陽軌道 */
  solar: { ms: number; lat: number; lng: number } | null = null;
  /** 關卡自己的光（新竹 2087 的招牌）：每一格的平均亮度，體積霧與雨絲取用 */
  glow: { tex: THREE.Data3DTexture; min: [number, number, number]; size: [number, number, number]; gain: number } | null = null;
  /** 閃電的亮度，自己會衰減 */
  flash = 0;
  /** 目前的天空設定：從 base 開始，由 SkyControl 依天氣調整 */
  readonly preset: EnvironmentPreset;
  /** 空氣中水氣的濃度 0~1，影響車燈光束 */
  mist = 0;

  readonly sun: SunShadows;
  private readonly hemi = new THREE.HemisphereLight();
  private readonly fog = new THREE.FogExp2(0, 0);
  private readonly sky: ReturnType<typeof makeSky>;
  private readonly stars = makeStars();
  private readonly clouds: CloudSea | null;
  private readonly rain: Precipitation;
  private readonly snow: Precipitation;
  private readonly mountains: ReturnType<typeof makeMountains>;
  private readonly pmrem: THREE.PMREMGenerator;
  private envMap: THREE.WebGLRenderTarget | null = null;
  private envHour = -99;
  private envCast = 0;
  private moonlight = 0;
  private readonly moon = makeMoon();
  private times: { day: number; rise: number; set: number } | null = null;
  private readonly tint: [number, number, number];
  private readonly lightDir = new THREE.Vector3();
  private readonly sunColor = new THREE.Color();
  private time = 0;

  get elapsed(): number {
    return this.time;
  }

  private bank = 0;
  private readonly smokeLight = new THREE.Color();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGLRenderer,
    /** 關卡原本的設定 */
    public base: EnvironmentPreset,
    quality: Quality,
  ) {
    const preset = (this.preset = { ...base });
    this.hour = preset.hour;
    this.light = lightAt(this.hour, preset.overcast);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.sun = new SunShadows(quality);
    this.sky = makeSky(preset, !quality.cloudSteps);
    this.rain = new Precipitation(quality.rainDrops, 'rain');
    this.snow = new Precipitation(quality.rainDrops, 'snow');
    this.mountains = preset.silhouettes ? makeMountains() : [];
    this.clouds = preset.cloudSea ? new CloudSea(preset.cloudSea, quality.cloudSeaSteps ? 1 : quality.cloudSeaLayers) : null;
    scene.fog = this.fog;
    this.flat = !quality.cloudSteps;
    this.root.add(this.sun.root, this.hemi, this.sky, this.stars, this.moon, this.rain.mesh, this.snow.mesh, ...this.mountains);
    if (this.clouds) this.root.add(this.clouds.root);
    scene.add(this.root);

    const [yellow, bloom] = SEASON[preset.season];
    this.tint = [yellow, bloom, quality.aerial ? (preset.cloudSea ? 2.4 : 1.6) : 0];
    ATMO[19] = quality.fogWall ? quality.viewDistance : 0;
    this.applyLight();
  }

  /** 雨絲也受關卡的燈光照亮 */
  lightRain(): void {
    if (this.glow) this.rain.light(this.glow);
  }

  /** 開到另一張地圖：天空、太陽、雲繼續，霧與色調由 SkyControl 慢慢變過去 */
  rebase(base: EnvironmentPreset): void {
    this.base = { ...base, hour: this.base.hour, timeScale: this.base.timeScale };
    this.preset.valleyFog = base.valleyFog;
  }

  update(dt: number, f: FrameInfo): void {
    const p = this.preset;
    this.time += dt;
    if (!this.solar) this.hour = (this.hour + (dt * p.timeScale) / 60 + 24) % 24;
    this.flash *= Math.exp(-dt * 5);
    this.applyLight();
    ATMO[3] = this.time;
    ATMO[11] = (1 + 0.35 * Math.sin(this.time * 0.21)) * (p.wind ?? 1);

    let density = p.fogDensity;
    let haze = 0;
    let rise = 0;
    const { y } = f.camera.position;
    const open = 1 - (f.tunnel ?? 0);
    const long = p.descent;
    if (p.cloudSea && this.clouds) {
      let target: number;
      if (p.upslope) {
        // 午後上坡霧：一波一波湧上來，能見度忽高忽低
        const surge = smoothstep(0.32, 0.72, noise2(this.time * 0.035, 3.7) * 0.7 + noise2(this.time * 0.11, 8.1) * 0.3);
        target = lerp(0.03, 1, surge);
        rise = Math.max(0, f.camera.position.y - p.cloudSea.y - p.cloudSea.thickness - lerp(150, 25, surge));
      } else {
        // 晴天的霧帶約每 600 m 一段，隨時間沿路飄移；接近終點時散開，留下展望
        const wave = Math.sin((f.s - 330 + this.time * 2.5) / 95);
        // （沿路的景點也一樣）
        target = smoothstep(0.7, 1, wave) * smoothstep(120, 320, f.remaining) * 0.6;
      }
      // 跨海拔的長路：在雲海上方照舊，穿過雲層時伸手不見五指，到了雲下就散開
      const middle = p.cloudSea.y + p.cloudSea.thickness / 2;
      const under = !!long && y < middle;
      if (long) target = Math.max(under ? 0 : target, 0.8 * (1 - smoothstep(0, 45, Math.abs(y - middle) - p.cloudSea.thickness / 2))) * open;
      this.bank = damp(this.bank, target, 0.8, dt);
      density = lerp(density, p.cloudSea.bankDensity, this.bank ** 1.5);
      haze = this.bank * 0.9;
      this.clouds.update(dt, f.camera.position, haze, rise);
      this.clouds.root.visible = !under;
      this.sea = under ? null : { bottom: p.cloudSea.y + rise, top: p.cloudSea.y + rise + p.cloudSea.thickness * 1.25, time: this.clouds.time, haze, noise: this.clouds.noise };
    }
    if (long) {
      // 平地的水氣比高山重；山頂看下去是霧茫茫的谷地，開下去之後谷地霧就不在了
      const pass = Math.max((f.pass ?? 0) * smoothstep(0.1, 0.4, p.overcast), f.thin ?? 0) * open;
      density = lerp(density, Math.max(density, 0.011), pass) + 0.00014 * (1 - smoothstep(-800, 1200, y));
      density *= lerp(0.3, 1, open);
      haze = Math.max(haze, pass * 0.9);
    }
    density += p.rain * 0.0022;
    this.fog.density = density;
    this.mist = clamp(density * 55 + p.rain * 0.6, 0, 1);
    ATMO[7] = (p.valleyFog?.density ?? 0) * (long ? smoothstep(250, 700, y) * open : 1);
    ATMO[8] = (p.valleyFog?.y ?? 0) + rise;
    ATMO[9] = p.valleyFog?.falloff ?? 0.03;
    ATMO[10] = p.cloudShadow * (1 - this.light.night) * (1 - haze);

    const u = this.sky.material.uniforms;
    u.haze.value = Math.max(haze, p.rain * 0.7, smoothstep(0.002, 0.012, p.fogDensity) * 0.95);
    if (this.flat) u.cloudCoverage.value = lerp(p.cloudCover, 0.85, p.rain);
    u.time.value = this.time * 14;
    const st = this.stars.material.uniforms;
    // 恆星時每小時前進一小時，星空隨時間繞著北極星轉
    skyRotation(this.solar ? starTime(this.solar.ms, this.solar.lng) : MIDNIGHT_LST[p.season] + this.hour, undefined, st.turn.value);
    u.skyTurn.value.copy(st.turn.value);
    // 月光越亮，看得到的星星與銀河越少
    st.night.value = this.light.night * (1 - p.overcast) * (1 - 0.6 * this.moonlight);
    u.moonlit.value = this.moonlight;
    st.haze.value = u.haze.value;
    st.time.value = this.time;
    this.stars.visible = this.light.night > 0.05;
    this.moon.visible = !!this.solar && this.moon.material.uniforms.dir.value.y > -0.02;
    this.moon.material.uniforms.fade.value = (1 - u.haze.value) * (1 - p.overcast) * lerp(0.25, 1, this.light.night);
    this.sky.position.copy(f.camera.position);
    this.sunDisc.position.copy(f.camera.position).addScaledVector(this.sunDir, 5000);
    this.sunDisc.updateMatrixWorld();
    this.rain.wind = p.wind ?? 1;
    this.rain.update(dt, p.rain * open, new THREE.Color(...this.light.horizon).addScalar(0.05), f.velocity);
    this.snow.update(dt, (p.snowfall ?? p.snow * 0.35) * open * snowAt(p, y), new THREE.Color(...this.light.hemiSky).multiplyScalar(1.1), f.velocity);
    this.sun.update(f.camera, this.lightDir, this.time, this.renderer.info.memory.geometries);
  }

  /** 煙霧受到的光（天光加一部分直射光） */
  get ambient(): THREE.Color {
    const { hemiSky, hemi, color, intensity } = this.light;
    return this.smokeLight.setRGB(...([0, 1, 2].map((k) => hemiSky[k] * hemi * 0.24 + color[k] * intensity * 0.12) as [number, number, number]));
  }

  /** 光柱強度：太陽在地平線上且未被厚雲遮住時才有 */
  get godRays(): number {
    const { sunDir, night } = this.light;
    return this.preset.godRays * (1 - night) * smoothstep(-0.04, 0.05, sunDir[1]) * (1 - this.preset.overcast * 0.6);
  }

  dispose(): void {
    this.scene.remove(this.root);
    // 天空、星星、雲海、雨雪
    this.root.traverse((o) => {
      const { geometry, material } = o as THREE.Mesh;
      geometry?.dispose();
      for (const m of [material ?? []].flat()) freeMaterial(m);
    });
    this.scene.environment = null;
    this.envMap?.dispose();
    this.pmrem.dispose();
    this.sun.dispose();
  }

  private applyLight(): void {
    const p = this.preset;
    if (!this.solar) this.moonlight = 0;
    const l = (this.light = this.solar ? this.realLight(this.solar) : lightAt(this.hour, p.overcast));
    // 閃電：整片天空瞬間變亮
    const bolt = this.flash > 0.02 ? this.flash * (0.6 + 0.4 * Math.sin(this.time * 70)) : 0;
    if (p.cityGlow) {
      const k = l.night * (0.55 + 0.45 * p.overcast);
      l.horizon = l.horizon.map((v, i) => v + p.cityGlow![i] * k) as typeof l.horizon;
      l.hemiSky = l.hemiSky.map((v, i) => v * (1 - 0.35 * k) + p.cityGlow![i] * 1.6 * k) as typeof l.hemiSky;
    }
    ATMO.set([Math.max(p.wet, p.rain), p.snow, p.snow, ...this.tint], 12);
    ATMO[20] = p.descent?.low ?? -1e6;
    ATMO[21] = p.descent ? p.descent.high - p.descent.low : 1;
    l.exposure *= 1 - p.snow * snowAt(p, this.sky.position.y) * 0.32; // 雪地反光強，光圈縮小
    this.lightDir.set(...l.dir);
    this.sunDir.set(...l.sunDir);
    this.sunColor.setRGB(...l.color);
    this.sun.setLight(this.sunColor, l.intensity);
    this.hemi.color.setRGB(...l.hemiSky);
    this.hemi.groundColor.setRGB(...l.hemiGround);
    this.hemi.intensity = l.hemi * 0.9 + bolt * 2.2;
    this.fog.color.setRGB(...l.horizon);
    this.sunDisc.material.color.copy(this.sunColor).multiplyScalar(2);
    ATMO.set(l.dir, 0);
    ATMO[18] = l.night;
    const glow = l.intensity * 0.055;
    ATMO.set([l.color[0] * glow, l.color[1] * glow * 0.8, l.color[2] * glow * 0.6], 4);
    this.clouds?.setLight(l);
    for (const m of this.mountains) m.material.color.setRGB(...l.horizon).multiplyScalar(m.userData.shade as number);

    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(this.sunDir);
    u.horizon.value.setRGB(...l.horizon);
    u.night.value = l.night;
    u.overcast.value = this.preset.overcast;
    if (Math.abs(this.hour - this.envHour) > 0.12 || Math.abs(p.overcast - this.envCast) > 0.12) this.bakeReflections();
  }

  /** 依日期與地點算出的太陽、月亮 */
  private realLight({ ms, lat, lng }: { ms: number; lat: number; lng: number }): LightState {
    const day = Math.floor((ms + 8 * 3600000) / 86400000);
    if (this.times?.day !== day) this.times = { day, ...sunTimes(ms, lat, lng) };
    const moon = moonAt(ms, lat, lng);
    const sun = sunAt(ms, lat, lng);
    this.moonlight = moon.lit ** 2 * smoothstep(-0.05, 0.3, moon.dir[1]);
    this.moon.material.uniforms.dir.value.set(...moon.dir);
    this.moon.material.uniforms.sun.value.set(...sun);
    return lightAt(lightHour(this.hour, this.times), this.preset.overcast, { sun, moon: moon.dir, lit: moon.lit });
  }

  /** 這一天的日出、日落；固定軌道時為 null */
  get sunHours(): { rise: number; set: number } | null {
    return this.solar ? this.times : null;
  }

  private readonly flat: boolean;

  /** 由目前的天空產生環境反射貼圖。太陽移動約 2 度才重做一次。 */
  private bakeReflections(): void {
    this.envHour = this.hour;
    this.envCast = this.preset.overcast;
    const u = this.sky.material.uniforms;
    const at = this.sky.position.clone();
    const scene = new THREE.Scene();
    this.sky.position.set(0, 0, 0);
    u.showSunDisc.value = 0; // 太陽本身由平行光負責，放進來會產生亮斑
    scene.add(this.sky); // 會自動從 root 移出
    const next = this.pmrem.fromScene(scene, 0, 0.1, 20000);
    this.root.add(this.sky);
    this.sky.position.copy(at);
    u.showSunDisc.value = 1;
    this.scene.environment = next.texture;
    this.scene.environmentIntensity = 0.45;
    this.envMap?.dispose();
    this.envMap = next;
  }
}
