import * as THREE from 'three';
import { CityKit, patch, PAVING, type Patch } from '../../city/kit';
import type { Quality } from '../../core/quality';
import type { NeonMaterials } from '../materials';

/** 街區外殼的外牆：vFacade 是沿牆的公尺數、離地板的公尺數、種類（見 future.ts）、亂數。窗戶、店面、燈條都在這裡畫 */
const WALL: Patch = {
  key: 'facade-2087',
  vertex: 'attribute vec4 facade;\nvarying vec4 vFacade;',
  vertexMain: 'vFacade = facade;',
  fragment: /* glsl */ `varying vec4 vFacade;
float facGlass = 0.0;
vec3 facGlow = vec3(0.0);
float facBox(vec2 p, vec2 a, vec2 b, vec2 w) { vec2 q = smoothstep(a - w, a + w, p) * (1.0 - smoothstep(b - w, b + w, p)); return q.x * q.y; }
vec3 facHue(float h) { return h < 0.36 ? vec3(0.06, 0.75, 1.0) : h < 0.66 ? vec3(1.0, 0.08, 0.42) : h < 0.88 ? vec3(1.0, 0.42, 0.08) : vec3(0.3, 0.12, 1.0); }`,
  color: /* glsl */ `
  {
    float code = floor(vFacade.z + 0.5);
    vec2 uv = vFacade.xy;
    float seed = vFacade.w;
    if (code > 19.5) {
      facGlow = diffuseColor.rgb * 2.4;
      diffuseColor.rgb = vec3(0.02);
    } else if (code > -0.5) {
      bool street = code > 7.5;
      int kind = int(street ? code - 8.0 : code);
      vec2 fw = max(fwidth(uv), vec2(0.0005));
      float grime = 0.72 + 0.4 * atmoNoise(vec2(uv.x * 1.3 + seed * 9.0, uv.y * 0.18)) - 0.14 * atmoNoise(uv * 0.9);
      diffuseColor.rgb *= grime;
      float y = street ? uv.y - 4.3 : uv.y;
      if (y >= 0.0) {
        vec2 cell = kind == 1 ? vec2(1.6, 3.35) : kind == 2 ? vec2(3.1, 3.35) : kind == 3 ? vec2(5.2, 3.35) : vec2(2.7, 3.35);
        vec2 c = vec2(uv.x, y) / cell, id = floor(c), f = fract(c);
        vec2 w = min(fw / cell * 0.8 + 0.008, vec2(0.3));
        float far = smoothstep(0.35, 1.0, max(fw.x / cell.x, fw.y / cell.y));
        float h = atmoHash(id * vec2(1.7, 2.3) + seed * 1.31), h2 = atmoHash(id * vec2(3.1, 1.3) + seed * 2.77 + 5.0);
        float busy = atmoHash(vec2(id.y, seed));
        float g;
        if (kind == 1) g = facBox(f, vec2(0.05, 0.16), vec2(0.95, 0.94), w);
        else if (kind == 2) { vec2 p = (f - vec2(0.5, 0.52)) * cell; float d = length(max(abs(p) - vec2(0.62, 0.42), 0.0)) - 0.45; g = 1.0 - smoothstep(-0.03, 0.03 + max(fw.x, fw.y), d); }
        else if (kind == 3) g = facBox(f, vec2(0.12, 0.45), vec2(0.88, 0.8), w) * step(0.45, h2);
        else g = facBox(f, vec2(0.16, 0.24), vec2(0.84, 0.82), w);
        // 住宅：窗框中間的直料、窗台與陽台的陰影
        if (kind == 0) { g *= 1.0 - 0.8 * (1.0 - smoothstep(0.02, 0.03 + w.x, abs(f.x - 0.5))) * (1.0 - far); diffuseColor.rgb *= 1.0 - 0.45 * facBox(f, vec2(0.08, 0.1), vec2(0.92, 0.2), w); }
        if (kind == 1) diffuseColor.rgb *= 0.6;
        float on = step(1.0 - (kind == 3 ? 0.14 : 0.2 + 0.38 * busy), h);
        vec3 hue = h2 < 0.5 ? vec3(1.0, 0.62, 0.3) : h2 < 0.86 ? vec3(0.5, 0.8, 1.0) : facHue(fract(h2 * 31.0));
        // 房間裡：天花板亮、下緣暗，偶爾拉著窗簾
        float room = mix(0.35 + 0.65 * f.y, 0.55 + 0.1 * sin(uv.x * 34.0) * (1.0 - far), step(0.7, fract(h * 13.0)));
        vec3 lit = hue * on * g * room * (0.25 + 0.75 * fract(h * 7.0)) * 0.95;
        vec3 mean = mix(vec3(1.0, 0.7, 0.42), vec3(0.55, 0.8, 1.0), 0.35) * (kind == 3 ? 0.012 : 0.05 + 0.08 * busy);
        facGlow = mix(lit, mean, far);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.016, 0.02, 0.026), g * (1.0 - far * 0.5));
        facGlass = g * (1.0 - far);
        // 幾層樓一道橫的光
        float band = step(0.93, atmoHash(vec2(id.y * 1.9, seed + 3.0))) * (1.0 - smoothstep(0.018, 0.03 + w.y, f.y));
        facGlow += facHue(fract(seed * 0.731)) * band * 1.5;
      } else if (!street && y > -4.6) {
        // 不是店面的一樓：壁燈照亮的牆、鐵捲門、發光的海報、沿著牆走的燈管
        float bay = uv.x / 3.3, id = floor(bay), f = fract(bay), far = smoothstep(0.15, 0.6, fw.x);
        float h = atmoHash(vec2(id * 1.9 + 3.0, seed)), h2 = atmoHash(vec2(id * 2.7 + 11.0, seed));
        vec2 p = vec2(f, y), w = vec2(fw.x / 3.3 + 0.004, fw.y + 0.015);
        float lamp = step(0.42, h2);
        vec2 q = vec2((f - 0.5) * 3.3, y + 0.75);
        float pool = lamp * exp(-dot(q, q) * 0.55) * (q.y < 0.12 ? 1.0 : 0.25);
        vec3 tint = h2 < 0.78 ? vec3(1.0, 0.66, 0.36) : facHue(fract(h2 * 19.0));
        float roll = step(h, 0.3) * facBox(p, vec2(0.1, -4.2), vec2(0.9, -1.35), w);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.12, 0.13) * (0.75 + 0.35 * sin(y * 52.0) * (1.0 - smoothstep(0.02, 0.08, fw.y))), roll);
        facGlow = diffuseColor.rgb * tint * pool * 1.5 + tint * lamp * facBox(p, vec2(0.44, -0.78), vec2(0.56, -0.68), w) * 2.2;
        facGlow += tint * roll * facBox(p, vec2(0.1, -4.2), vec2(0.9, -4.08), w) * 0.8 * step(h, 0.16);
        if (h > 0.68) {
          float card = facBox(p, vec2(0.2, -3.25), vec2(0.8, -1.25), w);
          vec2 g = vec2(f * 9.0, y * 5.0);
          float art = 0.25 + 0.75 * step(0.55, atmoHash(floor(g) + h * 40.0)) * step(0.12, fract(g.y));
          float disc = 1.0 - smoothstep(0.42, 0.42 + fw.y + 0.02, length(vec2((f - 0.5) * 3.3, y + 1.95)));
          vec3 ink = mix(facHue(fract(h * 37.0)) * mix(art, 0.45, far) * 0.4, facHue(fract(h * 71.0)) * 0.9, disc);
          facGlow = mix(facGlow, ink, card);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02), card);
          facGlass = card * 0.6;
        }
        if (fract(seed * 0.377) > 0.3) facGlow += facHue(fract(seed * 0.913)) * facBox(vec2(fract(uv.x / 6.6), y), vec2(0.03, -0.3), vec2(0.97, -0.22), w) * 1.5;
      } else if (street && uv.y > -0.4) {
        // 遠看的一樓：一間間店，招牌、門裡的光、鐵捲門
        float bay = uv.x / 6.6, id = floor(bay), f = fract(bay);
        float h = atmoHash(vec2(id * 1.7, seed)), h2 = atmoHash(vec2(id * 3.1 + 7.0, seed));
        vec2 p = vec2(f, uv.y);
        vec2 w = vec2(fw.x / 6.6 + 0.004, fw.y + 0.02);
        float open = step(0.24, h);
        vec3 hue = h2 < 0.45 ? mix(vec3(1.0, 0.7, 0.42), vec3(0.8, 0.92, 1.0), step(0.2, h2)) : facHue(fract(h2 * 17.0));
        float door = facBox(p, vec2(0.09, 0.05), vec2(0.91, 3.15), w);
        float item = 0.55 + 0.45 * atmoHash(floor(vec2(uv.x * 2.6, uv.y * 2.2)) + seed);
        facGlow = hue * door * open * item * (0.35 + 0.4 * uv.y / 3.0) * 0.7;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03) * (1.0 + 0.5 * sin(uv.y * 60.0) * (1.0 - open)), door);
        float board = facBox(p, vec2(0.05, 3.35), vec2(0.95, 4.2), w);
        float word = step(0.42, atmoHash(floor(vec2(uv.x * 3.2, uv.y * 5.0)) + seed * 3.0));
        facGlow += facHue(fract(h * 23.0)) * board * mix(0.75, 0.25 + word, 1.0 - smoothstep(0.15, 0.5, fw.x)) * (0.4 + 0.6 * open);
        facGlass = door * open * 0.7;
      }
    }
  }`,
  rough: 'roughnessFactor = mix(roughnessFactor, 0.12, facGlass);',
  emissive: 'totalEmissiveRadiance += facGlow;',
};
/** 還沒載入的格子裡的高樓：方塊，用同一段外牆 */
const FAR_BOX: Patch = {
  ...WALL,
  key: 'facade-box-2087',
  vertex: 'attribute vec4 aBays;\nattribute vec3 aFloors;\nvarying vec4 vFacade;',
  vertexMain: /* glsl */ `
  {
    float along = abs(normal.x) > 0.5 ? (position.z + 0.5) * aBays.y : (position.x + 0.5) * aBays.x;
    vFacade = normal.y > 0.5 ? vec4(0.0, 0.0, -1.0, aBays.w) : vec4(along * 3.4, mix(aFloors.x, aFloors.y, position.y) * 3.2, aBays.z > 2.5 && aBays.z < 3.5 ? 1.0 : aBays.z > 0.5 && aBays.z < 1.5 ? 0.0 : mod(aBays.w - 0.5, 4.0), aBays.w);
  }`,
  color: `diffuseColor.rgb *= 0.22;\n${WALL.color}`,
};
/** 夜裡的地面：街區是深色鋪面；水田變成一排排發光的植物工廠 */
const LAND: Patch = {
  key: 'land-2087',
  emissive: /* glsl */ `
  {
    diffuseColor.rgb = diffuseColor.rgb * vec3(0.42, 0.46, 0.54);
    float farm = smoothstep(0.45, 0.8, vColor.a);
    if (farm > 0.0) {
      vec2 p = vWPos.xz;
      vec2 zone = floor(p / 420.0);
      float a = 0.62 + (atmoHash(zone) - 0.5) * 0.5;
      vec2 q = mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
      vec2 plot = floor(q / vec2(48.0, 90.0)), e = fract(q / vec2(48.0, 90.0));
      float inside = step(0.05, e.x) * step(e.x, 0.95) * step(0.03, e.y) * step(e.y, 0.97);
      float r = atmoHash(plot + 3.0);
      float fw = fwidth(q.x) / 4.0;
      float row = abs(fract(q.x / 4.0) - 0.5) * 2.0;
      float line = mix(1.0 - smoothstep(0.08, 0.1 + fw * 2.0, row), 0.1, smoothstep(0.25, 0.8, fw));
      vec3 hue = r < 0.55 ? vec3(0.9, 0.1, 0.75) : r < 0.8 ? vec3(0.15, 0.75, 1.0) : vec3(0.35, 1.0, 0.45);
      totalEmissiveRadiance += hue * line * inside * farm * step(0.22, r) * 0.42;
      diffuseColor.rgb *= 1.0 - 0.4 * farm;
    }
  }`,
};

/** 全市版的材質：路面、外牆換成 2087，其他街景小物受霓虹燈照亮 */
export class TownKit extends CityKit {
  constructor(q: Quality, private readonly neon: NeonMaterials) {
    super(q);
    for (const m of [this.road, this.walk, this.marks, this.walls]) m.dispose();
    patch(this.ground, LAND);
    this.road = neon.ground;
    this.walk = patch(neon.street('road'), PAVING);
    this.marks = neon.street('marks');
    this.walls = patch(this.plain(), WALL);
    (this.walls as THREE.MeshStandardMaterial).vertexColors = true;
    for (const m of [this.ground, this.walls, this.detail, this.plants, this.props]) neon.receive(m);
    this.wires.color.set(0x050608);
    // 燈頭：路面的光由光照範圍算，不用貼地的光暈
    this.pool.visible = false;
  }

  override boxes(): THREE.Material {
    return patch(this.plain(), FAR_BOX);
  }

  override setNight(): void {
    this.lampGlow.color.setRGB(3.4, 2.6, 1.7);
  }

  override dispose(): void {
    super.dispose();
    this.neon.dispose();
  }
}
