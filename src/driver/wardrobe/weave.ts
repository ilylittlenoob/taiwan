/** 布料的花樣：全部在 shader 裡以公尺計算，不用貼圖。編號在 sheet.ts 的 PATTERN */

export const WEAVE_VERTEX = {
  head: 'attribute vec4 cloth;\nattribute vec3 tintA;\nattribute vec3 tintB;\nvarying vec4 vCloth;\nvarying vec3 vTintA;\nvarying vec3 vTintB;\nvec3 tintOf(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }',
  body: 'vCloth = cloth; vTintA = tintOf(tintA); vTintB = tintOf(tintB);',
};

export const WEAVE_HEAD = `varying vec4 vCloth;
varying vec3 vTintA;
varying vec3 vTintB;
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float soft(float d, float w) { return 1.0 - smoothstep(-w, w, d); }
float noise2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y); }
/** 條紋：寬 w、間隔 p，距離遠時變成平均的顏色 */
float band(float x, float p, float w, float aa) { float d = abs(fract(x / p + 0.5) - 0.5) * p; return mix(soft(d - w * 0.5, max(aa, 1e-5)), w / p, clamp(aa / p * 2.0 - 0.2, 0.0, 1.0)); }`;

/** 用到 normal 與視線的花樣（皮革、緞面、金屬）在同一段裡算，所以放在 map 之後就好 */
export const WEAVE = `
  vec2 p = vCloth.xy;
  int kind = int(vCloth.w + 0.5);
  vec2 fw = fwidth(p);
  float aa = max(max(fw.x, fw.y), 1e-5);
  float far = clamp(aa / 0.004, 0.0, 1.0);
  vec3 A = vTintA;
  vec3 B = vTintB;
  vec3 c = A;
  vec3 glow = vec3(0.0);
  float facing = abs(dot(normalize(vNormal), normalize(vViewPosition)));
  if (kind == 1) c = mix(A, B, band(p.y, 0.034, 0.015, aa));
  else if (kind == 2) c = mix(A, B, 0.8 * band(p.x, 0.02, 0.0022, aa));
  else if (kind == 3) { float u = band(p.x, 0.06, 0.024, aa), v = band(p.y, 0.06, 0.024, aa); c = mix(A, B, 0.42 * (u + v)); c = mix(c, mix(B, vec3(1.0), 0.45), 0.6 * max(band(p.x + 0.03, 0.06, 0.0022, aa), band(p.y + 0.03, 0.06, 0.0022, aa))); }
  else if (kind == 4) c = mix(A, B, 0.5 * (band(p.x, 0.018, 0.009, aa) + band(p.y, 0.018, 0.009, aa)));
  else if (kind == 5) { vec2 q = p / 0.026; q.x += 0.5 * mod(floor(q.y), 2.0); vec2 f = (fract(q) - 0.5) * 0.026; c = mix(A, B, mix(soft(length(f) - 0.0055, aa), 0.14, far)); }
  else if (kind == 6 || kind == 20) {
    vec2 q = p / 0.034; q.x += 0.5 * mod(floor(q.y), 2.0);
    vec2 id = floor(q), f = (fract(q) - 0.5) * 0.034;
    f += (vec2(hash21(id), hash21(id + 7.0)) - 0.5) * 0.011;
    float t = hash21(id + 3.0) * 6.28, r = length(f);
    if (kind == 6) {
      float a = atan(f.y, f.x) + t;
      float d = r - 0.0075 * (0.68 + 0.32 * abs(cos(a * 2.5)));
      c = mix(A, mix(B, vec3(1.0), 0.35 * hash21(id + 11.0)), soft(d, aa));
      c = mix(c, vec3(0.83, 0.56, 0.12), soft(r - 0.0019, aa));
      vec2 g = f - 0.0115 * vec2(cos(t), sin(t));
      c = mix(c, mix(A, vec3(0.16, 0.34, 0.14), 0.75), soft(length(g * vec2(1.0, 1.7)) - 0.0026, aa));
    } else {
      vec2 h = f / 0.008; h.y = h.y * 1.1 + 0.25 - 0.75 * sqrt(abs(h.x) + 0.02);
      c = mix(A, B, soft((length(h) - 0.72) * 0.008, aa));
    }
  }
  else if (kind == 7) { float u = p.x / 0.0062; float v = p.y / 0.0052 + abs(fract(u) - 0.5) * 1.1; c *= mix(0.8 + 0.28 * smoothstep(0.0, 0.5, abs(fract(v) - 0.5)) + 0.08 * abs(fract(u) - 0.5), 0.95, far); if (distance(A, B) > 0.02) c = mix(c, B, 0.85 * band(p.y, 0.09, 0.02, aa)); }
  else if (kind == 8) { float t = fract((p.x + p.y) / 0.0024); c *= mix(0.84 + 0.3 * step(0.5, t), 1.0, far) * (0.9 + 0.2 * noise2(p * vec2(60.0, 14.0))); }
  else if (kind == 9) { c *= 0.9 + 0.14 * noise2(p * 190.0) * (1.0 - far); c += 0.16 * smoothstep(0.55, 0.95, facing) * (0.35 + c); c *= mix(0.78, 1.0, smoothstep(0.1, 0.5, facing)); }
  else if (kind == 10) {
    vec2 q = p / 0.052; q.x += 0.5 * mod(floor(q.y), 2.0);
    vec2 f = (fract(q) - 0.5) * 0.052; float r = length(f), a = atan(f.y, f.x);
    float flower = soft(abs(r - 0.0125 * (0.72 + 0.28 * abs(cos(a * 3.0)))) - 0.0011, aa) + soft(r - 0.0038, aa) + soft(abs(r - 0.0205) - 0.0008, aa);
    float cloud = soft(abs(noise2(p * 85.0) - 0.5) * 0.02 - 0.0009, aa) * step(0.0225, r);
    c = mix(A, B, 0.75 * clamp(mix(flower + 0.55 * cloud, 0.16, far), 0.0, 1.0));
  }
  else if (kind == 11) { vec2 q = p / 0.011; vec2 f = fract(q) - 0.5; float d = abs(length(f) - 0.33) - 0.07; float e = length(abs(f) - 0.5) - 0.13; c = mix(mix(A, B, 0.28) * 0.84, A, mix(soft(min(d, e), aa / 0.011), 0.6, far)); }
  else if (kind == 12) { float n = noise2(p * 24.0) + 0.5 * noise2(p * 55.0); c = n < 0.52 ? A * 0.5 : n < 0.75 ? A : n < 0.96 ? mix(A, B, 0.75) : B; }
  else if (kind == 13) { vec2 q = p / 0.021; vec2 id = floor(q), f = fract(q) - 0.5; f += (vec2(hash21(id), hash21(id + 5.0)) - 0.5) * 0.4; float a = atan(f.y, f.x), r = length(f * vec2(1.0, 1.25)); float ring = soft(abs(r - 0.27) - 0.085 * (0.55 + 0.45 * sin(a * 3.0 + hash21(id) * 6.0)), aa / 0.021); c = mix(mix(A, B, 0.35 * soft(r - 0.22, 0.05)), B * 0.3, ring); }
  else if (kind == 14) { vec2 q = vec2(p.x + p.y, p.x - p.y) / 0.046; vec2 f = abs(fract(q) - 0.5); float d = 0.5 - max(f.x, f.y); c *= mix(0.62, 1.06, smoothstep(0.0, 0.16, d)); if (distance(A, B) > 0.02) c = mix(c, B, soft(d * 0.046 - 0.0008, aa)); }
  else if (kind == 15) { float n = noise2(p * vec2(420.0, 190.0)) * 0.6 + noise2(p * 120.0) * 0.4; c *= mix(0.8 + 0.32 * n, 0.96, far); c = mix(c, vec3(1.0), 0.16 * pow(1.0 - facing, 1.5)); }
  else if (kind == 16) { vec2 q = p / 0.03; vec2 a1 = vec2(fract(q.x) - 0.5, fract(q.y * 2.0)); float row = mod(floor(q.y * 2.0), 2.0); a1.x = fract(q.x + 0.5 * row) - 0.5; float r = length(vec2(a1.x, a1.y * 0.5)); float w = soft(abs(fract(r * 6.0) - 0.5) / 6.0 * 0.03 - 0.0011, aa) * step(r, 0.5); c = mix(A, B, 0.8 * mix(w, 0.35, far)); }
  else if (kind == 17) { vec2 q = p / 0.0062; q.x += 0.5 * mod(floor(q.y), 2.0); vec2 id = floor(q); float s = hash21(id + floor(facing * 9.0)); float d = length(fract(q) - 0.5); c = mix(A * 0.72, mix(A, B, 0.3), soft(d - 0.42, aa / 0.0062)) + step(0.9, s) * 0.55 * (1.0 - far); c += 0.08 * far; }
  else if (kind == 18) { c = A * 0.9; float l = max(band(p.x, 0.075, 0.003, aa), band(p.y + 0.3 * abs(p.x), 0.13, 0.003, aa)); if (distance(A, B) < 0.35) l = 1.0; c = mix(c, B, l); glow = B * l * 0.9; }
  else if (kind == 19) c = mix(B, A, smoothstep(0.55, 1.2, p.y));
  else if (kind == 21) { float n = hash21(floor(p / 0.0022)); c = mix(A, B, 0.4 * step(0.62, n) * (1.0 - far) + 0.14 * far); c *= 0.94 + 0.1 * step(0.5, fract((p.x + p.y) / 0.0085)); }
  else if (kind == 22) { c = mix(c * 0.84, c, smoothstep(0.15, 0.7, facing)); c += 0.2 * pow(facing, 7.0) * (0.3 + c); }
  else if (kind == 23) { float s = smoothstep(0.35, 0.48, facing) - 0.55 * smoothstep(0.62, 0.72, facing) + 0.9 * smoothstep(0.93, 0.97, facing); c = c * (0.55 + 0.5 * s) + 0.14 * s; }
  else if (kind == 24) { vec2 f = fract(p / 0.0045) - 0.5; if (mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) < 1.0) discard; }
  c *= vCloth.z;
  // 織紋：近看才有的一點點顆粒
  c *= 1.0 + (1.0 - far) * 0.05 * (hash21(floor(p / 0.0013)) - 0.5);
  diffuseColor.rgb *= min(c, vec3(0.95));`;
export const WEAVE_GLOW = '\n  totalEmissiveRadiance += glow;';
