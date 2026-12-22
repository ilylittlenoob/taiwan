/** YouTube 官方 IFrame Player API。播放器維持原樣，不隱藏也不修改控制列、標題與連結。 */

interface Player {
  playVideo(): void;
  pauseVideo(): void;
  loadVideoById(id: string): void;
  cueVideoById(id: string): void;
  getPlayerState(): number;
  setVolume(v: number): void;
  destroy(): void;
}
interface Api {
  Player: new (el: HTMLElement, o: object) => Player;
}
type YtWindow = Window & { YT?: Api; onYouTubeIframeAPIReady?: () => void };

/** 從網址或影片 ID 取出 ID；不是 YouTube 的網址回傳 null */
export function parseVideoId(text: string): string | null {
  const s = text.trim();
  const valid = (id: string | null | undefined) => (id && /^[\w-]{11}$/.test(id) ? id : null);
  if (valid(s)) return s;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    if (host === 'youtu.be') return valid(u.pathname.split('/')[1]);
    if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;
    const [, kind, id] = u.pathname.split('/');
    return kind === 'watch' ? valid(u.searchParams.get('v')) : ['embed', 'shorts', 'live', 'v'].includes(kind) ? valid(id) : null;
  } catch {
    return null;
  }
}

const ERRORS: Record<number, string> = {
  2: '影片 ID 不正確',
  5: '這部影片無法在播放器中播放',
  100: '找不到影片，可能已刪除或設為私人',
  101: '影片擁有者不允許在其他網站播放',
  150: '影片擁有者不允許在其他網站播放',
  153: '播放器缺少來源資訊，請改用 http://localhost 或正式網址開啟遊戲',
};

let api: Promise<Api> | null = null;

/** 玩家第一次播放影片時才載入 YouTube 的程式 */
function loadApi(): Promise<Api> {
  return (api ??= new Promise<Api>((resolve, reject) => {
    const w = window as YtWindow;
    if (w.YT?.Player) return resolve(w.YT);
    w.onYouTubeIframeAPIReady = () => resolve(w.YT!);
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => {
      api = null;
      s.remove();
      reject(new Error('無法連上 YouTube，請檢查網路'));
    };
    document.head.append(s);
  }));
}

export class YouTube {
  message = '';
  /** 目前載入的影片 */
  id: string | null = null;
  onChange: () => void = () => {};
  onPlay: () => void = () => {};
  private player: Player | null = null;
  private ready = false;
  private volume = 1;

  /** frame 是播放器的外框；visible 回報播放器目前是否完整顯示 */
  constructor(
    private readonly frame: HTMLElement,
    private readonly visible: () => boolean,
  ) {}

  async open(text: string): Promise<void> {
    const id = parseVideoId(text);
    if (!id) {
      this.message = '認不出這個網址。請貼上 YouTube 影片網址或 11 個字元的影片 ID';
      this.onChange();
      return;
    }
    this.message = '';
    this.id = id;
    this.onChange();
    if (this.player && this.ready) {
      if (this.visible()) this.player.loadVideoById(id);
      else this.player.cueVideoById(id);
      return;
    }
    if (this.player) return; // 還在建立，onReady 會讀到新的 id
    try {
      const yt = await loadApi();
      if (!this.id || this.player) return; // 等待載入時已經關閉或重開
      const el = document.createElement('div');
      this.frame.replaceChildren(el);
      this.player = new yt.Player(el, {
        width: '100%',
        height: '100%',
        videoId: this.id,
        playerVars: { playsinline: 1, origin: location.origin, hl: 'zh-TW' },
        events: {
          onReady: () => {
            this.ready = true;
            this.setVolume(this.volume);
            // 只有播放器看得到時才自動播放
            if (this.visible()) this.player!.loadVideoById(this.id!);
          },
          onStateChange: (e: { data: number }) => {
            if (e.data === 1) this.visible() ? this.onPlay() : this.pause();
          },
          onError: (e: { data: number }) => {
            this.message = ERRORS[e.data] ?? '影片無法播放';
            this.onChange();
          },
        },
      });
    } catch (err) {
      this.message = err instanceof Error ? err.message : 'YouTube 載入失敗';
      this.onChange();
    }
  }

  get playing(): boolean {
    return this.ready && [1, 3].includes(this.player!.getPlayerState());
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.ready) this.player!.setVolume(Math.round(v * 100));
  }

  /** 移除播放器 */
  close(): void {
    this.id = null;
    this.message = '';
    if (this.player) this.player.destroy();
    this.player = null;
    this.ready = false;
  }

  pause(): void {
    if (this.playing) this.player!.pauseVideo();
  }
}
