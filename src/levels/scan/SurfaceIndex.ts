import type { BufferGeometry } from 'three';

/** 一次向下射線命中的面 */
export interface Hit {
  tag: string;
  /** 加入時的編號，同一塊網格的三角形編號相同 */
  part: number;
  y: number;
}

const CELL = 2;

/**
 * 三角形的平面索引：從上往下射線，找出某個 (x, z) 底下所有網格的高度。
 * 只收進 keep(x, z) 為 true 的三角形（例如道路附近），省記憶體。純計算，可在 Node 執行。
 */
export class SurfaceIndex {
  private readonly tris: number[] = [];
  private readonly meta: { tag: string; part: number }[] = [];
  private readonly cells = new Map<number, number[]>();
  private parts = 0;

  constructor(private readonly keep: (x: number, z: number) => boolean = () => true) {}

  /** 加入一個網格；回傳它的編號 */
  addGeometry(g: BufferGeometry, tag: string): number {
    const p = g.attributes.position;
    const idx = g.index;
    const count = idx ? idx.count : p.count;
    const at = (k: number) => (idx ? idx.getX(k) : k);
    const part = this.parts++;
    for (let k = 0; k + 2 < count; k += 3) {
      const [a, b, c] = [at(k), at(k + 1), at(k + 2)];
      this.addTriangle(p.getX(a), p.getY(a), p.getZ(a), p.getX(b), p.getY(b), p.getZ(b), p.getX(c), p.getY(c), p.getZ(c), tag, part);
    }
    return part;
  }

  /** 加入三角形陣列（頂點 xyz 與索引），例如物理碰撞體 */
  addMesh(verts: ArrayLike<number>, idx: ArrayLike<number>, tag: string): number {
    const part = this.parts++;
    for (let k = 0; k + 2 < idx.length; k += 3) {
      const [a, b, c] = [idx[k] * 3, idx[k + 1] * 3, idx[k + 2] * 3];
      this.addTriangle(verts[a], verts[a + 1], verts[a + 2], verts[b], verts[b + 1], verts[b + 2], verts[c], verts[c + 1], verts[c + 2], tag, part);
    }
    return part;
  }

  private addTriangle(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, tag: string, part: number): void {
    if (!this.keep((ax + bx + cx) / 3, (az + bz + cz) / 3)) return;
    // 垂直的面（牆的正面）從上往下看不到，跳過
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(area) < 1e-6) return;
    const id = this.meta.length;
    this.tris.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.meta.push({ tag, part });
    const i0 = Math.floor(Math.min(ax, bx, cx) / CELL);
    const i1 = Math.floor(Math.max(ax, bx, cx) / CELL);
    const j0 = Math.floor(Math.min(az, bz, cz) / CELL);
    const j1 = Math.floor(Math.max(az, bz, cz) / CELL);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const key = cellKey(i, j);
        const list = this.cells.get(key);
        if (list) list.push(id);
        else this.cells.set(key, [id]);
      }
  }

  /** (x, z) 正下方所有面的高度 */
  query(x: number, z: number, tags?: ReadonlySet<string>): Hit[] {
    const list = this.cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return [];
    const hits: Hit[] = [];
    const t = this.tris;
    for (const id of list) {
      const m = this.meta[id];
      if (tags && !tags.has(m.tag)) continue;
      const o = id * 9;
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = [t[o], t[o + 1], t[o + 2], t[o + 3], t[o + 4], t[o + 5], t[o + 6], t[o + 7], t[o + 8]];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      const w = 1 - u - v;
      const e = -1e-6;
      if (u < e || v < e || w < e) continue;
      hits.push({ tag: m.tag, part: m.part, y: u * ay + v * by + w * cy });
    }
    return hits;
  }

  /** 最高的面 */
  top(x: number, z: number, tags?: ReadonlySet<string>): Hit | null {
    let best: Hit | null = null;
    for (const h of this.query(x, z, tags)) if (!best || h.y > best.y) best = h;
    return best;
  }

  get triangles(): number {
    return this.meta.length;
  }
}

const cellKey = (i: number, j: number) => (i + 32768) * 65536 + (j + 32768);
