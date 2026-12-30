import type { City } from '../../city/CityData';
import { rng } from '../../core/math';
import { arcade, STYLES } from '../buildings';
import { Kit, NEON, type Lamp } from '../kit';
import type { Lot } from '../layout';
import { STREET, VOLUME, bakeLights, type Area, type LightData } from '../lights';
import { at, hex, Mesh, shift, turn, type Frame } from '../mesh';
import { BAYS, type Skin } from '../modules';
import { pack, type Packed } from '../pack';
import { cut, dress, facing, FLOOR, GROUND, Wall, type Front, type Future } from './future';

/** 車子附近的街景：騎樓、店面、樓上兩層的立面模組。純計算，在 worker 執行 */
export interface NearCell {
  wall?: Packed;
  fine?: Packed;
  glass?: Packed;
  glow?: Packed;
  sign?: Packed;
  holo?: Packed;
  /** 行人走的線段，每 7 個數一條：起點、終點、要不要撐傘 */
  walks?: Float32Array;
}
const KINDS: Record<number, string[]> = {
  [Wall.Home]: ['老公寓', '馬賽克大樓', '複合住宅', '老街屋', '鐵皮改建'],
  [Wall.Office]: ['玻璃辦公', '清水模'],
  [Wall.Pod]: ['膠囊公寓'],
  [Wall.Plant]: ['清水模', '鐵皮改建'],
};

/** 光源另外收：招牌（遠近都有）和店面（只有近處）一起算進光照 */
export function planCell(list: Future[], detail: number, city: City | null = null): { meshes: NearCell; lamps: Lamp[] } {
  const lamps: Lamp[] = [];
  const recent: number[] = [];
  const shops: string[] = [];
  const walks: number[] = [];
  const holo = new Mesh();
  const k = new Kit(lamps, [], [], new Map(), detail, recent, holo, shops);
  // 招牌的網格已經在街區外殼裡，這裡只要光源
  const signs = new Kit(lamps, [], [], new Map(), 0);
  for (const b of list) {
    dress(signs, b);
    for (const f of b.fronts) {
      front(k, b, f);
      const g = facing(f);
      const line = (d: number, y: number, wet: number) => walks.push(...at(g, 0.8, y, d), ...at(g, f.length - 0.8, y, d), wet);
      if (f.arcade && f.length > 6) line(-1.6, 0, 0);
      // 牆外的空地夠寬才走得過去
      else if (city && f.length > 8 && [0.1, 0.5, 0.9].every((t) => {
        const [x, , z] = at(g, f.length * t, 0, 1.3);
        const s = city.ground(x, z);
        return s.road > 0.9 && Math.abs(s.y - f.y) < 0.5;
      })) line(1.3, -0.1, 1);
    }
  }
  const out: NearCell = {};
  if (walks.length) out.walks = new Float32Array(walks);
  for (const key of ['wall', 'fine', 'glass', 'glow', 'sign'] as const) if (k[key].triangles) out[key] = pack(k[key].arrays);
  if (holo.triangles) out.holo = pack(holo.arrays);
  return { meshes: out, lamps };
}

function front(k: Kit, b: Future, f: Front): void {
  const r = (k.r = rng(b.seed * 3 + Math.round(f.a[0] * 7)));
  const g = facing(f);
  const style = STYLES[k.pick(KINDS[b.style])];
  const layer = k.pick(style.walls)[1];
  const color = hex((b.color[0] << 16) | (b.color[1] << 8) | b.color[2], 0.85);
  const skin: Skin = { color, layer, accent: NEON[k.pick(b.hues)] };
  // 基座：從人行道往下蓋到外殼的底
  k.wall.paint(hex(0x3a4046), 'granite');
  k.wall.wall(g, 0, f.length, b.base - f.y, 0);
  const deep = f.arcade ? 6.5 : 0;
  // 長的牆分成幾間店
  const n = Math.max(1, Math.round(f.length / 7));
  const w = f.length / n;
  if (f.arcade) {
    k.wall.paint(hex(0x30353a), 'paving');
    k.wall.box(g, 0, f.length, -0.02, 0, -deep, 0, 't');
    // 兩頭的隔牆，從騎樓裡看不穿
    for (const [a, side] of [[0, 1], [f.length, -1]] as const) {
      const q: Frame = turn(shift(g, a, 0, 0), side);
      k.wall.paint(color, 'concrete', 0.6);
      if (side > 0) k.wall.wall(q, 0, deep, 0, GROUND);
      else k.wall.wall(q, -deep, 0, 0, GROUND);
    }
    for (let i = 0; i < n; i++) {
      const lot: Lot = { ...shift(g, i * w, 0, 0), id: 0, w, depth: 7, street: '', main: f.wide || r() < 0.7, bare: [false, false], seed: b.seed * 5 + i * 13 + Math.round(f.a[1] * 3), hues: b.hues };
      arcade(k, lot, skin);
    }
    k.r = r;
  } else flat(k, g, f.length, skin, n);
  // 樓上：開間固定，同一直排大多用同樣的模組
  const top = cut(b, f) - f.y;
  const m = Math.max(1, Math.round(f.length / 3.3));
  const bw = f.length / m;
  const column = Array.from({ length: m }, () => k.pick(style.bays));
  const floors = Math.floor((top - GROUND + 0.02) / FLOOR);
  for (let j = 0; j < floors; j++)
    for (let i = 0; i < m; i++) BAYS[r() < 0.24 ? k.pick(style.bays) : column[i]](k, shift(g, i * bw, GROUND + j * FLOOR, 0), bw, FLOOR, skin);
  if (top - GROUND - floors * FLOOR > 0.03) {
    k.wall.paint(color, layer);
    k.wall.wall(g, 0, f.length, GROUND + floors * FLOOR, top);
  }
}

/** 屋子不夠深、做不出騎樓：鐵捲門、櫥窗與一條燈 */
function flat(k: Kit, g: Frame, length: number, skin: Skin, n: number): void {
  const w = length / n;
  for (let i = 0; i < n; i++) {
    const q = shift(g, i * w, 0, 0);
    const hue = k.pick([NEON.cyan, NEON.warm, NEON.magenta, skin.accent]);
    const open = k.r() < 0.6;
    const h = GROUND - 1;
    k.wall.paint(skin.color, skin.layer, 0.85);
    k.wall.frame(q, 0, w, 0, GROUND, [0.35, w - 0.35, 0.05, h]);
    if (open) {
      k.pane(q, 0.35, w - 0.35, 0.05, h, -0.12, k.r() < 0.7 ? 1 : 6, hex(hue, 0.5));
      k.lamp(door(q, w * 0.2, h - 0.6), door(q, w * 0.8, h - 0.6), [g.wx, -0.35, g.wz], hue, 9, 10);
    } else {
      k.wall.paint(hex(k.pick([0x59636a, 0x4a4f58, 0x6a6258])), 'shutter');
      k.wall.wall(q, 0.35, w - 0.35, 0.05, h, -0.12);
    }
    k.wall.paint(hex(0x15181c), 'smooth');
    k.wall.box(q, 0.35, w - 0.35, h - 0.02, h, -0.12, 0, 'u');
    if (open || k.r() < 0.4) k.fascia(q, 0.1, w - 0.1, h + 0.1, GROUND - 0.05, k.sign4(null), 0.18);
  }
}
const door = (f: Frame, a: number, y: number) => at(f, a, y, 0.35);

/** 光照範圍：車子四周 224 m，每 24 m 換一次位置 */
export const SPAN = 56;
export const STEP = 24;
export function areaAt(city: City, x: number, z: number): Area {
  const half = (SPAN * VOLUME.cx) / 2;
  const [cx, cz] = [Math.round(x / STEP) * STEP, Math.round(z / STEP) * STEP];
  const y = (dx: number, dz: number) => city.ground(cx + dx, cz + dz).y;
  const D = 60;
  const lean = (a: number, b: number) => Math.max(-0.08, Math.min(0.08, (a - b) / (2 * D)));
  const [gx, gz] = [lean(y(D, 0), y(-D, 0)), lean(y(0, D), y(0, -D))];
  return { x: cx - half, z: cz - half, y: y(0, 0) - gx * half - gz * half, nx: SPAN, nz: SPAN, gx, gz };
}
/** 還沒有光源時用的空範圍 */
export const emptyArea = (): Area => ({ ...STREET, nx: SPAN, nz: SPAN });
export function lightUp(lamps: Lamp[], area: Area): LightData {
  const half = (SPAN * VOLUME.cx) / 2;
  const [cx, cz] = [area.x + half, area.z + half];
  // 貼圖放得下 2048 盞：太多時留近的
  const list = lamps.map((l) => ({ l, d: Math.max(Math.abs((l.a[0] + l.b[0]) / 2 - cx), Math.abs((l.a[2] + l.b[2]) / 2 - cz)) })).filter((v) => v.d < half + 12).sort((a, b) => a.d - b.d).slice(0, 2048).map((v) => v.l);
  return bakeLights(list, area);
}
