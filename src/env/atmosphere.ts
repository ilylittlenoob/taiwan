import { ShaderChunk, ShaderLib, type Material, type Texture } from 'three';

/**
 * 全部材質共用的大氣參數。UniformsUtils 複製 uniforms 時會保留 TypedArray 的參照，
 * 所以改這個陣列，所有內建材質同時生效，換關卡也不必重建 shader。
 *
 *  [0] 太陽方向 xyz、時間（秒）
 *  [1] 霧的向陽色 rgb、高度霧濃度
 *  [2] 高度霧基準面、垂直衰減、雲影強度、風力
 *  [3] 濕潤、積雪、結冰、葉色轉黃
 *  [4] 花期、空氣透視強度（0 為關閉）、夜晚程度 0~1、視距（公尺，0 為不限）
 *  [5] 雪線的高度、從雪線到全白差幾公尺
 */
export const ATMO = new Float32Array(24);
ATMO.set([0, 1, 0, 0, 0, 0, 0, 0, 0, 0.03, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, -1e6, 1, 0, 0]);

const DECL = /* glsl */ `
#ifndef ATMO_DECL
#define ATMO_DECL
uniform vec4 uAtmo[6];
float atmoHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float atmoNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(atmoHash(i), atmoHash(i + vec2(1, 0)), f.x), mix(atmoHash(i + vec2(0, 1)), atmoHash(i + vec2(1, 1)), f.x), f.y);
}
// 陣風 0~1：一波一波沿風向推進，草葉、樹與地表的明暗共用
float atmoGust(vec2 p) {
  vec2 w = vec2(0.85, 0.5) * uAtmo[0].w;
  return atmoNoise(p * 0.045 - w * 0.42) * 0.7 + atmoNoise(p * 0.16 - w * 1.1) * 0.3;
}
#endif`;

let installed = false;

/** 改寫 three 內建的霧與平行光。必須在建立任何材質之前呼叫，只會生效一次。 */
export function installAtmosphere(): void {
  if (installed) return;
  installed = true;
  for (const lib of Object.values(ShaderLib)) (lib.uniforms as Record<string, unknown>).uAtmo = { value: ATMO };

  ShaderChunk.common += DECL;
  ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vFogRay;\n#endif';
  ShaderChunk.fog_vertex = '#ifdef USE_FOG\n vFogRay = transpose(mat3(viewMatrix)) * mvPosition.xyz;\n#endif';
  ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform float fogDensity;
  varying vec3 vFogRay;
#endif`;
  ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  float fogDist = length(vFogRay);
  // 指數高度霧沿視線的解析積分
  float fogAtEye = uAtmo[1].w * exp(clamp(-uAtmo[2].y * (cameraPosition.y - uAtmo[2].x), -20.0, 4.0));
  float fogRise = clamp(uAtmo[2].y * vFogRay.y, -8.0, 20.0);
  float fogPath = abs(fogRise) > 0.001 ? (1.0 - exp(-fogRise)) / fogRise : 1.0;
  float fogFactor = 1.0 - exp(-(fogDensity + fogAtEye * fogPath) * fogDist);
  // 中、低畫質：視距以外用霧蓋住，只留下淡淡的遠山剪影
  if (uAtmo[4].w > 0.0) fogFactor = max(fogFactor, 0.84 * smoothstep(0.45 * uAtmo[4].w, uAtmo[4].w, fogDist));
  // 空氣透視：藍光散射最強，越遠的山越藍越淡
  if (uAtmo[4].y > 0.0) {
    vec3 airThrough = exp(-vec3(5.8, 13.5, 33.1) * 1e-6 * uAtmo[4].y * fogDist);
    gl_FragColor.rgb = gl_FragColor.rgb * airThrough + fogColor * vec3(0.6, 0.82, 1.18) * (1.0 - airThrough);
  }
  float fogSun = pow(max(dot(vFogRay / max(fogDist, 0.001), uAtmo[0].xyz), 0.0), 6.0);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor + uAtmo[1].rgb * fogSun, fogFactor);
#endif`;

  // 場景的平行光全是同一顆太陽的各級陰影：由近到遠取第一個涵蓋到的，邊界處交叉淡化
  const start = ShaderChunk.lights_fragment_begin.indexOf('#if ( NUM_DIR_LIGHTS > 0 )');
  const end = ShaderChunk.lights_fragment_begin.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  if (start < 0 || end < start) throw new Error('three 的光照 shader 結構已改變，請更新 atmosphere.ts');
  ShaderChunk.lights_fragment_begin =
    ShaderChunk.lights_fragment_begin.slice(0, start) +
    /* glsl */ `
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
  DirectionalLight directionalLight = directionalLights[ 0 ];
  getDirectionalLightInfo( directionalLight, directLight );
  float sunLit = 1.0;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  if ( receiveShadow ) {
    DirectionalLightShadow directionalLightShadow;
    float rest = 1.0;
    vec3 sc;
    float cover;
    sunLit = 0.0;
    #pragma unroll_loop_start
    for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
      sc = vDirectionalShadowCoord[ i ].xyz / vDirectionalShadowCoord[ i ].w;
      cover = max( abs( sc.x - 0.5 ), abs( sc.y - 0.5 ) );
      if ( rest > 0.001 && cover < 0.49 ) {
        directionalLightShadow = directionalLightShadows[ i ];
        cover = rest * smoothstep( 0.49, 0.43, cover );
        sunLit += cover * getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] );
        rest -= cover;
      }
    }
    #pragma unroll_loop_end
    sunLit += rest;
  }
  #endif
  // 雲影：沿陽光方向投影到雲層高度，隨風移動
  if ( uAtmo[2].z > 0.0 ) {
    vec3 sunWorld = cameraPosition - transpose( mat3( viewMatrix ) ) * vViewPosition;
    vec2 cloudAt = sunWorld.xz + uAtmo[0].xz / max( uAtmo[0].y, 0.12 ) * ( 900.0 - sunWorld.y ) + uAtmo[0].w * vec2( 9.0, 4.0 );
    float cloud = atmoNoise( cloudAt * 0.0016 ) * 0.65 + atmoNoise( cloudAt * 0.0053 ) * 0.35;
    sunLit *= 1.0 - uAtmo[2].z * smoothstep( 0.46, 0.68, cloud );
  }
  directLight.color *= sunLit;
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif

` +
    ShaderChunk.lights_fragment_begin.slice(end);
}

export type Surface = 'road' | 'paint' | 'decal' | 'ground' | 'grass' | 'blade' | 'tree' | 'object';

/** 高畫質才有的近看細節 */
export interface SurfaceDetail {
  /** 路面：碎石顆粒、裂縫；parallax 為凹凸步進 */
  asphalt?: { grain: Texture; cracks: Texture; parallax: boolean };
  /** 標線磨損與反光顆粒 */
  beads?: boolean;
  /** 地表：依坡度混合 */
  ground?: { soil: Texture; rock: Texture };
  /** 岩塊表面 */
  rock?: Texture;
  /** 草葉或草叢淡出的距離（公尺） */
  range?: number;
}

/** 路面細節：貼圖以公尺為單位，vRoad.x 為橫向位置、y 為里程 */
const ASPHALT = (parallax: boolean) => /* glsl */ `
  vec2 rp = vRoad;
  float rd = length(vViewPosition);
  vec2 rdx = dFdx(vRoad), rdy = dFdy(vRoad);
  vec3 dpx = dFdx(vWPos), dpy = dFdy(vWPos);
  vec3 rN = normalize(cross(dpx, dpy));
  vec3 rT = normalize(cross(dpy, rN) * rdx.x + cross(rN, dpx) * rdy.x);
  vec3 rB = normalize(cross(dpy, rN) * rdx.y + cross(rN, dpx) * rdy.y);
  ${
    parallax
      ? `if (rd < 14.0) {
    // 視差凹凸：沿視線往下找到真正的表面
    vec3 rv = normalize(cameraPosition - vWPos);
    vec2 slide = vec2(dot(rv, rT), dot(rv, rB)) / max(dot(rv, rN), 0.2) * 0.016 * smoothstep(14.0, 7.0, rd);
    float deep = 0.0, was = 1.0;
    // 找高度不必各向異性取樣：先算好層級，迴圈裡用 textureLod 便宜很多
    float fine = log2(max(max(length(rdx), length(rdy)), 1e-6));
    float grainLod = max(fine - 1.0 + log2(float(textureSize(uGrain, 0).x)), 0.0), crackLod = max(fine - 3.0 + log2(float(textureSize(uCracks, 0).x)), 0.0);
    for (int i = 0; i < 12; i++) {
      float h = textureLod(uGrain, (rp - slide * deep) * 0.5, grainLod).a * 0.5 + textureLod(uCracks, (rp - slide * deep) * 0.125, crackLod).a * 0.5;
      float gap = 1.0 - h - deep;
      if (gap <= 0.0) { deep -= (1.0 / 12.0) * gap / min(gap - was, -0.001); break; }
      was = gap;
      deep += 1.0 / 12.0;
    }
    rp -= slide * deep;
  }`
      : ''
  }
  vec4 stone = textureGrad(uGrain, rp * 0.5, rdx * 0.5, rdy * 0.5);
  vec4 crack = textureGrad(uCracks, rp * 0.125, rdx * 0.125, rdy * 0.125);
  float aged = smoothstep(0.5, 0.74, atmoNoise(rp * vec2(0.16, 0.05) + 7.0));
  float split = crack.r * aged;
  vec3 tar = mix(vec3(0.045, 0.045, 0.048), vec3(0.2, 0.195, 0.185), stone.r * 0.85) * (0.86 + 0.28 * atmoNoise(rp * 0.31));
  // 大片重鋪的補丁：顏色較深、裂縫較少，邊緣有瀝青收邊
  vec2 slab = vec2(rp.x / 2.8, rp.y / 11.0);
  vec2 slabAt = floor(slab);
  float slabId = atmoHash(slabAt + 3.7);
  vec2 slabEdge = min(fract(slab), 1.0 - fract(slab)) * vec2(2.8, 11.0) - 0.1 - 0.5 * fract(slabId * 91.0);
  float inside = min(slabEdge.x, slabEdge.y);
  float redone = step(0.9, slabId) * smoothstep(-0.01, 0.01, inside);
  tar *= 1.0 - 0.34 * redone;
  split = max(split * (1.0 - redone), step(0.9, slabId) * smoothstep(0.035, 0.015, abs(inside)) * 0.8);
  // 輪跡被磨得較平較亮
  float track = abs(abs(abs(rp.x) - 1.75) - 0.74);
  track = exp(-track * track * 9.0);
  tar *= 1.0 - 0.13 * track;
  tar = mix(tar, vec3(0.013), split * 0.8);
  // 路邊積著泥沙
  float dusty = smoothstep(3.6, 5.5, abs(rp.x) + (atmoNoise(rp * vec2(1.4, 0.6)) - 0.5) * 1.6);
  tar = mix(tar, vec3(0.17, 0.145, 0.108) * (0.6 + stone.a * 0.7), dusty * 0.55);
  diffuseColor.rgb = tar;
  vec2 roadBump = (stone.gb * 2.0 - 1.0) * (0.9 - 0.45 * track) + (crack.gb * 2.0 - 1.0) * (0.12 + 0.7 * aged);
`;

const GROUND = /* glsl */ `
  vec3 gn = normalize(vWNor);
  vec4 soil = texture2D(uSoil, vWPos.xz * 0.25);
  vec4 broad = texture2D(uSoil, vWPos.xz * 0.031);
  float turn = smoothstep(0.35, 0.65, abs(gn.x) / (abs(gn.x) + abs(gn.z) + 0.001));
  vec4 cliff = mix(texture2D(uRock, vWPos.xy * 0.2), texture2D(uRock, vWPos.zy * 0.2), turn);
  float steep = gn.y + (broad.r - 0.5) * 0.3 + (soil.a - 0.5) * 0.08;
  float wooded = smoothstep(0.1, 0.05, diffuseColor.g);
  float rocky = smoothstep(0.69, 0.57, steep) * (1.0 - wooded * 0.6);
  float scree = smoothstep(0.79, 0.71, steep) * (1.0 - rocky) * (1.0 - wooded * 0.7);
  float bare = smoothstep(0.56, 0.68, broad.a + (soil.a - 0.5) * 0.25) * (1.0 - rocky) * (1.0 - scree) * (1.0 - wooded) * 0.75;
  vec3 land = diffuseColor.rgb * (0.55 + 0.95 * soil.r);
  land = mix(land, vec3(0.135, 0.1, 0.066) * (0.55 + 0.9 * soil.r), bare);
  land = mix(land, mix(vec3(0.13, 0.118, 0.1), vec3(0.32, 0.31, 0.285), soil.a), scree);
  land = mix(land, mix(vec3(0.12, 0.115, 0.105), vec3(0.36, 0.35, 0.325), cliff.r) * (0.5 + 0.7 * cliff.a), rocky);
  diffuseColor.rgb = land;
  vec2 soilTilt = soil.gb * 2.0 - 1.0, rockTilt = cliff.gb * 2.0 - 1.0;
  vec3 landNormal = normalize(gn + vec3(soilTilt.x, 0.0, soilTilt.y) * 0.7 * (1.0 - rocky) + vec3(rockTilt.x * (1.0 - turn), rockTilt.y, rockTilt.x * turn) * 1.1 * rocky);
`;

/**
 * 讓材質對天氣與季節有反應：濕、雪、冰、葉色、風。
 * road 另外把「反射程度」寫進畫面的 alpha，供 SSR 辨識（1 = 不反射）。
 */
export function weathered<T extends Material>(mat: T, kind: Surface, detail: SurfaceDetail = {}): T {
  mat.userData.surface = kind;
  const road = kind === 'road' || kind === 'paint' || kind === 'decal';
  const grass = kind === 'grass' || kind === 'blade';
  const plant = grass || kind === 'tree';
  const { asphalt, ground, rock, beads, range = 0 } = detail;
  mat.onBeforeCompile = (s) => {
    if (asphalt) Object.assign(s.uniforms, { uGrain: { value: asphalt.grain }, uCracks: { value: asphalt.cracks } });
    if (rock) s.uniforms.uRock = { value: rock };
    if (ground) Object.assign(s.uniforms, { uSoil: { value: ground.soil }, uRock: { value: ground.rock } });
    const both = `varying vec3 vWPos;\nvarying float vUp;
      ${kind === 'road' ? 'varying float vIce;' : ''}
      ${asphalt ? 'varying vec2 vRoad;' : ''}
      ${ground || rock ? 'varying vec3 vWNor;' : ''}
      ${kind === 'decal' ? 'varying float vGloss;' : ''}
      ${kind === 'blade' ? 'varying vec2 vBlade;' : ''}`;
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        ${both}
        ${kind === 'road' ? 'attribute float ice;' : ''}
        ${kind === 'decal' ? 'attribute float gloss;' : ''}
        ${kind === 'blade' ? 'attribute vec4 aBase;\nattribute vec4 aBlade;' : ''}`,
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `
        vec4 wp = vec4(transformed, 1.0);
        vec3 wn = objectNormal;
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          wn = mat3(instanceMatrix) * wn;
        #endif
        ${
          kind === 'blade'
            ? /* glsl */ `
        // aBase：葉根位置與方向；aBlade：高度、寬度、彎曲、色調
        vec3 rootAt = (modelMatrix * vec4(aBase.xyz, 1.0)).xyz;
        float away = distance(rootAt, cameraPosition);
        float grown = smoothstep(${range.toFixed(1)}, ${(range * 0.6).toFixed(1)}, away + aBlade.w * 6.0);
        vec2 facing = vec2(cos(aBase.w), sin(aBase.w));
        float tall = aBlade.x * grown;
        float wind = (0.15 + atmoGust(rootAt.xz) * 0.9 + 0.12 * sin(uAtmo[0].w * 6.0 + aBase.w * 9.0)) * uAtmo[2].w * 0.55;
        vec2 lean = facing * aBlade.z + vec2(0.85, 0.5) * wind;
        float t2 = position.y * position.y;
        // 遠處的草葉加寬，數量看起來才不會變少
        wp.xyz = aBase.xyz;
        wp.xz += vec2(-facing.y, facing.x) * position.x * aBlade.y * (1.0 + away * 0.035) + lean * t2 * tall;
        wp.y += position.y * tall * (1.0 - 0.32 * min(dot(lean, lean), 1.0) * position.y) - 0.03;
        vBlade = vec2(position.y, aBlade.w);`
            : ''
        }
        wp = modelMatrix * wp;
        ${
          kind === 'tree' || kind === 'grass'
            ? /* glsl */ `
        ${range ? `{ vec3 origin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz; wp.xyz = mix(origin, wp.xyz, smoothstep(${range.toFixed(1)}, ${(range * 0.75).toFixed(1)}, distance(origin, cameraPosition))); }` : ''}
        // 風：大尺度的波浪加上小幅抖動，只有離地的部分會動
        float bend = max(position.y, 0.0) * ${kind === 'grass' ? '0.36' : '0.014'} * uAtmo[2].w;
        wp.xz += vec2(0.85, 0.5) * bend * (atmoGust(wp.xz) * 1.5 + 0.2 * sin(dot(wp.xz, vec2(0.43, -0.31)) - uAtmo[0].w * 3.7));`
            : ''
        }
        vWPos = wp.xyz;
        vec3 wNor = normalize(mat3(modelMatrix) * wn);
        vUp = wNor.y;
        ${ground || rock ? 'vWNor = wNor;' : ''}
        ${kind === 'road' ? 'vIce = ice;' : ''}
        ${kind === 'decal' ? 'vGloss = gloss;' : ''}
        ${asphalt ? 'vRoad = vec2(uv.x - 5.6, uv.y);' : ''}
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;`,
      )
      // 陰影座標要用風吹過、面向鏡頭之後的位置
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0\n worldPosition = wp;\n#endif');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        ${both}
        ${asphalt ? 'uniform sampler2D uGrain, uCracks;' : ''}
        ${ground ? 'uniform sampler2D uSoil, uRock;' : rock ? 'uniform sampler2D uRock;' : ''}
        float puddle, iced;`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float wn1 = atmoNoise(vWPos.xz * 0.55);
        float wn2 = atmoNoise(vWPos.xz * 3.1);
        ${asphalt ? ASPHALT(asphalt.parallax) : ''}
        ${ground ? GROUND : ''}
        ${
          rock
            ? /* glsl */ `
        float turn = smoothstep(0.35, 0.65, abs(vWNor.x) / (abs(vWNor.x) + abs(vWNor.z) + 0.001));
        vec4 face = mix(texture2D(uRock, vWPos.xy * 0.45), texture2D(uRock, vWPos.zy * 0.45), turn);
        // 近看時疊上更細的一層，表面才有顆粒
        vec4 grit = mix(texture2D(uRock, vWPos.xy * 2.6), texture2D(uRock, vWPos.zy * 2.6), turn);
        diffuseColor.rgb *= (0.55 + 0.7 * face.r) * (0.55 + 0.7 * face.a) * (0.72 + 0.5 * grit.r);
        // 頂面長著地衣與苔
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.14, 0.05), smoothstep(0.6, 0.95, vUp) * smoothstep(0.45, 0.65, wn2 * 0.5 + wn1 * 0.5) * 0.7);`
            : ''
        }
        ${
          beads
            ? /* glsl */ `
        // 標線：車輪壓過的地方磨掉，露出底下的柏油
        float worn = smoothstep(0.5, 0.78, atmoNoise(vWPos.xz * 1.7) * 0.45 + atmoNoise(vWPos.xz * 9.0) * 0.35 + atmoNoise(vWPos.xz * 0.12) * 0.4);
        diffuseColor.rgb = mix(diffuseColor.rgb * (0.8 + 0.25 * wn2), vec3(0.085, 0.083, 0.08), worn * 0.85);`
            : ''
        }
        ${
          kind === 'ground'
            ? 'diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.75, 1.28, 0.7), uAtmo[3].w * step(diffuseColor.b, diffuseColor.g * 0.75));'
            : ''
        }
        ${ground ? 'diffuseColor.rgb *= 1.0 + (atmoGust(vWPos.xz) - 0.5) * 0.3 * uAtmo[2].w * step(diffuseColor.b, diffuseColor.g * 0.75);' : ''}
        ${
          kind === 'blade'
            ? /* glsl */ `
        diffuseColor.rgb = mix(vec3(0.055, 0.09, 0.024), mix(vec3(0.17, 0.27, 0.065), vec3(0.33, 0.33, 0.13), vBlade.y * vBlade.y), vBlade.x);
        // 逆光時葉片透光
        diffuseColor.rgb *= 1.0 + 1.1 * vBlade.x * pow(max(dot(normalize(vWPos - cameraPosition), uAtmo[0].xyz), 0.0), 4.0);`
            : ''
        }
        ${grass ? 'diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.7, 1.2, 0.65), uAtmo[3].w);' : ''}
        puddle = smoothstep(0.42, 0.72, atmoNoise(vWPos.xz * 0.23) * 0.7 + wn1 * 0.3);
        diffuseColor.rgb *= 1.0 - uAtmo[3].x * ${road ? '(0.38 + 0.2 * puddle)' : '0.22'};
        float snowLine = smoothstep(0.0, 1.0, (vWPos.y - uAtmo[5].x) / uAtmo[5].y + (wn1 - 0.5) * 0.3);
        ${kind === 'road' ? 'iced = clamp(vIce * uAtmo[3].z * snowLine * (0.65 + 0.7 * wn1), 0.0, 1.0);\n diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.5, 0.56), iced * 0.6);' : 'iced = 0.0;'}
        float snowCover = uAtmo[3].y * snowLine * ${
          road ? '0.42 * smoothstep(0.5, 0.75, wn1 * 0.6 + wn2 * 0.4)' : kind === 'blade' ? 'smoothstep(0.2, 0.9, vBlade.x + wn2 * 0.3) * 0.8' : plant ? 'smoothstep(0.1, 0.7, vUp + wn2 * 0.3) * 0.85' : 'smoothstep(0.4, 0.75, vUp + (wn1 - 0.5) * 0.35)'
        }${ground ? ' * smoothstep(-420.0, -60.0, vWPos.y + wn1 * 60.0)' : ''};
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.95), snowCover);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        ${asphalt ? 'roughnessFactor = clamp(0.95 - 0.16 * track - 0.12 * stone.r + 0.1 * split, 0.3, 1.0);' : ''}
        ${kind === 'decal' ? 'roughnessFactor = vGloss;' : ''}
        ${ground ? 'roughnessFactor = mix(1.0, 0.82, rocky);' : ''}
        roughnessFactor = mix(roughnessFactor, ${road ? 'mix(0.32, 0.05, puddle)' : 'roughnessFactor * 0.6'}, uAtmo[3].x);
        roughnessFactor = mix(roughnessFactor, 0.09, iced);`,
      );
    if (asphalt)
      s.fragmentShader = s.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\n normal = normalize(normal + mat3(viewMatrix) * (rT * roadBump.x + rB * roadBump.y) * (1.0 - 0.85 * max(uAtmo[3].x * puddle, iced)));',
      );
    if (ground) s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = normalize(mat3(viewMatrix) * landNormal);');
    // 草葉兩面受光相同，背面不翻轉法線
    if (plant) s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vNormal);');
    if (rock)
      s.fragmentShader = s.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\n normal = normalize(normal + mat3(viewMatrix) * vec3((face.g * 2.0 - 1.0) * (1.0 - turn), face.b * 2.0 - 1.0, (face.g * 2.0 - 1.0) * turn) * 0.75 + mat3(viewMatrix) * vec3((grit.g - 0.5) * (1.0 - turn), grit.b - 0.5, (grit.g - 0.5) * turn) * 0.7);',
      );
    if (beads)
      // 標線裡的玻璃珠把車燈的光反射回車子的方向
      s.fragmentShader = s.fragmentShader.replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        #if NUM_SPOT_LIGHTS > 0
          IncidentLight beam;
          vec3 bounced = vec3(0.0);
          #pragma unroll_loop_start
          for (int i = 0; i < NUM_SPOT_LIGHTS; i ++) {
            getSpotLightInfo(spotLights[i], geometryPosition, beam);
            bounced += beam.color * pow(max(dot(beam.direction, geometryViewDir), 0.0), 20.0);
          }
          #pragma unroll_loop_end
          reflectedLight.directDiffuse += bounced * diffuseColor.rgb * (0.22 + 0.9 * step(0.72, atmoHash(floor(vWPos.xz * 180.0)))) * (1.0 - uAtmo[3].x * 0.6);
        #endif`,
      );
    if (kind === 'road' || kind === 'paint')
      s.fragmentShader = s.fragmentShader.replace(
        '#include <opaque_fragment>',
        '#include <opaque_fragment>\n gl_FragColor.a = 1.0 - max(uAtmo[3].x * mix(0.45, 1.0, puddle), iced * 0.7);',
      );
  };
  mat.customProgramCacheKey = () => `weathered-${kind}-${asphalt ? (asphalt.parallax ? 2 : 1) : 0}${ground ? 1 : 0}${rock ? 1 : 0}${beads ? 1 : 0}-${range}`;
  return mat;
}
