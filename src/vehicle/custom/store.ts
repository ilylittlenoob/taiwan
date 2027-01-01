import { CARS } from '../cars';
import { derive } from './derive';
import { cleanBuild, decodeBuild, defaultBuild, encodeBuild, type ZeroBuild } from './parts';

/** 目前的改裝與存起來的設定組。只存在這台裝置（localStorage） */
export const ZERO = 'zero-custom';
const KEY = 'taiwan-zero-custom';
export const SLOTS = 12;

export interface Slot {
  name: string;
  code: string;
}

let build: ZeroBuild = defaultBuild();
let slots: Slot[] = [];

const store = () => (typeof localStorage === 'undefined' ? null : localStorage);
const save = () => {
  try {
    store()?.setItem(KEY, JSON.stringify({ code: encodeBuild(build), slots }));
  } catch {
    // 無痕模式或空間不足：這次還是能玩，只是不會記住
  }
};
/** 車輛清單裡的規格換成這組改裝算出來的 */
const install = () => { CARS[CARS.findIndex((c) => c.id === ZERO)] = derive(build); };

export const currentBuild = (): ZeroBuild => build;
export function setBuild(next: ZeroBuild, keep = true): void {
  build = cleanBuild(next);
  install();
  if (keep) save();
}

export const savedSlots = (): readonly Slot[] => slots;
export const nameSlot = (raw: string, fallback: string) => raw.replace(/[<>&"']/g, '').trim().slice(0, 24) || fallback;
export function addSlot(name: string, b: ZeroBuild): boolean {
  if (slots.length >= SLOTS) return false;
  slots = [...slots, { name: nameSlot(name, `設定 ${slots.length + 1}`), code: encodeBuild(b) }];
  save();
  return true;
}
export function changeSlot(i: number, patch: Partial<Slot>): void {
  slots = slots.map((s, k) => (k === i ? { ...s, ...patch } : s));
  save();
}
export function dropSlot(i: number): void {
  slots = slots.filter((_, k) => k !== i);
  save();
}

/** 開遊戲時讀回上次的改裝 */
export function restoreBuild(): void {
  try {
    const raw = JSON.parse(store()?.getItem(KEY) ?? 'null') as { code?: unknown; slots?: unknown } | null;
    build = (typeof raw?.code === 'string' && decodeBuild(raw.code)) || defaultBuild();
    slots = Array.isArray(raw?.slots)
      ? (raw.slots as Partial<Slot>[]).filter((s) => typeof s?.name === 'string' && typeof s.code === 'string' && decodeBuild(s.code)).slice(0, SLOTS).map((s) => ({ name: nameSlot(s.name!, '設定'), code: s.code! }))
      : [];
  } catch {
    build = defaultBuild();
  }
  install();
}
