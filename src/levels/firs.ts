import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from '../core/math';
import { weathered } from '../env/atmosphere';

/** 台灣冷杉的高精度模型與遠景 impostor */

const VIEWS = 8;
/** impostor 涵蓋的寬與高（公尺，未縮放） */
const SPAN: [number, number] = [4.6, 11];

/** 一枝冷杉枝條：中央枝幹與兩側羽狀排列的針葉 */
function branchTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  const r = rng(31);
  g.lineCap = 'round';
  const twig = (x: number, y: number, a: number, len: number, depth: number) => {
    const [ex, ey] = [x + Math.cos(a) * len, y + Math.sin(a) * len];
    g.strokeStyle = '#4b3a2a';
    g.lineWidth = depth ? 2 : 5;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(ex, ey);
    g.stroke();
    const n = Math.round(len / 2.6);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const [px, py] = [x + (ex - x) * t, y + (ey - y) * t];
      if (!depth && i % 5 === 0) for (const s of [-1, 1]) twig(px, py, a + s * (0.85 - t * 0.3), len * 0.46 * (1.15 - t * 0.85), 1);
      for (const s of [-1, 1]) {
        const v = 70 + r() * 90;
        g.strokeStyle = `rgb(${v * 0.62},${v},${v * 0.6})`;
        g.lineWidth = 2.4;
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(px + Math.cos(a + s * 0.95) * 11, py + Math.sin(a + s * 0.95) * 11);
        g.stroke();
      }
    }
  };
  twig(128, 4, Math.PI / 2, 236, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** 尖塔形樹冠：一輪一輪的下垂枝條 */
function firGeometry(): THREE.BufferGeometry {
  const r = rng(63);
  const parts: THREE.BufferGeometry[] = [];
  const paint = (g: THREE.BufferGeometry, color: (y: number, i: number) => THREE.Color) => {
    const p = g.attributes.position;
    const c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) color(p.getY(i), i).toArray(c, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  };
  const trunk = new THREE.CylinderGeometry(0.03, 0.19, 10, 9, 4, true).translate(0, 4.8, 0);
  // 樹幹取貼圖中央的枝幹顏色
  const uv = trunk.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5, 0.95);
  parts.push(paint(trunk, () => new THREE.Color(1, 0.95, 0.9)));
  const rings = 21;
  for (let i = 0; i < rings; i++) {
    const t = i / (rings - 1);
    const y = 1.1 + t * 8.9;
    const length = (2.0 * (1 - t) ** 0.8 + 0.22) * (0.85 + r() * 0.25);
    const n = t > 0.85 ? 5 : 8;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + i * 0.9 + r() * 0.35;
      const l = length * (0.8 + r() * 0.35);
      const card = new THREE.PlaneGeometry(l * 0.95 + 0.18, l, 2, 2);
      const p = card.attributes.position;
      const normal = card.attributes.normal;
      const droop = 0.16 + (1 - t) * 0.2 + r() * 0.12;
      const rise = t > 0.8 ? 0.35 : 0.02;
      for (let v = 0; v < p.count; v++) {
        const out = p.getY(v) + l / 2;
        const side = p.getX(v);
        const s = out / l;
        const h = y + rise * out - droop * out * s - Math.abs(side) * 0.28;
        p.setXYZ(v, Math.cos(a) * out - Math.sin(a) * side, h, Math.sin(a) * out + Math.cos(a) * side);
        const nn = new THREE.Vector3(p.getX(v), 0.9, p.getZ(v)).normalize();
        normal.setXYZ(v, nn.x, nn.y, nn.z);
        card.attributes.uv.setY(v, 1 - s); // 貼圖的枝條根部在上緣
      }
      const tone = 0.85 + r() * 0.3;
      // 樹冠內側較暗
      parts.push(paint(card, (_y, v) => new THREE.Color().setScalar((0.32 + 0.68 * (1 - card.attributes.uv.getY(v))) * tone)));
    }
  }
  return mergeGeometries(parts.map((g) => g.toNonIndexed()))!;
}

export interface FirModels {
  near: { geometry: THREE.BufferGeometry; material: THREE.Material };
  far: { geometry: THREE.BufferGeometry; material: THREE.Material; depth: THREE.Material };
  dispose(): void;
}

export function buildFirs(gl: THREE.WebGLRenderer): FirModels {
  const geometry = firGeometry();
  const map = branchTexture();
  const near = weathered(new THREE.MeshStandardMaterial({ map, vertexColors: true, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.95 }), 'tree');

  // 從 8 個方向把同一棵樹畫進圖集
  const [w, h] = [160, 384];
  const target = new THREE.WebGLRenderTarget(w * VIEWS, h, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, colorSpace: THREE.LinearSRGBColorSpace });
  const scene = new THREE.Scene();
  const flat = new THREE.MeshBasicMaterial({ map, vertexColors: true, alphaTest: 0.35, side: THREE.DoubleSide });
  scene.add(new THREE.Mesh(geometry, flat));
  const cam = new THREE.OrthographicCamera(-SPAN[0] / 2, SPAN[0] / 2, SPAN[1], 0, 0.1, 40);
  const [oldTarget, oldColor, oldAlpha, oldAuto] = [gl.getRenderTarget(), gl.getClearColor(new THREE.Color()), gl.getClearAlpha(), gl.autoClear];
  gl.setClearColor(0x0c160d, 0);
  gl.setRenderTarget(target);
  gl.clear();
  gl.autoClear = false;
  for (let i = 0; i < VIEWS; i++) {
    const a = (i / VIEWS) * Math.PI * 2;
    cam.position.set(Math.sin(a) * 20, 0, Math.cos(a) * 20);
    cam.lookAt(0, 0, 0);
    target.viewport.set(w * i, 0, w, h);
    target.scissor.set(w * i, 0, w, h);
    target.scissorTest = true;
    target.texture.generateMipmaps = i === VIEWS - 1;
    gl.setRenderTarget(target);
    gl.render(scene, cam);
  }
  gl.setRenderTarget(oldTarget);
  gl.setClearColor(oldColor, oldAlpha);
  gl.autoClear = oldAuto;
  flat.dispose();

  const quad = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  /** 永遠面向目前的鏡頭（或陰影的光源），並挑選對應角度的那一格 */
  const face = (s: THREE.WebGLProgramParametersWithUniforms) => {
    s.vertexShader = s.vertexShader
      .replace('#include <uv_vertex>', '') // 需要先算出方向，移到下面一起做
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
        vec3 toward = normalize(vec3(viewMatrix[0][2], 0.0, viewMatrix[2][2]) + vec3(1e-5, 0.0, 0.0));
        vec3 across = vec3(toward.z, 0.0, -toward.x);
        vec3 columnX = instanceMatrix[0].xyz;
        float wide = length(columnX);
        float angle = atan(toward.x, toward.z) - atan(-columnX.z, columnX.x);
        float tile = mod(floor(angle / 6.2831853 * ${VIEWS}.0 + 0.5), ${VIEWS}.0);
        vMapUv = vec2((tile + uv.x) / ${VIEWS}.0, uv.y);
        vec3 objectNormal = vec3(0.0, 1.0, 0.0);
        vec3 faceNormal = normalize(across * position.x * 1.6 + toward * 0.55 + vec3(0.0, 0.5, 0.0));`,
      )
      .replace(
        '#include <defaultnormal_vertex>',
        'vec3 transformedNormal = mat3(viewMatrix) * faceNormal;',
      );
  };
  const standing = 'vec3 transformedAt = instanceMatrix[3].xyz + across * position.x * wide * ' + SPAN[0].toFixed(2) + ' + vec3(0.0, position.y * length(instanceMatrix[1].xyz) * ' + SPAN[1].toFixed(2) + ', 0.0);';

  const far = weathered(new THREE.MeshStandardMaterial({ map: target.texture, alphaTest: 0.4, roughness: 1, side: THREE.DoubleSide }), 'tree');
  const base = far.onBeforeCompile;
  far.onBeforeCompile = (s, r) => {
    base.call(far, s, r);
    face(s);
    s.vertexShader = s.vertexShader.replace('wp = modelMatrix * wp;', `${standing}\n wn = vec3(0.0, 0.75, 0.0) + toward * 0.3;\n wp = modelMatrix * vec4(transformedAt, 1.0);`);
  };
  far.customProgramCacheKey = () => 'fir-impostor';
  const depth = new THREE.MeshDepthMaterial({ map: target.texture, alphaTest: 0.4 });
  depth.onBeforeCompile = (s) => {
    face(s);
    s.vertexShader = s.vertexShader
      .replace('#include <begin_vertex>', `#include <beginnormal_vertex>\n#include <begin_vertex>`)
      .replace('#include <project_vertex>', `${standing}\n vec4 mvPosition = viewMatrix * modelMatrix * vec4(transformedAt, 1.0);\n gl_Position = projectionMatrix * mvPosition;`);
    face(s);
  };
  depth.customProgramCacheKey = () => 'fir-impostor-depth';
  return {
    near: { geometry, material: near },
    far: { geometry: quad, material: far, depth },
    dispose: () => {
      target.dispose();
      depth.dispose();
    },
  };
}
