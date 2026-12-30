/**
 * 「新竹 2087」的幾何產生器：把很多小零件直接寫進同一份頂點資料，一整段街只要幾次繪製。
 * 純計算，不依賴 DOM 與 WebGL，測試與掃描在 Node 執行。
 */
export type V3 = [number, number, number];
export type RGB = [number, number, number];

/** 立面的座標系：a 沿牆往右（從街上看），y 向上，d 往街道（正）或屋內（負） */
export interface Frame {
  x: number;
  y: number;
  z: number;
  /** 朝街道的單位向量 */
  wx: number;
  wz: number;
}
export const WORLD: Frame = { x: 0, y: 0, z: 0, wx: 0, wz: 1 };
/** 立面座標 → 世界座標 */
export const at = (f: Frame, a: number, y: number, d: number): V3 => [f.x + f.wz * a + f.wx * d, f.y + y, f.z - f.wx * a + f.wz * d];
/** 立面上移動到另一個原點 */
export const shift = (f: Frame, a: number, y: number, d: number): Frame => {
  const p = at(f, a, y, d);
  return { ...f, x: p[0], y: p[1], z: p[2] };
};
/** 轉到側牆：1 是右側牆（從街上看），-1 是左側牆。原點在那面牆的左下角 */
export const turn = (f: Frame, side: 1 | -1): Frame => ({ ...f, wx: f.wz * side, wz: -f.wx * side });

/** 牆面貼圖的層：順序要和 textures.ts 的 LAYERS 相同 */
export const LAYER = {
  plaster: 0, concrete: 1, tile: 2, mosaic: 3, corrugated: 4, panel: 5, brick: 6, granite: 7, wood: 8, louvre: 9, paving: 10, roof: 11, asphalt: 12, cloth: 13, shutter: 14, smooth: 15,
} as const;
export type Layer = keyof typeof LAYER;

class Floats {
  data = new Float32Array(4096);
  n = 0;
  push(...v: number[]): void {
    if (this.n + v.length > this.data.length) {
      const next = new Float32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    for (let i = 0; i < v.length; i++) this.data[this.n++] = v[i];
  }
  get out(): Float32Array {
    return this.data.slice(0, this.n);
  }
}

/** 一份網格。extra 是每個頂點額外的 4 個數（用途依種類不同） */
export class Mesh {
  private readonly pos = new Floats();
  private readonly nor = new Floats();
  private readonly uvs = new Floats();
  private readonly col = new Floats();
  private readonly ext = new Floats();
  private idx = new Uint32Array(4096);
  private ni = 0;
  /** 目前的顏色、材質層與整體明暗（角落的環境遮蔽） */
  color: RGB = [0.5, 0.5, 0.5];
  extra: [number, number, number, number] = [0, 0, 0, 0];
  shade = 1;

  get vertices(): number {
    return this.pos.n / 3;
  }
  get triangles(): number {
    return this.ni / 3;
  }
  get arrays() {
    return { vertexCount: this.vertices, position: this.pos.out, normal: this.nor.out, uv: this.uvs.out, color: this.col.out, extra: this.ext.out, index: this.idx.slice(0, this.ni) };
  }

  /** 設定顏色與材質層；extra.y 是隨風擺動的幅度（公尺） */
  paint(color: RGB, layer: Layer = 'smooth', shade = 1, sway = 0): this {
    this.color = color;
    this.extra = [LAYER[layer], sway, 0, 0];
    this.shade = shade;
    return this;
  }

  vertex(p: V3, n: V3, u: number, v: number, shade = this.shade): number {
    this.pos.push(...p);
    // 尖端的法線可能算不出來：長度是 0 的法線在 shader 裡會變成無效數值，擴散成整片黑
    if (Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]) < 0.02) this.nor.push(0, 1, 0);
    else this.nor.push(...n);
    this.uvs.push(u, v);
    this.col.push(this.color[0] * shade, this.color[1] * shade, this.color[2] * shade);
    this.ext.push(...this.extra);
    return this.vertices - 1;
  }

  tri(a: number, b: number, c: number): void {
    if (this.ni + 3 > this.idx.length) {
      const next = new Uint32Array(this.idx.length * 2);
      next.set(this.idx);
      this.idx = next;
    }
    this.idx[this.ni++] = a;
    this.idx[this.ni++] = b;
    this.idx[this.ni++] = c;
  }

  /** 四邊形：p 逆時針（從正面看），uv 省略時依公尺展開 */
  quad(p: [V3, V3, V3, V3], uv?: [number, number, number, number], shades?: [number, number, number, number]): void {
    const [a, b, , d] = p;
    const [e, f] = [sub(b, a), sub(d, a)];
    const n = unit(cross(e, f));
    const [w, h] = [Math.hypot(...e), Math.hypot(...f)];
    const [u0, v0, u1, v1] = uv ?? [0, 0, w, h];
    const s = shades ?? [this.shade, this.shade, this.shade, this.shade];
    const i = this.vertex(p[0], n, u0, v0, s[0]);
    this.vertex(p[1], n, u1, v0, s[1]);
    this.vertex(p[2], n, u1, v1, s[2]);
    this.vertex(p[3], n, u0, v1, s[3]);
    this.tri(i, i + 1, i + 2);
    this.tri(i, i + 2, i + 3);
  }

  /** 牆上的矩形，面朝街道。uv 用立面座標，整面牆的紋路連續 */
  wall(f: Frame, a0: number, a1: number, y0: number, y1: number, d = 0): void {
    if (a1 - a0 < 1e-3 || y1 - y0 < 1e-3) return;
    this.quad([at(f, a0, y0, d), at(f, a1, y0, d), at(f, a1, y1, d), at(f, a0, y1, d)], [a0, y0 + f.y, a1, y1 + f.y]);
  }

  /** 中間挖洞的牆：hole 是 [a0, a1, y0, y1] */
  frame(f: Frame, a0: number, a1: number, y0: number, y1: number, hole: [number, number, number, number], d = 0): void {
    const [h0, h1, k0, k1] = hole;
    this.wall(f, a0, a1, y0, k0, d);
    this.wall(f, a0, a1, k1, y1, d);
    this.wall(f, a0, h0, k0, k1, d);
    this.wall(f, h1, a1, k0, k1, d);
  }

  /** 方塊。faces：要畫的面（f 前、b 後、l 左、r 右、t 上、u 下） */
  box(f: Frame, a0: number, a1: number, y0: number, y1: number, d0: number, d1: number, faces = 'flrtu'): void {
    const p = (a: number, y: number, d: number) => at(f, a, y, d);
    const [w, h, t] = [a1 - a0, y1 - y0, d1 - d0];
    for (const k of faces) {
      if (k === 'f') this.quad([p(a0, y0, d1), p(a1, y0, d1), p(a1, y1, d1), p(a0, y1, d1)], [a0, y0, a0 + w, y0 + h]);
      else if (k === 'b') this.quad([p(a1, y0, d0), p(a0, y0, d0), p(a0, y1, d0), p(a1, y1, d0)], [0, y0, w, y0 + h]);
      else if (k === 'l') this.quad([p(a0, y0, d0), p(a0, y0, d1), p(a0, y1, d1), p(a0, y1, d0)], [0, y0, t, y0 + h]);
      else if (k === 'r') this.quad([p(a1, y0, d1), p(a1, y0, d0), p(a1, y1, d0), p(a1, y1, d1)], [0, y0, t, y0 + h]);
      else if (k === 't') this.quad([p(a0, y1, d1), p(a1, y1, d1), p(a1, y1, d0), p(a0, y1, d0)], [a0, 0, a0 + w, t]);
      else this.quad([p(a0, y0, d0), p(a1, y0, d0), p(a1, y0, d1), p(a0, y0, d1)], [a0, 0, a0 + w, t]);
    }
  }

  /** 倒角的方塊：近看的零件（冷氣機、招牌箱）邊緣有高光 */
  slab(f: Frame, a0: number, a1: number, y0: number, y1: number, d0: number, d1: number, c = 0.02): void {
    const p = (a: number, y: number, d: number) => at(f, a, y, d);
    this.box(f, a0, a1, y0, y1, d0, d1 - c, 'lrtu');
    this.quad([p(a0 + c, y0 + c, d1), p(a1 - c, y0 + c, d1), p(a1 - c, y1 - c, d1), p(a0 + c, y1 - c, d1)], [a0, y0, a1, y1]);
    this.quad([p(a0, y0, d1 - c), p(a1, y0, d1 - c), p(a1 - c, y0 + c, d1), p(a0 + c, y0 + c, d1)]);
    this.quad([p(a1, y0, d1 - c), p(a1, y1, d1 - c), p(a1 - c, y1 - c, d1), p(a1 - c, y0 + c, d1)]);
    this.quad([p(a1, y1, d1 - c), p(a0, y1, d1 - c), p(a0 + c, y1 - c, d1), p(a1 - c, y1 - c, d1)]);
    this.quad([p(a0, y1, d1 - c), p(a0, y0, d1 - c), p(a0 + c, y0 + c, d1), p(a0 + c, y1 - c, d1)]);
  }

  /** 沿折線的圓管（線材、欄杆、水管）。sway：中段隨風擺動的幅度 */
  tube(points: V3[], r: number, seg = 5, cap = false): void {
    const rings: number[] = [];
    const base = this.extra[1];
    let run = 0;
    points.forEach((p, i) => {
      const q = points[Math.min(points.length - 1, i + 1)];
      const o = points[Math.max(0, i - 1)];
      const t = unit(sub(q, o));
      const s = unit(Math.abs(t[1]) > 0.95 ? cross(t, [1, 0, 0]) : cross(t, [0, 1, 0]));
      const u = cross(s, t);
      if (i) run += Math.hypot(...sub(p, o));
      rings.push(this.vertices);
      if (base) this.extra[1] = base * Math.sin((Math.PI * i) / (points.length - 1));
      for (let k = 0; k <= seg; k++) {
        const a = (k / seg) * Math.PI * 2;
        const n: V3 = [0, 1, 2].map((c) => s[c] * Math.cos(a) + u[c] * Math.sin(a)) as V3;
        this.vertex([p[0] + n[0] * r, p[1] + n[1] * r, p[2] + n[2] * r], n, (k / seg) * r * 6.28, run);
      }
    });
    this.extra[1] = base;
    for (let i = 1; i < rings.length; i++)
      for (let k = 0; k < seg; k++) {
        const [a, b] = [rings[i - 1] + k, rings[i] + k];
        this.tri(a, a + 1, b);
        this.tri(a + 1, b + 1, b);
      }
    if (!cap) return;
    for (const [i, dir] of [[0, -1], [points.length - 1, 1]] as const) {
      const n = unit(sub(points[Math.min(points.length - 1, i + 1)], points[Math.max(0, i - 1)])).map((v) => v * dir) as V3;
      const c = this.vertex(points[i], n, 0, 0);
      const first = this.vertices;
      for (let k = 0; k <= seg; k++) {
        const v = (rings[i] + k) * 3;
        this.vertex([this.pos.data[v], this.pos.data[v + 1], this.pos.data[v + 2]], n, 0, 0);
      }
      for (let k = 0; k < seg; k++) dir > 0 ? this.tri(c, first + k, first + k + 1) : this.tri(c, first + k + 1, first + k);
    }
  }

  /** 從第 from 個頂點起繞著 (x, z) 的直軸轉：把離軸的距離記在 uv，由投影的 shader 轉動 */
  spin(from: number, x: number, z: number): void {
    for (let i = from; i < this.vertices; i++) {
      this.uvs.data[i * 2] = this.pos.data[i * 3] - x;
      this.uvs.data[i * 2 + 1] = this.pos.data[i * 3 + 2] - z;
    }
  }

  /** 直立的旋轉體：profile 是由下往上的 [半徑, 高度] */
  lathe(f: Frame, a: number, d: number, profile: [number, number][], seg = 12, cap = true, from = 0, sweep = Math.PI * 2): void {
    const start = this.vertices;
    let run = 0;
    profile.forEach(([r, y], i) => {
      const [r0, y0] = profile[Math.max(0, i - 1)];
      const [r1, y1] = profile[Math.min(profile.length - 1, i + 1)];
      const l = Math.hypot(r1 - r0, y1 - y0) || 1;
      if (i) run += Math.hypot(r - r0, y - y0);
      for (let k = 0; k <= seg; k++) {
        const g = from + (k / seg) * sweep;
        const [c, s] = [Math.cos(g), Math.sin(g)];
        const o = at(f, 0, 0, 0);
        const m = at(f, (c * (y1 - y0)) / l, -(r1 - r0) / l, (s * (y1 - y0)) / l);
        this.vertex(at(f, a + c * r, y, d + s * r), [m[0] - o[0], m[1] - o[1], m[2] - o[2]], g * Math.max(r, 0.3), run);
      }
    });
    const w = seg + 1;
    for (let i = 1; i < profile.length; i++)
      for (let k = 0; k < seg; k++) {
        const [p, q] = [start + (i - 1) * w + k, start + i * w + k];
        this.tri(p, q, p + 1);
        this.tri(p + 1, q, q + 1);
      }
    if (!cap) return;
    const [r, y] = profile[profile.length - 1];
    if (r < 0.01) return;
    const c = this.vertex(at(f, a, y, d), [0, 1, 0], 0, 0);
    for (let k = 0; k <= seg; k++) {
      const g = from + (k / seg) * sweep;
      this.vertex(at(f, a + Math.cos(g) * r, y, d + Math.sin(g) * r), [0, 1, 0], Math.cos(g) * r, Math.sin(g) * r);
    }
    for (let k = 0; k < seg; k++) this.tri(c, c + 2 + k, c + 1 + k);
  }

  /** 頂點隨意擺放的曲面：fn(u, v) → 位置，u、v 是 0～1。法線由相鄰點算 */
  surface(fn: (u: number, v: number) => V3, nu: number, nv: number, scale: [number, number] = [1, 1], flip = false): void {
    const start = this.vertices;
    const h = 1e-3;
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        const [u, v] = [i / nu, j / nv];
        const p = fn(u, v);
        const [du, dv] = [u > 0.5 ? -h : h, v > 0.5 ? -h : h];
        const n = unit(cross(sub(fn(u + du, v), p).map((c) => c * Math.sign(du)) as V3, sub(fn(u, v + dv), p).map((c) => c * Math.sign(dv)) as V3));
        this.vertex(p, flip ? (n.map((c) => -c) as V3) : n, u * scale[0], v * scale[1]);
      }
    const w = nu + 1;
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = start + j * w + i;
        if (flip) {
          this.tri(a, a + w + 1, a + 1);
          this.tri(a, a + w, a + w + 1);
        } else {
          this.tri(a, a + 1, a + w + 1);
          this.tri(a, a + w + 1, a + w);
        }
      }
  }
}

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** 兩點之間垂下的線 */
export const sag = (a: V3, b: V3, drop: number, n = 10): V3[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - drop * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
  });
/** 0xrrggbb → 線性顏色 */
export const hex = (c: number, k = 1): RGB => [c >> 16, (c >> 8) & 255, c & 255].map((v) => {
  const s = v / 255;
  return (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4) * k;
}) as RGB;
