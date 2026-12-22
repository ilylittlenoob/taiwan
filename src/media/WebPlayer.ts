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

  stop(): void {
    this.youtube.close();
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
    if (this.file) this.file.volume = v;
  }

  private openFile(url: string): void {
    const v = document.createElement('video');
    this.file = v;
    v.controls = v.autoplay = v.playsInline = true;
    v.volume = this.level;
    v.src = url;
    v.addEventListener('play', () => this.onPlay());
    for (const e of ['loadedmetadata', 'pause', 'ended']) v.addEventListener(e, () => this.onChange());
    v.addEventListener('error', () => {
      if (this.file !== v) return;
      this.message = '無法播放這個檔案：網址可能失效，或瀏覽器不支援這個格式';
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
