/** 讀取音樂檔的歌名、歌手、專輯與封面。支援 MP3、FLAC、M4A／AAC、OGG（Vorbis、Opus）、WAV。 */

export interface Tags {
  title?: string;
  artist?: string;
  album?: string;
  cover?: { type: string; data: Uint8Array };
}

/** 讀取檔案的一段；只讀需要的部分，不必載入整個檔案 */
export type Reader = (offset: number, length: number) => Promise<Uint8Array>;

const latin = (b: Uint8Array) => String.fromCharCode(...b);
const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u32le = (b: Uint8Array, i: number) => ((b[i + 3] << 24) | (b[i + 2] << 16) | (b[i + 1] << 8) | b[i]) >>> 0;
const syncsafe = (b: Uint8Array, i: number) => (b[i] << 21) | (b[i + 1] << 14) | (b[i + 2] << 7) | b[i + 3];
const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);
const clean = (s: string) => s.replace(/\0+$/, '').trim() || undefined;

/** 單張封面上限，避免壞掉的檔案要求讀取整個硬碟 */
const MAX_BLOCK = 24 * 1024 * 1024;

/**
 * 舊的 MP3 標籤常宣稱是 Latin-1，實際上是 Big5。
 * 有高位元組時先試 UTF-8，再試 Big5，都不行才照 Latin-1。
 */
export function legacyText(b: Uint8Array): string {
  if (b.every((v) => v < 0x80)) return latin(b);
  for (const enc of ['utf-8', 'big5']) {
    try {
      const s = new TextDecoder(enc, { fatal: true }).decode(b);
      if (enc === 'utf-8' || /[\u4e00-\u9fff]/.test(s)) return s;
    } catch {
      /* 換下一種編碼 */
    }
  }
  return new TextDecoder('latin1').decode(b);
}

function id3Text(b: Uint8Array): string | undefined {
  const body = b.subarray(1);
  switch (b[0]) {
    case 1: {
      const big = body[0] === 0xfe && body[1] === 0xff;
      return clean(new TextDecoder(big ? 'utf-16be' : 'utf-16le').decode(body).split('\0')[0]);
    }
    case 2:
      return clean(new TextDecoder('utf-16be').decode(body).split('\0')[0]);
    case 3:
      return clean(utf8(body).split('\0')[0]);
    default: {
      const end = body.indexOf(0);
      return clean(legacyText(end < 0 ? body : body.subarray(0, end)));
    }
  }
}

function id3Picture(b: Uint8Array, v2: boolean): Tags['cover'] {
  let i = 1;
  let type: string;
  if (v2) {
    type = latin(b.subarray(1, 4)) === 'PNG' ? 'image/png' : 'image/jpeg';
    i = 4;
  } else {
    const end = b.indexOf(0, 1);
    type = latin(b.subarray(1, end)) || 'image/jpeg';
    i = end + 1;
  }
  i++; // 圖片種類
  if (b[0] === 1 || b[0] === 2) {
    while (i + 1 < b.length && (b[i] || b[i + 1])) i += 2;
    i += 2;
  } else i = b.indexOf(0, i) + 1;
  return i > 0 && i < b.length ? { type, data: b.slice(i) } : undefined;
}

/** ID3v2.2～2.4。b 從 'ID3' 開始 */
export function parseId3(b: Uint8Array): Tags {
  const major = b[3];
  const size = Math.min(syncsafe(b, 6) + 10, b.length);
  let data = b.subarray(0, size);
  if (b[5] & 0x80 && major < 4) {
    // 還原 unsynchronisation：FF 00 → FF
    const out: number[] = [];
    for (let i = 0; i < data.length; i++) {
      out.push(data[i]);
      if (i >= 10 && data[i] === 0xff && data[i + 1] === 0) i++;
    }
    data = Uint8Array.from(out);
  }
  const v2 = major === 2;
  const head = v2 ? 6 : 10;
  let i = 10;
  if (b[5] & 0x40 && !v2) i += major === 4 ? syncsafe(data, 10) : u32(data, 10) + 4;
  const tags: Tags = {};
  while (i + head < data.length && data[i]) {
    const id = latin(data.subarray(i, i + (v2 ? 3 : 4)));
    const n = v2 ? (data[i + 3] << 16) | (data[i + 4] << 8) | data[i + 5] : major === 4 ? syncsafe(data, i + 4) : u32(data, i + 4);
    // 2.4 的資料長度標記會在內容前多 4 個位元組
    const skip = major === 4 && data[i + 9] & 1 ? 4 : 0;
    const body = data.subarray(i + head + skip, i + head + n);
    if (n <= 0 || i + head + n > data.length) break;
    if (id === 'TIT2' || id === 'TT2') tags.title = id3Text(body);
    else if (id === 'TPE1' || id === 'TP1') tags.artist = id3Text(body);
    else if (id === 'TALB' || id === 'TAL') tags.album = id3Text(body);
    else if ((id === 'APIC' || id === 'PIC') && !tags.cover) tags.cover = id3Picture(body, v2);
    i += head + n;
  }
  return tags;
}

function flacPicture(b: Uint8Array): Tags['cover'] {
  const mime = u32(b, 4);
  const type = latin(b.subarray(8, 8 + mime));
  const desc = u32(b, 8 + mime);
  const at = 8 + mime + 4 + desc + 16;
  const n = u32(b, at);
  return { type: type || 'image/jpeg', data: b.slice(at + 4, at + 4 + n) };
}

/** FLAC 與 OGG 共用的 Vorbis comment */
function vorbisComment(b: Uint8Array): Tags {
  const tags: Tags = {};
  let i = 4 + u32le(b, 0);
  const count = u32le(b, i);
  i += 4;
  for (let k = 0; k < count && i + 4 <= b.length; k++) {
    const n = u32le(b, i);
    const s = b.subarray(i + 4, i + 4 + n);
    i += 4 + n;
    const eq = s.indexOf(0x3d);
    if (eq < 0) continue;
    const key = latin(s.subarray(0, eq)).toUpperCase();
    const value = s.subarray(eq + 1);
    if (key === 'TITLE') tags.title ??= clean(utf8(value));
    else if (key === 'ARTIST') tags.artist ??= clean(utf8(value));
    else if (key === 'ALBUM') tags.album ??= clean(utf8(value));
    else if (key === 'METADATA_BLOCK_PICTURE' && !tags.cover) {
      const raw = atob(latin3(value));
      tags.cover = flacPicture(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
    }
  }
  return tags;
}
/** 封面可能有幾 MB，不能一次展開成函式參數 */
const latin3 = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

async function flac(read: Reader, start: number): Promise<Tags> {
  const tags: Tags = {};
  let at = start + 4;
  for (let k = 0; k < 64; k++) {
    const h = await read(at, 4);
    if (h.length < 4) break;
    const kind = h[0] & 0x7f;
    const n = (h[1] << 16) | (h[2] << 8) | h[3];
    if (kind === 4) Object.assign(tags, { ...vorbisComment(await read(at + 4, n)), ...(tags.cover && { cover: tags.cover }) });
    else if (kind === 6 && !tags.cover) tags.cover = flacPicture(await read(at + 4, n));
    if (h[0] & 0x80) break;
    at += 4 + n;
  }
  return tags;
}

/** OGG：標籤在第二個封包，可能跨越好幾頁 */
async function ogg(read: Reader): Promise<Tags> {
  const packets: Uint8Array[][] = [[]];
  let at = 0;
  let total = 0;
  while (packets.length < 3 && total < MAX_BLOCK) {
    const h = await read(at, 27);
    if (h.length < 27 || latin(h.subarray(0, 4)) !== 'OggS') break;
    const lacing = await read(at + 27, h[26]);
    const n = lacing.reduce((s, v) => s + v, 0);
    const body = await read(at + 27 + h[26], n);
    let i = 0;
    for (const v of lacing) {
      packets[packets.length - 1].push(body.subarray(i, i + v));
      i += v;
      if (v < 255) packets.push([]);
    }
    total += n;
    at += 27 + h[26] + n;
  }
  const list = packets[1] ?? [];
  const p = new Uint8Array(list.reduce((s, v) => s + v.length, 0));
  let i = 0;
  for (const v of list) {
    p.set(v, i);
    i += v.length;
  }
  if (latin(p.subarray(0, 8)) === 'OpusTags') return vorbisComment(p.subarray(8));
  if (latin(p.subarray(1, 7)) === 'vorbis') return vorbisComment(p.subarray(7));
  return {};
}

/** M4A：moov → udta → meta → ilst */
async function mp4(read: Reader, size: number): Promise<Tags> {
  const find = async (from: number, to: number, name: string): Promise<[number, number] | null> => {
    let at = from;
    while (at + 8 <= to) {
      const h = await read(at, 16);
      if (h.length < 8) return null;
      let n = u32(h, 0);
      let head = 8;
      if (n === 1) {
        n = u32(h, 8) * 2 ** 32 + u32(h, 12);
        head = 16;
      } else if (n === 0) n = to - at;
      if (n < head) return null;
      if (latin(h.subarray(4, 8)) === name) return [at + head, at + n];
      at += n;
    }
    return null;
  };
  let box: [number, number] | null = [0, size];
  for (const name of ['moov', 'udta', 'meta', 'ilst']) {
    box = await find(box[0], box[1], name);
    if (!box) return {};
    if (name === 'meta') box = [box[0] + 4, box[1]]; // 版本與旗標
  }
  const n = Math.min(box[1] - box[0], MAX_BLOCK);
  const b = await read(box[0], n);
  const tags: Tags = {};
  for (let i = 0; i + 8 <= b.length; ) {
    const len = u32(b, i);
    if (len < 8) break;
    const id = latin(b.subarray(i + 4, i + 8));
    // 每個項目裡有一個 data：長度、'data'、型別、語系、內容
    const data = b.subarray(i + 24, i + 8 + u32(b, i + 8));
    if (id === '\xa9nam') tags.title = clean(utf8(data));
    else if (id === '\xa9ART') tags.artist = clean(utf8(data));
    else if (id === '\xa9alb') tags.album = clean(utf8(data));
    else if (id === 'covr') tags.cover = { type: u32(b, i + 16) === 14 ? 'image/png' : 'image/jpeg', data: data.slice() };
    i += len;
  }
  return tags;
}

async function wav(read: Reader, size: number): Promise<Tags> {
  const tags: Tags = {};
  for (let at = 12; at + 8 <= size; ) {
    const h = await read(at, 8);
    if (h.length < 8) break;
    const n = u32le(h, 4);
    const id = latin(h.subarray(0, 4));
    if (id.toLowerCase() === 'id3 ' && n < MAX_BLOCK) return { ...tags, ...parseId3(await read(at + 8, n)) };
    if (id === 'LIST' && n < MAX_BLOCK) {
      const b = await read(at + 8, n);
      if (latin(b.subarray(0, 4)) === 'INFO')
        for (let i = 4; i + 8 <= b.length; ) {
          const len = u32le(b, i + 4);
          const key = ({ INAM: 'title', IART: 'artist', IPRD: 'album' } as const)[latin(b.subarray(i, i + 4))];
          if (key) tags[key] = clean(legacyText(b.subarray(i + 8, i + 8 + len)).replace(/\0.*$/, ''));
          i += 8 + len + (len & 1);
        }
    }
    at += 8 + n + (n & 1);
  }
  return tags;
}

/** 壞掉或不認得的檔案回傳空物件，播放不受影響 */
export async function readTags(read: Reader, size: number): Promise<Tags> {
  try {
    const h = await read(0, 12);
    const magic = latin(h.subarray(0, 4));
    if (magic.startsWith('ID3')) {
      const n = syncsafe(h, 6) + 10;
      const tags = n < MAX_BLOCK ? parseId3(await read(0, n)) : {};
      // 有些 FLAC 前面多加了 ID3
      return latin(await read(n, 4)) === 'fLaC' ? { ...(await flac(read, n)), ...tags } : tags;
    }
    if (magic === 'fLaC') return await flac(read, 0);
    if (magic === 'OggS') return await ogg(read);
    if (latin(h.subarray(4, 8)) === 'ftyp') return await mp4(read, size);
    if (magic === 'RIFF') return await wav(read, size);
    const tail = size > 128 ? await read(size - 128, 128) : new Uint8Array();
    if (latin(tail.subarray(0, 3)) === 'TAG') {
      const field = (i: number) => {
        const f = tail.subarray(i, i + 30);
        const end = f.indexOf(0);
        return clean(legacyText(end < 0 ? f : f.subarray(0, end)));
      };
      return { title: field(3), artist: field(33), album: field(63) };
    }
  } catch (err) {
    console.warn('無法讀取音樂標籤', err);
  }
  return {};
}

/** 沒有標籤時從檔名猜：「01 - 歌手 - 歌名.mp3」 */
export function tagsFromName(name: string): { title: string; artist?: string } {
  const base = name.replace(/\.[^.]+$/, '').replace(/^\d{1,3}\s*[-._]\s*/, '').trim() || name;
  const [a, ...rest] = base.split(/\s+[-–]\s+/);
  return rest.length ? { artist: a, title: rest.join(' - ') } : { title: base };
}
