import { decodeLook, encodeLook, lookOf, PRESETS, sameLook, type Look } from './look';

/** 存起來的角色。目前用誰寫在設定（settings.driver，角色的編碼）。只存在這台裝置（localStorage） */
const KEY = 'taiwan-characters';
export const MOST = 20;

export interface Saved {
  name: string;
  code: string;
}

const store = () => (typeof localStorage === 'undefined' ? null : localStorage);
const tidy = (raw: string, fallback: string) => raw.replace(/[<>&"']/g, '').trim().slice(0, 16) || fallback;

export function readSaved(text: string | null): Saved[] {
  try {
    const raw = JSON.parse(text ?? '[]') as Partial<Saved>[];
    return (Array.isArray(raw) ? raw : [])
      .filter((s) => typeof s?.name === 'string' && typeof s.code === 'string' && decodeLook(s.code))
      .slice(0, MOST)
      .map((s) => ({ name: tidy(s.name!, '角色'), code: s.code! }));
  } catch {
    return [];
  }
}

let list: Saved[] | null = null;
export const saved = (): readonly Saved[] => (list ??= readSaved(store()?.getItem(KEY) ?? null));
const put = (next: Saved[]) => {
  list = next;
  try {
    store()?.setItem(KEY, JSON.stringify(next));
  } catch {
    // 無痕模式或空間不足：這次還是能用，只是不會記住
  }
};

export function keep(name: string, look: Look): boolean {
  if (saved().length >= MOST) return false;
  put([...saved(), { name: tidy(name, `角色 ${saved().length + 1}`), code: encodeLook(look) }]);
  return true;
}
export const change = (i: number, patch: Partial<Saved>): void => put(saved().map((s, k) => (k === i ? { ...s, ...patch, name: tidy(patch.name ?? s.name, s.name) } : s)));
export const drop = (i: number): void => put(saved().filter((_, k) => k !== i));

/** 可以直接選的人：現成的角色、自己存的角色 */
export const everyone = (): { label: string; hint: string; look: Look }[] => [
  ...PRESETS,
  ...saved().map((s) => ({ label: s.name, hint: '自己存的角色', look: lookOf(s.code) })),
];
/** 這個角色叫什麼；改過還沒存的是「自訂角色」 */
export const nameOf = (code: string): { label: string; hint: string } => {
  const look = lookOf(code);
  return everyone().find((p) => sameLook(p.look, look)) ?? { label: '自訂角色', hint: '在「角色」頁存起來，就能在這裡切換' };
};
