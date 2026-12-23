import { CanvasTexture, SRGBColorSpace } from 'three';
import { clamp, smoothstep } from '../../core/math';
import type { Weather } from '../../env/WeatherService';
import type { MusicPlayer } from '../../media/MusicPlayer';
import { TURN_ICON } from '../nav';
import { clock, duration, metres, nextStop, type Gps, type UnitFrame } from './frame';

export type PageId = 'music' | 'video' | 'nav' | 'car' | 'weather';

/** 白天淺底、夜晚深底，跟真實車機一樣隨環境切換 */
export interface Theme {
  bg: string;
  panel: string;
  ink: string;
  dim: string;
  accent: string;
  road: string;
}
export const DAY: Theme = { bg: '#e6ebee', panel: '#ffffff', ink: '#10181c', dim: '#5a6a72', accent: '#b85a00', road: '#7f929c' };
export const NIGHT: Theme = { bg: '#080c0f', panel: '#141b20', ink: '#e8eef0', dim: '#8b9aa2', accent: '#ffb52e', road: '#5d707b' };

const FONT = "'Noto Sans TC', 'Microsoft JhengHei UI', sans-serif";
/** 開機動畫長度（秒） */
export const BOOT = 3;

/** 導航地圖：車子固定在畫面中央偏下，車頭朝上。 */
export function drawMap(g: CanvasRenderingContext2D, w: number, h: number, f: UnitFrame, gps: Gps, t: Theme, zoom: number): void {
  const fix = gps.fix;
  g.fillStyle = t.bg;
  g.fillRect(0, 0, w, h);
  if (!fix) return;
  const k = (h / 460) * zoom; // 每公尺幾個像素
  const cy = h * 0.66;
  g.save();
  g.beginPath();
  g.rect(0, 0, w, h);
  g.clip();
  g.translate(w / 2, cy);
  g.rotate(fix.yaw + Math.PI);
  g.scale(k, k);
  g.translate(-fix.x, -fix.z);
  g.lineJoin = g.lineCap = 'round';
  const reach = Math.ceil((Math.hypot(w, h) / k) * 0.6);
  const { samples } = f.road;
  // 髮夾彎會繞回來，所以依直線距離挑選，不只看里程
  const trace = (from: number, to: number) => {
    g.beginPath();
    let pen = false;
    for (let i = from; i <= to; i += 2) {
      const p = f.road.at(i);
      const near = Math.abs(p.x - fix.x) < reach && Math.abs(p.z - fix.z) < reach;
      if (near) pen ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z);
      pen = near;
    }
    g.stroke();
  };
  const last = f.road.closed ? samples.length : samples.length - 1;
  f.streets?.draw(g, fix.x, fix.z, reach, 10 / Math.max(0.7, k), t.panel, t.road);
  // 城市：街道已經畫了，只在導航時標出路線
  if (!f.streets) {
    g.lineWidth = 15 / Math.max(0.7, k);
    g.strokeStyle = t.panel;
    trace(0, last);
    g.lineWidth = 10 / Math.max(0.7, k);
    g.strokeStyle = t.road;
    trace(0, last);
  }
  if (!f.streets || f.guide) {
    g.lineWidth = 10 / Math.max(0.7, k);
    g.strokeStyle = t.accent;
    trace(fix.index, f.road.closed ? Math.min(last, fix.index + 400) : last);
  }
  if (f.goal && f.guide) {
    const r = 11 / Math.max(0.5, k);
    g.beginPath();
    g.arc(f.goal[0], f.goal[1], r, 0, Math.PI * 2);
    g.fillStyle = '#e0392b';
    g.strokeStyle = '#fff';
    g.lineWidth = r * 0.4;
    g.fill();
    g.stroke();
  }
  g.restore();

  g.save();
  g.translate(w / 2, cy);
  const s = h / 26;
  g.globalAlpha = gps.lost ? 0.45 : 1;
  g.beginPath();
  g.moveTo(0, -s * 1.25);
  g.lineTo(s * 0.85, s);
  g.lineTo(0, s * 0.5);
  g.lineTo(-s * 0.85, s);
  g.closePath();
  g.fillStyle = gps.lost ? t.dim : '#1f7ae0';
  g.strokeStyle = '#fff';
  g.lineWidth = s * 0.22;
  g.stroke();
  g.fill();
  g.restore();
}

/** 開機動畫：稜線由左畫到右，接著浮現名稱 */
export function drawBoot(g: CanvasRenderingContext2D, w: number, h: number, time: number): void {
  g.fillStyle = '#05080a';
  g.fillRect(0, 0, w, h);
  const k = smoothstep(0.1, 1.5, time);
  const out = 1 - smoothstep(BOOT - 0.4, BOOT, time);
  g.globalAlpha = out;
  const ridge: [number, number][] = [[0.28, 0.52], [0.36, 0.4], [0.41, 0.45], [0.5, 0.27], [0.57, 0.39], [0.62, 0.34], [0.72, 0.52]];
  g.strokeStyle = '#ffb52e';
  g.lineWidth = h / 90;
  g.lineJoin = g.lineCap = 'round';
  g.beginPath();
  const n = k * (ridge.length - 1);
  ridge.forEach(([x, y], i) => {
    if (i === 0) g.moveTo(x * w, y * h);
    else if (i <= n) g.lineTo(x * w, y * h);
    else if (i - 1 < n) {
      const a = ridge[i - 1];
      const m = n - (i - 1);
      g.lineTo((a[0] + (x - a[0]) * m) * w, (a[1] + (y - a[1]) * m) * h);
    }
  });
  g.stroke();
  g.globalAlpha = out * smoothstep(1.1, 1.9, time);
  g.fillStyle = '#e8eef0';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 ${h / 9}px ${FONT}`;
  g.fillText('嶺行', w / 2, h * 0.68);
  g.globalAlpha = 1;
}

/** 中控台螢幕的貼圖。內容與 2D 介面的目前頁面一致，但只顯示開車時需要的資訊。 */
export class UnitScreen {
  readonly texture: CanvasTexture;
  private readonly g: CanvasRenderingContext2D;
  private readonly w = 1024;
  private readonly h = 600;
  private wait = 0;

  constructor() {
    const c = document.createElement('canvas');
    [c.width, c.height] = [this.w, this.h];
    this.g = c.getContext('2d')!;
    this.texture = new CanvasTexture(c);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = 8;
    // 每次更新都重算 mipmap 太浪費；螢幕離眼睛近，不需要
    this.texture.generateMipmaps = false;
    this.texture.minFilter = 1006; // LinearFilter
  }

  /** boot 是開機後的秒數。開機時 30 Hz，平常 8 Hz 就夠。 */
  update(dt: number, page: PageId, f: UnitFrame, gps: Gps, music: MusicPlayer, weather: Weather | null, boot: number, volume: number, web: string | null, place: string): void {
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = boot < BOOT ? 1 / 30 : 1 / 8;
    if (boot < BOOT) drawBoot(this.g, this.w, this.h, boot);
    else this.draw(page, f, gps, music, weather, volume, web, place);
    this.texture.needsUpdate = true;
  }

  private text(s: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left', weight = 600, max = 960): void {
    const { g } = this;
    g.font = `${weight} ${size}px ${FONT}`;
    g.fillStyle = color;
    g.textAlign = align;
    g.textBaseline = 'middle';
    let t = s;
    while (t.length > 1 && g.measureText(t).width > max) t = `${t.slice(0, -2)}…`;
    g.fillText(t, x, y);
  }

  private draw(page: PageId, f: UnitFrame, gps: Gps, music: MusicPlayer, weather: Weather | null, volume: number, web: string | null, place: string): void {
    const { g, w, h } = this;
    const t = f.night > 0.5 || f.tunnel > 0.5 ? NIGHT : DAY;
    g.fillStyle = t.bg;
    g.fillRect(0, 0, w, h);
    if (page === 'nav') this.nav(f, gps, t);
    else if (page === 'car') this.car(f, t);
    else if (page === 'weather') this.weather(weather, t, place);
    else if (page === 'video') {
      this.text(web ?? '網路影音', w / 2, 270, 58, t.ink, 'center', 700);
      this.text(web ? '播放中' : '按 M 或 View 鍵開啟車機，貼上網址', w / 2, 350, 34, t.dim, 'center');
    } else this.music(music, t);

    // 狀態列
    g.fillStyle = t.panel;
    g.fillRect(0, 0, w, 66);
    this.text(clock(f.hour), 30, 34, 36, t.ink, 'left', 700);
    this.text(gps.lost ? (gps.searching ? 'GPS 搜尋中' : 'GPS 訊號中斷') : f.place, w / 2, 34, 28, gps.lost ? t.accent : t.dim, 'center');
    this.text(`${weather ? `${Math.round(weather.temperature)}°  ` : ''}音量 ${volume}`, w - 30, 34, 28, t.dim, 'right');

    // 不在音樂頁時，下方仍看得到正在播放的歌
    if (page !== 'music' && music.current) {
      g.fillStyle = t.panel;
      g.fillRect(0, h - 74, w, 74);
      this.text(`${music.playing ? '♪' : '❚❚'}  ${music.current.title}${music.current.artist ? `　${music.current.artist}` : ''}`, 30, h - 36, 30, t.ink);
    }
  }

  private music(m: MusicPlayer, t: Theme): void {
    const { g, w } = this;
    const s = 330;
    g.fillStyle = t.panel;
    g.fillRect(50, 120, s, s);
    if (m.coverImage?.complete && m.coverImage.naturalWidth) g.drawImage(m.coverImage, 50, 120, s, s);
    else this.text('♪', 50 + s / 2, 120 + s / 2, 150, t.dim, 'center', 400);
    const x = 430;
    if (!m.current) {
      this.text(m.pending ? '需要重新授權' : '尚未選擇音樂', x, 230, 48, t.ink, 'left', 700, 560);
      this.text('按 M 或 View 鍵開啟車機', x, 300, 32, t.dim);
      return;
    }
    this.text(m.current.title, x, 200, 54, t.ink, 'left', 700, 560);
    this.text(m.current.artist ?? '未知歌手', x, 270, 36, t.dim, 'left', 600, 560);
    if (m.current.album) this.text(m.current.album, x, 322, 30, t.dim, 'left', 500, 560);
    const k = m.duration ? clamp(m.time / m.duration, 0, 1) : 0;
    g.fillStyle = t.panel;
    g.fillRect(x, 400, w - x - 50, 10);
    g.fillStyle = t.accent;
    g.fillRect(x, 400, (w - x - 50) * k, 10);
    this.text(duration(m.time), x, 440, 28, t.dim);
    this.text(duration(m.duration), w - 50, 440, 28, t.dim, 'right');
    this.text(m.playing ? '播放中' : '已暫停', x, 510, 30, t.accent);
  }

  private nav(f: UnitFrame, gps: Gps, t: Theme): void {
    const { g, w, h } = this;
    g.save();
    g.translate(0, 66);
    drawMap(g, w, h - 66, f, gps, t, 1);
    g.restore();
    const a = f.guide;
    if (a && !gps.lost) {
      g.fillStyle = '#12603a';
      g.fillRect(24, 90, 560, 150);
      g.save();
      g.translate(40, 108);
      g.scale(4.7, 4.7);
      g.strokeStyle = '#fff';
      g.lineWidth = 2.4;
      g.lineCap = g.lineJoin = 'round';
      g.stroke(new Path2D(TURN_ICON[a.kind]));
      g.restore();
      this.text(metres(a.distance), 176, 134, 52, '#fff', 'left', 700, 390);
      this.text(a.text, 176, 196, 32, '#e4f5ea', 'left', 600, 390);
      this.text(`${a.goal}　${metres(a.remain)}　約 ${a.minutes} 分鐘`, 46, 272, 28, t.ink, 'left', 700, 700);
      return;
    }
    g.fillStyle = t.panel;
    g.fillRect(24, 90, 330, 150);
    this.text(gps.fix?.altitude == null ? f.level : `海拔 ${Math.round(gps.fix.altitude)} m`, 46, 134, 42, t.ink, 'left', 700, 290);
    const next = gps.fix && nextStop(f, gps.fix.index);
    this.text(next ? `${next.name}　${metres(next.distance)}` : f.level, 46, 196, 30, t.dim, 'left', 600, 290);
    if (gps.lost) {
      g.fillStyle = t.accent;
      g.fillRect(w / 2 - 210, 270, 420, 76);
      this.text(gps.searching ? '重新定位中…' : 'GPS 訊號中斷', w / 2, 309, 40, t.bg, 'center', 700);
    }
  }

  private car(f: UnitFrame, t: Theme): void {
    const s = f.status;
    const rows: [string, string][] = [
      ['水溫', `${Math.round(s.coolant)}°C`],
      ['油溫', `${Math.round(s.oil)}°C`],
      ['平均油耗', s.average === null ? '--' : `${s.average.toFixed(1)} L/100km`],
      ['可行駛', `${Math.round(s.range)} km`],
    ];
    rows.forEach(([a, b], i) => {
      this.text(a, 60, 150 + i * 88, 32, t.dim);
      this.text(b, 480, 150 + i * 88, 42, t.ink, 'right', 700);
    });
    this.text('胎溫 °C', 770, 120, 30, t.dim, 'center');
    s.tyres.forEach((v, i) => this.text(String(Math.round(v)), i % 2 ? 880 : 660, i > 1 ? 400 : 230, 64, v > 105 ? '#d8412f' : t.ink, 'center', 700));
  }

  private weather(v: Weather | null, t: Theme, place: string): void {
    if (!v) return this.text(`尚未取得${place}天氣`, this.w / 2, 300, 44, t.dim, 'center');
    this.text(`${Math.round(v.temperature)}°`, 70, 230, 170, t.ink, 'left', 700);
    this.text(v.kind, 74, 370, 60, t.ink, 'left', 700);
    this.text(`${place} 即時天氣`, 74, 440, 30, t.dim);
    [['風速', `${Math.round(v.windSpeed)} km/h`], ['能見度', `${(v.visibility / 1000).toFixed(1)} km`], ['日出', v.sunrise], ['日落', v.sunset]].forEach(([a, b], i) => {
      this.text(a, 560, 160 + i * 84, 32, t.dim);
      this.text(b, 960, 160 + i * 84, 40, t.ink, 'right', 700);
    });
  }
}
