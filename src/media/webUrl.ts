import { parseVideoId } from './youtube';

export type WebMedia =
  | { kind: 'youtube'; id: string; title: string; source: string }
  /** 影音檔的直接網址，用瀏覽器內建播放器 */
  | { kind: 'file'; url: string; title: string; source: string; local?: boolean }
  /** 其他網頁，用嵌入方式開啟 */
  | { kind: 'page'; url: string; title: string; source: string };

const FILE = /\.(mp4|m4v|webm|mov|ogv|mkv|m3u8|mp3|m4a|aac|flac|ogg|oga|opus|wav)$/i;

/** 影音網站的一般網頁禁止嵌入，改用它們提供的嵌入播放器 */
function embed(u: URL, parent: string): string | null {
  const host = u.hostname.replace(/^(www|m)\./, '');
  const path = u.pathname.split('/').filter(Boolean);
  const q = encodeURIComponent;
  if (host === 'vimeo.com' && /^\d+$/.test(path[0] ?? '')) return `https://player.vimeo.com/video/${path[0]}${path[1] ? `?h=${q(path[1])}` : ''}`;
  if (host === 'dailymotion.com' && path[0] === 'video' && path[1]) return `https://geo.dailymotion.com/player.html?video=${q(path[1])}`;
  if (host === 'dai.ly' && path[0]) return `https://geo.dailymotion.com/player.html?video=${q(path[0])}`;
  if (host === 'bilibili.com' && path[0] === 'video' && path[1]) return `https://player.bilibili.com/player.html?bvid=${q(path[1])}`;
  if (host === 'twitch.tv' && path[0]) return `https://player.twitch.tv/?${path[0] === 'videos' && path[1] ? `video=${q(path[1])}` : `channel=${q(path[0])}`}&parent=${q(parent)}`;
  if (host === 'soundcloud.com' && path.length > 1) return `https://w.soundcloud.com/player/?url=${q(u.href)}`;
  if (host === 'open.spotify.com' && path.length > 1 && path[0] !== 'embed') return `https://open.spotify.com/embed/${path.slice(path[0].startsWith('intl-') ? 1 : 0).map(q).join('/')}`;
  return null;
}

/** 判斷玩家貼上的網址要怎麼播。不是 http(s) 網址時回傳 null。 */
export function parseWebMedia(text: string, origin = 'http://localhost'): WebMedia | null {
  const s = text.trim();
  const id = parseVideoId(s);
  if (id) return { kind: 'youtube', id, title: 'YouTube', source: `https://www.youtube.com/watch?v=${id}` };
  if (!s || /\s/.test(s) || (/^[a-z][a-z\d+.-]*:/i.test(s) && !/^https?:\/\//i.test(s) && !/^[^/]+:\d/.test(s))) return null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
  const name = u.pathname.split('/').pop() ?? '';
  if (FILE.test(name)) {
    let title = name;
    try {
      title = decodeURIComponent(name);
    } catch { /* 檔名編碼不完整就照原樣顯示 */ }
    return { kind: 'file', url: u.href, title: title.replace(/\.[^.]+$/, ''), source: u.href };
  }
  if (u.origin === new URL(origin).origin) return null; // 不在遊戲裡再開一個遊戲
  return { kind: 'page', url: embed(u, new URL(origin).hostname) ?? u.href, title: u.hostname.replace(/^www\./, ''), source: u.href };
}
