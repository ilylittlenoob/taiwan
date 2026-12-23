import * as THREE from 'three';
import { clamp, fbm, rng, smoothstep } from '../core/math';

/** 近看用的路面與地表細節貼圖。像素資料只算一次，貼圖每次建場景時重新建立（場景會整批 dispose）。 */

type Height = (x: number, y: number) => number;
const cache = new Map<string, Uint8Array>();

function texture(key: string, size: number, fill: (data: Uint8Array) => void): THREE.DataTexture {
  let data = cache.get(key);
  if (!data) {
    fill((data = new Uint8Array(size * size * 4)));
    cache.set(key, data);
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

/** 可重複的 Worley 雜訊：回傳 [最近距離, 次近距離, 最近那格的亂數]，單位為格 */
function worley(n: number, seed: number): (x: number, y: number) => [number, number, number] {
  const r = rng(seed);
  const px = new Float32Array(n * n);
  const py = new Float32Array(n * n);
  const id = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) [px[i], py[i], id[i]] = [r(), r(), r()];
  return (x, y) => {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    let a = 9;
    let b = 9;
    let who = 0;
    for (let j = cy - 1; j <= cy + 1; j++)
      for (let i = cx - 1; i <= cx + 1; i++) {
        const k = (((j % n) + n) % n) * n + (((i % n) + n) % n);
        const d = (i + px[k] - x) ** 2 + (j + py[k] - y) ** 2;
        if (d < a) {
          b = a;
          a = d;
          who = id[k];
        } else if (d < b) b = d;
      }
    return [Math.sqrt(a), Math.sqrt(b), who];
  };
}

/** R 為額外資料、GB 為法線、A 為高度 */
function pack(size: number, bump: number, height: Height, extra: Height) {
  return (data: Uint8Array) => {
    const h = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x / size, y / size);
    const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const nx = (at(x - 1, y) - at(x + 1, y)) * bump;
        const ny = (at(x, y - 1) - at(x, y + 1)) * bump;
        const l = Math.hypot(nx, ny, 1);
        const i = (y * size + x) * 4;
        data[i] = clamp(extra(x / size, y / size), 0, 1) * 255;
        data[i + 1] = (nx / l) * 127 + 128;
        data[i + 2] = (ny / l) * 127 + 128;
        data[i + 3] = clamp(at(x, y), 0, 1) * 255;
      }
  };
}

/** 柏油顆粒，一格 2 m：R 為碎石亮度 */
export function asphaltGrain(): THREE.DataTexture {
  return texture('asphalt', 1024, (data) => {
    const small = worley(210, 5);
    const big = worley(96, 9);
    const tone = new Float32Array(1024 * 1024);
    let i = 0;
    const height: Height = (x, y) => {
      const [a, , p] = small(x * 210, y * 210);
      const [c, , q] = big(x * 96, y * 96);
      const s = smoothstep(0.62, 0.2, a) * (0.45 + 0.4 * p);
      const l = q > 0.55 ? smoothstep(0.48, 0.15, c) * (0.6 + 0.4 * q) : 0;
      tone[i++] = l > s ? 0.3 + 0.7 * ((q * 7.3) % 1) : s * (0.25 + 0.6 * ((p * 5.1) % 1));
      return Math.max(s, l);
    };
    pack(1024, 0.9, height, (x, y) => tone[Math.round(y * 1024) * 1024 + Math.round(x * 1024)])(data);
  });
}

/** 裂縫與大尺度起伏，一格 8 m：R 為裂縫 */
export function asphaltCracks(): THREE.DataTexture {
  return texture('cracks', 768, (data) => {
    const cells = worley(5, 21);
    const fine = worley(30, 33);
    const line: Height = (x, y) => {
      const wx = x + (fbm(x * 14, y * 14, 3, 14) - 0.5) * 0.05;
      const wy = y + (fbm(x * 14 + 5, y * 14, 3, 14) - 0.5) * 0.05;
      const [a, b] = cells(wx * 5, wy * 5);
      const [c, d] = fine(wx * 30, wy * 30);
      const alligator = smoothstep(0.62, 0.72, fbm(x * 5, y * 5, 2, 5));
      return Math.max(smoothstep(0.012, 0.004, b - a), smoothstep(0.06, 0.02, d - c) * alligator * 0.8);
    };
    pack(768, 2.2, (x, y) => 0.75 + (fbm(x * 10, y * 10, 3, 10) - 0.5) * 0.4 - line(x, y) * 0.35, line)(data);
  });
}

/** 地表細節，一格 4 m：R 為草與泥土的明暗、GB 為法線、A 為高度 */
export function soilDetail(): THREE.DataTexture {
  return texture('soil', 512, (data) => {
    const pebble = worley(44, 61);
    const height: Height = (x, y) => {
      const [a, , p] = pebble(x * 44, y * 44);
      return fbm(x * 16, y * 16, 4, 16) * 0.6 + (p > 0.72 ? smoothstep(0.45, 0.1, a) * 0.4 : 0);
    };
    // 細長的草紋
    pack(512, 2.6, height, (x, y) => fbm(x * 90, y * 12, 3, 90) * 0.5 + fbm(x * 20, y * 20, 3, 20) * 0.5)(data);
  });
}

/** 岩面，一格 5 m：層理與節理 */
export function rockDetail(): THREE.DataTexture {
  return texture('rock', 512, (data) => {
    const joint = worley(7, 71);
    const height: Height = (x, y) => {
      const w = fbm(x * 6, y * 6, 4, 6);
      const [a, b] = joint(x * 7 + w * 0.8, y * 7 + w * 0.5);
      const strata = Math.abs(((y * 14 + w * 2.4) % 1) - 0.5) * 2;
      return smoothstep(0, 0.14, b - a) * 0.45 + w * 0.4 + strata * 0.15;
    };
    pack(512, 5, height, (x, y) => fbm(x * 9 + 3, y * 24, 4, 24))(data);
  });
}

/** 中、低畫質的石牆：同一份岩面畫成一般貼圖，一格 5 m */
export function stoneWall(): THREE.CanvasTexture {
  const rock = rockDetail();
  const src = rock.image.data as unknown as Uint8Array;
  const n = rock.image.width;
  const small = document.createElement('canvas');
  small.width = small.height = n;
  const sg = small.getContext('2d')!;
  const img = sg.createImageData(n, n);
  for (let i = 0; i < n * n; i++) {
    const v = (120 + src[i * 4] * 0.5) * (0.72 + (src[i * 4 + 3] / 255) * 0.42);
    img.data.set([v, v * 0.985, v * 0.95, 255], i * 4);
  }
  sg.putImageData(img, 0, 0);
  rock.dispose();
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(small, 0, 0, 1024, 1024);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.repeat.set(0.2, 0.2);
  t.anisotropy = 8;
  return t;
}

/** 排水溝的水泥蓋板，貼圖一格 1 m：兩片蓋板，各有兩道進水孔 */
export function gutterTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const g = c.getContext('2d')!;
  const r = rng(12);
  g.fillStyle = '#8a8982';
  g.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(${r() > 0.5 ? '40,38,34' : '190,188,180'},${r() * 0.22})`;
    g.fillRect(r() * 128, r() * 256, 2, 2);
  }
  g.fillStyle = '#1c1d1e';
  for (const y of [0, 128]) {
    g.fillRect(0, y, 128, 5);
    for (const x of [22, 78]) g.fillRect(x, y + 50, 28, 32);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** 貼花圖集，4 × 2 格，順序與 decals.ts 的 DECALS 相同 */
export function decalAtlas(): THREE.CanvasTexture {
  const n = 256;
  const c = document.createElement('canvas');
  c.width = n * 4;
  c.height = n * 2;
  const g = c.getContext('2d')!;
  const r = rng(404);
  const blob = (x: number, y: number, rad: number, a: number, col: string) => {
    const k = g.createRadialGradient(x, y, 0, x, y, rad);
    k.addColorStop(0, `rgba(${col},${a})`);
    k.addColorStop(0.6, `rgba(${col},${a * 0.75})`);
    k.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = k;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  };
  const cell = (i: number, draw: () => void) => {
    g.save();
    g.translate((i % 4) * n, Math.floor(i / 4) * n);
    g.beginPath();
    g.rect(2, 2, n - 4, n - 4);
    g.clip();
    draw();
    g.restore();
  };
  // 0 煞車痕：縱向條紋，兩端淡出
  cell(0, () => {
    for (let x = 40; x < n - 40; x += 3) {
      const a = 0.3 + r() * 0.5;
      const k = g.createLinearGradient(0, 0, 0, n);
      k.addColorStop(0.02, 'rgba(8,8,9,0)');
      k.addColorStop(0.2 + r() * 0.15, `rgba(8,8,9,${a})`);
      k.addColorStop(0.7 + r() * 0.1, `rgba(8,8,9,${a})`);
      k.addColorStop(0.98, 'rgba(8,8,9,0)');
      g.fillStyle = k;
      g.fillRect(x, 0, 3, n);
    }
  });
  // 1 油漬
  cell(1, () => {
    for (let i = 0; i < 26; i++) {
      const a = r() * 6.28;
      const d = r() ** 1.6 * 70;
      blob(n / 2 + Math.cos(a) * d, n / 2 + Math.sin(a) * d, 10 + r() * 34 * (1 - d / 100), 0.5, '10,9,8');
    }
  });
  // 2 補過的坑洞：新柏油與收邊的瀝青
  cell(2, () => {
    g.beginPath();
    for (let i = 0; i <= 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const q = 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
      const d = Math.min(q, 1.18) * 88 + (r() - 0.5) * 9;
      g.lineTo(n / 2 + Math.cos(a) * d, n / 2 + Math.sin(a) * d);
    }
    g.closePath();
    g.fillStyle = 'rgba(30,30,32,0.88)';
    g.fill();
    g.strokeStyle = 'rgba(8,8,9,0.95)';
    g.lineWidth = 7;
    g.stroke();
    g.clip();
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = `rgba(${r() > 0.6 ? '95,94,92' : '12,12,13'},${r() * 0.55})`;
      g.fillRect(r() * n, r() * n, 2.5, 2.5);
    }
  });
  // 3 瀝青填縫
  cell(3, () => {
    g.strokeStyle = 'rgba(9,9,10,0.95)';
    g.lineJoin = 'round';
    for (let s = 0; s < 2; s++) {
      g.beginPath();
      let x = n / 2 + (r() - 0.5) * 60;
      for (let y = s ? 90 : 4; y < n - 4; y += 12) {
        x = clamp(x + (r() - 0.5) * 22, 20, n - 20);
        g.lineWidth = 8;
        g.lineTo(x, y);
      }
      g.stroke();
    }
  });
  // 4 積水窪：中央濃、邊緣有乾掉的泥痕
  cell(4, () => {
    for (let i = 0; i < 40; i++) {
      const a = r() * 6.28;
      const d = r() * 66;
      blob(n / 2 + Math.cos(a) * d, n / 2 + Math.sin(a) * d * 0.9, 22 + r() * 26, 0.3, '26,25,23');
    }
  });
  // 5 泥沙
  cell(5, () => {
    for (let i = 0; i < 700; i++) {
      const a = r() * 6.28;
      const d = r() ** 0.8 * 112;
      blob(n / 2 + Math.cos(a) * d, n / 2 + Math.sin(a) * d, 3 + r() * 13, 0.12 * (1 - d / 125), '122,104,78');
    }
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
