/**
 * 關卡產生工具共用的地理計算：OSM 道路串接、里程定位、重新取樣、平滑、DTM 網格。
 * tools/build-wuling.mjs 與 tools/build-wuling-full.mjs 使用。
 */
import fs from 'node:fs';
import path from 'node:path';
import proj4 from 'proj4';
import { sampleDtm } from './dtm.mjs';

export const TM2 = '+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs';
export const toTm2 = (lat, lon) => proj4('WGS84', TM2, [lon, lat]);
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Overpass 查詢，結果快取在 cache；refresh 為 true 時重新抓取 */
export async function overpass(query, cache, refresh = false) {
  if (!refresh && fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
  let failure;
  // 伺服器常常忙碌：三台輪流試，全部失敗就等一下再試，共三輪
  for (let round = 0; round < 3; round++) {
  if (round) {
    console.warn(`全部忙碌，${20 * round} 秒後再試`);
    await new Promise((r) => setTimeout(r, 20000 * round));
  }
  for (const host of ['https://overpass-api.de', 'https://overpass.private.coffee', 'https://overpass.kumi.systems']) {
    try {
      const res = await fetch(`${host}/api/interpreter`, {
        method: 'POST',
        headers: { 'User-Agent': 'osm-road-extract/1.0', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(120000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!res.headers.get('content-type')?.includes('json')) throw new Error('伺服器忙碌（回傳的不是 JSON）');
      const data = await res.json();
      fs.mkdirSync(path.dirname(cache), { recursive: true });
      fs.writeFileSync(cache, JSON.stringify(data));
      return data;
    } catch (err) {
      failure = `${host}：${err.message}`;
      console.warn(`Overpass 失敗，換下一台（${failure}）`);
    }
  }
  }
  throw new Error(`無法取得 OSM 資料。${failure}`);
}

export function chain(ways) {
  const rest = ways.map((w) => w.geometry.map((p, i) => ({ id: w.nodes[i], p: toTm2(p.lat, p.lon) })));
  let line = rest.shift();
  for (let grew = true; grew && rest.length; ) {
    grew = false;
    for (let i = 0; i < rest.length; i++) {
      const w = rest[i];
      const [a, b] = [line[0].id, line.at(-1).id];
      const [c, d] = [w[0].id, w.at(-1).id];
      if (b === c) line = [...line, ...w.slice(1)];
      else if (b === d) line = [...line, ...w.reverse().slice(1)];
      else if (a === d) line = [...w, ...line.slice(1)];
      else if (a === c) line = [...w.reverse(), ...line.slice(1)];
      else continue;
      rest.splice(i, 1);
      grew = true;
      break;
    }
  }
  return line.map((n) => n.p);
}

export const lengths = (line) => {
  const s = [0];
  for (let i = 1; i < line.length; i++) s.push(s[i - 1] + dist(line[i], line[i - 1]));
  return s;
};

/** 線上最接近某點的里程 */
export function locate(line, s, p) {
  let best = { d: Infinity, s: 0 };
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l2));
    const d = dist(p, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    if (d < best.d) best = { d, s: s[i - 1] + (s[i] - s[i - 1]) * t };
  }
  return best;
}

export function resample(line, from, to, step) {
  const s = lengths(line);
  const n = Math.round((to - from) / step);
  const out = [];
  let i = 1;
  for (let k = 0; k <= n; k++) {
    const at = from + ((to - from) * k) / n;
    while (i < s.length - 1 && s[i] < at) i++;
    const t = (at - s[i - 1]) / (s[i] - s[i - 1] || 1);
    out.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t]);
  }
  return out;
}

export const radius = (a, b, c) => {
  const [x, y, z] = [dist(a, b), dist(b, c), dist(a, c)];
  const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
  return area < 1e-6 ? Infinity : (x * y * z) / (4 * area);
};

/** 以 16 m 弦長量到的最小半徑 */
export const minRadius = (p) => {
  let r = Infinity;
  for (let i = 2; i < p.length - 2; i++) r = Math.min(r, radius(p[i - 2], p[i], p[i + 2]));
  return r;
};

/**
 * OSM 節點間是折線，輕微平滑成連續的彎。
 * 不刻意放大半徑：髮夾彎維持真實的位置與急度。
 */
export function relax(line) {
  let p = line;
  for (let pass = 0; pass < 2; pass++)
    p = p.map((q, i) => (i === 0 || i === p.length - 1 ? q : [0, 1].map((c) => q[c] / 2 + (p[i - 1][c] + p[i + 1][c]) / 4)));
  return p;
}

export function gaussian(values, step, sigma) {
  const r = Math.ceil((sigma * 3) / step);
  return values.map((_, i) => {
    let sum = 0;
    let w = 0;
    for (let j = -r; j <= r; j++) {
      const k = Math.exp(-0.5 * ((j * step) / sigma) ** 2);
      // 端點外以斜率延伸，起訖高度才不會被拉平
      const q = i + j;
      const v = q < 0 ? 2 * values[0] - values[Math.min(-q, values.length - 1)] : q >= values.length ? 2 * values.at(-1) - values[Math.max(0, 2 * (values.length - 1) - q)] : values[q];
      sum += v * k;
      w += k;
    }
    return sum / w;
  });
}

export function heightGrid(tiles, box, cell) {
  const nx = Math.ceil((box.x1 - box.x0) / cell) + 1;
  const nz = Math.ceil((box.y1 - box.y0) / cell) + 1;
  const h = new Float32Array(nx * nz);
  let missing = 0;
  // 第 0 列為最北，對應區域座標 z 最小
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const v = sampleDtm(tiles, box.x0 + i * cell, box.y1 - j * cell);
      h[j * nx + i] = v;
      if (Number.isNaN(v)) missing++;
    }
  if (missing) fillHoles(h, nx, nz);
  return { nx, nz, h, missing: missing / h.length };
}

/** 缺值由外圍的有效值逐圈補上 */
export function fillHoles(h, nx, nz) {
  let queue = [];
  for (let i = 0; i < h.length; i++) if (!Number.isNaN(h[i])) queue.push(i);
  if (!queue.length) throw new Error('DTM 沒有涵蓋這個範圍');
  while (queue.length) {
    const next = [];
    for (const i of queue) {
      const x = i % nx;
      for (const [dx, dj] of [[1, 0], [-1, 0], [0, nx], [0, -nx]]) {
        const j = i + dx + dj;
        if (x + dx < 0 || x + dx >= nx || j < 0 || j >= nx * nz || !Number.isNaN(h[j])) continue;
        h[j] = h[i];
        next.push(j);
      }
    }
    queue = next;
  }
}
