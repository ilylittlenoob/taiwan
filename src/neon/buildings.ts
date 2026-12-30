import { BAYS, lanterns, ROOFS, type Bay, type Skin } from './modules';
import { clutter, emblem, SHOPFRONT } from './shops';
import { Kit, NEON, type Hue } from './kit';
import { CURB, type Lot } from './layout';
import { at, hex, shift, turn, type Frame, type Layer, type V3 } from './mesh';
import { rng } from '../core/math';

/** 一樓（騎樓）高度、標準層高 */
export const GROUND = 4.3;
const FLOOR = 3.35;
/** 騎樓深度 */
export const ARCADE = 3.1;

interface Style {
  walls: [number, Layer][];
  bays: (keyof typeof BAYS)[];
  floors: [number, number];
}
/** 建築的類型：外牆材料、會用到的立面模組、樓層數 */
export const STYLES: Record<string, Style> = {
  老公寓: { walls: [[0xb8ab92, 'tile'], [0x9a8a70, 'tile'], [0x8a9490, 'mosaic'], [0xa88878, 'tile']], bays: ['grille', 'cage', 'balcony', 'acwall', 'patchwork'], floors: [4, 6] },
  馬賽克大樓: { walls: [[0x7a8a90, 'mosaic'], [0x9c9a88, 'mosaic'], [0x6a7c78, 'mosaic']], bays: ['cage', 'grille', 'block', 'acwall', 'piping', 'balcony'], floors: [5, 8] },
  清水模: { walls: [[0x7c7e7c, 'concrete'], [0x65696a, 'concrete']], bays: ['ribbon', 'louvre', 'gallery', 'porthole', 'piping'], floors: [5, 9] },
  鐵皮改建: { walls: [[0x4f7f88, 'corrugated'], [0x7a4838, 'corrugated'], [0x6c7072, 'corrugated']], bays: ['patchwork', 'piping', 'acwall', 'grille', 'louvre'], floors: [3, 6] },
  玻璃辦公: { walls: [[0x2a3038, 'panel'], [0x3a4048, 'panel']], bays: ['curtain', 'fins', 'led', 'curtain'], floors: [7, 13] },
  膠囊公寓: { walls: [[0x80868a, 'panel'], [0x5c6268, 'panel']], bays: ['capsule', 'capsule', 'porthole', 'piping'], floors: [6, 11] },
  老街屋: { walls: [[0x8a4632, 'brick'], [0x9a5a44, 'brick'], [0xb0a48c, 'plaster']], bays: ['arch', 'arch', 'grille', 'balcony'], floors: [2, 4] },
  複合住宅: { walls: [[0x5a5450, 'plaster'], [0x6a747a, 'plaster'], [0x44484e, 'panel']], bays: ['bow', 'balcony', 'gallery', 'ribbon', 'cage', 'fins'], floors: [6, 10] },
};
const NAMES = Object.keys(STYLES);

/** 這一段街的主色：每區不同，暗的地方要留著 */
export function district(x: number): Hue[] {
  return x < -20 ? ['cyan', 'cyan', 'violet', 'amber'] : x < 60 ? ['magenta', 'amber', 'cyan', 'magenta'] : ['amber', 'cyan', 'magenta', 'amber'];
}

/** 蓋一棟：騎樓店面、各層立面、屋頂、招牌。before 是同一條街前一棟，外觀不可相同 */
export function building(k: Kit, lot: Lot, before: string | null, force?: string): string {
  const r = (k.r = rng(lot.seed));
  let name = force ?? k.pick(NAMES);
  while (name === before) name = k.pick(NAMES);
  if (lot.w < 5.5 && name === '玻璃辦公') name = '老公寓' === before ? '馬賽克大樓' : '老公寓';
  const style = STYLES[name];
  const [color, layer] = k.pick(style.walls);
  const accent = NEON[k.pick(lot.hues ?? district(lot.x))];
  const skin: Skin = { color: hex(color, k.range(0.42, 0.72)), layer, accent };
  const { w, depth } = lot;
  const floors = Math.round(k.range(...style.floors)) + (lot.main ? 0 : -1);
  const top = GROUND + floors * FLOOR;
  const f: Frame = lot;

  arcade(k, lot, skin);

  // 每一層：開間固定，同一直排重複同樣的模組，但中間會有幾格換掉
  const n = Math.max(1, Math.round(w / 3.3));
  const bw = w / n;
  const column = Array.from({ length: n }, () => k.pick(style.bays));
  for (let j = 0; j < floors; j++)
    for (let i = 0; i < n; i++) {
      const bay: Bay = BAYS[r() < 0.24 ? k.pick(style.bays) : column[i]];
      const g = shift(f, i * bw, GROUND + j * FLOOR, 0);
      if (!lot.main && !k.detail) plain(k, g, bw, FLOOR, skin);
      else bay(k, g, bw, FLOOR, skin);
    }
  // 樓板線
  if (r() < 0.6)
    for (let j = 0; j <= floors; j++) {
      k.wall.paint(skin.color.map((c) => c * 0.7) as Skin['color'], 'concrete');
      k.wall.box(f, 0, w, GROUND + j * FLOOR - 0.12, GROUND + j * FLOOR + 0.06, 0, 0.07, 'ftu');
    }

  // 側牆、後牆與屋頂
  for (const side of [0, 1] as const) {
    const g = side ? turn(shift(f, w, 0, 0), 1) : turn(shift(f, 0, 0, 0), -1);
    // 右側牆由街邊往屋內 a 是 0 → depth，左側牆是 -depth → 0
    if (side) sideWall(k, g, 0, depth, top, skin, lot.bare[1], true);
    else sideWall(k, g, -depth, 0, top, skin, lot.bare[0], false);
  }
  const back: Frame = { ...shift(f, w, 0, -depth), wx: -f.wx, wz: -f.wz };
  k.wall.paint(skin.color, skin.layer, 0.6);
  k.wall.wall(back, 0, w, GROUND, top);
  rear(k, back, 0, w, top, accent, lot.x < -20);
  // 比隔壁高出來的側牆也有窗
  if (top > 26) {
    if (!lot.bare[1]) rear(k, turn(shift(f, w, 0, 0), 1), 1.2, depth - 1, top, accent, false);
    if (!lot.bare[0]) rear(k, turn(shift(f, 0, 0, 0), -1), 1 - depth, -1.2, top, accent, false);
  }
  const roof = shift(f, 0, top, 0);
  k.wall.paint(hex(0x4a4e50, 0.6), 'concrete');
  k.wall.box(roof, 0, w, -0.02, 0, -depth, 0, 't');
  k.wall.paint(skin.color.map((c) => c * 0.8) as Skin['color'], 'concrete');
  k.wall.box(roof, 0, w, 0, 0.9, -0.15, 0, 'fbtlr');
  for (const [a0, a1] of [[0, 0.15], [w - 0.15, w]]) k.wall.box(roof, a0, a1, 0, 0.9, -depth, -0.15, 'lrt');
  if (lot.main || k.detail) {
    const kinds = Object.keys(ROOFS);
    const count = 1 + Math.floor(r() * 2.6);
    const chosen = new Set<string>(r() < 0.5 ? ['不鏽鋼水塔'] : []);
    while (chosen.size < count) chosen.add(k.pick(kinds));
    if (chosen.has('鐵皮加蓋')) chosen.delete('屋頂看板');
    for (const c of chosen) {
      k.use(c);
      ROOFS[c](k, roof, w, depth, accent);
    }
  }
  // 投影用的簡單方塊：往內縮，不會和畫面上的牆打架
  k.hull.box(f, 0.25, w - 0.25, GROUND + 0.2, top, -depth + 0.25, -0.25, 'flrtb');

  dress(k, lot, floors, accent);
  k.solid(f, 0, w, -0.2, top, -depth, -ARCADE);
  k.solid(f, 0, w, GROUND - 0.3, top, -ARCADE, 0);
  return name;
}

/** 背面與高出來的側牆：一排排小窗；朝圓環的幾面掛上巨幅螢幕或光條 */
function rear(k: Kit, g: Frame, a0: number, a1: number, top: number, accent: number, show: boolean): void {
  if (a1 - a0 < 3) return;
  const roll = k.r();
  const y0 = GROUND + 0.3;
  const big = show && top > 20 && a1 - a0 > 6 && roll < 0.62;
  const h = big ? Math.min((a1 - a0 - 1.6) * 1.5, (top - y0) * 0.62) : 0;
  const cut = big ? top - 1.6 - h : top - 0.8;
  if (cut - y0 > 3) {
    const cells = Math.floor((cut - y0) / 3.3) * 3.3;
    k.pane(g, a0 + 0.4, a1 - 0.4, y0, y0 + cells, 0.03, 4, k.room(0).map((c) => Math.min(0.9, c * 1.5)) as [number, number, number]);
  }
  if (big) {
    k.use('背牆巨幕');
    const m = (a0 + a1) / 2;
    const hw = h / 3;
    k.wall.paint(hex(0x0c0e12), 'panel');
    k.wall.box(g, m - hw - 0.25, m + hw + 0.25, cut + 0.1, cut + h + 0.6, 0, 0.35, 'flrtu');
    k.screen(g, m - hw, m + hw, cut + 0.35, cut + h + 0.35, 0.365, Math.floor(roll * 97) % 8, 0.85);
  } else if (show && roll < 0.85) for (const a of [a0 + 0.1, a1 - 0.22]) k.strip(g, a, a + 0.12, GROUND + 4, top - 0.4, 0, 0.12, accent, 1.6);
}

/** 遠處的支路：一格牆加一扇窗 */
const plain: Bay = (k, f, w, h, s) => {
  k.wall.paint(s.color, s.layer);
  k.wall.frame(f, 0, w, 0, h, [w * 0.15, w * 0.85, 0.9, h - 0.6]);
  k.pane(f, w * 0.15, w * 0.85, 0.9, h - 0.6, -0.1, 0, k.room());
};

function sideWall(k: Kit, g: Frame, a0: number, a1: number, top: number, skin: Skin, bare: boolean, right: boolean): void {
  k.wall.paint(skin.color, bare ? skin.layer : 'concrete', bare ? 0.85 : 0.5);
  k.wall.wall(g, a0, a1, GROUND, top);
  // 騎樓裡面的隔牆只到店面為止，前面是通的
  const inner = right ? [a0 + ARCADE, a1] : [a0, a1 - ARCADE];
  k.wall.wall(g, inner[0], inner[1], 0, GROUND);
  if (!bare || !k.detail) return;
  k.use('山牆外掛');
  for (let y = GROUND + 0.6; y < top - 2.5; y += FLOOR)
    for (let a = a0 + 0.8; a < a1 - 2; a += 2.9) {
      if (k.r() < 0.45) continue;
      const q = shift(g, a, y, 0.01);
      if (k.r() < 0.5) {
        k.pane(q, 0, 1.1, 0.5, 1.6, 0.012, 0, k.room());
        k.fine.paint(hex(0x24282c), 'smooth');
        for (const [x0, x1, y0, y1] of [[-0.05, 1.15, 0.44, 0.5], [-0.05, 1.15, 1.6, 1.66], [-0.05, 0, 0.5, 1.6], [1.1, 1.15, 0.5, 1.6], [0.53, 0.57, 0.5, 1.6]]) k.fine.box(q, x0, x1, y0, y1, 0, 0.05, 'flrtu');
      } else k.aircon(q, 0, 0.6);
    }
  k.pipes(g, a0 + 0.3, GROUND, top, 3);
  if (a1 - a0 > 7 && top > 16 && k.r() < 0.75) {
    k.use('山牆大螢幕');
    const [m, h] = [(a0 + a1) / 2, Math.min(9, (top - GROUND) * 0.6)];
    const y = GROUND + 1.4;
    k.wall.paint(hex(0x101216), 'panel');
    k.wall.box(g, m - 2.6, m + 2.6, y, y + h, 0, 0.3, 'flrtu');
    k.screen(g, m - 2.45, m + 2.45, y + 0.15, y + h - 0.15, 0.315, Math.floor(k.r() * 8), 0.9);
    k.lamp(at(g, m, y + 1, 0.6), at(g, m, y + h - 1, 0.6), [g.wx, -0.3, g.wz], skin.accent, 5 * h * 1.3, 18);
  }
}

/** 騎樓：柱子、天花板、店面 */
export function arcade(k: Kit, lot: Lot, skin: Skin): void {
  k.use('騎樓');
  const { w } = lot;
  const f: Frame = lot;
  const g = shift(f, 0, 0, -ARCADE);
  const n = w > 7.6 ? 2 : 1;
  const sw = w / n;
  // 天花板與樑
  k.wall.paint(skin.color, 'plaster', 0.55);
  k.wall.box(f, 0, w, GROUND - 0.35, GROUND - 0.33, -ARCADE, -0.35, 'u');
  k.wall.paint(skin.color, skin.layer, 0.9);
  k.wall.box(f, 0, w, GROUND - 0.7, GROUND, -0.35, 0, 'fbu');
  for (let i = 0; i <= n; i++) {
    const a = Math.min(w - 0.5, Math.max(0, i * sw - 0.25));
    k.wall.paint(skin.color, skin.layer === 'corrugated' ? 'concrete' : skin.layer, 0.85);
    k.wall.box(f, a, a + 0.5, 0, GROUND - 0.7, -0.5, 0, 'flrb');
    k.wall.paint(hex(0x3c4042, 0.8), 'granite');
    k.wall.box(f, a - 0.02, a + 0.52, 0, 0.6, -0.52, 0.02, 'flrbt');
    k.hull.box(f, a, a + 0.5, 0, GROUND, -0.5, 0, 'flrb');
    k.solid(f, a, a + 0.5, 0, GROUND, -0.5, 0);
  }
  // 店面用自己的亂數：換店不會影響樓上的外觀
  const mine = k.r;
  k.r = rng(lot.seed * 7 + 31);
  const accent = NEON[k.pick(lot.hues ?? district(lot.x))];
  // 柱子正面與騎樓頂的光線
  for (let i = 0; i <= n; i++) {
    const a = Math.min(w - 0.5, Math.max(0, i * sw - 0.25));
    k.strip(f, a + 0.235, a + 0.265, 0.7, GROUND - 0.9, 0, 0.012, accent, 1.2);
  }
  if (k.detail) k.strip(f, 0.1, w - 0.1, GROUND - 0.36, GROUND - 0.335, -0.5, -0.46, accent, 1.6);
  const kinds = Object.entries(SHOPFRONT);
  for (let i = 0; i < n; i++) {
    const open = lot.main ? k.r() < 0.96 : k.r() < 0.55;
    // 附近開過的店種先跳過
    const fresh = kinds.slice(1).filter(([name]) => !k.shops.includes(name));
    const [kind, shop] = open ? k.pick(fresh) : kinds[0];
    if (open) k.shops.push(kind);
    if (k.shops.length > 9) k.shops.shift();
    k.use(kind);
    const q = shift(g, i * sw, 0, 0);
    const h = GROUND - 0.35;
    const { hue, power } = shop.build(k, q, sw, h);
    const trade = k.pick(shop.trades);
    const sign = k.sign4(trade);
    // 店裡的光從門口灑到騎樓和路面
    if (power > 4) {
      k.lamp(at(q, sw * 0.2, h - 1.1, 0.35), at(q, sw * 0.8, h - 1.1, 0.35), [f.wx, -0.35, f.wz], hue, power * 1.2, 12);
      k.fascia(shift(f, i * sw, 0, 0), 0.08, sw - 0.08, GROUND - 0.72, GROUND + 0.42, sign, 0.24);
      if (lot.main && k.r() < 0.5) emblem(k, shift(f, i * sw, 0, 0), k.r() < 0.5 ? 0.75 : sw - 0.75, GROUND + 0.6, 0.75, trade, hue);
    } else if (k.r() < 0.4) k.fascia(shift(f, i * sw, 0, 0), 0.5, sw - 0.5, GROUND - 0.6, GROUND + 0.1, sign, 0.12);
    // 騎樓頂的燈：斜的兩道
    for (const e of [0.3, 0.55]) k.strip(f, i * sw + sw * e, i * sw + sw * (e + 0.16), GROUND - 0.4, GROUND - 0.36, -1.75, -1.68, 0xd8ecff, 1.6);
    // 門檻的光
    k.strip(q, sw * 0.18, sw * 0.82, 0.004, 0.012, 0.16, 0.2, hue, 1.6);
    if (k.detail && open && k.r() < 0.16) lanterns(k, shift(f, i * sw, GROUND - 0.75, -0.3), sw, 0.95);
    if (k.detail > 1 && k.r() < 0.55) clutter(k, shift(f, i * sw, 0, 0), sw, -ARCADE + 0.35);
  }
  k.r = mine;
}

/** 招牌、管線、外掛 */
function dress(k: Kit, lot: Lot, floors: number, accent: number): void {
  const { w } = lot;
  const f: Frame = lot;
  const top = GROUND + floors * FLOOR;
  if (lot.main) {
    // 直招：左右各一組，高低錯開
    const count = w > 8 ? 2 : k.r() < 0.8 ? 1 : 0;
    for (let i = 0; i < count; i++) {
      const s = k.sign4(null);
      const h = Math.min(k.range(3.2, 6.4), top - GROUND - 1.2);
      if (h < 2.4) continue;
      k.blade(f, i ? w - k.range(0.5, 1.2) : k.range(0.5, 1.2), GROUND + 0.7 + k.r() * Math.max(0, top - GROUND - h - 1.4) * 0.6, h, h / 4, s);
    }
    if (k.r() < 0.5) {
      const s = k.sign4(null);
      const y = GROUND + FLOOR * (1 + Math.floor(k.r() * Math.max(1, floors - 2)));
      const sw = Math.min(w - 0.6, 4.6);
      const a = k.range(0.3, w - sw - 0.3 + 0.001);
      k.fascia(f, a, a + sw, y - 0.5, y + 0.6, s, 0.32);
    }
  }
  if (k.detail) {
    k.pipes(f, w - 0.28, GROUND, top, 1);
    if (k.r() < 0.4) {
      k.use('外掛電梯');
      const a = k.range(0.2, Math.max(0.21, w - 2));
      const glow = k.r() < 0.5;
      if (floors > 5 && w > 7) {
        k.fine.paint(hex(0x3c444c, 0.8), 'smooth');
        for (const x of [0, 1.4]) k.fine.box(f, a + x, a + x + 0.1, GROUND + 1, top + 1.2, 0.05, 0.16, 'flrb');
        for (let y = GROUND + 1; y < top; y += 1.6) k.fine.box(f, a, a + 1.5, y, y + 0.05, 0.05, 0.12, 'ftu');
        const y = k.range(GROUND + 2, top - 3);
        k.wall.paint(hex(0x282e36), 'smooth');
        k.wall.slab(f, a + 0.08, a + 1.42, y, y + 2.3, 0.16, 0.95, 0.05);
        k.pane(f, a + 0.2, a + 1.3, y + 0.5, y + 2.05, 0.96, 3, hex(accent, glow ? 0.5 : 0.25));
      }
    }
  }
}

/** 架在牆上、跨過街道的電線 */
export function wires(k: Kit, lots: Lot[]): void {
  const main = lots.filter((l) => l.main);
  for (const l of main) {
    const mate = main.find((o) => o.id > l.id && o.wx * l.wx + o.wz * l.wz < -0.8 && Math.hypot(o.x - l.x, o.z - l.z) < 26);
    if (!mate) continue;
    k.r = rng(l.seed + 5);
    if (k.r() < 0.5) k.cable(at(l, l.w * 0.4, GROUND + 3.4, 0), at(mate, mate.w * 0.6, GROUND + 3 + k.r() * 2, 0), 0.9, 1 + Math.floor(k.r() * 3));
  }
  // 沿街一棟接一棟
  for (const l of main) {
    k.r = rng(l.seed + 6);
    const [a, b]: V3[] = [at(l, 0.1, GROUND + 0.6, 0.2), at(l, l.w - 0.1, GROUND + 0.6 + k.r() * 0.2, 0.2)];
    k.cable(a, b, 0.25, 3, 0.014);
  }
}
export { CURB };
