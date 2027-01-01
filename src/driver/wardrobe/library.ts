import { unpackDress } from './options';
import type { Look } from '../look';

/** 服裝庫：library.json 由 tools/build-wardrobe.mjs 產生，用到時才下載 */
export interface Outfit { name: string; code: string; id: string }
export interface Rack { label: string; outfits: readonly Outfit[] }

let racks: readonly Rack[] | null = null;
let coming: Promise<readonly Rack[]> | null = null;
/** 已經讀進來的；還沒有就是 null */
export const library = (): readonly Rack[] | null => racks;
export function loadLibrary(): Promise<readonly Rack[]> {
  coming ??= import('./library.json').then((m) => {
    const raw = m.default as unknown as { label: string; items: [string, string, string][] }[];
    return (racks = raw.map((g) => ({ label: g.label, outfits: g.items.map(([name, code, id]) => ({ name, code, id })) })));
  });
  coming.catch(() => { coming = null; });
  return coming;
}

/** 名稱裡同時有每一個字詞的（空白分開） */
export function findOutfits(list: readonly Rack[], text: string): Outfit[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length ? list.flatMap((r) => r.outfits.filter((o) => words.every((w) => o.name.includes(w) || r.label.includes(w)))) : [];
}

/** 穿上：其他項目（長相、身材）不動 */
export const wear = (l: Look, o: Outfit, mix: number): Look => ({ ...l, ...unpackDress(o.code), outfit: mix });
export const wearing = (l: Look, o: Outfit, mix: number): boolean => l.outfit === mix && Object.entries(unpackDress(o.code)).every(([k, v]) => l[k] === v);
