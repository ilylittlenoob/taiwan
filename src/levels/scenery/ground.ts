import * as THREE from 'three';
import { patch, type Patch } from '../../city/kit';
import { riceSeason, type LandGrid, type Scenery } from './data';

/** 國道兩旁的地面：依土地使用貼圖，在 shader 裡畫出水田、魚塭、果園、街廓。田的大小與方向以公尺計算，遠近都清楚。 */
const COVER: Omit<Patch, 'uniforms'> = {
  key: 'cover',
  fragment: /* glsl */ `
uniform highp sampler2D uLand, uLandFar;
uniform vec4 uLandBox, uLandFarBox;
uniform vec3 uRice;
float landWet = 0.0, landKeep = 0.0, landGlow = 0.0;
vec3 landMade = vec3(0.0);
vec4 landEdge(vec2 q, vec2 size) { // 格子編號、離邊的距離
  vec2 c = floor(q / size), f = fract(q / size);
  return vec4(c, min(f, 1.0 - f) * size);
}`,
  color: /* glsl */ `
  {
    vec2 p = vWPos.xz;
    float dist = length(vViewPosition);
    // 10 m 的格子邊界用雜訊錯開，才不會一階一階
    vec2 s = p + (vec2(atmoNoise(p * 0.11), atmoNoise(p * 0.11 + 40.0)) - 0.5) * 7.0;
    vec2 uv = (s - uLandBox.xy) * uLandBox.zw;
    vec4 t = vec4(1.0);
    if (min(uv.x, uv.y) > 0.0 && max(uv.x, uv.y) < 1.0) t = textureLod(uLand, uv, 0.0);
    int kind = int(t.r * 255.0 + 0.5);
    float turn = t.g * 1.5707;
    if (kind == 255) { t = textureLod(uLandFar, clamp((s - uLandFarBox.xy) * uLandFarBox.zw, 0.0, 1.0), 0.0); kind = int(t.r * 255.0 + 0.5); turn = 0.3; }
    vec2 q = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * p;
    float fw = max(fwidth(q.x) + fwidth(q.y), 0.02);
    float close = 1.0 - smoothstep(30.0, 110.0, dist);
    float n = mix(0.5, atmoNoise(p * 0.9) * 0.5 + atmoNoise(p * 4.3) * 0.5, close);
    float broad = atmoNoise(p * 0.035);
    vec3 c = diffuseColor.rgb;
    float made = 1.0;       // 人工整平的地面，蓋掉原本依坡度的顏色
    #define LINE(e, w) ((1.0 - smoothstep(w, w + fw, e)) * min(1.0, (w * 1.6) / fw))
    if (kind == 3) {
      // 水田：一塊約 25×90 m，田埂、灌溉溝
      q.y += atmoHash(vec2(floor(q.x / 25.0), 3.0)) * 60.0;
      vec4 e = landEdge(q, vec2(25.0, 90.0));
      float k = atmoHash(e.xy + 1.3), k2 = atmoHash(e.xy * 1.7 + 9.0);
      float ridge = LINE(min(e.z, e.w), 0.4);
      float canal = step(0.8, atmoHash(vec2(e.x, 9.0))) * LINE(abs(e.z - 1.3), 0.45);
      vec3 low = mix(vec3(0.17, 0.135, 0.075), vec3(0.2, 0.17, 0.1), k2);        // 稻稈
      if (k2 > 0.55) low = mix(vec3(0.1, 0.17, 0.04), vec3(0.13, 0.2, 0.05), n);  // 綠肥
      if (k2 > 0.86) low = vec3(0.42, 0.36, 0.03);                               // 油菜花
      if (k2 > 0.95) low = vec3(0.4, 0.16, 0.2);                                 // 波斯菊
      vec3 crop = low;
      float flooded = step(k, uRice.x);
      if (k < uRice.x) crop = mix(vec3(0.05, 0.06, 0.05), vec3(0.09, 0.12, 0.05), 0.35 + 0.3 * n);
      else if (k < uRice.x + uRice.y) crop = mix(vec3(0.075, 0.17, 0.025), vec3(0.13, 0.22, 0.035), k2);
      else if (k < uRice.x + uRice.y + uRice.z) crop = mix(vec3(0.36, 0.25, 0.05), vec3(0.24, 0.23, 0.05), k2);
      crop *= mix(1.0, 0.75 + 0.5 * (0.5 + 0.5 * sin(q.x * 25.1)), close * (1.0 - flooded) * (1.0 - smoothstep(0.06, 0.16, fw)));
      crop *= 0.86 + 0.28 * n;
      landWet = flooded * (1.0 - ridge);
      c = mix(mix(crop, vec3(0.1, 0.12, 0.04), ridge), vec3(0.035, 0.045, 0.04), canal * (1.0 - ridge));
    } else if (kind == 4) {
      // 魚塭：約 55×110 m，土堤上有雜草，水色深淺不一
      vec4 e = landEdge(q, vec2(55.0, 110.0));
      float edge = min(e.z, e.w), k = atmoHash(e.xy + 2.0);
      float bank = 1.0 - smoothstep(2.2, 2.2 + fw, edge);
      vec3 pool = mix(vec3(0.035, 0.06, 0.05), vec3(0.08, 0.085, 0.05), k);
      if (k > 0.9) pool = vec3(0.16, 0.14, 0.11); // 曬池
      landWet = (1.0 - bank) * step(k, 0.9);
      c = mix(pool, mix(vec3(0.12, 0.13, 0.05), vec3(0.22, 0.2, 0.16), smoothstep(1.4, 0.4, edge)), bank);
    } else if (kind == 5 || kind == 6 || kind == 7 || kind == 14) {
      // 甘蔗、香蕉、果園、菜園與旱田：一塊一塊，行距依作物
      vec2 size = kind == 14 ? vec2(18.0, 70.0) : kind == 5 ? vec2(60.0, 140.0) : vec2(40.0, 90.0);
      vec4 e = landEdge(q, size);
      float k = atmoHash(e.xy + 6.0), k2 = atmoHash(e.xy * 2.1 + 3.0);
      float path = LINE(min(e.z, e.w), kind == 14 ? 0.5 : 1.2);
      float gap = kind == 5 ? 1.3 : kind == 14 ? 1.1 : 3.2;
      float row = 0.5 + 0.5 * sin(q.x * 6.2832 / gap);
      float fine = 1.0 - smoothstep(0.12 * gap, 0.4 * gap, fw);
      vec3 soil = vec3(0.17, 0.12, 0.075);
      if (kind == 5) c = mix(vec3(0.1, 0.14, 0.03), mix(vec3(0.13, 0.21, 0.045), vec3(0.2, 0.23, 0.08), k), mix(0.7, row, fine * 0.7));
      else if (kind == 6) c = mix(vec3(0.1, 0.1, 0.045), vec3(0.07, 0.17, 0.025), mix(0.65, row * (0.5 + 0.5 * sin(q.y * 2.1)), fine * 0.6));
      else if (kind == 7) c = mix(vec3(0.11, 0.12, 0.045), vec3(0.04, 0.1, 0.022), mix(0.6, row * (0.5 + 0.5 * sin(q.y * 1.96)), fine * 0.7));
      else {
        vec3 leaf = k < 0.25 ? vec3(0.09, 0.18, 0.04) : k < 0.45 ? vec3(0.16, 0.24, 0.07) : k < 0.6 ? vec3(0.13, 0.15, 0.09) : k < 0.85 ? soil : vec3(0.3, 0.31, 0.31);
        c = mix(k > 0.85 ? leaf : soil, leaf, mix(0.62, row, fine * 0.8));
      }
      c *= 0.86 + 0.28 * n;
      c = mix(c, vec3(0.15, 0.13, 0.08), path);
    } else if (kind == 1 || kind == 2) {
      // 街區：柏油巷道圍成的街廓，院子、空地與水泥地
      vec2 size = kind == 1 ? vec2(46.0, 92.0) : vec2(130.0, 170.0);
      q.y += atmoHash(vec2(floor(q.x / size.x), 5.0)) * 40.0;
      vec4 e = landEdge(q, size);
      float lane = LINE(min(e.z, e.w), kind == 1 ? 3.0 : 5.5);
      vec4 lot = landEdge(q, vec2(9.0, 13.0));
      float k = atmoHash(lot.xy + 4.0);
      vec3 yard = mix(vec3(0.2, 0.195, 0.18), vec3(0.13, 0.13, 0.13), smoothstep(0.2, 0.9, k));
      if (k > (kind == 1 ? 0.8 : 0.88)) yard = vec3(0.09, 0.13, 0.04);
      yard = mix(yard, vec3(0.165, 0.165, 0.145), smoothstep(3.0, 9.0, fw));
      c = mix(yard * (0.82 + 0.36 * n), vec3(0.075, 0.075, 0.078) * (0.85 + 0.3 * n), lane);
      c = mix(c, vec3(0.5), LINE(abs(min(e.z, e.w)), 0.07) * 0.5 * step(0.4, atmoHash(e.xy)) * close);
      landGlow = lane;
    } else if (kind == 8) {
      // 丘陵次生林：樹冠深淺交錯
      float crown = atmoNoise(p * 0.16) * 0.6 + atmoNoise(p * 0.42) * 0.4;
      c = mix(vec3(0.02, 0.045, 0.014), vec3(0.055, 0.105, 0.026), smoothstep(0.25, 0.75, mix(0.5, crown, 1.0 - smoothstep(2.0, 12.0, fw)))) * (0.8 + 0.4 * broad);
    } else if (kind == 9) {
      c = mix(vec3(0.04, 0.06, 0.055), vec3(0.075, 0.085, 0.065), broad);
      landWet = 1.0;
    } else if (kind == 10) c = mix(vec3(0.2, 0.19, 0.165), vec3(0.29, 0.275, 0.245), n * 0.6 + broad * 0.4);
    else if (kind == 11) c = mix(vec3(0.065, 0.135, 0.028), vec3(0.11, 0.175, 0.04), broad * 0.6 + n * 0.4);
    else if (kind == 13) {
      vec4 e = landEdge(q, vec2(4.5, 5.5));
      float slab = step(0.9, e.z) * step(1.2, e.w) * step(0.3, atmoHash(e.xy));
      c = mix(vec3(0.1, 0.13, 0.045), vec3(0.27, 0.25, 0.22), mix(slab, 0.35, smoothstep(1.5, 5.0, fw)));
    } else if (kind == 12) { c = mix(vec3(0.085, 0.115, 0.032), vec3(0.17, 0.165, 0.07), broad * 0.7 + n * 0.3); made = 0.8; }
    else { c = mix(vec3(0.075, 0.13, 0.03), vec3(0.15, 0.165, 0.055), broad * 0.5 + n * 0.5); made = 0.75; }
    // 陡坡不會是田或街區
    made *= smoothstep(0.62, 0.8, vUp);
    if (kind == 8) made = 0.85;
    landWet *= made;
    landKeep = made;
    diffuseColor.rgb = landMade = mix(diffuseColor.rgb, c, made);
  }`,
  rough: 'roughnessFactor = mix(roughnessFactor, 0.07, landWet);',
  // 夜裡街道上的路燈：遠看是一串橘光
  emissive: /* glsl */ `
  if (landGlow > 0.0) totalEmissiveRadiance += vec3(1.0, 0.62, 0.28) * landGlow * 0.022 * smoothstep(0.15, 0.9, uAtmo[4].z) * landKeep;`,
};

function texture(g: LandGrid): THREE.DataTexture {
  const t = new THREE.DataTexture(g.data, g.nx, g.nz, THREE.RGFormat);
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
const box = (g: LandGrid) => new THREE.Vector4(g.x, g.z, 1 / (g.nx * g.cell), 1 / (g.nz * g.cell));

/** 讓地形材質畫出土地使用；換成低畫質材質（cheapen）時也會套用 */
export function landCover(scenery: Scenery, date = new Date()): { apply(m: THREE.Material): void; dispose(): void } {
  const [near, far] = [texture(scenery.land), texture(scenery.far)];
  const uniforms = {
    uLand: { value: near }, uLandBox: { value: box(scenery.land) },
    uLandFar: { value: far }, uLandFarBox: { value: box(scenery.far) },
    uRice: { value: new THREE.Vector3(...riceSeason(date)) },
  };
  const apply = (m: THREE.Material): void => {
    patch(m, { ...COVER, uniforms });
    const compile = m.onBeforeCompile;
    m.onBeforeCompile = (s, gl) => {
      compile.call(m, s, gl);
      // 高畫質的地表細節會混進泥土與碎石，人工的地面只留明暗
      s.fragmentShader = s.fragmentShader.replace('diffuseColor.rgb = land;', 'diffuseColor.rgb = mix(land, landMade * (0.72 + 0.56 * soil.r), landKeep);');
    };
    m.userData.patch = apply;
  };
  return {
    apply,
    dispose: () => {
      near.dispose();
      far.dispose();
    },
  };
}
