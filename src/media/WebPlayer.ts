import { parseWebMedia, type WebMedia } from './webUrl';
import { YouTube } from './youtube';

/** 播放玩家貼上的網址。畫面放在 frame 裡；聲音由瀏覽器直接輸出，不經過車內喇叭的音效。 */
export class WebPlayer {
  media: WebMedia | null = null;
  message = '';
  onChange: () => void = () => {};
  /** 開始出聲 */
  onPlay: () => void = () => {};
  private readonly youtube: YouTube;
  private file: HTMLVideoElement | null = null;
  private level = 1;
  /** 電腦裡的影片：本機檔案的暫時網址、接到車內音響的節點 */
  private blob: string | null = null;
  private wired: (() => void) | null = null;
  /**
   * 把影片的聲音接到車內音響，回傳拆線用的函式；音效還沒啟動時回傳 null，改由瀏覽器直接輸出。
   * 只有本機檔案能接：其他網站的聲音瀏覽器不讓遊戲處理。
   */
  connect: ((el: HTMLMediaElement) => (() => void) | null) | null = null;

  constructor(private readonly frame: HTMLElement, visible: () => boolean) {
    this.youtube = new YouTube(frame, visible);
    this.youtube.onChange = () => {
      this.message = this.youtube.message;
      this.onChange();
    };
    this.youtube.onPlay = () => this.onPlay();
  }

  open(text: string): void {
    const media = parseWebMedia(text, location.origin);
    if (!media) {
      this.message = '認不出這個網址。請貼上完整網址，例如 https://…';
      return this.onChange();
    }
    if (media.kind !== 'youtube' || this.media?.kind !== 'youtube') this.stop();
    this.media = media;
    this.message = '';
    if (media.kind === 'youtube') void this.youtube.open(media.id);
    else if (media.kind === 'file') this.openFile(media.url);
    else this.openPage(media.url);
    this.onChange();
  }

  /** 播放電腦裡的影片（或音樂檔），聲音經過車內音響 */
  openLocal(file: File): void {
    this.stop();
    this.blob = URL.createObjectURL(file);
    this.media = { kind: 'file', url: this.blob, title: file.name.replace(/\.[^.]+$/, ''), source: '', local: true };
    this.openFile(this.blob);
    this.onChange();
  }

  /** 聲音正從車內音響播出 */
  get inCabin(): boolean {
    return !!this.wired && this.playing;
  }

  stop(): void {
    this.youtube.close();
    this.wired?.();
    this.wired = null;
    if (this.blob) URL.revokeObjectURL(this.blob);
    this.blob = null;
    if (this.file) {
      this.file.removeAttribute('src');
      this.file.load();
      this.file = null;
    }
    this.frame.replaceChildren();
    this.media = null;
    this.message = '';
    this.onChange();
  }

  /** 暫停。其他網站的播放器無法從外面控制，只能關掉 */
  pause(): void {
    if (this.media?.kind === 'page') this.stop();
    this.youtube.pause();
    this.file?.pause();
  }

  get playing(): boolean {
    if (this.media?.kind === 'youtube') return this.youtube.playing;
    return this.file ? !this.file.paused && !this.file.ended : this.media?.kind === 'page';
  }

  /** 純聲音的檔案不需要畫面 */
  get picture(): boolean {
    return !!this.media && !(this.file && this.file.readyState > 0 && !this.file.videoWidth);
  }

  set volume(v: number) {
    if (v === this.level) return;
    this.level = v;
    this.youtube.setVolume(v);
    if (this.file && !this.wired) this.file.volume = v;
  }

  private openFile(url: string): void {
    const v = document.createElement('video');
    this.file = v;
    v.controls = v.autoplay = v.playsInline = true;
    v.src = url;
    // 本機檔案接到車內音響，音量由混音器的音樂群組控制
    this.wired = this.blob ? (this.connect?.(v) ?? null) : null;
    v.volume = this.wired ? 1 : this.level;
    v.addEventListener('play', () => this.onPlay());
    for (const e of ['loadedmetadata', 'pause', 'ended']) v.addEventListener(e, () => this.onChange());
    v.addEventListener('error', () => {
      if (this.file !== v) return;
      this.message = this.blob ? '瀏覽器不支援這個影片格式，請改用 MP4（H.264）或 WebM' : '無法播放這個檔案：網址可能失效，或瀏覽器不支援這個格式';
      this.onChange();
    });
    this.frame.replaceChildren(v);
  }

  private openPage(url: string): void {
    const f = document.createElement('iframe');
    // 不給 allow-top-navigation，網頁才不會把遊戲帶走
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation');
    f.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    f.title = '網頁播放器';
    f.src = url;
    this.frame.replaceChildren(f);
    this.message = '畫面空白代表這個網站禁止嵌入，請改用「在新分頁開啟」';
    this.onPlay();
  }
}
