import * as THREE from 'three';
import { clamp, rng } from '../core/math';

/** 由高度函式產生可重複的法線貼圖。height 的輸入為 0~1。 */
function normalMap(w: number, h: number, strength: number, height: (u: number, v: number) => number): THREE.DataTexture {
  const H = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) H[y * w + x] = height(x / w, y / h);
  const data = new Uint8Array(w * h * 4);
  const at = (x: number, y: number) => H[((y + h) % h) * w + ((x + w) % w)];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const nx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const ny = (at(x, y - 1) - at(x, y + 1)) * strength;
      const l = Math.hypot(nx, ny, 1);
      data.set([(nx / l) * 127 + 128, (ny / l) * 127 + 128, (1 / l) * 127 + 128, 255], (y * w + x) * 4);
    }
  const t = new THREE.DataTexture(data, w, h);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** 胎紋：三條縱溝加斜向橫溝。u 為圓周方向，v 為胎寬方向（中央 0.3~0.7 為胎面）。 */
export function treadNormal(): THREE.DataTexture {
  const groove = (d: number, half: number) => clamp((Math.abs(d) - half) / 0.015, 0, 1);
  return normalMap(128, 256, 3, (u, v) => {
    if (v < 0.3 || v > 0.7) return 1;
    let h = 1;
    for (const c of [0.4, 0.5, 0.6]) h = Math.min(h, groove(v - c, 0.008));
    const side = v < 0.5 ? 1 : -1;
    const slant = (((u * 2 + (v - 0.5) * 4 * side) % 1) + 1) % 1;
    if (Math.abs(v - 0.5) > 0.03) h = Math.min(h, clamp((Math.abs(slant - 0.5) - 0.07) / 0.04, 0, 1));
    return h;
  });
}

/** 水珠：大小不一的半球 */
export function dropletNormal(): THREE.DataTexture {
  const r = rng(77);
  const drops = Array.from({ length: 170 }, () => ({ x: r(), y: r(), r: 0.008 + r() ** 3 * 0.035 }));
  return normalMap(256, 256, 9, (u, v) => {
    let h = 0;
    for (const d of drops) {
      const wrap = (a: number) => Math.min(Math.abs(a), 1 - Math.abs(a));
      const q = (wrap(u - d.x) ** 2 + wrap(v - d.y) ** 2) / (d.r * d.r);
      if (q < 1) h = Math.max(h, Math.sqrt(1 - q) * d.r * 14);
    }
    return h;
  });
}

/** 黑底或透明底的文字貼圖，用於車牌與車身字樣 */
export function textTexture(text: string, o: { w: number; h: number; color: string; bg?: string; font: string }) {
  const c = document.createElement('canvas');
  c.width = o.w;
  c.height = o.h;
  const g = c.getContext('2d')!;
  if (o.bg) {
    g.fillStyle = o.bg;
    g.fillRect(0, 0, o.w, o.h);
  }
  g.fillStyle = o.color;
  g.font = o.font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, o.w / 2, o.h / 2 + o.h * 0.04, o.w * 0.92);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** 儀表：刻度與數字，指針另外做成模型。start、end 為指針角度（度，順時針，0 為正上方） */
export function dialTexture(o: { max: number; step: number; label: string; divide?: number; red?: number }): THREE.CanvasTexture {
  const n = 256;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  g.fillStyle = '#050607';
  g.fillRect(0, 0, n, n);
  g.translate(n / 2, n / 2);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const major = Math.round(o.max / o.step);
  for (let i = 0; i <= major * 2; i++) {
    const v = (i / 2) * o.step;
    const a = ((DIAL.start + (v / o.max) * (DIAL.end - DIAL.start) - 90) * Math.PI) / 180;
    const hot = o.red !== undefined && v >= o.red;
    g.strokeStyle = g.fillStyle = hot ? '#ff4a30' : '#f2f4ee';
    g.lineWidth = i % 2 ? 3 : 6;
    g.beginPath();
    g.moveTo(Math.cos(a) * (i % 2 ? 106 : 98), Math.sin(a) * (i % 2 ? 106 : 98));
    g.lineTo(Math.cos(a) * 118, Math.sin(a) * 118);
    g.stroke();
    if (i % 2) continue;
    g.font = `700 ${major > 9 ? 22 : 28}px Arial, sans-serif`;
    g.fillText(`${Math.round(v / (o.divide ?? 1))}`, Math.cos(a) * 78, Math.sin(a) * 78);
  }
  g.fillStyle = '#c4c8c2';
  g.font = '600 18px Arial, sans-serif';
  g.fillText(o.label, 0, 52);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
/** 指針的角度範圍（度，0 為正上方、順時針為正） */
export const DIAL = { start: -130, end: 130 };

/** 胎壁的凸字：環繞兩次。白色為凸起處，同時當透明度與凹凸 */
export function sidewallTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 1024, 64);
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.font = '900 42px "Arial Black", Arial, sans-serif';
  g.fillText(text, 260, 34);
  g.font = '700 22px Arial, sans-serif';
  g.fillText('SPORT RADIAL', 620, 34);
  g.fillText('205/55R16 91V', 880, 34);
  for (let x = 0; x < 1024; x += 8) g.fillRect(x, 0, 3, 5);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
