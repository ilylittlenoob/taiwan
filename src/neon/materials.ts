import * as THREE from 'three';
import type { Quality } from '../core/quality';
import { weathered } from '../env/atmosphere';
import { adAtlas, signAtlas, wordAtlas } from './art';
import { GRID, LAYERS_Y, STREET, TEX, VOLUME, type Area, type LightData } from './lights';
import { LAYER } from './mesh';

/** 陰影燈最多幾盞（quality.neonShadows 不可超過） */
export const MAX_SPOTS = 3;
const f = (n: number) => n.toFixed(4);

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];
/** 在材質原本的 shader 改寫之後再加一段 */
function inject<T extends THREE.Material>(mat: T, key: string, edit: (s: Shader) => void): T {
  const [compile, cache] = [mat.onBeforeCompile, mat.customProgramCacheKey];
  mat.onBeforeCompile = (s, gl) => {
    compile.call(mat, s, gl);
    edit(s);
  };
  mat.customProgramCacheKey = () => `${cache.call(mat)}-${key}`;
  return mat;
}

/** 線段形光源的分區光照。加在 lights_fragment_maps 前面，Standard、Physical、Lambert 都能用 */
const LIGHTS = (clustered: boolean, mirror: boolean, { nx, nz }: Area) => /* glsl */ `
{
  mat3 toWorld = transpose(mat3(viewMatrix));
  vec3 np = cameraPosition - toWorld * vViewPosition;
  vec3 nn = toWorld * geometryNormal;
  #ifdef STANDARD
    vec3 nAlbedo = material.diffuseContribution;
  #else
    vec3 nAlbedo = material.diffuseColor;
  #endif
  // 牆面之間反彈的光：往法線方向外移取樣，背光面才會比較暗
  vec3 bounce = neonVolume(np + nn * 1.8);
  reflectedLight.indirectDiffuse += nAlbedo * RECIPROCAL_PI * bounce * ${clustered ? '0.36' : nx === GRID.nx ? '1.2' : '0.45'};
  ${clustered ? /* glsl */ `
  vec3 nq = neonLocal(np);
  ivec3 nc = ivec3(int(floor(nq.x / ${f(GRID.cell)})), nq.y + nn.y < ${f(LAYERS_Y[0])} ? 0 : nq.y < ${f(LAYERS_Y[1])} ? 1 : 2, int(floor(nq.z / ${f(GRID.cell)})));
  if (nc.x >= 0 && nc.x < ${nx} && nc.z >= 0 && nc.z < ${nz} && nq.y < 30.0) {
    int cellAt = ((nc.y * ${nz} + nc.z) * ${nx} + nc.x) * ${GRID.per / 4};
    #ifdef STANDARD
    vec3 nr = reflect(-toWorld * geometryViewDir, nn);
    float na = max(material.roughness * material.roughness, 0.012);
    #ifdef USE_CLEARCOAT
    vec3 nrc = reflect(-toWorld * geometryViewDir, toWorld * geometryClearcoatNormal);
    #endif
    #endif
    vec3 nDiffuse = vec3(0.0), nSpec = vec3(0.0), nCoat = vec3(0.0);
    for (int q = 0; q < uNeonPer / 4; q++) {
      int texel = cellAt + q;
      vec4 ids = texelFetch(uNeonTex, ivec2(texel % ${TEX.w}, ${TEX.lampRows} + texel / ${TEX.w}), 0);
      if (ids.x < 0.5) break;
      for (int c = 0; c < 4; c++) {
        int id = int(ids[c] + 0.5) - 1;
        if (id < 0) break;
        ivec2 at = ivec2((id * 4) % ${TEX.w}, id * 4 / ${TEX.w});
        vec4 A = texelFetch(uNeonTex, at, 0);
        vec4 B = texelFetch(uNeonTex, at + ivec2(1, 0), 0);
        vec3 seg = B.xyz - A.xyz, toA = A.xyz - np;
        float along = clamp(-dot(toA, seg) / max(dot(seg, seg), 1e-4), 0.0, 1.0);
        vec3 to = toA + seg * along;
        float d2 = dot(to, to);
        float w = max(1.0 - d2 * d2 / (A.w * A.w * A.w * A.w), 0.0);
        if (w <= 0.0) continue; // 照不到這裡的燈，不必再讀其他資料
        vec4 C = texelFetch(uNeonTex, at + ivec2(2, 0), 0);
        vec3 tint = texelFetch(uNeonTex, at + ivec2(3, 0), 0).rgb * neonFlick(B.w);
        // 正由有陰影的聚光燈接手的路燈
        if (C.w > 0.5) for (int k = 0; k < ${MAX_SPOTS}; k++) if (int(uNeonSpot[k].x) == id) tint *= 1.0 - uNeonSpot[k].y;
        vec3 dir = to / sqrt(d2 + 0.01);
        float face = dot(C.xyz, C.xyz) < 0.1 ? 1.0 : clamp(0.25 - dot(dir, C.xyz), 0.0, 1.0);
        vec3 e = tint * (w * w * face);
        nDiffuse += e * max(dot(nn, dir) * 0.85 + 0.15, 0.0) / (d2 + 0.4);
        #if defined( STANDARD ) && ${mirror ? 0 : 1}
        {
          // 代表點：線段上離反射方向最近的地方，燈管在車身上才會拉成一條
          float rs = dot(nr, seg);
          float t2 = clamp((dot(nr, toA) * rs - dot(toA, seg)) / max(dot(seg, seg) - rs * rs, 1e-3), 0.0, 1.0);
          vec3 ts = toA + seg * t2;
          vec3 l = normalize(ts);
          float al = clamp(na + 0.05 / sqrt(dot(ts, ts) + 0.2), 0.0, 1.0);
          float dn = max(dot(nr, l), 0.0);
          // 反射方向上的波瓣（近似 GGX）
          float k2 = 4.0 / (al * al);
          float lobe = exp(-min((1.0 - dn) * k2, 60.0)) * (na / al);
          nSpec += e / (dot(ts, ts) + 0.6) * lobe * min(0.16 * k2, 9.0) * step(0.0, dot(nn, l));
          #ifdef USE_CLEARCOAT
          float dc = max(dot(nrc, l), 0.0);
          nCoat += e / (dot(ts, ts) + 0.6) * exp(-min((1.0 - dc) * 900.0, 60.0)) * 9.0;
          #endif
        }
        #endif
      }
    }
    reflectedLight.directDiffuse += nAlbedo * RECIPROCAL_PI * nDiffuse;
    #ifdef STANDARD
    float nf = pow(1.0 - clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0), 5.0);
    reflectedLight.directSpecular += nSpec * (material.specularColorBlended + (1.0 - material.specularColorBlended) * nf * 0.6);
    #ifdef USE_CLEARCOAT
    clearcoatSpecularDirect += nCoat * (0.04 + 0.96 * nf);
    #endif
    #endif
  }` : ''}
}
`;

const PARS = ({ nx, nz }: Area) => /* glsl */ `
uniform highp sampler2D uNeonTex;
uniform highp sampler3D uNeonVol;
uniform vec4 uNeonSpot[${MAX_SPOTS}];
uniform int uNeonPer;
// 光照範圍的角落與地面坡度
uniform vec3 uNeonO;
uniform vec2 uNeonG;
vec3 neonLocal(vec3 p) {
  p -= uNeonO;
  p.y -= dot(uNeonG, p.xz);
  return p;
}
vec3 neonVolume(vec3 p) {
  vec3 q = (neonLocal(p) - vec3(0.0, ${f(VOLUME.y)}, 0.0)) / vec3(${f(nx * VOLUME.cx)}, ${f(VOLUME.ny * VOLUME.cy)}, ${f(nz * VOLUME.cz)});
  // 範圍外漸漸沒有，不會把邊緣的顏色一直拉出去
  vec2 e = smoothstep(vec2(0.0), vec2(0.06), q.xz) * smoothstep(vec2(1.0), vec2(0.94), q.xz);
  return textureLod(uNeonVol, q, 0.0).rgb * e.x * e.y;
}
// 壞掉的燈管：大多亮著，偶爾連閃幾下
float neonFlick(float phase) {
  if (phase < 0.5) return 1.0;
  float t = uAtmo[0].w + phase * 7.3;
  float burst = step(0.86, atmoHash(vec2(floor(t * 0.7), phase)));
  return 1.0 - burst * step(0.45, atmoHash(vec2(floor(t * 17.0), phase))) * 0.85;
}`;

/** 風吹的擺動：extra.y 是幅度（公尺） */
const SWAY = /* glsl */ `
  if (extra.y > 0.0) {
    float gust = atmoGust(position.xz) * 1.6 + 0.35 * sin(uAtmo[0].w * 2.6 + position.x * 0.9 + position.z * 1.3);
    transformed.xz += vec2(0.85, 0.5) * extra.y * gust * uAtmo[2].w;
    transformed.y -= extra.y * gust * gust * 0.12 * uAtmo[2].w;
  }`;

/** 立體的投影繞著直軸慢慢轉、上下浮動：uv 是離軸的距離 */
const SPIN = /* glsl */ `
  if (extra.z > 11.5 && extra.z < 12.5) {
    float g = uAtmo[0].w * 0.55 + extra.x;
    vec2 cs = vec2(cos(g), sin(g));
    mat2 turn = mat2(cs.x, cs.y, -cs.y, cs.x);
    transformed.xz += turn * uv - uv;
    transformed.y += 0.035 * sin(uAtmo[0].w * 1.3 + extra.x);
    vWN = normalize(vec3(turn * vWN.xz, vWN.y).xzy);
  }`;

/** 外牆：依 extra.x 的材料畫紋路，全部由公式算，近看不糊、遠看不閃 */
const SURFACE = /* glsl */ `
{
  int kind = int(vE.x + 0.5);
  vec2 q = vS;
  vec2 fw = fwidth(q) + 1e-4;
  float px = max(fw.x, fw.y);
  float n1 = atmoNoise(q * 1.7), n2 = atmoNoise(q * 9.0);
  float shade = 0.86 + 0.26 * n1;
  rough = 0.85;
  if (kind == ${LAYER.tile} || kind == ${LAYER.brick}) {
    vec2 size = kind == ${LAYER.tile} ? vec2(0.227, 0.068) : vec2(0.23, 0.075);
    vec2 c = vec2(q.x / size.x + 0.5 * mod(floor(q.y / size.y), 2.0), q.y / size.y);
    vec2 id = floor(c), g = (0.5 - abs(fract(c) - 0.5)) * size;
    float line = 1.0 - smoothstep(0.004, 0.009 + px, min(g.x, g.y));
    float seen = 1.0 - smoothstep(0.02, 0.07, px);
    shade *= mix(1.0, (0.8 + 0.4 * atmoHash(id)) * (1.0 - 0.45 * line), seen);
    rough = kind == ${LAYER.tile} ? 0.38 + 0.4 * line * seen : 0.9;
  } else if (kind == ${LAYER.mosaic}) {
    vec2 c = q / 0.052, g = (0.5 - abs(fract(c) - 0.5)) * 0.052;
    float line = 1.0 - smoothstep(0.002, 0.005 + px, min(g.x, g.y));
    float seen = 1.0 - smoothstep(0.008, 0.03, px);
    shade *= mix(0.95, (0.78 + 0.44 * atmoHash(floor(c))) * (1.0 - 0.4 * line), seen);
    rough = 0.32;
  } else if (kind == ${LAYER.concrete}) {
    vec2 g = (0.5 - abs(fract(q / vec2(1.8, 0.9)) - 0.5)) * vec2(1.8, 0.9);
    float line = 1.0 - smoothstep(0.006, 0.014 + px, min(g.x, g.y));
    vec2 hole = abs(fract(q / vec2(0.9, 0.9)) - 0.5) * 0.9;
    float dot1 = 1.0 - smoothstep(0.018, 0.026 + px, length(hole));
    shade *= (0.75 + 0.35 * n1 + 0.12 * n2) * (1.0 - 0.35 * line) * (1.0 - 0.5 * dot1);
  } else if (kind == ${LAYER.corrugated} || kind == ${LAYER.shutter} || kind == ${LAYER.louvre}) {
    float size = kind == ${LAYER.corrugated} ? 0.09 : kind == ${LAYER.shutter} ? 0.08 : 0.11;
    float along = kind == ${LAYER.corrugated} ? q.x : q.y;
    float seen = 1.0 - smoothstep(size * 0.25, size * 0.6, px);
    float w = fract(along / size);
    float s = kind == ${LAYER.louvre} ? 0.9 : cos(w * 6.2832) * 0.75;
    slope = (kind == ${LAYER.corrugated} ? vec2(s, 0.0) : vec2(0.0, s)) * seen;
    shade *= kind == ${LAYER.louvre} ? mix(0.55, 0.25 + 0.75 * smoothstep(0.1, 0.9, w), seen) : mix(0.9, 0.78 + 0.22 * sin(w * 6.2832), seen);
    // 鐵鏽由接縫往下流
    float rust = smoothstep(0.55, 0.85, atmoNoise(vec2(q.x * 2.3, q.y * 0.35)) * 0.7 + n2 * 0.3) * (kind == ${LAYER.louvre} ? 0.0 : 0.65);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.055, 0.02), rust);
    rough = 0.45 + 0.4 * rust;
  } else if (kind == ${LAYER.panel} || kind == ${LAYER.granite}) {
    vec2 size = kind == ${LAYER.panel} ? vec2(1.2, 0.62) : vec2(0.62, 0.36);
    vec2 c = vec2(q.x / size.x + (kind == ${LAYER.granite} ? 0.5 * mod(floor(q.y / size.y), 2.0) : 0.0), q.y / size.y);
    vec2 g = (0.5 - abs(fract(c) - 0.5)) * size;
    float line = 1.0 - smoothstep(0.004, 0.012 + px, min(g.x, g.y));
    shade *= (0.82 + 0.3 * atmoHash(floor(c))) * (1.0 - 0.6 * line * (1.0 - smoothstep(0.05, 0.25, px)));
    if (kind == ${LAYER.granite}) shade *= 0.7 + 0.5 * atmoNoise(q * 23.0) * (1.0 - smoothstep(0.02, 0.08, px)) + 0.1;
    rough = kind == ${LAYER.panel} ? 0.3 : 0.82;
  } else if (kind == ${LAYER.wood}) {
    float plank = floor(q.x / 0.16);
    shade *= (0.7 + 0.4 * atmoHash(vec2(plank, 3.0))) * (0.75 + 0.4 * atmoNoise(vec2(q.x * 40.0, q.y * 1.5 + plank * 7.0)));
    rough = 0.6;
  } else if (kind == ${LAYER.roof}) {
    // 筒瓦：一壟一壟順著屋坡
    float w = fract(q.x / 0.26);
    float seen = 1.0 - smoothstep(0.06, 0.16, px);
    slope = vec2(cos(w * 6.2832) * 1.1, 0.0) * seen;
    float course = fract(q.y / 0.24);
    shade *= mix(0.8, (0.45 + 0.6 * sin(w * 3.1416)) * (0.75 + 0.35 * course), seen);
    rough = 0.3;
  } else if (kind == ${LAYER.cloth}) {
    shade *= 0.8 + 0.3 * sin(q.x * 14.0 + n1 * 5.0);
    rough = 0.95;
  } else if (kind == ${LAYER.smooth}) {
    shade = 1.0;
    rough = 0.42;
  }
  // 雨水沿牆面流下的污痕、靠近地面的髒污
  if (kind != ${LAYER.smooth} && kind != ${LAYER.cloth}) {
    float streak = atmoNoise(vec2(q.x * 5.0, q.y * 0.22)) * 0.6 + atmoNoise(vec2(q.x * 17.0, q.y * 0.5)) * 0.4;
    shade *= 1.0 - 0.42 * smoothstep(0.5, 0.86, streak);
    shade *= 0.72 + 0.28 * smoothstep(0.0, 1.4, vWPos.y);
  }
  diffuseColor.rgb *= shade;
}`;

/** 依 extra 的種類畫窗戶後面的房間：不用真的建模，視線往裡面走會看到牆、天花板與家具 */
const INTERIOR = /* glsl */ `
{
  float seed = vE.x;
  int kind = int(vE.y + 0.5);
  vec2 size = vE.zw;
  vec3 lamp = diffuseColor.rgb;
  float lit = max(lamp.r, max(lamp.g, lamp.b));
  vec3 n = normalize(vWN);
  vec3 v = normalize(vWPos - cameraPosition);
  vec3 rd = vec3(dot(v, vec3(n.z, 0.0, -n.x)), v.y, max(-dot(v, n), 0.02));
  vec2 fw = fwidth(vS);
  float px = max(fw.x, fw.y);
  glow = vec3(0.0);
  if (kind == 4) {
    // 高樓：每格是一戶，成群亮著
    vec2 cell = vec2(1.7, 3.3);
    vec2 c = vS / cell, id = floor(c);
    float floorOn = atmoHash(vec2(id.y, seed));
    float on = step(1.0 - 0.42 * floorOn - 0.05, atmoHash(id + seed * 1.7));
    vec2 g = fract(c);
    float w = smoothstep(0.07, 0.07 + fw.x / cell.x + 0.01, g.x) * smoothstep(0.93, 0.93 - fw.x / cell.x - 0.01, g.x) * smoothstep(0.24, 0.24 + fw.y / cell.y + 0.01, g.y) * smoothstep(0.92, 0.92 - fw.y / cell.y - 0.01, g.y);
    vec3 hue = mix(vec3(1.0, 0.62, 0.3), vec3(0.45, 0.8, 1.0), step(0.62, atmoHash(id * 1.3 + seed)));
    float far = smoothstep(0.5, 1.6, px);
    glow = mix(hue * on * w * (0.35 + 0.65 * atmoHash(id + 9.0)) * (0.6 + 0.4 * g.y), hue * 0.16 * (0.5 + floorOn), far) * lit * 0.75;
    diffuseColor.rgb = mix(vec3(0.02, 0.024, 0.03), vec3(0.05, 0.055, 0.06), (1.0 - w) * (1.0 - far));
  } else if (kind == 5) {
    // 伺服器：一層層的機箱，指示燈各閃各的
    float t = uAtmo[0].w;
    vec2 u = vec2(vS.x / 0.055, vS.y / 0.13);
    vec2 id = floor(u), g = fract(u);
    float seen = 1.0 - smoothstep(0.012, 0.04, px);
    float gap = step(0.12, g.y);
    float r = atmoHash(id + seed);
    float blink = step(0.35, atmoHash(vec2(floor(t * (1.0 + 5.0 * r) + r * 9.0), r * 91.0)));
    float led = step(0.52, r) * step(0.3, g.x) * step(g.x, 0.75) * step(0.42, g.y) * step(g.y, 0.68) * blink;
    float bar = step(0.8, atmoHash(vec2(id.y, seed + 3.0))) * smoothstep(0.2, 0.0, abs(g.y - 0.55)) * step(vS.x / size.x, 0.25 + 0.7 * atmoHash(vec2(id.y, floor(t * 0.8))));
    vec3 hue = mix(lamp, mix(vec3(1.0, 0.45, 0.1), vec3(1.0, 0.15, 0.4), step(0.93, r)), step(0.86, r));
    glow = mix(lamp * 0.2, lamp * 0.035 * gap + hue * led * 1.6 + lamp * bar * 0.7, seen);
    diffuseColor.rgb = vec3(0.02, 0.023, 0.028) * (0.5 + 0.5 * gap);
  } else if (kind == 6) {
    // 蜂巢格：每一格亮度不同，慢慢呼吸
    float t = uAtmo[0].w;
    vec2 p = vS / 0.34;
    const vec2 s = vec2(1.0, 1.7320508);
    vec2 a = mod(p, s) - s * 0.5, b = mod(p + s * 0.5, s) - s * 0.5;
    vec2 g = dot(a, a) < dot(b, b) ? a : b;
    vec2 id = floor((p - g) * 2.0 + 0.5);
    float edge = 0.5 - max(abs(g.x), dot(abs(g), vec2(0.5, 0.8660254)));
    float w = px / 0.34;
    float r = atmoHash(id + seed);
    float cell = smoothstep(0.045, 0.06 + w, edge);
    float pulse = 0.55 + 0.45 * sin(t * (0.5 + r) + r * 40.0);
    float on = 0.05 + step(0.55, r) * (0.25 + 0.75 * pulse) * (0.45 + 1.3 * edge);
    float rim = smoothstep(0.07 + w, 0.055, edge) * smoothstep(0.03 - w, 0.045, edge);
    glow = mix(lamp * 0.3, lamp * (cell * on + rim * 0.5), 1.0 - smoothstep(0.3, 0.8, w));
    diffuseColor.rgb = vec3(0.015);
  } else if (kind == 7) {
    // 液體槽：底下最亮，氣泡往上冒，邊緣有玻璃的亮線
    float t = uAtmo[0].w;
    float up = clamp(vS.y / size.y, 0.0, 1.0);
    float face = abs(dot(v, n));
    vec2 u = vec2(vS.x / 0.075, vS.y / 0.22 - t * 0.6);
    u.y += atmoHash(vec2(floor(u.x), seed)) * 7.0;
    vec2 id = floor(u);
    vec2 g = (fract(u) - 0.5 - vec2(0.25, 0.3) * (vec2(atmoHash(id), atmoHash(id + 3.0)) - 0.5)) * vec2(0.075, 0.22);
    float r = 0.008 + 0.018 * atmoHash(id + 7.0);
    float bubble = smoothstep(r + px, r - px * 0.5, length(g)) * step(0.45, atmoHash(id + seed)) * (1.0 - smoothstep(0.02, 0.06, px));
    float swirl = 0.7 + 0.3 * sin(vS.y * 9.0 + sin(vS.x * 6.0 + t * 0.5) * 1.6 - t * 0.7);
    glow = lamp * ((1.15 - 0.75 * up) * swirl * (0.35 + 0.65 * face) + bubble * 0.9 + 0.8 * pow(1.0 - face, 4.0));
    diffuseColor.rgb = vec3(0.02);
  } else if (kind == 8) {
    // 資料流：一欄欄的符號往下掉
    float t = uAtmo[0].w;
    float col = floor(vS.x / 0.09);
    float speed = 0.5 + 1.6 * atmoHash(vec2(col, seed));
    float y = vS.y / 0.11;
    float head = fract(atmoHash(vec2(col, seed + 2.0)) - t * speed * 0.12 - y * 0.045);
    vec2 g = vec2(fract(vS.x / 0.09), fract(y));
    vec2 dot5 = floor(g * vec2(4.0, 5.0));
    float glyph = step(0.5, atmoHash(dot5 + vec2(col * 7.0, floor(y) * 13.0 + floor(t * 2.0 * speed)) + seed)) * step(dot5.x, 2.5) * step(dot5.y, 3.5);
    float seen = 1.0 - smoothstep(0.012, 0.04, px);
    float trail = pow(1.0 - head, 5.0);
    glow = lamp * (mix(0.4, glyph, seen) * trail * 1.5 + 0.05);
    diffuseColor.rgb = vec3(0.012);
  } else {
    float depth = kind == 1 ? 4.2 : kind == 2 ? 5.0 : 3.2;
    vec3 p = vec3(vS, 0.0);
    // 一間房至少 3 m 寬：窄的玻璃看進去是同一間
    vec3 box = vec3(max(size.x, 3.4), max(size.y, 2.3), depth);
    vec3 lo = vec3(size.x < 3.4 ? (size.x - box.x) * 0.5 : 0.0, min(0.0, size.y - 2.3) * 0.6, 0.0);
    vec3 t3 = (mix(lo, lo + box, step(0.0, rd)) - p) / (sign(rd) * max(abs(rd), 1e-3));
    float t = min(t3.x, min(t3.y, t3.z));
    vec3 h = p + rd * t;
    float back = step(t3.z, min(t3.x, t3.y) + 1e-4);
    float ceil1 = step(t3.y, min(t3.x, t3.z)) * step(0.0, rd.y);
    float r1 = atmoHash(vec2(seed, 1.0)), r2 = atmoHash(vec2(seed, 2.0));
    vec3 wall = mix(vec3(0.55, 0.5, 0.42), vec3(0.36, 0.42, 0.46), r1);
    vec3 col = wall;
    float soft = 1.0 - smoothstep(0.04, 0.2, px);
    if (kind == 1) {
      // 商店：整面貨架，瓶瓶罐罐
      vec2 s = back > 0.5 ? h.xy : h.zy;
      vec2 shelf = vec2(s.x / 0.17, s.y / 0.42);
      vec2 id = floor(shelf), g = fract(shelf);
      vec3 item = 0.25 + 0.75 * vec3(atmoHash(id + seed), atmoHash(id * 1.7 + seed + 4.0), atmoHash(id * 2.3 + seed + 8.0));
      float stock = step(g.x, 0.86) * step(g.y, 0.5 + 0.4 * atmoHash(id + 5.0)) * step(0.12, g.y);
      col = mix(vec3(0.42), mix(vec3(0.12), item, stock), soft);
      if (h.y < 0.05) col = vec3(0.4);
    } else if (kind == 2) {
      // 辦公室：隔間與螢幕
      if (back > 0.5) col *= 0.7 + 0.3 * step(0.5, fract(h.x / 1.1));
      float desk = step(h.y, 1.1) * back;
      col = mix(col, vec3(0.12, 0.14, 0.16), desk * soft);
    } else if (back > 0.5) {
      // 住家：櫃子、門、掛畫
      float cab = step(abs(h.x - box.x * (0.3 + 0.4 * r2)), 0.6) * step(h.y, 1.9);
      col = mix(col, vec3(0.2, 0.12, 0.07), cab * soft);
      float art = step(abs(h.x - box.x * (0.85 - 0.6 * r2)), 0.32) * step(abs(h.y - 1.55), 0.24);
      col = mix(col, vec3(atmoHash(vec2(seed, 7.0)), 0.3, 0.5), art * soft);
    }
    // 燈在天花板中間
    vec3 bulb = lo + box * vec3(0.5, 0.96, 0.5);
    float d = distance(h, bulb);
    float glowAt = 1.5 / (0.9 + d * d * 0.35);
    glow = col * lamp * glowAt;
    if (ceil1 > 0.5) glow += lamp * 2.2 * step(abs(h.x - bulb.x), kind == 0 ? 0.25 : box.x * 0.38) * step(abs(h.z - bulb.z), 0.16);
    // 窗簾
    float drape = kind == 3 ? 1.0 : kind == 0 ? step(r1, 0.62) * step(abs(vS.x / size.x - (r2 > 0.5 ? 0.0 : 1.0)), 0.25 + 0.45 * r2) : 0.0;
    float fold = 0.72 + 0.28 * sin(vS.x * 46.0);
    glow = mix(glow, lamp * fold * mix(vec3(0.5, 0.42, 0.34), vec3(0.42, 0.5, 0.55), r2) * (0.55 + 0.35 * vS.y / size.y), drape * 0.92);
    glow *= 0.85;
    diffuseColor.rgb = vec3(0.018, 0.021, 0.025);
  }
}`;

/** 看板、螢幕。extra.z：0 招牌、1～8 廣告、9 起是字 */
const SIGN = /* glsl */ `
{
  int mode = int(vE.z + 0.5);
  float t = uAtmo[0].w;
  vec3 c;
  if (mode == 0) {
    c = texture2D(uSigns, vS).rgb * 1.2 * neonFlick(vE.x);
  } else if (mode < 9) {
    vec2 uv = vS;
    float cut = floor(t * 0.13 + vE.x * 0.37);
    int ad = (mode - 1 + int(cut)) % 8;
    float since = fract(t * 0.13 + vE.x * 0.37);
    // 換片時橫向撕裂
    float tear = smoothstep(0.05, 0.0, since);
    uv.x += (atmoHash(vec2(floor(uv.y * 24.0), cut)) - 0.5) * tear * 0.6;
    float fit = clamp(vE.w / 0.6667, 0.25, 4.0);
    // 依螢幕比例裁切，圖不變形
    uv = (uv - 0.5) * (fit > 1.0 ? vec2(1.0, 1.0 / fit) : vec2(fit, 1.0)) + 0.5;
    uv.y += fit > 1.0 ? 0.14 * sin(t * 0.2 + vE.x) : 0.0;
    uv = clamp(uv, 0.004, 0.996);
    vec2 cell = vec2(float(ad % 4), float(1 - ad / 4));
    c = textureGrad(uAds, (cell + uv) / vec2(4.0, 2.0), dFdx(vS) / vec2(4.0, 2.0), dFdy(vS) / vec2(4.0, 2.0)).rgb;
    c *= 1.15 + 0.3 * smoothstep(0.03, 0.0, abs(fract(uv.y - t * 0.17) - 0.5));
    // 近看是一顆一顆的 LED
    vec2 dots = abs(fract(vS * vec2(96.0 * vE.w, 96.0)) - 0.5);
    float near = 1.0 - smoothstep(0.25, 0.7, max(fwidth(vS.x) * 96.0 * vE.w, fwidth(vS.y) * 96.0));
    c *= 1.0 - near * 0.55 * smoothstep(0.3, 0.45, max(dots.x, dots.y));
  } else {
    float row = float(mode - 9);
    c = texture2D(uWords, vec2(vS.x, 1.0 - (row + 1.0 - vS.y) / 4.0)).rgb * 1.3 + vec3(0.02, 0.014, 0.01);
  }
  diffuseColor.rgb *= c;
}`;

const HOLO = /* glsl */ `
{
  int mode = int(vE.z + 0.5);
  float t = uAtmo[0].w;
  float scan = 0.72 + 0.28 * sin(vWPos.y * 38.0 - t * 5.0);
  float band = 1.0 + 0.7 * smoothstep(0.06, 0.0, abs(fract(vWPos.y * 0.11 - t * 0.12) - 0.5));
  float jitter = 1.0 - 0.5 * step(0.985, atmoHash(vec2(floor(t * 11.0), vE.x)));
  vec3 c = vec3(1.0);
  float edge = smoothstep(0.0, 0.06, vS.x) * smoothstep(1.0, 0.94, vS.x) * smoothstep(0.0, 0.06, vS.y) * smoothstep(1.0, 0.94, vS.y);
  if (mode < 9) {
    int ad = mode - 1;
    c = texture2D(uAds, (vec2(float(ad % 4), float(1 - ad / 4)) + clamp(vS, 0.004, 0.996)) / vec2(4.0, 2.0)).rgb * 1.8 * edge;
  } else if (mode == 9) {
    if (!gl_FrontFacing) discard;
    c = vec3(texture2D(uWords, vec2(vS.x, 1.0 - (3.0 - vS.y) / 4.0)).g * 2.2 + 0.05) * edge;
  } else if (mode == 10) {
    // 光環上的刻度，慢慢轉
    float a = vS.x * 48.0 + t * (vE.x > 8.0 ? 0.35 : -0.5);
    float tick = step(0.86, fract(a * 4.0)) * step(vS.y, 0.45) + step(0.9, fract(a)) * step(vS.y, 0.8);
    float rim = smoothstep(0.05, 0.0, abs(vS.y - 0.04)) + smoothstep(0.05, 0.0, abs(vS.y - 0.96));
    c = vec3(tick * 1.2 + rim * 1.6 + step(0.5, atmoHash(floor(vec2(a * 8.0, vS.y * 5.0)))) * step(0.55, vS.y) * step(vS.y, 0.85) * 0.5);
  } else if (mode == 12) {
    // 立體的投影：輪廓亮、中間透，加上細的水平掃描線
    float face = abs(dot(normalize(vWN), normalize(cameraPosition - vWPos)));
    float fine = 1.0 - smoothstep(0.2, 0.7, fwidth(vWPos.y) * 34.0);
    float line = mix(0.6, step(0.45, fract(vWPos.y * 34.0 - t * 0.6)), fine);
    c = vec3((0.1 + 0.95 * pow(1.0 - face, 1.8)) * (0.45 + 0.75 * line));
  } else if (mode == 13) {
    // 介面：外框、標題列、會動的長條與波形、一行行的字
    vec2 q = vS, px = fwidth(vS) + 1e-4;
    vec2 e = min(q, 1.0 - q) * vec2(vE.w, 1.0);
    float frame = smoothstep(0.022, 0.012, min(e.x, e.y)) * step(0.72, max(abs(q.x - 0.5), abs(q.y - 0.5)) * 2.0 * step(0.5, max(step(0.7, abs(q.x - 0.5) * 2.0), 0.0)) + 0.4);
    float bars = 0.0;
    if (q.y < 0.46 && q.x > 0.08 && q.x < 0.92) {
      float i = floor(q.x * 16.0);
      float tall = 0.08 + 0.32 * atmoHash(vec2(i, floor(t * 1.5 + atmoHash(vec2(i, vE.x))) + vE.x));
      bars = step(0.25, fract(q.x * 16.0)) * step(q.y, tall) * step(0.07, q.y) * 0.8;
    }
    float wave = q.y > 0.46 && q.y < 0.66 ? smoothstep(0.012 + px.y, 0.0, abs(q.y - 0.56 - 0.06 * sin(q.x * 26.0 - t * 3.0) * sin(q.x * 7.0 + vE.x))) : 0.0;
    vec2 g = vec2(q.x * 22.0, (q.y - 0.68) * 26.0);
    float words = q.y > 0.69 && q.y < 0.93 && q.x > 0.08 && q.x < 0.1 + 0.8 * atmoHash(vec2(floor(g.y), vE.x)) ? step(0.3, fract(g.y)) * step(0.22, atmoHash(floor(g) + vE.x)) * 0.75 : 0.0;
    c = vec3(0.07 + frame + bars + wave * 1.4 + words);
  } else {
    // 柵欄：斜紋往兩側流動
    float s = fract((vS.x * vE.w * 2.0 + vS.y * 1.4) * 0.55 - t * 0.25);
    c = vec3(smoothstep(0.42, 0.46, s) * smoothstep(0.96, 0.92, s) * 0.55 + smoothstep(0.03, 0.0, abs(vS.y - 0.02)) + smoothstep(0.03, 0.0, abs(vS.y - 0.98)));
  }
  diffuseColor.rgb *= c * scan * band * jitter;
}`;

/** 倒影的來源：車子附近即時畫一次鏡像（超高），或沿街預先拍好的長條與圓環的環景（其他等級） */
export interface Streets {
  /** 預烘焙的長條：東西向主街，x0～x1、高度；上半是南側、下半是北側 */
  x0: number;
  x1: number;
  height: number;
  /** 中心線的 z = z0 + slope × (x − x0)、牆面離中心線的距離 */
  z0: number;
  slope: number;
  half: number;
  /** 圓環的環景：中心與半徑 */
  cx: number;
  cz: number;
  cy: number;
  radius: number;
}

const ROAD = (planar: boolean, s: Streets) => /* glsl */ `
{
  float wet = uAtmo[3].x;
  bool water = vE.z > 1.5;
  float pool = water ? 1.0 : puddle * smoothstep(0.25, 0.7, wet);
  vec3 toEye = cameraPosition - vWPos;
  float dist = length(toEye);
  vec3 v = -toEye / dist;
  vec3 n = normalize(vec3(ripple.x, 1.0, ripple.y));
  float cosV = clamp(dot(-v, n), 0.0, 1.0);
  float fres = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  // 潮濕但沒積水的柏油：反射比較弱、上下拉得很長
  float shine = water ? 1.0 : clamp(wet * 1.15, 0.0, 1.0);
  float k = shine * mix(0.3 * (fres + 0.13), min(fres * 1.05 + 0.055, 1.0), pool);
  float blur = mix(1.0, 0.1, pool);
  vec3 image = vec3(0.0);
  if (k > 0.003) {
    ${planar ? /* glsl */ `
    vec4 m = uMirrorAt * vec4(vWPos, 1.0);
    vec2 uv = m.xy / m.w + ripple * vec2(0.05, 0.09) / (1.0 + dist * 0.03);
    // 微表面的起伏讓倒影沿著視線方向拉長：由近到遠取樣，越粗糙拉越長
    float reach = blur * (0.13 + 0.5 / (dist + 4.0));
    float sum = 0.0;
    float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    for (int i = 0; i < 9; i++) {
      float o = (float(i) + dither - 4.2) / 4.5;
      float w = exp(-o * o * 2.2);
      image += min(textureLod(uMirror, uv + vec2(o * reach * 0.06, o * reach), blur * 2.6 + 0.3).rgb, vec3(9.0)) * w;
      sum += w;
    }
    image /= sum;` : /* glsl */ `
    vec3 r = reflect(v, n);
    r.y = max(r.y, 0.02);
    float inRing = smoothstep(${f(s.x0 + 22)}, ${f(s.x0 + 2)}, vWPos.x);
    if (inRing < 1.0) {
      // 光線打到街道兩側的立面：直接查預先拍好的長條
      float mid = ${f(s.z0)} + ${f(s.slope)} * (vWPos.x - ${f(s.x0)});
      float off = vWPos.z - mid;
      float rz = r.z - ${f(s.slope)} * r.x;
      float side = rz > 0.0 ? 1.0 : -1.0;
      float t = min((${f(s.half)} - side * off) / max(abs(rz), 0.004), 170.0);
      vec3 hit = vWPos + r * t;
      // 沿著街道看到底：超出範圍的用盡頭那一欄
      vec2 at = vec2(clamp((hit.x - ${f(s.x0)}) / ${f(s.x1 - s.x0)}, 0.012, 0.988), hit.y / ${f(s.height)});
      if (side > 0.0) at.x = 1.0 - at.x;
      float spread = blur * (0.05 + 0.012 * t);
      float lod = log2(1.0 + t * 0.22) + blur * 1.6;
      vec3 acc = vec3(0.0);
      float sum = 0.0;
      for (int i = 0; i < 5; i++) {
        float o = float(i) * 0.5 - 1.0;
        float w = exp(-o * o);
        float y = at.y + o * spread;
        float up = smoothstep(1.0, 0.85, y);
        vec3 c = textureLod(uStrip, vec2(at.x, (clamp(y, 0.004, 0.99) + (side > 0.0 ? 1.0 : 0.0)) * 0.5), lod).rgb;
        acc += mix(fogColor * 1.5, min(c, vec3(9.0)), up) * w;
        sum += w;
      }
      image = acc / sum;
      image = mix(fogColor, image, exp(-t * fogDensity * 1.4));
    }
    if (inRing > 0.0) {
      // 圓環：和半徑固定的圓柱相交，位置才對得上
      vec2 o = vWPos.xz - vec2(${f(s.cx)}, ${f(s.cz)});
      float a = dot(r.xz, r.xz) + 1e-4, b = dot(o, r.xz), c0 = dot(o, o) - ${f(s.radius * s.radius)};
      float t = (-b + sqrt(max(b * b - a * c0, 0.0))) / a;
      vec3 d = vWPos + r * t - vec3(${f(s.cx)}, ${f(s.cy)}, ${f(s.cz)});
      float tall = length(d.xz);
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 3; i++) acc += min(textureLod(uRing, d + vec3(0.0, float(i - 1) * blur * tall * 0.22, 0.0), 1.0 + blur * 2.5).rgb, vec3(9.0));
      image = mix(image, acc / 3.0, inRing);
    }`}
  }
  totalEmissiveRadiance += image * k;
  wetMask = k;
}`;

/** 全市版的濕路面：即時鏡像只在鏡面附近準（路有坡度），離開平面就改由光的體積沿著反射方向取樣 */
const TOWN_ROAD = (planar: boolean) => /* glsl */ `
if (vWN.y > 0.7) {
  float wet = uAtmo[3].x;
  float pool = puddle * smoothstep(0.25, 0.7, wet);
  vec3 toEye = cameraPosition - vWPos;
  float dist = length(toEye);
  vec3 v = -toEye / dist;
  vec3 n = normalize(vWN + vec3(ripple.x, 0.0, ripple.y));
  float cosV = clamp(dot(-v, n), 0.0, 1.0);
  float fres = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  float k = clamp(wet * 1.15, 0.0, 1.0) * mix(0.3 * (fres + 0.13), min(fres * 1.05 + 0.055, 1.0), pool);
  vec3 image = vec3(0.0);
  if (k > 0.003) {
    vec3 r = reflect(v, n);
    r.y = max(r.y, 0.02);
    for (int i = 0; i < 4; i++) {
      float t = 2.5 * exp2(float(i) * 1.1);
      image += neonVolume(vWPos + r * t) * ${planar ? '0.16' : '0.15'};
    }
    ${planar ? /* glsl */ `
    float near = smoothstep(1.3, 0.3, abs(dot(vWPos, uPlane.xyz) + uPlane.w)) * smoothstep(170.0, 110.0, dist);
    if (near > 0.0) {
      vec4 m = uMirrorAt * vec4(vWPos, 1.0);
      vec2 uv = m.xy / m.w + ripple * vec2(0.05, 0.09) / (1.0 + dist * 0.03);
      float blur = mix(1.0, 0.1, pool);
      float reach = blur * (0.13 + 0.5 / (dist + 4.0));
      float sum = 0.0;
      vec3 acc = vec3(0.0);
      float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      for (int i = 0; i < 9; i++) {
        float o = (float(i) + dither - 4.2) / 4.5;
        float w = exp(-o * o * 2.2);
        acc += min(textureLod(uMirror, uv + vec2(o * reach * 0.06, o * reach), blur * 2.6 + 0.3).rgb, vec3(9.0)) * w;
        sum += w;
      }
      image = mix(image, acc / sum, near);
    }` : ''}
  }
  totalEmissiveRadiance += image * k;
  wetMask = k;
}`;

const GROUND = /* glsl */ `
{
  vec2 q = vWPos.xz;
  float px = max(fwidth(q.x), fwidth(q.y)) + 1e-4;
  float near = 1.0 - smoothstep(0.01, 0.05, px);
  if (vE.x > 11.5) {
    // 柏油：碎石、修補過的方塊、裂縫
    vec2 cell = q * 62.0;
    float stone = atmoNoise(cell) * 0.6 + atmoNoise(cell * 2.3) * 0.4;
    float base = 0.033 + 0.02 * atmoNoise(q * 0.35) + (stone - 0.5) * 0.045 * near;
    vec2 slab = q / vec2(6.5, 3.1);
    float patched = step(0.87, atmoHash(floor(slab)));
    vec2 rim = min(fract(slab), 1.0 - fract(slab)) * vec2(6.5, 3.1);
    base *= 1.0 - patched * 0.35;
    base *= 1.0 - patched * 0.5 * (1.0 - smoothstep(0.02, 0.05 + px, min(rim.x, rim.y)));
    float crack = abs(atmoNoise(q * 1.3) - 0.5) + 0.4 * abs(atmoNoise(q * 5.0) - 0.5);
    base *= 1.0 - 0.6 * smoothstep(0.03, 0.0, crack) * smoothstep(0.55, 0.8, atmoNoise(q * 0.11 + 5.0));
    vec3 tar = vec3(base) * vec3(1.0, 1.0, 1.06);
    float worn = smoothstep(0.48, 0.75, atmoNoise(q * 2.1) * 0.5 + atmoNoise(q * 11.0) * 0.5);
    diffuseColor.rgb = vE.z > 0.5 && vE.z < 1.5 ? mix(diffuseColor.rgb, tar, worn * 0.8) : tar;
    if (vE.z > 1.5) diffuseColor.rgb = vec3(0.004, 0.012, 0.015);
    grain = vec2(atmoNoise(cell + 3.0) - 0.5, atmoNoise(cell + 71.0) - 0.5) * near;
  } else if (vE.x > 9.5) {
    // 人行道：30 cm 的磚，幾種灰色，偶爾有導盲磚
    vec2 c = q / 0.3, id = floor(c);
    vec2 g = (0.5 - abs(fract(c) - 0.5)) * 0.3;
    float line = (1.0 - smoothstep(0.003, 0.009 + px, min(g.x, g.y))) * (1.0 - smoothstep(0.04, 0.15, px));
    float tone = mix(0.7, 0.55 + 0.35 * atmoHash(id), 1.0 - smoothstep(0.06, 0.25, px));
    diffuseColor.rgb = vec3(0.15, 0.147, 0.15) * tone * (1.0 - 0.6 * line) * (0.8 + 0.35 * atmoNoise(q * 0.9));
    grain = vec2(atmoHash(id) - 0.5, atmoHash(id + 7.0) - 0.5) * 0.14 * near;
  } else {
    diffuseColor.rgb = vec3(0.2) * (0.75 + 0.4 * atmoNoise(q * 3.0));
  }
  // 雨滴打出的漣漪：兩層格子，每格輪流冒出一圈
  ripple = vec2(0.0);
  float rain = uRain;
  if (rain > 0.01 && px < 0.09) {
    for (int l = 0; l < 2; l++) {
      vec2 c = q * (l == 0 ? 2.7 : 4.3) + float(l) * 17.3;
      vec2 id = floor(c);
      float h = atmoHash(id + 0.5);
      float age = uAtmo[0].w * (1.1 + h) + h * 9.0;
      vec2 jit = vec2(atmoHash(id + floor(age) * 1.31), atmoHash(id + floor(age) * 2.17 + 9.0)) * 0.5 + 0.25;
      vec2 d = fract(c) - jit;
      float r = length(d), life = fract(age);
      float wave = (r - life * 0.42);
      float ring = sin(wave * 62.0) * smoothstep(0.075, 0.0, abs(wave)) * (1.0 - life) * step(h, 0.35 + rain * 0.65);
      ripple += d / max(r, 0.02) * ring * 0.3;
    }
    ripple *= smoothstep(0.09, 0.02, px);
  }
}`;

export interface NeonUniforms {
  uNeonTex: { value: THREE.Texture };
  uNeonVol: { value: THREE.Data3DTexture };
  uNeonSpot: { value: THREE.Vector4[] };
  uNeonPer: { value: number };
  uNeonO: { value: THREE.Vector3 };
  uNeonG: { value: THREE.Vector2 };
  /** 全市版：即時倒影的平面（法線、常數） */
  uPlane: { value: THREE.Vector4 };
  uRain: { value: number };
  uMirror: { value: THREE.Texture | null };
  uMirrorAt: { value: THREE.Matrix4 };
  uStrip: { value: THREE.Texture | null };
  uRing: { value: THREE.CubeTexture | null };
}

const VARYINGS = 'varying vec4 vE;\nvarying vec2 vS;\nvarying vec3 vWN;';
/** 加法混色，但不動 alpha（畫面的 alpha 給反射用） */
export const ADD = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } as const;

/** 2087 專用的材質與光源貼圖 */
export class NeonMaterials {
  readonly uniforms: NeonUniforms;
  readonly wall: THREE.Material;
  readonly glass: THREE.Material;
  readonly sign: THREE.Material;
  readonly glow: THREE.Material;
  readonly holo: THREE.Material;
  readonly ground: THREE.Material;
  readonly hull = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  private readonly textures: THREE.Texture[];
  /** 接手過的外來材質（車子、車流）：離開時還原 */
  private readonly adopted = new Map<THREE.Material, [THREE.Material['onBeforeCompile'], THREE.Material['customProgramCacheKey']]>();
  private readonly clustered: boolean;
  private readonly area: Area;

  /** streets 是 null 時是全市版：路面沒有固定的倒影，只有即時鏡像或由光的體積估算 */
  constructor(private readonly q: Quality, data: LightData, streets: Streets | null) {
    this.clustered = q.neonLights > 0;
    const area = (this.area = data.area);
    const tex = new THREE.DataTexture(data.tex, TEX.w, data.height, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    const half = new Uint16Array(data.volume.length);
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(data.volume[i]);
    const vol = new THREE.Data3DTexture(half, area.nx, VOLUME.ny, area.nz);
    vol.format = THREE.RGBAFormat;
    vol.type = THREE.HalfFloatType;
    vol.minFilter = vol.magFilter = THREE.LinearFilter;
    vol.needsUpdate = true;
    const signs = signAtlas(q.neonSigns, q.anisotropy);
    const ads = adAtlas(q.anisotropy);
    const words = wordAtlas(q.anisotropy);
    this.textures = [tex, vol, signs, ads, words];
    this.uniforms = {
      uNeonTex: { value: tex }, uNeonVol: { value: vol }, uNeonSpot: { value: Array.from({ length: MAX_SPOTS }, () => new THREE.Vector4(-1, 0, 0, 0)) }, uNeonPer: { value: Math.min(GRID.per, q.neonLights) },
      uNeonO: { value: new THREE.Vector3(area.x, area.y, area.z) }, uNeonG: { value: new THREE.Vector2(area.gx, area.gz) }, uPlane: { value: new THREE.Vector4(0, 1, 0, 0) },
      uRain: { value: 0 }, uMirror: { value: null }, uMirrorAt: { value: new THREE.Matrix4() }, uStrip: { value: null }, uRing: { value: null },
    };
    const U = this.uniforms;
    const Lit = (o: THREE.MeshStandardMaterialParameters) => {
      const { roughness, metalness = 0, ...rest } = o;
      return q.cheapMaterials ? new THREE.MeshLambertMaterial(rest) : new THREE.MeshStandardMaterial({ roughness, metalness, ...rest });
    };
    const vertex = (s: Shader, move = SWAY) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\nattribute vec4 extra;\n${VARYINGS}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvE = extra;\nvS = uv;\nvWN = normalize(mat3(modelMatrix) * normal);\n${move}`);
    };

    this.wall = inject(weathered(Lit({ vertexColors: true, roughness: 0.8 }), 'object'), 'neon-wall', (s) => {
      vertex(s);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\n${VARYINGS}\nfloat rough = 0.8;\nvec2 slope = vec2(0.0);`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${SURFACE}`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = rough;')
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          if (slope != vec2(0.0)) {
            // 立面的 u 方向是水平的，v 往上
            vec3 wn3 = normalize(vWN);
            vec3 tu = abs(wn3.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : normalize(vec3(wn3.z, 0.0, -wn3.x));
            normal = normalize(normal + mat3(viewMatrix) * (tu * slope.x + cross(wn3, tu) * slope.y));
          }`);
    });
    this.glass = inject(weathered(Lit({ vertexColors: true, roughness: 0.07, metalness: 0 }), 'object'), 'neon-glass', (s) => {
      // 玻璃的 extra.y 是房間的種類，不是擺動幅度
      vertex(s, '');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\n${VARYINGS}\nvec3 glow;`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${INTERIOR}`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += glow;');
    });
    const flat = (mat: THREE.Material, key: string, code: string, extra: Record<string, THREE.IUniform> = {}, move = SWAY) =>
      inject(mat, key, (s) => {
        vertex(s, move);
        Object.assign(s.uniforms, extra, U);
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;').replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        s.fragmentShader = s.fragmentShader
          .replace('#include <common>', `#include <common>\n${VARYINGS}\nvarying vec3 vWPos;\n${PARS(area)}\n${Object.keys(extra).map((n) => `uniform sampler2D ${n};`).join('\n')}`)
          .replace('#include <color_fragment>', `#include <color_fragment>\n${code}`);
      });
    this.sign = flat(new THREE.MeshBasicMaterial({ vertexColors: true }), 'neon-sign', SIGN, { uSigns: { value: signs }, uAds: { value: ads }, uWords: { value: words } });
    this.glow = flat(new THREE.MeshBasicMaterial({ vertexColors: true }), 'neon-glow', '');
    this.holo = flat(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false, ...ADD }), 'neon-holo', HOLO, { uAds: { value: ads }, uWords: { value: words } }, SPIN);

    const planar = q.neonMirror;
    this.ground = !streets ? this.street('road') : inject(weathered(Lit({ vertexColors: true, roughness: 0.92 }), 'paint'), `neon-ground${planar ? 1 : 0}`, (s) => {
      vertex(s);
      Object.assign(s.uniforms, { uRain: U.uRain }, planar ? { uMirror: U.uMirror, uMirrorAt: U.uMirrorAt } : { uStrip: U.uStrip, uRing: U.uRing });
      // 標線貼在路面上：往鏡頭移一點，遠處才不會閃
      s.vertexShader = s.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>\nif (extra.z > 0.5) gl_Position.z -= 0.00035 * gl_Position.w;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\n${VARYINGS}\nuniform float uRain;\n${planar ? 'uniform sampler2D uMirror;\nuniform mat4 uMirrorAt;' : 'uniform sampler2D uStrip;\nuniform samplerCube uRing;'}\nvec2 ripple = vec2(0.0), grain = vec2(0.0);\nfloat wetMask = 0.0;`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${GROUND}`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + mat3(viewMatrix) * vec3(grain.x, 0.0, grain.y) * (1.0 - 0.8 * uAtmo[3].x * puddle) + mat3(viewMatrix) * vec3(ripple.x, 0.0, ripple.y));')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${ROAD(planar, streets)}`)
        // 低空的太陽在濕地上會變成一大團白光：兩旁都是樓，只留一點
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(0.09));')
        // 即時鏡像已經有完整的倒影，不用再做螢幕空間反射
        .replace('#include <tonemapping_fragment>', `${planar ? 'gl_FragColor.a = 1.0;' : 'gl_FragColor.a = 1.0 - wetMask * (vE.z > 1.5 ? 1.0 : smoothstep(0.45, 0.95, puddle)) * 0.8;'}\n#include <tonemapping_fragment>`);
    });
    for (const m of [this.wall, this.glass]) this.light(m, false);
    if (streets) this.light(this.ground, true);
  }

  /** 全市版的路面與標線：網格沒有 extra，種類由朝向與顏色判斷 */
  street(kind: 'road' | 'marks'): THREE.Material {
    const { q, uniforms: U } = this;
    const planar = q.neonMirror;
    const base = q.cheapMaterials ? new THREE.MeshLambertMaterial({ vertexColors: true }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    const mat = inject(weathered(base, 'paint'), `neon-town-${kind}${planar ? 1 : 0}`, (s) => {
      Object.assign(s.uniforms, { uRain: U.uRain, uPlane: U.uPlane }, planar && { uMirror: U.uMirror, uMirrorAt: U.uMirrorAt });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${VARYINGS}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vWN = normalize(mat3(modelMatrix) * normal);
          vS = vec2(0.0);
          vE = ${kind === 'marks' ? 'vec4(12.0, 0.0, 1.0, 0.0)' : 'vec4(normal.y > 0.7 ? (color.r < 0.2 ? 12.0 : 10.0) : 0.0, 0.0, 0.0, 0.0)'};`)
        .replace('#include <fog_vertex>', `#include <fog_vertex>\n${kind === 'marks' ? 'gl_Position.z -= 0.00035 * gl_Position.w;' : ''}`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\n${VARYINGS}\nuniform float uRain;\nuniform vec4 uPlane;\n${planar ? 'uniform sampler2D uMirror;\nuniform mat4 uMirrorAt;' : ''}\nvec2 ripple = vec2(0.0), grain = vec2(0.0);\nfloat wetMask = 0.0;`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${GROUND}`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (vWN.y > 0.7) normal = normalize(normal + mat3(viewMatrix) * vec3(grain.x, 0.0, grain.y) * (1.0 - 0.8 * uAtmo[3].x * puddle) + mat3(viewMatrix) * vec3(ripple.x, 0.0, ripple.y));')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${TOWN_ROAD(planar)}`)
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(0.14));')
        .replace('#include <tonemapping_fragment>', `${planar ? 'gl_FragColor.a = 1.0;' : 'gl_FragColor.a = 1.0 - wetMask * smoothstep(0.45, 0.95, puddle) * 0.8;'}\n#include <tonemapping_fragment>`);
    });
    this.light(mat, planar);
    return mat;
  }

  /** 讓別的模組建的材質（街區外殼、地面）也受霓虹燈照亮 */
  receive(mat: THREE.Material): void {
    if (this.adopted.has(mat)) return;
    this.adopted.set(mat, [mat.onBeforeCompile, mat.customProgramCacheKey]);
    this.light(mat, false);
  }

  /** 車子開遠了：換上新算好的光照範圍（大小不變） */
  relight(d: LightData): void {
    const U = this.uniforms;
    const tex = new THREE.DataTexture(d.tex, TEX.w, d.height, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    const old = U.uNeonTex.value;
    U.uNeonTex.value = tex;
    this.textures[0] = tex;
    old.dispose();
    const vol = U.uNeonVol.value;
    const half = vol.image.data as unknown as Uint16Array;
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(d.volume[i]);
    vol.needsUpdate = true;
    U.uNeonO.value.set(d.area.x, d.area.y, d.area.z);
    U.uNeonG.value.set(d.area.gx, d.area.gz);
  }

  /** 讓材質受霓虹燈照亮。mirror：鏡面高光改由倒影負責 */
  private light(mat: THREE.Material, mirror: boolean): void {
    const U = this.uniforms;
    inject(mat, `lamps${this.clustered ? 1 : 0}${mirror ? 'm' : ''}`, (s) => {
      Object.assign(s.uniforms, { uNeonTex: U.uNeonTex, uNeonVol: U.uNeonVol, uNeonSpot: U.uNeonSpot, uNeonPer: U.uNeonPer, uNeonO: U.uNeonO, uNeonG: U.uNeonG });
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${PARS(this.area)}`).replace('#include <lights_fragment_maps>', `${LIGHTS(this.clustered, mirror, this.area)}\n#include <lights_fragment_maps>`);
    });
  }

  /** 車子、車流、機車：材質不是這裡建的，也要受招牌照亮 */
  adopt(root: THREE.Object3D): void {
    root.traverse((o) => {
      for (const m of [(o as THREE.Mesh).material ?? []].flat()) {
        if (this.adopted.has(m) || !(m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshLambertMaterial)) continue;
        this.adopted.set(m, [m.onBeforeCompile, m.customProgramCacheKey]);
        this.light(m, false);
        m.needsUpdate = true;
      }
    });
  }

  dispose(): void {
    for (const [m, [compile, key]] of this.adopted) {
      m.onBeforeCompile = compile;
      m.customProgramCacheKey = key;
      m.needsUpdate = true;
    }
    this.adopted.clear();
    for (const m of [this.wall, this.glass, this.sign, this.glow, this.holo, this.ground, this.hull]) m.dispose();
    for (const t of this.textures) t.dispose();
  }
}
/** 自己寫的 shader 要讀街上的光（主街那一塊） */
export const NEON_VOLUME = PARS(STREET).slice(PARS(STREET).indexOf('// 光照範圍'), PARS(STREET).indexOf('// 壞掉的燈管'));
