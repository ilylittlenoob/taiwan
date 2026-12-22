import { lastFolder, pickFiles, pickFolder, canPickFolder, type Folder, type SourceFile } from './library';
import { Queue, REPEATS } from './Queue';
import { readTags, tagsFromName, type Tags } from './tags';

export interface Track {
  file: SourceFile;
  title: string;
  artist?: string;
  album?: string;
  /** 已經讀過標籤 */
  read: boolean;
}

/** 本機音樂播放器。聲音經由 output 接進車內喇叭。 */
export class MusicPlayer {
  readonly queue = new Queue();
  tracks: Track[] = [];
  folder = '';
  /** 封面的網址，沒有時為 null */
  cover: string | null = null;
  coverImage: HTMLImageElement | null = null;
  /** 需要重新授權的資料夾名稱 */
  pending: string | null = null;
  message = '';
  loading = false;
  /** 清單或曲目改變時通知介面 */
  onChange: () => void = () => {};

  private readonly el = new Audio();
  private source: MediaElementAudioSourceNode | null = null;
  private url: string | null = null;
  private saved: Awaited<ReturnType<typeof lastFolder>> = null;
  private job = 0;
  private failures = 0;

  constructor() {
    this.el.preload = 'auto';
    this.el.addEventListener('ended', () => {
      const i = this.queue.next(true);
      if (i !== null) void this.load(i, true);
      else this.onChange();
    });
    for (const e of ['play', 'pause', 'loadedmetadata'] as const) this.el.addEventListener(e, () => this.onChange());
    this.el.addEventListener('playing', () => (this.failures = 0));
    this.el.addEventListener('error', () => {
      if (!this.el.src || !this.current) return;
      this.fail(`瀏覽器無法播放「${this.current.title}」`);
    });
  }

  get current(): Track | null {
    return this.tracks[this.queue.current] ?? null;
  }

  get playing(): boolean {
    return !this.el.paused && !this.el.ended;
  }

  get time(): number {
    return this.el.currentTime;
  }

  get duration(): number {
    return Number.isFinite(this.el.duration) ? this.el.duration : 0;
  }

  /** 接到車內音響。只能接一次；同一個 AudioContext 內有效 */
  connect(ctx: AudioContext, to: AudioNode): void {
    this.source ??= ctx.createMediaElementSource(this.el);
    this.source.connect(to);
  }

  /** 找回上次的資料夾；授權還在就直接載入 */
  async restore(): Promise<void> {
    this.saved = await lastFolder();
    if (!this.saved) return;
    if (this.saved.needs) {
      this.pending = this.saved.name;
      this.onChange();
    } else await this.reauthorize();
  }

  /** 要在滑鼠或鍵盤操作之後呼叫，瀏覽器才會跳出授權視窗 */
  async reauthorize(): Promise<void> {
    await this.fill(async () => (await this.saved?.authorize()) ?? null, '沒有取得授權，請再試一次或重新選擇資料夾');
  }

  async chooseFolder(): Promise<void> {
    await this.fill(() => (canPickFolder() ? pickFolder() : pickFiles(true)));
  }

  async chooseFiles(): Promise<void> {
    await this.fill(() => pickFiles(false));
  }

  toggle(): void {
    if (!this.current) {
      const i = this.queue.next();
      if (i !== null) void this.load(i, true);
    } else if (this.playing) this.el.pause();
    else void this.el.play().catch((err) => this.fail(String(err)));
  }

  pause(): void {
    this.el.pause();
  }

  play(i: number): void {
    this.queue.select(i);
    void this.load(i, true);
  }

  next(): void {
    const i = this.queue.next();
    if (i !== null) void this.load(i, true);
  }

  /** 播超過 3 秒時先回到開頭，跟真的車機一樣 */
  previous(): void {
    if (this.el.currentTime > 3) {
      this.el.currentTime = 0;
      return;
    }
    const i = this.queue.previous();
    if (i !== null) void this.load(i, true);
  }

  seek(seconds: number): void {
    if (this.duration) this.el.currentTime = Math.min(Math.max(seconds, 0), this.duration);
  }

  toggleShuffle(): void {
    this.queue.shuffle = !this.queue.shuffle;
    this.onChange();
  }

  cycleRepeat(): void {
    this.queue.repeat = REPEATS[(REPEATS.indexOf(this.queue.repeat) + 1) % REPEATS.length];
    this.onChange();
  }

  private async fill(get: () => Promise<Folder | null>, denied = ''): Promise<void> {
    this.message = '';
    this.loading = true;
    this.onChange();
    try {
      const f = await get();
      if (!f) this.message = denied;
      else if (!f.files.length) this.message = `「${f.name}」裡沒有可播放的音樂（MP3、FLAC、AAC、OGG、WAV）`;
      else {
        this.pause();
        this.folder = f.name;
        this.pending = null;
        this.tracks = f.files.map((file) => ({ file, read: false, ...tagsFromName(file.name) }));
        this.queue.reset(this.tracks.length);
        const first = this.queue.next();
        if (first !== null) void this.load(first, false);
        void this.readAll();
      }
    } catch (err) {
      // 搖桿按鈕不算使用者操作，瀏覽器不會開啟檔案視窗
      const blocked = err instanceof DOMException && (err.name === 'SecurityError' || err.name === 'NotAllowedError');
      this.message = blocked ? '瀏覽器規定選擇檔案要用滑鼠或鍵盤，請點一下按鈕或按 Enter' : '讀取失敗，請再試一次';
      if (!blocked) console.warn(err);
    }
    this.loading = false;
    this.onChange();
  }

  private async load(i: number, play: boolean): Promise<void> {
    const job = ++this.job;
    const track = this.tracks[i];
    try {
      const file = await track.file.open();
      if (job !== this.job) return;
      if (this.url) URL.revokeObjectURL(this.url);
      this.el.src = this.url = URL.createObjectURL(file);
      this.message = '';
      this.onChange();
      if (play) await this.el.play();
      const tags = await this.tags(track, file);
      if (job === this.job) this.setCover(tags);
    } catch (err) {
      if (job !== this.job || (err instanceof DOMException && err.name === 'AbortError')) return;
      if (err instanceof DOMException && err.name === 'NotSupportedError') return; // error 事件會處理
      this.fail(`無法開啟「${track.title}」`);
    }
    this.onChange();
  }

  /** 播不了就跳下一首；整份清單都失敗時停下來 */
  private fail(text: string): void {
    this.message = text;
    this.failures++;
    if (this.failures < Math.min(this.tracks.length, 5)) {
      const i = this.queue.next();
      if (i !== null) void this.load(i, true).then(() => (this.message ||= text));
    }
    this.onChange();
  }

  private setCover(tags: Tags): void {
    if (this.cover) URL.revokeObjectURL(this.cover);
    this.cover = null;
    this.coverImage = null;
    if (!tags.cover) return;
    this.cover = URL.createObjectURL(new Blob([tags.cover.data as Uint8Array<ArrayBuffer>], { type: tags.cover.type }));
    const img = new Image();
    img.src = this.cover;
    this.coverImage = img;
  }

  private async tags(track: Track, file: File): Promise<Tags> {
    const tags = await readTags(async (at, n) => new Uint8Array(await file.slice(at, at + n).arrayBuffer()), file.size);
    if (!track.read) {
      track.read = true;
      track.title = tags.title ?? track.title;
      track.artist = tags.artist ?? track.artist;
      track.album = tags.album;
    }
    return tags;
  }

  /** 背景讀取全部標籤，一次四首 */
  private async readAll(): Promise<void> {
    const list = this.tracks;
    for (let i = 0; i < list.length && this.tracks === list; i += 4) {
      await Promise.all(list.slice(i, i + 4).map(async (t) => {
        if (!t.read) await t.file.open().then((f) => this.tags(t, f)).catch(() => (t.read = true));
      }));
      if (i % 40 === 0) this.onChange();
    }
    if (this.tracks === list) this.onChange();
  }
}
