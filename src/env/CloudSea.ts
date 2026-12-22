import * as THREE from 'three';
import { fbm } from '../core/math';
import type { LightState } from './lighting';
import type { EnvironmentPreset } from './presets';

/**
 * 雲海：同一片雲的多個水平切片疊起來，越高的切片只留下越濃的部分，
 * 邊緣因此是柔的，碰到山坡也不會出現硬邊。
 */
export class CloudSea {
  readonly root = new THREE.Group();
  private readonly uniforms;

  constructor(cfg: NonNullable<EnvironmentPreset['cloudSea']>, layers: number) {
    this.uniforms = {
      noiseMap: { value: noiseTexture() },
      time: { value: 0 },
      haze: { value: 0 },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      sunColor: { value: new THREE.Color() },
      ambient: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() },
    };
    const geo = new THREE.CircleGeometry(5600, 48).rotateX(-Math.PI / 2);
    for (let i = 0; i < layers; i++) {
      const level = i / Math.max(1, layers - 1);
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: { ...this.uniforms, level: { value: level } },
        vertexShader: /* glsl */ `
          varying vec3 vWorld;
          void main() {
            vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
            gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vWorld;
          uniform sampler2D noiseMap;
          uniform float time, haze, level;
          uniform vec3 sunDir, sunColor, ambient, horizon;
          float density(vec2 p) {
            vec2 drift = vec2(time * 0.9, time * 0.35);
            return texture2D(noiseMap, (p + drift) * 0.00042).r * 0.62
                 + texture2D(noiseMap, (p + drift * 1.8) * 0.0019).r * 0.27
                 + texture2D(noiseMap, (p + drift * 3.0) * 0.0083).r * 0.11;
          }
          void main() {
            float d = density(vWorld.xz);
            // 每個像素錯開不到一層的高度，打散切片之間的層紋
            float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
            float cut = 0.21 + (level + jitter * 0.09) * 0.42;
            float alpha = level == 0.0 ? 1.0 : smoothstep(cut, cut + 0.2, d);
            if (alpha < 0.01) discard;
            // 朝太陽方向的濃度差當作受光面
            float lit = clamp((d - density(vWorld.xz + sunDir.xz * 45.0)) * 5.0 + 0.5, 0.0, 1.0);
            vec3 shadow = ambient;
            vec3 bright = ambient * 0.9 + sunColor * 0.2;
            vec3 col = mix(shadow, bright, clamp(0.15 + level * 0.5 + (lit - 0.5) * 0.9, 0.0, 1.0));
            vec3 ray = vWorld - cameraPosition;
            float dist = length(ray);
            // 逆光時雲緣透光
            col += sunColor * 0.09 * pow(max(dot(ray / dist, sunDir), 0.0), 5.0) * level;
            col = mix(col, horizon, 1.0 - exp(-dist * 0.00038));
            col = mix(col, horizon, haze);
            gl_FragColor = vec4(col, alpha);
          }`,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = cfg.y + level * cfg.thickness;
      mesh.renderOrder = 1 + i; // 由下往上畫
      mesh.frustumCulled = false;
      this.root.add(mesh);
    }
  }

  get time(): number {
    return this.uniforms.time.value;
  }

  get noise(): THREE.Texture {
    return this.uniforms.noiseMap.value;
  }

  setLight(l: LightState): void {
    const u = this.uniforms;
    u.sunDir.value.set(...l.dir);
    u.sunColor.value.setRGB(...l.color).multiplyScalar(l.intensity);
    u.ambient.value.setRGB(...l.hemiSky).multiplyScalar(l.hemi * 1.05);
    u.horizon.value.setRGB(...l.horizon);
  }

  /** rise：雲海整體抬升的公尺數 */
  update(dt: number, camera: THREE.Vector3, haze: number, rise: number): void {
    this.uniforms.time.value += dt * 6;
    this.uniforms.haze.value = haze;
    this.root.position.set(camera.x, rise, camera.z); // 圖案用世界座標取樣，平移不會露餡
  }
}

/** 可重複的雲朵雜訊，拉開對比後約佔滿 0~1 */
function noiseTexture(): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const v = fbm((x / size) * 6, (y / size) * 6, 5, 6);
      const i = (y * size + x) * 4;
      data.fill(Math.max(0, Math.min(255, ((v - 0.5) * 1.7 + 0.5) * 255)), i, i + 3);
      data[i + 3] = 255;
    }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
