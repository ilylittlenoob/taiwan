/** 音樂來源：資料夾（File System Access API）或個別檔案。資料夾的授權記在 IndexedDB，下次開遊戲可以接續。 */

export interface SourceFile {
  name: string;
  /** 所在資料夾，根目錄為空字串 */
  folder: string;
  open(): Promise<File>;
}

/** TypeScript 的 DOM 型別還沒有權限相關的方法 */
interface DirectoryHandle {
  readonly kind: 'directory';
  readonly name: string;
  queryPermission(o: { mode: 'read' }): Promise<PermissionState>;
  requestPermission(o: { mode: 'read' }): Promise<PermissionState>;
  values(): AsyncIterable<DirectoryHandle | FileSystemFileHandle>;
}
type Picker = Window & { showDirectoryPicker?: (o: { id: string; mode: 'read'; startIn: 'music' }) => Promise<DirectoryHandle> };

const AUDIO = /\.(mp3|flac|aac|m4a|ogg|oga|opus|wav)$/i;
const MAX_FILES = 3000;
const MAX_DEPTH = 6;
const DB = 'taiwan-mountain-roads-media';

export const isAudio = (name: string) => AUDIO.test(name) && !name.startsWith('.');
export const canPickFolder = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('handles');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const r = run(db.transaction('handles', mode).objectStore('handles'));
      r.onsuccess = () => {
        resolve(r.result);
        db.close();
      };
      r.onerror = () => {
        reject(r.error);
        db.close();
      };
    };
  });
}

async function scan(dir: DirectoryHandle): Promise<SourceFile[]> {
  const out: SourceFile[] = [];
  const walk = async (d: DirectoryHandle, folder: string, depth: number): Promise<void> => {
    for await (const h of d.values()) {
      if (out.length >= MAX_FILES) return;
      if (h.kind === 'file') {
        if (isAudio(h.name)) out.push({ name: h.name, folder, open: () => h.getFile() });
      } else if (depth < MAX_DEPTH) await walk(h, folder ? `${folder}/${h.name}` : h.name, depth + 1);
    }
  };
  await walk(dir, '', 0);
  return sortFiles(out);
}

/** 依資料夾、檔名排序；數字照大小排，第 10 首才不會跑到第 2 首前面 */
export function sortFiles<T extends { name: string; folder: string }>(files: T[]): T[] {
  const c = new Intl.Collator('zh-Hant', { numeric: true });
  return files.sort((a, b) => c.compare(a.folder, b.folder) || c.compare(a.name, b.name));
}

export interface Folder {
  name: string;
  files: SourceFile[];
}

/** 讓玩家選資料夾並記住。取消時回傳 null。 */
export async function pickFolder(): Promise<Folder | null> {
  try {
    const dir = await (window as Picker).showDirectoryPicker!({ id: 'music', mode: 'read', startIn: 'music' });
    await store('readwrite', (s) => s.put(dir, 'music')).catch((err) => console.warn('無法記住音樂資料夾', err));
    return { name: dir.name, files: await scan(dir) };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    throw err;
  }
}

/** 一般的檔案選擇。folder 為 true 時選整個資料夾（不支援 File System Access 的瀏覽器用） */
export function pickFiles(folder: boolean): Promise<Folder | null> {
  return new Promise((resolve) => {
    const el = document.createElement('input');
    el.type = 'file';
    el.multiple = true;
    if (folder) el.webkitdirectory = true;
    else el.accept = '.mp3,.flac,.aac,.m4a,.ogg,.oga,.opus,.wav,audio/*';
    el.oncancel = () => resolve(null);
    el.onchange = () => {
      const files = [...(el.files ?? [])].filter((f) => isAudio(f.name));
      const name = files[0]?.webkitRelativePath.split('/')[0] || '選取的檔案';
      resolve({
        name,
        files: sortFiles(files.map((f) => ({ name: f.name, folder: f.webkitRelativePath.split('/').slice(1, -1).join('/'), open: async () => f }))),
      });
    };
    el.click();
  });
}

/**
 * 上次的資料夾。needs 為 true 代表瀏覽器要求重新授權，
 * 要在使用者按下滑鼠或鍵盤之後呼叫 authorize。
 */
export async function lastFolder(): Promise<{ name: string; needs: boolean; authorize(): Promise<Folder | null> } | null> {
  try {
    const dir = (await store('readonly', (s) => s.get('music'))) as DirectoryHandle | undefined;
    if (!dir) return null;
    const needs = (await dir.queryPermission({ mode: 'read' })) !== 'granted';
    return {
      name: dir.name,
      needs,
      async authorize() {
        if ((await dir.queryPermission({ mode: 'read' })) !== 'granted' && (await dir.requestPermission({ mode: 'read' })) !== 'granted') return null;
        return { name: dir.name, files: await scan(dir) };
      },
    };
  } catch (err) {
    console.warn('無法讀取上次的音樂資料夾', err);
    return null;
  }
}
