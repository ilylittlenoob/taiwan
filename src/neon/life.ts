import * as THREE from 'three';
import { clamp, rng } from '../core/math';
import type { Quality } from '../core/quality';
import { weathered } from '../env/atmosphere';
import { CURB, GATE } from './layout';
import { ADD, NEON_PARS, type NeonUniforms } from './materials';
import { at, hex, Mesh, shift, WORLD, type V3 } from './mesh';
import type { NeonPlan } from './plan';

export function geometryOf(m: Mesh): THREE.BufferGeometry {
  const a = m.arrays;
  const g = new THREE.BufferGeometry();
  const half = (v: Float32Array) => {
    const out = new Uint16Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = THREE.DataUtils.toHalfFloat(clamp(v[i], -65000, 65000));
    return out;
  };
  // 法線與顏色用較小的格式：整條街約一百萬個三角形，頂點資料少四成
  const normal = new Int8Array((a.normal.length / 3) * 4);
  for (let i = 0; i < a.normal.length / 3; i++) for (let c = 0; c < 3; c++) normal[i * 4 + c] = Math.round(a.normal[i * 3 + c] * 127);
  const color = new Float32Array((a.color.length / 3) * 4).fill(1);
  for (let i = 0; i < a.color.length / 3; i++) color.set(a.color.subarray(i * 3, i * 3 + 3), i * 4);
  const packed = new THREE.InterleavedBuffer(normal, 4);
  g.setAttribute('position', new THREE.BufferAttribute(a.position, 3));
  g.setAttribute('normal', new THREE.InterleavedBufferAttribute(packed, 3, 0, true));
  g.setAttribute('uv', new THREE.BufferAttribute(a.uv, 2));
  // three 只看這個記號分辨半精度浮點數與整數
  const tint = Object.assign(new THREE.InterleavedBuffer(half(color), 4), { isFloat16BufferAttribute: true });
  g.setAttribute('color', new THREE.InterleavedBufferAttribute(tint, 3, 0));
  g.setAttribute('extra', new THREE.Float16BufferAttribute(half(a.extra), 4));
  g.setIndex(new THREE.BufferAttribute(a.vertexCount < 65536 ? new Uint16Array(a.index) : a.index, 1));
  return g;
}

/** 行人：身體、頭、會擺動的手腳。extra.y：1、-1 左右腳，2、-2 左右手 */
function person(): Mesh {
  const m = new Mesh();
  const limb = (x: number, y0: number, y1: number, r0: number, r1: number, id: number, c: number) => {
    m.paint(hex(c), 'smooth');
    m.extra[1] = id;
    m.lathe(shift(WORLD, x, y0, 0), 0, 0, [[r0 * 0.7, 0], [r0, 0.04], [r1, y1 - y0]], 7);
  };
  for (const s of [1, -1]) {
    limb(0.09 * s, 0.02, 0.86, 0.055, 0.085, s, 0x1c2026);
    m.paint(hex(0x0c0d10), 'smooth');
    m.extra[1] = s;
    m.slab(WORLD, 0.09 * s - 0.05, 0.09 * s + 0.05, 0, 0.09, -0.09, 0.17, 0.02);
  }
  // 外套：下襬寬一點，顏色由實例決定
  m.paint([1, 1, 1], 'smooth');
  m.lathe(WORLD, 0, 0, [[0.19, 0.68], [0.21, 0.72], [0.17, 1.02], [0.2, 1.3], [0.19, 1.42], [0.07, 1.5]], 12);
  limb(-0.23, 0.82, 1.4, 0.045, 0.06, -2, 0xffffff);
  // 右手舉著傘
  m.paint([1, 1, 1], 'smooth');
  m.tube([at(WORLD, 0.2, 1.38, 0), at(WORLD, 0.26, 1.14, 0.1), at(WORLD, 0.16, 1.26, 0.27)], 0.05, 6);
  m.paint(hex(0xb98a68), 'smooth');
  m.lathe(WORLD, 0, 0, [[0.055, 1.48], [0.06, 1.53], [0.098, 1.6], [0.105, 1.67], [0.085, 1.75], [0.02, 1.79]], 10);
  m.paint(hex(0x14100e), 'smooth');
  m.lathe(shift(WORLD, 0, 0, -0.018), 0, 0, [[0.108, 1.63], [0.115, 1.7], [0.09, 1.78], [0.02, 1.815]], 10);
  return m;
}
/** 雨傘：八片傘面、發光的傘柄 */
function umbrella(): [Mesh, Mesh] {
  const [cloth, rod] = [new Mesh(), new Mesh()];
  cloth.paint([1, 1, 1], 'smooth');
  const top = (u: number, v: number): V3 => {
    const a = u * Math.PI * 2;
    const seg = Math.abs((((u * 8) % 1) + 1) % 1 - 0.5) * 2;
    const r = v * 0.58 * (0.94 + 0.06 * seg);
    return [0.16 + Math.cos(a) * r, 2.22 - v * v * 0.24 + (1 - seg) * v * v * 0.035, 0.27 + Math.sin(a) * r];
  };
  cloth.surface(top, 32, 5, [1, 1], true);
  cloth.surface((u, v) => {
    const p = top(u, v);
    return [p[0], p[1] - 0.008, p[2]];
  }, 32, 5);
  rod.paint([1, 1, 1], 'smooth');
  rod.tube([at(WORLD, 0.16, 1.2, 0.27), at(WORLD, 0.16, 2.3, 0.27)], 0.013, 6, true);
  return [cloth, rod];
}
/** 飛行車：車身與前後燈（車頭朝 +Z） */
function flyer(): [Mesh, Mesh] {
  const [body, lights] = [new Mesh(), new Mesh()];
  body.paint(hex(0x363c46), 'smooth');
  body.surface((u, v) => {
    const [a, t] = [u * Math.PI * 2, v];
    const w = Math.sin(Math.PI * (0.06 + t * 0.9)) ** 0.5;
    return [Math.cos(a) * 1.0 * w, Math.sin(a) * 0.5 * w + 0.1, -2.4 + t * 4.8];
  }, 14, 10, [1, 1], true);
  for (const s of [1, -1]) {
    lights.paint(hex(0xe8f4ff, 9));
    lights.box(WORLD, 0.35 * s - 0.2, 0.35 * s + 0.2, 0.02, 0.14, 2.1, 2.3);
    lights.paint(hex(0xff2010, 6));
    lights.box(WORLD, 0.4 * s - 0.28, 0.4 * s + 0.28, 0.08, 0.18, -2.25, -2.12, 'flrtub');
    lights.paint(hex(0x30c8ff, 2.5));
    lights.box(WORLD, 0.75 * s - 0.1, 0.75 * s + 0.1, -0.4, -0.36, -1.4, 1.2, 'flrtub');
  }
  return [body, lights];
}

const COATS = [0x1a1d24, 0x24323e, 0x3c2430, 0x4a4438, 0x202c26, 0x5a1c24, 0x6a6e74, 0x1c2a4a];
const BROLLY = [0x101318, 0x18222c, 0x4a1420, 0x122c3c, 0x3a3c40, 0x5a3a10, 0x1c1430];
const SHAFT = [0x18e0ff, 0xff2a9d, 0xffa030, 0x8a4dff, 0xdfeaff];

interface Walker {
  a: V3;
  b: V3;
  length: number;
  t: number;
  dir: 1 | -1;
  v: number;
  umbrella: boolean;
}

/** 街上會動的東西：行人與雨傘、蒸氣、水花、空中交通、光束、環繞城樓的全息鯉魚 */
export class NeonLife {
  readonly root = new THREE.Group();
  /** 有真正形狀、要畫影子的 */
  readonly movers = new THREE.Group();
  private readonly people: THREE.InstancedMesh;
  private readonly cloth: THREE.InstancedMesh;
  private readonly rods: THREE.InstancedMesh;
  private readonly walkers: Walker[] = [];
  private readonly flyers: THREE.InstancedMesh[] = [];
  private readonly paths: { p: V3[]; s: number[]; length: number; v: number; lane: number; t: number; size: number }[] = [];
  private readonly splash: THREE.Mesh | null = null;
  private readonly uniforms: { uTime: { value: number }; uRain: { value: number }; uDamp: { value: number } };
  private time = 0;

  constructor(plan: NeonPlan, q: Quality, U: NeonUniforms) {
    const r = rng(777);
    this.uniforms = { uTime: { value: 0 }, uRain: U.uRain, uDamp: { value: 1 } };
    const cloth = (o: THREE.MeshStandardMaterialParameters, legs: boolean) => {
      const { roughness, ...rest } = o;
      const mat = weathered(q.cheapMaterials ? new THREE.MeshLambertMaterial(rest) : new THREE.MeshStandardMaterial({ roughness, ...rest }), 'object');
      if (!legs) return mat;
      const compile = mat.onBeforeCompile;
      mat.onBeforeCompile = (s, gl) => {
        compile.call(mat, s, gl);
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 extra;').replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
          if (extra.y != 0.0) {
            // 腳步由走過的距離決定，不會滑步
            float stride = sin((instanceMatrix[3].x + instanceMatrix[3].z) * 4.4 + instanceMatrix[3].y * 3.0);
            bool arm = abs(extra.y) > 1.5;
            float hip = arm ? 1.4 : 0.86;
            float a = stride * sign(extra.y) * (arm ? 0.45 : 0.5);
            float down = hip - transformed.y;
            transformed.z += sin(a) * down;
            transformed.y = hip - cos(a) * down + (transformed.y < 0.1 ? max(0.0, a) * 0.12 : 0.0);
          }`);
      };
      mat.customProgramCacheKey = () => 'neon-person';
      return mat;
    };
    // 每段路一到三個人，依畫質減量
    const share = 0.25 + 0.75 * q.props;
    for (const w of plan.walks)
      for (let i = 0; i < 2; i++) {
        if (r() > 0.62 * share) continue;
        const length = Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]);
        this.walkers.push({ a: w.a, b: w.b, length, t: r() * length, dir: r() < 0.5 ? 1 : -1, v: 0.8 + r() * 0.7, umbrella: w.umbrella });
      }
    const n = Math.max(1, this.walkers.length);
    const inst = (g: THREE.BufferGeometry, m: THREE.Material, count: number, shadow: boolean) => {
      const o = new THREE.InstancedMesh(g, m, count);
      o.castShadow = shadow;
      o.receiveShadow = shadow;
      o.frustumCulled = false;
      return o;
    };
    this.people = inst(geometryOf(person()), cloth({ vertexColors: true, roughness: 0.7 }, true), n, true);
    const [top, rod] = umbrella().map(geometryOf);
    this.cloth = inst(top, cloth({ vertexColors: true, roughness: 0.35 }, false), n, true);
    this.rods = inst(rod, new THREE.MeshBasicMaterial({ vertexColors: true }), n, false);
    const c = new THREE.Color();
    this.walkers.forEach((_, i) => {
      this.people.setColorAt(i, c.setHex(COATS[Math.floor(r() * COATS.length)]).multiplyScalar(0.6 + r() * 0.8));
      this.cloth.setColorAt(i, c.setHex(BROLLY[Math.floor(r() * BROLLY.length)]).multiplyScalar(1.3));
      this.rods.setColorAt(i, c.setHex(SHAFT[Math.floor(r() * SHAFT.length)]).multiplyScalar(3));
    });
    this.movers.add(this.people, this.cloth, this.rods);

    // 空中交通：第一條是高架道路，其餘在樓與樓之間
    plan.flights.forEach((p, k) => {
      const s = [0];
      for (let i = 1; i < p.length; i++) s.push(s[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1], p[i][2] - p[i - 1][2]));
      const count = Math.round((k ? 9 : 7) * (0.35 + 0.65 * q.traffic));
      for (let i = 0; i < count; i++) for (const lane of [1, -1]) this.paths.push({ p, s, length: s[s.length - 1], v: (k ? 21 : 13) + r() * 8, lane: lane * (k ? 5 + r() * 3 : 2), t: ((i + r() * 0.6) / count) * s[s.length - 1], size: k ? 1 + r() * 0.7 : 0.95 });
    });
    const [hull, lights] = flyer().map(geometryOf);
    this.flyers.push(inst(hull, cloth({ vertexColors: true, roughness: 0.3 }, false), this.paths.length, false), inst(lights, new THREE.MeshBasicMaterial({ vertexColors: true }), this.paths.length, false));
    this.root.add(this.movers, ...this.flyers);

    this.root.add(this.steam(plan, q, U));
    if (q.rainDrops > 2000) this.root.add((this.splash = this.splashes(Math.round(q.rainDrops * 0.22), U)));
    this.root.add(this.beams(), this.koi(q));
  }

  /** 地面與攤販的蒸氣：面向鏡頭的薄片，顏色取自該處的燈光 */
  private steam(plan: NeonPlan, q: Quality, U: NeonUniforms): THREE.Mesh {
    const puffs = q.particles > 0.6 ? 7 : q.particles > 0.3 ? 4 : 2;
    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.attributes = { position: base.attributes.position, uv: base.attributes.uv };
    const list = plan.steam;
    const data = new Float32Array(list.length * puffs * 4);
    list.forEach((p, i) => {
      for (let k = 0; k < puffs; k++) data.set([...p, k / puffs + ((i * 0.37) % 1)], (i * puffs + k) * 4);
    });
    g.setAttribute('at', new THREE.InstancedBufferAttribute(data, 4));
    g.instanceCount = list.length * puffs;
    const mat = new THREE.ShaderMaterial({
      ...ADD,
      side: THREE.DoubleSide,
      uniforms: { ...this.uniforms, uNeonTex: U.uNeonTex, uNeonVol: U.uNeonVol, uNeonSpot: U.uNeonSpot, uNeonPer: U.uNeonPer, uWind: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec4 at;
        uniform highp sampler3D uNeonVol;
        uniform float uTime, uWind;
        varying vec2 vUv2;
        varying vec4 vTone;
        varying float vSeed;
        ${NEON_PARS.slice(NEON_PARS.indexOf('vec3 neonVolume'), NEON_PARS.indexOf('// 壞掉的燈管'))}
        void main() {
          float life = fract(uTime * 0.16 + at.w);
          float street = step(at.y, 0.1);
          vSeed = fract(at.w * 7.31 + at.x);
          float size = mix(0.35, 1.15, life) * mix(1.0, 1.9, street);
          vec3 p = at.xyz + vec3(0.0, life * mix(1.7, 2.9, street), 0.0);
          p.xz += vec2(0.85, 0.5) * uWind * life * life * 1.3 + (vec2(fract(vSeed * 17.0), fract(vSeed * 31.0)) - 0.5) * 0.4 * life;
          float d = distance(p, cameraPosition);
          size *= step(d, 75.0);
          vec4 v = viewMatrix * vec4(p, 1.0);
          v.xy += position.xy * size * vec2(1.0, 1.25);
          vUv2 = uv;
          vTone = vec4(neonVolume(p + vec3(0.0, 0.6, 0.0)) * 0.11 + 0.006, sin(3.1416 * min(1.0, life * 1.05)) * smoothstep(75.0, 45.0, d) * smoothstep(0.5, 2.5, -v.z));
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv2;
        varying vec4 vTone;
        varying float vSeed;
        float h(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
        float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          vec2 q = vUv2 - 0.5;
          float r = 1.0 - smoothstep(0.1, 0.5, length(q));
          vec2 s = vUv2 * 3.2 + vSeed * 40.0 - vec2(0.0, uTime * 0.35);
          float a = r * smoothstep(0.3, 0.8, n(s) * 0.6 + n(s * 2.3) * 0.4);
          gl_FragColor = vec4(vTone.rgb * a * vTone.a, 1.0);
        }`,
    });
    const m = new THREE.Mesh(g, mat);
    m.frustumCulled = false;
    m.renderOrder = 30;
    base.dispose();
    return m;
  }

  /** 雨打在地上濺起的水花，只在鏡頭附近 */
  private splashes(count: number, U: NeonUniforms): THREE.Mesh {
    const r = rng(55);
    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.attributes = { position: base.attributes.position, uv: base.attributes.uv };
    g.setAttribute('at', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 3 }, r), 3));
    g.instanceCount = count;
    const mat = new THREE.ShaderMaterial({
      ...ADD,
      uniforms: { ...this.uniforms, uNeonVol: U.uNeonVol },
      vertexShader: /* glsl */ `
        attribute vec3 at;
        uniform highp sampler3D uNeonVol;
        uniform float uTime, uRain;
        varying vec2 vUv2;
        varying vec4 vTone;
        ${NEON_PARS.slice(NEON_PARS.indexOf('vec3 neonVolume'), NEON_PARS.indexOf('// 壞掉的燈管'))}
        void main() {
          float t = uTime * 2.6 + at.z * 17.0;
          float life = fract(t);
          vec2 jump = fract(at.xy + floor(t) * vec2(0.7548777, 0.5698403));
          vec2 p = mod(jump * 30.0 - cameraPosition.xz, 30.0) - 15.0 + cameraPosition.xz;
          float size = mix(0.025, 0.065, life) * step(at.z, uRain);
          vec4 v = viewMatrix * vec4(p.x, 0.03, p.y, 1.0);
          v.xy += (position.xy + vec2(0.0, 0.5)) * size * vec2(1.5, 1.0);
          vUv2 = uv;
          vTone = vec4(neonVolume(vec3(p.x, 0.8, p.y)) * 0.22 + 0.01, (1.0 - life) * smoothstep(15.0, 9.0, distance(p, cameraPosition.xz)));
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv2;
        varying vec4 vTone;
        void main() {
          // 皇冠形的水花：兩側往外翹
          float x = abs(vUv2.x - 0.5) * 2.0;
          float a = smoothstep(0.22, 0.0, abs(vUv2.y - x * x * 0.8 - 0.06)) * smoothstep(1.0, 0.7, x);
          gl_FragColor = vec4(vTone.rgb * a * vTone.a * 1.3, 1.0);
        }`,
    });
    const m = new THREE.Mesh(g, mat);
    m.frustumCulled = false;
    m.renderOrder = 31;
    base.dispose();
    return m;
  }

  /** 城門兩側打向天空的探照燈 */
  private beams(): THREE.Group {
    const group = new THREE.Group();
    const L = 190;
    const g = new THREE.CylinderGeometry(6, 0.35, L, 20, 1, true).translate(0, L / 2, 0);
    [[-7, 9, 0x18e0ff], [-7, -11, 0x18e0ff], [20, 14, 0xff2a9d], [18, -16, 0xffa030]].forEach(([dx, dz, c], i) => {
      const mat = new THREE.ShaderMaterial({
        ...ADD,
        side: THREE.DoubleSide,
        uniforms: { ...this.uniforms, uTint: { value: new THREE.Color(c) } },
        vertexShader: `varying vec3 vN, vV; varying float vH;
          void main() { vec4 v = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -v.xyz; vH = position.y / ${L.toFixed(1)}; gl_Position = projectionMatrix * v; }`,
        fragmentShader: `uniform vec3 uTint; uniform float uDamp; varying vec3 vN, vV; varying float vH;
          void main() { float rim = pow(abs(dot(normalize(vN), normalize(vV))), 2.5); gl_FragColor = vec4(uTint * rim * pow(clamp(1.0 - vH, 0.0, 1.0), 1.7) * 0.085 * uDamp, 1.0); }`,
      });
      const m = new THREE.Mesh(g, mat);
      m.position.set(GATE.x + dx, CURB, GATE.z + dz);
      m.userData.phase = i * 1.9;
      m.renderOrder = 29;
      m.frustumCulled = false;
      group.add(m);
    });
    group.name = 'beams';
    return group;
  }

  /** 兩尾全息鯉魚繞著城樓游 */
  private koi(q: Quality): THREE.Mesh {
    const fish = new Mesh();
    fish.paint([1, 1, 1], 'smooth');
    const seg = q.neonDetail ? 40 : 18;
    // 身體：u 繞一圈、v 由頭到尾
    fish.surface((u, v) => {
      const a = u * Math.PI * 2;
      const w = Math.max(0.02, Math.sin(Math.PI * Math.min(1, v * 0.93 + 0.05)) ** 0.75 * (1 - v * 0.35));
      return [Math.cos(a) * 0.95 * w, Math.sin(a) * 1.35 * w, 4.4 - v * 8];
    }, 20, seg, [1, 1]);
    const fin = (p: [V3, V3, V3, V3]) => {
      fish.quad(p);
    };
    fish.surface((u, v) => [0, (v - 0.5) * (0.5 + u * 3.6) + Math.sin(u * 2) * 0.1, -3.2 - u * (2.4 + 1.1 * Math.abs(v - 0.5) * 2)], 10, 8, [0.3, 1]);
    for (const s of [1, -1]) fin([[0.7 * s, -0.5, 2.2], [0.7 * s, -0.5, 1.2], [2.3 * s, -0.9, -0.1], [2.1 * s, -0.8, 0.9]]);
    fin([[0, 1.1, 1.6], [0, 0.95, -1.4], [0, 1.9, -1.5], [0, 2.1, 0.8]]);
    const mat = new THREE.ShaderMaterial({
      ...ADD,
      side: THREE.DoubleSide,
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vN, vV, vP;
        varying float vId;
        void main() {
          vId = float(gl_InstanceID);
          float side = vId * 3.14159;
          // 沿著圓周游：身體順著路徑彎曲，尾巴擺動
          float wag = sin(uTime * 2.4 + position.z * 0.75 + side) * (0.1 + 0.13 * max(0.0, 3.5 - position.z) * 0.35);
          float R = 13.5 + vId * 1.5;
          float a = uTime * 0.16 + side - position.z / R;
          vec3 p = vec3(cos(a) * (R + position.x + wag), 12.0 + vId * 3.4 + position.y + sin(uTime * 0.4 + side + position.z * 0.12) * 1.2, sin(a) * (R + position.x + wag));
          vec3 n = vec3(cos(a) * normal.x - sin(a) * normal.z, normal.y, sin(a) * normal.x + cos(a) * normal.z);
          vec4 v = modelViewMatrix * vec4(p, 1.0);
          vN = normalMatrix * n; vV = -v.xyz; vP = position;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vN, vV, vP;
        varying float vId;
        float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main() {
          float rim = pow(clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 1.6);
          // 鱗片與紅白花紋
          vec2 s = vec2(vP.z * 2.4 + 0.5 * mod(floor(vP.y * 3.2), 2.0), vP.y * 3.2);
          vec2 g = fract(s) - vec2(0.2, 0.5);
          float scale = smoothstep(0.08, 0.0, abs(length(g) - 0.45));
          float blot = smoothstep(0.1, 0.35, sin(vP.z * 1.3 + vId * 2.0) * 0.6 + sin(vP.y * 2.0 + vP.z * 0.5) * 0.4);
          vec3 c = mix(vec3(0.3, 0.75, 1.0), vId < 0.5 ? vec3(1.0, 0.18, 0.1) : vec3(1.0, 0.12, 0.6), blot);
          float scan = 0.7 + 0.3 * sin(gl_FragCoord.y * 1.6 - uTime * 6.0);
          gl_FragColor = vec4(c * (rim * 0.85 + scale * 0.2 + 0.05) * scan * 0.75, 1.0);
        }`,
    });
    const o = new THREE.InstancedMesh(geometryOf(fish), mat, 2);
    o.position.set(GATE.x, CURB, GATE.z);
    o.frustumCulled = false;
    o.renderOrder = 32;
    for (let i = 0; i < 2; i++) o.setMatrixAt(i, new THREE.Matrix4());
    return o;
  }

  /** wind：風力；rain、haze：雨勢與水氣（光束只在有水氣時明顯） */
  update(dt: number, wind: number, rain: number, haze: number, player: THREE.Vector3 | null): void {
    this.time += dt;
    this.uniforms.uTime.value = this.time;
    this.uniforms.uDamp.value = 0.35 + haze * 1.3;
    if (this.splash) this.splash.visible = rain > 0.03;
    const m = new THREE.Matrix4();
    const turn = new THREE.Quaternion();
    const e = new THREE.Euler();
    const one = new THREE.Vector3(1, 1, 1);
    const pos = new THREE.Vector3();
    const none = new THREE.Matrix4().makeScale(0, 0, 0);
    this.walkers.forEach((w, i) => {
      const [dx, dz] = [(w.b[0] - w.a[0]) / w.length, (w.b[2] - w.a[2]) / w.length];
      // 車子靠近時停下來
      const near = player && Math.hypot(player.x - w.a[0] - dx * w.t, player.z - w.a[2] - dz * w.t) < 3.2;
      if (!near) w.t += w.dir * w.v * dt;
      if (w.t < 0 || w.t > w.length) {
        w.t = clamp(w.t, 0, w.length);
        w.dir = -w.dir as 1 | -1;
      }
      const side = w.dir * 0.28;
      pos.set(w.a[0] + dx * w.t - dz * side, CURB, w.a[2] + dz * w.t + dx * side);
      const yaw = Math.atan2(dx * w.dir, dz * w.dir);
      turn.setFromEuler(e.set(0, yaw, 0));
      this.people.setMatrixAt(i, m.compose(pos, turn, one));
      if (!w.umbrella || rain < 0.02) {
        this.cloth.setMatrixAt(i, none);
        this.rods.setMatrixAt(i, none);
        return;
      }
      // 傘迎著風傾斜，陣風來時晃動
      const gust = (0.05 + 0.04 * Math.sin(this.time * 2.3 + i * 1.7)) * wind;
      turn.setFromEuler(e.set(gust * Math.cos(yaw) * 0.5, yaw, gust * Math.sin(yaw) * 0.85));
      m.compose(pos, turn, one);
      this.cloth.setMatrixAt(i, m);
      this.rods.setMatrixAt(i, m);
    });
    for (const o of [this.people, this.cloth, this.rods]) o.instanceMatrix.needsUpdate = true;

    this.paths.forEach((f, i) => {
      f.t = (f.t + f.v * dt) % f.length;
      const t = f.lane > 0 ? f.t : f.length - f.t;
      let k = 1;
      while (k < f.s.length - 1 && f.s[k] < t) k++;
      const u = (t - f.s[k - 1]) / (f.s[k] - f.s[k - 1]);
      const [a, b] = [f.p[k - 1], f.p[k]];
      const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
      const [dx, dz] = [(b[0] - a[0]) / l, (b[2] - a[2]) / l];
      // 靠右行駛
      pos.set(a[0] + (b[0] - a[0]) * u - dz * Math.abs(f.lane) * Math.sign(f.lane), a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u + dx * Math.abs(f.lane) * Math.sign(f.lane));
      turn.setFromEuler(e.set(0, Math.atan2(dx * Math.sign(f.lane), dz * Math.sign(f.lane)), 0));
      m.compose(pos, turn, one.setScalar(f.size));
      for (const o of this.flyers) o.setMatrixAt(i, m);
    });
    for (const o of this.flyers) o.instanceMatrix.needsUpdate = true;
    for (const b of this.root.getObjectByName('beams')!.children) {
      const p = b.userData.phase as number;
      b.rotation.set(0.22 * Math.sin(this.time * 0.11 + p), 0, 0.26 * Math.cos(this.time * 0.13 + p));
    }
  }
}
