import * as THREE from 'three';
import { rng } from '../core/math';
import { ADS, SHOPS, SIGNS, type Sign } from './signs';

const FONT = '"Noto Sans TC","Microsoft JhengHei","PingFang TC","Noto Sans CJK TC",sans-serif';
const texture = (c: HTMLCanvasElement, anisotropy: number): THREE.CanvasTexture => {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
};

/** 招牌圖集：上半橫招（4:1）、下半直招（1:4）。S 是寬度，高是兩倍 */
export function signAtlas(S: number, anisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S * 2;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S * 2);
  for (const s of SHOPS) {
    const cell = (cols: number, rows: number, y0: number, W: number, H: number, draw: () => void) => {
      const [w, h] = [S / cols, S / rows];
      g.save();
      g.beginPath();
      g.rect((s.id % cols) * w, y0 + Math.floor(s.id / cols) * h, w, h);
      g.clip();
      g.translate((s.id % cols) * w, y0 + Math.floor(s.id / cols) * h);
      g.scale(w / W, h / H);
      draw();
      g.restore();
    };
    cell(SIGNS.h.cols, SIGNS.h.rows, 0, 1024, 256, () => banner(g, s));
    cell(SIGNS.v.cols, SIGNS.v.rows, S, 256, 1024, () => column(g, s));
  }
  return texture(c, anisotropy);
}

function ground(g: CanvasRenderingContext2D, s: Sign, w: number, h: number): void {
  g.fillStyle = s.bg;
  g.fillRect(0, 0, w, h);
  if (s.look === 'box') {
    // 燈箱：中間比較亮，四邊有鋁框
    const shine = g.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, Math.max(w, h) * 0.6);
    shine.addColorStop(0, 'rgba(255,255,255,.16)');
    shine.addColorStop(1, 'rgba(0,0,0,.42)');
    g.fillStyle = shine;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(12,12,14,.9)';
    g.lineWidth = 12;
    g.strokeRect(0, 0, w, h);
  }
  if (s.look === 'holo') {
    // 深色面板：底紋是電路與六角格，四角切掉，兩道光框
    const wide = w > h;
    const fade = g.createLinearGradient(0, 0, wide ? w : 0, wide ? 0 : h);
    fade.addColorStop(0, `color-mix(in srgb, ${s.ink} 34%, ${s.bg})`);
    fade.addColorStop(0.5, s.bg);
    fade.addColorStop(1, `color-mix(in srgb, ${s.ink} 22%, ${s.bg})`);
    g.fillStyle = fade;
    g.fillRect(0, 0, w, h);
    const r = rng(s.id * 91 + (wide ? 3 : 8));
    g.strokeStyle = g.fillStyle = s.ink;
    g.globalAlpha = 0.16;
    g.lineWidth = 2;
    for (let i = 0; i < 16; i++) {
      const [x, y, q] = [r() * w, r() * h, 14 + r() * 26];
      g.beginPath();
      for (let k = 0; k < 6; k++) g.lineTo(x + Math.cos(k * 1.0472) * q, y + Math.sin(k * 1.0472) * q);
      g.closePath();
      r() < 0.3 ? g.fill() : g.stroke();
    }
    g.globalAlpha = 0.1;
    for (let y = 0; y < h; y += 6) g.fillRect(0, y, w, 2);
    g.globalAlpha = 1;
    const cut = (m: number, c: number) => {
      g.beginPath();
      g.moveTo(m + c, m);
      g.lineTo(w - m, m);
      g.lineTo(w - m, h - m - c);
      g.lineTo(w - m - c, h - m);
      g.lineTo(m, h - m);
      g.lineTo(m, m + c);
      g.closePath();
    };
    g.lineWidth = 6;
    cut(12, 34);
    g.stroke();
    // 角落的粗標記與條碼
    g.fillRect(w - 78, 12, 66, 12);
    g.fillRect(12, h - 24, 66, 12);
    if (wide) for (let x = w - 120, i = 0; i < 12; i++, x += 7) g.fillRect(x, h - 52, 2 + Math.floor(r() * 4), 26);
    return;
  }
  if (s.look === 'tube') {
    g.strokeStyle = s.ink;
    g.lineWidth = 5;
    g.beginPath();
    g.roundRect(16, 16, w - 32, h - 32, 26);
    g.stroke();
  }
}
/** 字：燈箱是實心，霓虹管是彩色外框加上亮芯 */
function text(g: CanvasRenderingContext2D, s: Sign, t: string, x: number, y: number, size: number, max?: number): void {
  g.font = `900 ${size}px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (s.look === 'tube' || s.look === 'holo') {
    g.lineJoin = 'round';
    g.lineWidth = size * 0.085;
    g.strokeStyle = s.ink;
    g.globalAlpha = 0.45;
    g.strokeText(t, x, y, max);
    g.globalAlpha = 1;
    // 筆畫中間是亮芯：每一劃清楚分開，遠看也認得出字
    g.fillStyle = `color-mix(in srgb, ${s.ink} 45%, white)`;
    g.fillText(t, x, y, max);
    return;
  }
  g.fillStyle = s.ink;
  g.fillText(t, x, y, max);
}
/** 點陣：把畫好的字切成一顆一顆的燈 */
function dots(g: CanvasRenderingContext2D, w: number, h: number): void {
  g.fillStyle = 'rgba(0,0,0,.72)';
  for (let x = 0; x < w; x += 10) g.fillRect(x, 0, 3, h);
  for (let y = 0; y < h; y += 10) g.fillRect(0, y, w, 3);
}

function banner(g: CanvasRenderingContext2D, s: Sign): void {
  ground(g, s, 1024, 256);
  text(g, s, s.name, 512, 118, s.name.length > 5 ? 142 : 158, 930);
  g.fillStyle = s.ink;
  g.globalAlpha = 0.9;
  g.font = `700 34px ${FONT}`;
  g.fillText([...s.small].join(' '), 512, 218, 900);
  g.globalAlpha = 1;
  if (s.look === 'led') dots(g, 1024, 256);
}
function column(g: CanvasRenderingContext2D, s: Sign): void {
  ground(g, s, 256, 1024);
  const n = s.short.length;
  const step = Math.min(250, 860 / n);
  const top = 440 - (step * (n - 1)) / 2;
  [...s.short].forEach((ch, i) => text(g, s, ch, 128, top + step * i, Math.min(190, step * 0.9)));
  g.fillStyle = s.ink;
  g.font = `700 28px ${FONT}`;
  g.fillText(s.small, 128, 958, 215);
  if (s.look === 'led') dots(g, 256, 1024);
}

/** 大螢幕與全息投影的八張廣告（4 欄 2 列，每張 2:3） */
export function adAtlas(anisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 1536;
  const g = c.getContext('2d')!;
  const r = rng(808);
  const [W, H] = [512, 768];
  const hue = [['#021a2c', '#18e0ff'], ['#0a2414', '#52ffa8'], ['#2a0508', '#ff5a30'], ['#1e1203', '#ffb03a'], ['#1a0322', '#ff3cb0'], ['#030a26', '#5a8cff'], ['#04121e', '#7ad8ff'], ['#14031c', '#c060ff']];
  const words: [string, string][] = [['九降風', '風城能源　今夜順風'], ['一杯東方', '霧裡茶行'], ['躍城門', '迎曦祭　八月'], ['迎曦門', '竹塹　二〇八七'], ['夜不打烊', '城隍廟口'], ['竹風電子', '更小　更冷　更快'], ['帶傘了嗎', '降雨機率　九成'], ['看得更遠', '明眸光學']];
  ADS.forEach((_, i) => {
    g.save();
    g.beginPath();
    g.rect((i % 4) * W, Math.floor(i / 4) * H, W, H);
    g.clip();
    g.translate((i % 4) * W, Math.floor(i / 4) * H);
    const [bg, ink] = hue[i];
    const fade = g.createLinearGradient(0, 0, 0, H);
    fade.addColorStop(0, bg);
    fade.addColorStop(1, '#000');
    g.fillStyle = fade;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = g.fillStyle = ink;
    g.lineWidth = 4;
    picture(g, i, r);
    g.fillStyle = ink;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `900 104px ${FONT}`;
    g.fillText(words[i][0], W / 2, 610, 470);
    g.fillStyle = '#ffffff';
    g.font = `500 34px ${FONT}`;
    g.fillText(words[i][1], W / 2, 700, 460);
    g.restore();
  });
  return texture(c, anisotropy);
}

/** 每張廣告的圖案，中心約 (256, 280) */
function picture(g: CanvasRenderingContext2D, i: number, r: () => number): void {
  const ring = (x: number, y: number, q: number) => {
    g.beginPath();
    g.arc(x, y, q, 0, 7);
    g.stroke();
  };
  g.translate(256, 280);
  if (i === 0) {
    // 風機與氣流
    for (let k = 0; k < 14; k++) {
      g.globalAlpha = 0.25 + 0.05 * k;
      g.beginPath();
      g.moveTo(-256, -220 + k * 32);
      g.bezierCurveTo(-80, -260 + k * 32, 60, -140 + k * 24, 256, -210 + k * 30);
      g.stroke();
    }
    g.globalAlpha = 1;
    for (let k = 0; k < 3; k++) {
      g.save();
      g.rotate((k * Math.PI * 2) / 3 + 0.3);
      g.beginPath();
      g.moveTo(-12, 0);
      g.quadraticCurveTo(-26, -90, 0, -200);
      g.quadraticCurveTo(14, -90, 12, 0);
      g.fill();
      g.restore();
    }
    g.fillRect(-7, 0, 14, 240);
  } else if (i === 1) {
    // 茶杯與熱氣
    g.beginPath();
    g.moveTo(-130, 0);
    g.quadraticCurveTo(-110, 170, 0, 180);
    g.quadraticCurveTo(110, 170, 130, 0);
    g.closePath();
    g.fill();
    g.lineWidth = 10;
    for (const x of [-60, 0, 60]) {
      g.beginPath();
      g.moveTo(x, -30);
      g.bezierCurveTo(x - 50, -100, x + 50, -140, x, -220);
      g.stroke();
    }
  } else if (i === 2) {
    // 鯉魚
    g.rotate(-0.5);
    g.beginPath();
    g.moveTo(-190, 0);
    g.bezierCurveTo(-120, -110, 60, -100, 130, 0);
    g.bezierCurveTo(60, 100, -120, 110, -190, 0);
    g.fill();
    g.beginPath();
    g.moveTo(110, 0);
    g.quadraticCurveTo(200, -110, 230, -90);
    g.quadraticCurveTo(190, 0, 230, 90);
    g.quadraticCurveTo(200, 110, 110, 0);
    g.fill();
    g.strokeStyle = '#2a0508';
    g.lineWidth = 6;
    for (let x = -90; x < 90; x += 34) for (let y = -60; y <= 60; y += 30) {
      g.beginPath();
      g.arc(x, y, 18, -1.2, 1.2);
      g.stroke();
    }
  } else if (i === 3) {
    // 城門的線稿
    g.lineWidth = 9;
    g.strokeRect(-170, 40, 340, 170);
    g.beginPath();
    g.moveTo(-50, 210);
    g.lineTo(-50, 130);
    g.arc(0, 130, 50, Math.PI, 0);
    g.lineTo(50, 210);
    g.stroke();
    for (const [y, w] of [[40, 210], [-70, 160]]) {
      g.beginPath();
      g.moveTo(-w, y - 14);
      g.quadraticCurveTo(-w * 0.7, y - 20, -w * 0.55, y - 80);
      g.lineTo(w * 0.55, y - 80);
      g.quadraticCurveTo(w * 0.7, y - 20, w, y - 14);
      g.closePath();
      g.stroke();
    }
  } else if (i === 4) {
    // 燈籠
    for (const [x, y, s] of [[-120, 0, 0.8], [110, -40, 1], [0, 90, 1.15]]) {
      g.save();
      g.translate(x, y);
      g.scale(s, s);
      g.beginPath();
      g.ellipse(0, 0, 78, 64, 0, 0, 7);
      g.fill();
      g.fillRect(-30, -80, 60, 14);
      g.fillRect(-30, 66, 60, 14);
      g.fillRect(-3, 80, 6, 60);
      g.restore();
    }
  } else if (i === 5) {
    // 晶片走線
    g.lineWidth = 7;
    g.strokeRect(-95, -95, 190, 190);
    g.fillRect(-55, -55, 110, 110);
    for (let k = -80; k <= 80; k += 32)
      for (const s of [-1, 1]) {
        const e = 130 + Math.floor(r() * 4) * 24;
        g.beginPath();
        g.moveTo(95 * s, k);
        g.lineTo(e * s, k);
        g.lineTo((e + 30) * s, k + 26 * s);
        g.moveTo(k, 95 * s);
        g.lineTo(k, e * s);
        g.stroke();
        ring(k, (e + 9) * s, 8);
      }
  } else if (i === 6) {
    // 雨傘與雨
    g.beginPath();
    g.moveTo(-170, 20);
    g.arc(0, 20, 170, Math.PI, 0);
    for (let k = 0; k < 4; k++) g.arc(127 - k * 85, 20, 42, 0, Math.PI, true);
    g.fill();
    g.lineWidth = 10;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, 190);
    g.arc(-28, 190, 28, 0, Math.PI);
    g.stroke();
    g.lineWidth = 3;
    for (let k = 0; k < 60; k++) {
      const [x, y] = [-250 + r() * 500, -270 + r() * 500];
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - 10, y + 40);
      g.stroke();
    }
  } else {
    // 眼睛
    g.lineWidth = 12;
    g.beginPath();
    g.moveTo(-210, 0);
    g.quadraticCurveTo(0, -190, 210, 0);
    g.quadraticCurveTo(0, 190, -210, 0);
    g.stroke();
    ring(0, 0, 86);
    g.lineWidth = 5;
    for (let k = 0; k < 36; k++) {
      g.save();
      g.rotate((k / 36) * 6.283);
      g.beginPath();
      g.moveTo(40, 0);
      g.lineTo(78, 0);
      g.stroke();
      g.restore();
    }
    ring(0, 0, 30);
  }
}

/** 跑馬燈的字：迎曦門額、管制點、里程牌（4 列，8:1） */
export function wordAtlas(anisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 1024;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const rows: [string, string, number][] = [['迎　曦　門', '#ffd27a', 190], ['管制區　請出示通行證', '#ff5a48', 150], ['◀　東門城　　　　民族高架　▲', '#7ae8ff', 130], ['風城二〇八七　雨天路滑　請減速慢行', '#7ae8ff', 104]];
  rows.forEach(([t, color, size], i) => {
    g.fillStyle = color;
    g.font = `900 ${size}px ${FONT}`;
    g.fillText(t, 1024, 128 + i * 256, 1960);
  });
  return texture(c, anisotropy);
}
