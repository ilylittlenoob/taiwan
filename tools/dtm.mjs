import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * 讀取內政部 20 m DTM（TWD97 TM2，EPSG:3826）。
 * 支援 GeoTIFF（.tif）、ArcGrid（.asc）、Surfer ASCII（.grd，DSAA）與純 XYZ（.grd .xyz .txt .csv）。
 * 每個檔案變成一塊網格：x0 y0 為左下角格點中心，row 0 為最南。
 */

const INVALID = -200; // 低於此值視為無資料

export async function loadDtm(dir, box) {
  const files = fs.existsSync(dir)
    ? fs.readdirSync(dir, { recursive: true }).filter((f) => /\.(tiff?|asc|grd|xyz|txt|csv)$/i.test(f))
    : [];
  const tiles = [];
  for (const f of files) {
    const file = path.join(dir, f);
    const tile = /\.tiff?$/i.test(f) ? await readTiff(file, box) : readText(file, box);
    if (tile) tiles.push({ ...tile, file: f });
  }
  // 解析度高的優先
  tiles.sort((a, b) => a.cell - b.cell);
  return tiles;
}

async function readTiff(file, box) {
  const { fromFile } = await import('geotiff');
  const img = await (await fromFile(file)).getImage();
  const [x0, yTop] = img.getOrigin();
  const [rx, ry] = img.getResolution();
  const keys = img.getGeoKeys() ?? {};
  // 官方檔案常不寫 EPSG 代碼（32767 = 自訂），改核對投影參數
  const tm2 = keys.ProjNatOriginLongGeoKey === 121 && Math.abs(keys.ProjScaleAtNatOriginGeoKey - 0.9999) < 1e-9 && keys.ProjFalseEastingGeoKey === 250000;
  const epsg = keys.ProjectedCSTypeGeoKey;
  if (epsg && epsg !== 3826 && !tm2) throw new Error(`${file} 的座標系是 EPSG:${epsg}，需要 TWD97 TM2（EPSG:3826）`);
  // PixelIsPoint 的座標是格點中心，PixelIsArea 則是左上角
  const half = keys.GTRasterTypeGeoKey === 2 ? 0 : 0.5;
  const w = img.getWidth();
  const h = img.getHeight();
  const c0 = Math.max(0, Math.floor((box.x0 - x0) / rx) - 1);
  const c1 = Math.min(w, Math.ceil((box.x1 - x0) / rx) + 1);
  const r0 = Math.max(0, Math.floor((yTop - box.y1) / -ry) - 1);
  const r1 = Math.min(h, Math.ceil((yTop - box.y0) / -ry) + 1);
  if (c1 <= c0 || r1 <= r0) return null;
  const [src] = await img.readRasters({ window: [c0, r0, c1, r1], samples: [0] });
  const nx = c1 - c0;
  const ny = r1 - r0;
  const z = new Float32Array(nx * ny);
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) z[(ny - 1 - r) * nx + c] = src[r * nx + c];
  return { x0: x0 + (c0 + half) * rx, y0: yTop + (r1 - 1 + half) * ry, cell: rx, nx, ny, z };
}

export function readText(file, box) {
  const text = fs.readFileSync(file, 'latin1');
  if (/^\s*ncols/i.test(text)) return arcGrid(text);
  if (text.startsWith('DSAA')) return surfer(text);
  return xyz(text, box);
}

function arcGrid(text) {
  const lines = text.split(/\r?\n/);
  const head = {};
  let i = 0;
  for (; /^\s*[a-z]/i.test(lines[i]); i++) {
    const [k, v] = lines[i].trim().split(/\s+/);
    head[k.toLowerCase()] = Number(v);
  }
  const { ncols: nx, nrows: ny, cellsize: cell } = head;
  const z = new Float32Array(nx * ny);
  const values = lines.slice(i).join(' ').trim().split(/\s+/);
  for (let r = 0; r < ny; r++)
    for (let c = 0; c < nx; c++) {
      const v = Number(values[r * nx + c]);
      z[(ny - 1 - r) * nx + c] = v === head.nodata_value ? INVALID - 1 : v;
    }
  return {
    x0: head.xllcenter ?? head.xllcorner + cell / 2,
    y0: head.yllcenter ?? head.yllcorner + cell / 2,
    cell,
    nx,
    ny,
    z,
  };
}

function surfer(text) {
  const v = text.trim().split(/\s+/).slice(1).map(Number);
  const [nx, ny, x0, x1, y0] = v;
  return { x0, y0, cell: (x1 - x0) / (nx - 1), nx, ny, z: Float32Array.from(v.slice(8), (q) => (q > 1e30 ? INVALID - 1 : q)) };
}

function xyz(text, box) {
  const pts = [];
  let gapX = Infinity;
  let last = null;
  for (const line of text.split(/\r?\n/)) {
    const [x, y, z] = line.trim().split(/[\s,;]+/).map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (last) {
      const d = Math.max(Math.abs(x - last[0]), Math.abs(y - last[1]));
      if (d > 0.5 && d < gapX) gapX = d;
    }
    last = [x, y];
    if (x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1) continue;
    pts.push(x, y, z);
  }
  if (!pts.length) return null;
  const cell = Math.round(gapX * 100) / 100;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pts.length; i += 3) {
    x0 = Math.min(x0, pts[i]);
    x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]);
    y1 = Math.max(y1, pts[i + 1]);
  }
  const nx = Math.round((x1 - x0) / cell) + 1;
  const ny = Math.round((y1 - y0) / cell) + 1;
  const z = new Float32Array(nx * ny).fill(INVALID - 1);
  for (let i = 0; i < pts.length; i += 3)
    z[Math.round((pts[i + 1] - y0) / cell) * nx + Math.round((pts[i] - x0) / cell)] = pts[i + 2];
  return { x0, y0, cell, nx, ny, z };
}

/** 雙線性取樣；沒有資料時回傳 NaN。 */
export function sampleDtm(tiles, x, y) {
  for (const t of tiles) {
    const u = (x - t.x0) / t.cell;
    const v = (y - t.y0) / t.cell;
    const i = Math.floor(u);
    const j = Math.floor(v);
    if (i < 0 || j < 0 || i >= t.nx - 1 || j >= t.ny - 1) continue;
    const at = (a, b) => t.z[(j + b) * t.nx + i + a];
    const q = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)];
    if (q.some((h) => !(h > INVALID))) continue;
    const a = q[0] + (q[1] - q[0]) * (u - i);
    const b = q[2] + (q[3] - q[2]) * (u - i);
    return a + (b - a) * (v - j);
  }
  return NaN;
}

/** 官方 DTM 缺的那一塊（tools/world/fill-gap.mjs 產生）：範圍外回傳 NaN */
function readGap(file) {
  const b = zlib.gunzipSync(fs.readFileSync(file));
  const [x0, y0, cell, nx, ny] = new Int32Array(b.buffer.slice(b.byteOffset, b.byteOffset + 20));
  const z = new Int16Array(b.buffer.slice(b.byteOffset + 20, b.byteOffset + b.length));
  return (x, y) => {
    const [u, v] = [(x - x0) / cell, (y - y0) / cell];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    if (i < 0 || j < 0 || i >= nx - 1 || j >= ny - 1) return NaN;
    const [fu, fv, k] = [u - i, v - j, j * nx + i];
    return ((z[k] * (1 - fu) + z[k + 1] * fu) * (1 - fv) + (z[k + nx] * (1 - fu) + z[k + nx + 1] * fu) * fv) / 8;
  };
}

/**
 * 大範圍用：GeoTIFF 只在需要時讀 10 km × 10 km 的區塊（最多快取 cache 塊），全島 DTM 不必整個載入記憶體。
 * 先 await ensure(box)，之後 sample(x, y) 就是同步的。不是 GeoTIFF 時退回 loadDtm。
 */
export async function openDtm(dir, cache = 48, gapFile = 'data/dtm-gap.bin.gz') {
  const gap = gapFile && /dtm/.test(dir) && fs.existsSync(gapFile) ? readGap(gapFile) : null;
  const files = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }) : [];
  const tif = files.find((f) => /\.tiff?$/i.test(f));
  if (!tif) {
    let tiles = [];
    return {
      async ensure(box) {
        tiles = await loadDtm(dir, box);
      },
      sample: (x, y) => sampleDtm(tiles, x, y),
    };
  }
  const BLOCK = 10000;
  const file = path.join(dir, tif);
  const blocks = new Map();
  const key = (i, j) => `${i},${j}`;
  return {
    async ensure(box) {
      for (let j = Math.floor(box.y0 / BLOCK); j <= Math.floor(box.y1 / BLOCK); j++)
        for (let i = Math.floor(box.x0 / BLOCK); i <= Math.floor(box.x1 / BLOCK); i++) {
          const k = key(i, j);
          if (blocks.has(k)) {
            // 移到最後：最近用過
            const t = blocks.get(k);
            blocks.delete(k);
            blocks.set(k, t);
            continue;
          }
          // 每塊多讀 60 m，相鄰兩塊交界處也能雙線性取樣
          const t = await readTiff(file, { x0: i * BLOCK - 60, x1: (i + 1) * BLOCK + 60, y0: j * BLOCK - 60, y1: (j + 1) * BLOCK + 60 });
          blocks.set(k, t);
          while (blocks.size > cache) blocks.delete(blocks.keys().next().value);
        }
    },
    sample(x, y) {
      const t = blocks.get(key(Math.floor(x / BLOCK), Math.floor(y / BLOCK)));
      if (t === null) return gap ? gap(x, y) : NaN; // 整塊在檔案範圍外（海）
      if (!t) throw new Error(`DTM 區塊 (${x.toFixed(0)}, ${y.toFixed(0)}) 還沒讀入`);
      const h = sampleDtm([t], x, y);
      return gap && Number.isNaN(h) ? gap(x, y) : h;
    },
  };
}
