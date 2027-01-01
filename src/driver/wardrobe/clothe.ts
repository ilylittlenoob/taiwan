import * as THREE from 'three';
import { turnNormal, type Warp } from '../figure';
import type { Look } from '../look';
import { Mannequin, type Bone } from './mannequin';
import { Tailor } from './sew';
import { count, normals, PATTERN, type Sheet } from './sheet';
import { footOf, type Foot } from './shoes';
import { Crown } from './trimmings';

/** 一個人穿好的衣服：三個網格（一般、頭上、坐車時收起來的），以及皮膚與頭髮要怎麼配合 */
export interface Clothed {
  pieces: { name: string; geometry: THREE.BufferGeometry }[];
  /** 留下沒被衣服遮住的皮膚 */
  bare: (g: THREE.BufferGeometry) => THREE.BufferAttribute;
  /** 頭髮讓開領子、外套 */
  push: (p: THREE.Vector3) => void;
}
interface Raw { name: string; geometry: THREE.BufferGeometry }

/** 量好的人台：換衣服時不用重新量 */
const fitted = new Map<string, { m: Mannequin; foot: Foot }>();

export function clothe(key: string, raw: readonly Raw[], bones: readonly Bone[], look: Look, lod: number, warp: Warp | null): Clothed {
  const of = (...names: string[]) => raw.filter((r) => names.includes(r.name)).map((r) => ({ p: r.geometry.attributes.position.array, t: r.geometry.index!.array }));
  const skin = raw.find((r) => r.name === 'skin')!.geometry;
  let got = fitted.get(key);
  if (!got) {
    const m = new Mannequin(skin, bones, lod === 0);
    const shoe = raw.find((r) => r.name === 'shoe')?.geometry.attributes.position;
    let floor = m.floor;
    for (let i = 0; i < (shoe?.count ?? 0); i++) floor = Math.min(floor, shoe!.getY(i));
    fitted.set(key, (got = { m, foot: footOf(m, floor) }));
  }
  const { m, foot } = got;
  m.reset();
  const eye = bones.find((b) => b.name === 'eyeL')!.at;
  const crown = new Crown([...eye], m.head[2] + 0.004, m.bone('head'), of('skin_head', 'skin', 'own_head'), of('hair'));
  const sewn = new Tailor(m, look, foot, crown, lod === 2 ? 0.6 : 1).sew();

  const pieces = (['cloth', 'head', 'stow'] as const).flatMap((group) => {
    const list = sewn.pieces.filter((p) => p.group === group);
    return list.length ? [{ name: { cloth: 'weave', head: 'weave_head', stow: 'weave_stow' }[group], geometry: merge(list, warp) }] : [];
  });
  return {
    pieces,
    bare(g) {
      const { bind, skinIndex, skinWeight } = g.attributes;
      const ids: Pick<Sheet, 'j' | 'w' | 'p'> = { p: bind.array as unknown as number[], j: Array.from(skinIndex.array), w: Array.from(skinWeight.array) };
      const gone = new Uint32Array(bind.count); // 各點被哪幾層蓋住
      for (const [k, f] of sewn.hides.entries())
        for (let i = 0; i < bind.count; i++) if (f(bind.getX(i), bind.getY(i), bind.getZ(i), i, ids as Sheet) > 0.012) gone[i] |= 1 << k;
      const from = g.index!;
      const keep: number[] = [];
      for (let i = 0; i < from.count; i += 3) {
        const [a, b, c] = [from.getX(i), from.getX(i + 1), from.getX(i + 2)];
        if (!(gone[a] & gone[b] & gone[c])) keep.push(a, b, c);
      }
      return new THREE.BufferAttribute(new Uint32Array(keep), 1);
    },
    push(p) {
      if (p.y > m.neck + 0.07 || Math.abs(p.x) > m.shoulder + 0.05) return;
      const y = Math.min(p.y, m.neck - 0.01);
      const a = m.angle(p.x, y, p.z);
      const r = Math.hypot(p.x, p.z - m.midZ(y));
      const t = Math.max(0, (p.y - m.neck + 0.01) / 0.08);
      // 肩膀上面往上讓，背後往外讓
      const want = p.y > m.neck - 0.01 ? m.skinR(p.y, a) + sewn.collar * (1 - t) : m.out(y, a) + 0.007;
      if (r >= want || r < 1e-4) return;
      const k = want / r;
      p.x *= k;
      p.z = m.midZ(y) + (p.z - m.midZ(y)) * k;
    },
  };
}

/** 把布片併成一個網格：顏色、花樣寫在頂點，一種材質畫完 */
function merge(list: readonly { sheet: Sheet; paint: { a: number; b: number; pat: keyof typeof PATTERN; dark?: number } }[], warp: Warp | null): THREE.BufferGeometry {
  const n = list.reduce((s, p) => s + count(p.sheet), 0);
  const tri = list.reduce((s, p) => s + p.sheet.t.length, 0);
  const [pos, nor, bind, weight] = [new Float32Array(n * 3), new Float32Array(n * 3), new Float32Array(n * 3), new Float32Array(n * 4)];
  const cloth = new Float32Array(n * 4); // 花樣的座標、明暗、花樣代號
  const joint = new Uint16Array(n * 4);
  const [a, b] = [new Uint8Array(n * 4), new Uint8Array(n * 4)];
  const index = new Uint32Array(tri);
  let [o, t] = [0, 0];
  const [at, up]: [number, number, number][] = [[0, 0, 0], [0, 0, 0]];
  for (const { sheet: s, paint } of list) {
    if (s.n.length !== s.p.length) normals(s);
    for (let i = 0; i < count(s); i++) {
      const k = o + i;
      const [x, y, z] = [s.p[i * 3], s.p[i * 3 + 1], s.p[i * 3 + 2]];
      bind.set([x, y, z], k * 3);
      if (warp) {
        warp(x, y, z, at);
        turnNormal(warp, x, y, z, [s.n[i * 3], s.n[i * 3 + 1], s.n[i * 3 + 2]], up);
        pos.set(at, k * 3);
        nor.set(up, k * 3);
      } else {
        pos.set([x, y, z], k * 3);
        nor.set([s.n[i * 3], s.n[i * 3 + 1], s.n[i * 3 + 2]], k * 3);
      }
      cloth.set([s.uv[i * 2], s.uv[i * 2 + 1], s.shade[i] * (paint.dark ?? 1), PATTERN[paint.pat]], k * 4);
      for (const [to, c] of [[a, paint.a], [b, paint.b]] as const) to.set([(c >> 16) & 255, (c >> 8) & 255, c & 255, 255], k * 4);
      for (let c = 0; c < 4; c++) { joint[k * 4 + c] = s.j[i * 4 + c]; weight[k * 4 + c] = s.w[i * 4 + c]; }
    }
    for (const v of s.t) index[t++] = v + o;
    o += count(s);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('bind', new THREE.BufferAttribute(bind, 3));
  g.setAttribute('cloth', new THREE.BufferAttribute(cloth, 4));
  g.setAttribute('tintA', new THREE.BufferAttribute(a, 4, true));
  g.setAttribute('tintB', new THREE.BufferAttribute(b, 4, true));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(joint, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}
