import * as THREE from 'three';
import { rng } from '../core/math';

/**
 * 最亮的恆星 [赤經（時）, 赤緯（度）, 視星等, B−V 色指數]，J2000。
 * 其餘較暗的星以亂數產生，密度往銀河盤面集中。
 */
const BRIGHT: [number, number, number, number][] = [
  [6.752, -16.72, -1.46, 0], [6.399, -52.7, -0.74, 0.15], [14.261, 19.18, -0.05, 1.23], [18.616, 38.78, 0.03, 0], [5.278, 46, 0.08, 0.8],
  [5.242, -8.2, 0.13, -0.03], [7.655, 5.22, 0.34, 0.42], [5.919, 7.41, 0.5, 1.85], [1.629, -57.24, 0.46, -0.16], [14.064, -60.37, 0.61, -0.23],
  [19.846, 8.87, 0.76, 0.22], [12.443, -63.1, 0.76, -0.24], [4.599, 16.51, 0.86, 1.54], [16.49, -26.43, 0.96, 1.83], [13.42, -11.16, 0.97, -0.23],
  [7.755, 28.03, 1.14, 1], [22.961, -29.62, 1.16, 0.09], [20.69, 45.28, 1.25, 0.09], [12.795, -59.69, 1.25, -0.23], [10.14, 11.97, 1.4, -0.11],
  [14.66, -60.83, -0.27, 0.71], [6.977, -28.97, 1.5, -0.21], [7.577, 31.89, 1.58, 0.03], [12.519, -57.11, 1.63, 1.59], [17.56, -37.1, 1.62, -0.22],
  [5.418, 6.35, 1.64, -0.22], [5.438, 28.61, 1.65, -0.13], [9.22, -69.72, 1.68, 0], [5.604, -1.2, 1.69, -0.18], [22.137, -46.96, 1.74, -0.13],
  [5.679, -1.94, 1.77, -0.2], [12.9, 55.96, 1.77, -0.02], [3.405, 49.86, 1.79, 0.48], [11.062, 61.75, 1.79, 1.07], [7.14, -26.39, 1.83, 0.68],
  [18.403, -34.38, 1.85, -0.03], [8.375, -59.51, 1.86, 1.28], [13.792, 49.31, 1.86, -0.19], [17.622, -43, 1.87, 0.4], [5.992, 44.95, 1.9, 0.03],
  [6.629, 16.4, 1.92, 0], [20.427, -56.74, 1.94, -0.2], [16.811, -69.03, 1.92, 1.44], [2.53, 89.26, 1.98, 0.6], [6.378, -17.96, 1.98, -0.23],
  [9.46, -8.66, 1.98, 1.44], [2.12, 23.46, 2, 1.15], [10.333, 19.84, 2.08, 1.13], [0.726, -17.99, 2.04, 1.02], [18.921, -26.3, 2.05, -0.22],
  [14.111, -36.37, 2.06, 0.99], [0.14, 29.09, 2.06, -0.11], [1.162, 35.62, 2.05, 1.58], [5.796, -9.67, 2.09, -0.17], [14.845, 74.16, 2.08, 1.47],
  [17.582, 12.56, 2.07, 0.15], [3.136, 40.96, 2.12, -0.05], [2.065, 42.33, 2.26, 1.37], [11.818, 14.57, 2.13, 0.09], [12.692, -48.96, 2.17, -0.01],
  [8.06, -40, 2.25, -0.26], [9.133, -43.43, 2.21, 1.66], [15.578, 26.71, 2.23, -0.02], [13.399, 54.93, 2.27, 0.02], [20.37, 40.26, 2.23, 0.68],
  [0.675, 56.54, 2.23, 1.17], [17.943, 51.49, 2.23, 1.52], [5.533, -0.3, 2.23, -0.22], [0.153, 59.15, 2.27, 0.34], [9.285, -59.28, 2.25, 0.18],
  [13.665, -53.47, 2.3, -0.22], [16.005, -22.62, 2.32, -0.12], [16.836, -34.29, 2.29, 1.15], [14.699, -47.39, 2.3, -0.2], [14.592, -42.16, 2.31, -0.19],
  [11.031, 56.38, 2.37, -0.02], [14.75, 27.07, 2.37, 0.97], [21.736, 9.88, 2.39, 1.53], [17.708, -39.03, 2.41, -0.22], [0.438, -42.31, 2.39, 1.09],
  [11.897, 53.69, 2.44, 0], [17.173, -15.72, 2.43, 0.06], [23.063, 28.08, 2.42, 1.67], [7.402, -29.3, 2.45, -0.08], [21.31, 62.59, 2.44, 0.22],
  [0.945, 60.72, 2.47, -0.15], [9.368, -55.01, 2.5, -0.18], [20.77, 33.97, 2.46, 1.03], [23.079, 15.21, 2.49, -0.04], [3.038, 4.09, 2.53, 1.64],
  [16.091, -19.81, 2.62, -0.07], [1.43, 60.24, 2.68, 0.13], [15.283, -9.38, 2.61, -0.11], [14.848, -16.04, 2.75, 0.15], [11.235, 20.52, 2.56, 0.12],
  [12.263, -17.54, 2.59, -0.11], [12.14, -50.72, 2.6, -0.12], [18.35, -29.83, 2.7, 1.38], [18.466, -25.42, 2.81, 1.04], [18.097, -30.42, 2.98, 1],
  [18.761, -26.99, 3.17, -0.11], [19.044, -29.88, 2.6, 0.08], [16.599, -28.22, 2.82, -0.25], [16.353, -25.59, 2.89, 0.13], [15.981, -26.11, 2.89, -0.19],
  [16.864, -38.05, 3, -0.2], [17.202, -43.24, 3.33, 0.41], [17.793, -40.13, 3.03, 0.5], [17.512, -37.3, 2.69, -0.22], [3.791, 24.11, 2.87, -0.09],
  [19.771, 10.61, 2.72, 1.52], [19.512, 27.96, 3.08, 1.09], [19.75, 45.13, 2.87, -0.03], [12.253, 57.03, 3.31, 0.08], [15.735, 6.43, 2.63, 1.17],
  [22.096, -0.32, 2.94, 0.98], [21.526, -5.57, 2.91, 0.83], [21.784, -16.13, 2.87, 0.29], [22.691, 10.83, 3.4, -0.09], [22.717, 30.22, 2.94, 0.86],
  [12.694, -1.45, 2.74, 0.36], [13.036, 10.96, 2.83, 0.94], [11.351, 10.53, 3.94, 0.41], [9.764, 23.77, 2.98, 0.8], [15.345, 71.83, 3.05, 0.05],
];

/** 北銀極與銀心方向（J2000 赤道座標） */
export const GALACTIC_POLE = direction(12.857, 27.13);
export const GALACTIC_CENTER = direction(17.761, -28.94);

function direction(ra: number, dec: number): THREE.Vector3 {
  const [a, d] = [(ra / 12) * Math.PI, (dec / 180) * Math.PI];
  return new THREE.Vector3(Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d));
}

/** B−V 色指數轉成顏色：藍白到橘紅 */
function starColor(bv: number): THREE.Color {
  const t = THREE.MathUtils.clamp((bv + 0.3) / 2, 0, 1);
  return new THREE.Color(0.62 + 0.38 * Math.min(1, t * 2.2), 0.74 + 0.2 * Math.sin(t * Math.PI), 1 - 0.62 * t ** 1.3);
}

/**
 * 赤道座標轉到世界座標（x 東、y 上、z 南）。
 * lst 為地方恆星時（時），台灣緯度約 24 度。
 */
export function skyRotation(lst: number, latitude = 24.1, out = new THREE.Matrix4()): THREE.Matrix4 {
  const t = (lst / 12) * Math.PI;
  const p = (latitude / 180) * Math.PI;
  const [st, ct, sp, cp] = [Math.sin(t), Math.cos(t), Math.sin(p), Math.cos(p)];
  // 每一列：東、天頂、南
  return out.set(-st, ct, 0, 0, cp * ct, cp * st, sp, 0, sp * ct, sp * st, -cp, 0, 0, 0, 0, 1);
}

/** 各季節在午夜的恆星時（時） */
export const MIDNIGHT_LST = { spring: 14.5, autumn: 1.2, winter: 7 } as const;

/** 星星的點雲。亮度依視星等換算，低空因大氣消光變暗。 */
export function makeStars(): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const r = rng(6174);
  const pos: number[] = [];
  const col: number[] = [];
  const mag: number[] = [];
  const add = (d: THREE.Vector3, m: number, bv: number) => {
    pos.push(d.x, d.y, d.z);
    col.push(...starColor(bv).toArray());
    mag.push(m);
  };
  for (const [ra, dec, m, bv] of BRIGHT) add(direction(ra, dec), m, bv);
  const d = new THREE.Vector3();
  while (mag.length < 9000) {
    d.set(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1);
    const l = d.length();
    if (l > 1 || l < 0.05) continue;
    d.divideScalar(l);
    const plane = Math.abs(d.dot(GALACTIC_POLE));
    if (r() > 0.28 + 0.72 * Math.exp(-plane * 5)) continue;
    // 每暗一等，星數約為 3 倍
    add(d, 3.2 + Math.log(1 + r() * 27) / Math.log(3), -0.2 + r() * 1.5);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('magnitude', new THREE.Float32BufferAttribute(mag, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexColors: true,
    uniforms: { night: { value: 0 }, haze: { value: 0 }, time: { value: 0 }, turn: { value: new THREE.Matrix4() } },
    vertexShader: /* glsl */ `
      attribute float magnitude;
      uniform float night, haze, time;
      uniform mat4 turn;
      varying vec3 vColor2;
      void main() {
        vec3 dir = normalize((turn * vec4(position, 0.0)).xyz);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * dir * 9000.0, 1.0);
        float power = pow(1.85, 3.4 - magnitude);
        gl_PointSize = clamp(1.5 + power * 0.22, 1.8, 5.0);
        float low = smoothstep(0.0, 0.35, dir.y);
        // 低空的星星閃爍較明顯
        float twinkle = 1.0 + (0.35 - 0.25 * low) * sin(time * (5.0 + fract(position.x * 91.0) * 6.0) + position.y * 300.0);
        vColor2 = color * min(power, 12.0) * 0.6 * low * twinkle * night * (1.0 - haze);
        if (dir.y < 0.0 || night < 0.01) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor2;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        gl_FragColor = vec4(vColor2 * smoothstep(0.5, 0.05, d), 1.0);
      }`,
  });
  const p = new THREE.Points(g, mat);
  p.frustumCulled = false;
  p.renderOrder = -1;
  return p;
}
