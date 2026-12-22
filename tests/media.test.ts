import { describe, expect, it } from 'vitest';
import { parseWeather, kindOf, windName } from '../src/env/WeatherService';
import { restorePad } from '../src/input/bindings';
import { isAudio, sortFiles } from '../src/media/library';
import { Queue } from '../src/media/Queue';
import { legacyText, readTags, tagsFromName, type Reader } from '../src/media/tags';
import { parseVideoId } from '../src/media/youtube';
import { parseWebMedia } from '../src/media/webUrl';
import { clock, Gps, quadMatrix } from '../src/ui/headunit/frame';
import { CarStatus } from '../src/vehicle/CarStatus';
import { skidpad } from './helpers';

const text = (s: string) => [...new TextEncoder().encode(s)];
const be = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le = (n: number) => be(n).reverse();
const safe = (n: number) => [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];
const zeros = (n: number) => new Array<number>(n).fill(0);
const JPG = [0xff, 0xd8, 0xff, 1, 2, 3];

const read = (bytes: number[]) => {
  const b = Uint8Array.from(bytes);
  const r: Reader = async (at, n) => b.subarray(at, at + n);
  return readTags(r, b.length);
};
const comment = (list: string[]) => [...le(4), ...text('test'), ...le(list.length), ...list.flatMap((s) => [...le(text(s).length), ...text(s)])];
const picture = [...be(3), ...be(10), ...text('image/jpeg'), ...be(0), ...zeros(16), ...be(JPG.length), ...JPG];
const id3 = (frames: number[][]) => [...text('ID3'), 3, 0, 0, ...safe(frames.flat().length), ...frames.flat()];
const frame = (id: string, body: number[]) => [...text(id), ...be(body.length), 0, 0, ...body];

describe('音樂標籤', () => {
  it('MP3：ID3v2 的 UTF-16 與 UTF-8 文字、封面', async () => {
    const utf16 = [1, 0xff, 0xfe, ...[...'武嶺'].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])];
    const t = await read([...id3([frame('TIT2', utf16), frame('TPE1', [3, ...text('山風')]), frame('APIC', [0, ...text('image/jpeg'), 0, 3, 0, ...JPG])]), ...zeros(200)]);
    expect(t).toMatchObject({ title: '武嶺', artist: '山風', cover: { type: 'image/jpeg' } });
    expect([...t.cover!.data]).toEqual(JPG);
  });

  it('舊 MP3 的 Big5 標籤不會變亂碼', () => {
    expect(legacyText(Uint8Array.from([0xa5, 0x78, 0xc6, 0x57]))).toBe('台灣');
    expect(legacyText(Uint8Array.from(text('Song')))).toBe('Song');
  });

  it('FLAC：Vorbis comment 與封面', async () => {
    const c = comment(['TITLE=雲海', 'artist=甲', 'ALBUM=乙']);
    const block = (kind: number, last: boolean, b: number[]) => [kind | (last ? 128 : 0), ...be(b.length).slice(1), ...b];
    const t = await read([...text('fLaC'), ...block(0, false, zeros(34)), ...block(6, false, picture), ...block(4, true, c)]);
    expect(t).toMatchObject({ title: '雲海', artist: '甲', album: '乙' });
    expect([...t.cover!.data]).toEqual(JPG);
  });

  it('OGG：標籤跨頁也能讀', async () => {
    const page = (lacing: number[], body: number[]) => [...text('OggS'), ...zeros(22), lacing.length, ...lacing, ...body];
    const packet = [3, ...text('vorbis'), ...comment([`TITLE=${'長'.repeat(120)}`, 'ARTIST=丙'])];
    const n = packet.length;
    const t = await read([...page([30], zeros(30)), ...page([255], packet.slice(0, 255)), ...page([n - 255], packet.slice(255)), ...page([1], [0])]);
    expect(t.title).toBe('長'.repeat(120));
    expect(t.artist).toBe('丙');
  });

  it('M4A 與 WAV', async () => {
    const box = (name: string, body: number[]) => [...be(body.length + 8), ...[...name].map((c) => c.charCodeAt(0)), ...body];
    const data = (type: number, body: number[]) => box('data', [...be(type), ...be(0), ...body]);
    const ilst = box('ilst', [...box('\xa9nam', data(1, text('合歡'))), ...box('\xa9ART', data(1, text('丁'))), ...box('covr', data(13, JPG))]);
    const m4a = await read([...box('ftyp', text('M4A ')), ...box('mdat', zeros(50)), ...box('moov', box('udta', box('meta', [0, 0, 0, 0, ...ilst])))]);
    expect(m4a).toMatchObject({ title: '合歡', artist: '丁' });
    expect([...m4a.cover!.data]).toEqual(JPG);
    const info = [...text('INFO'), ...text('INAM'), ...le(4), ...text('Wind')];
    expect(await read([...text('RIFF'), ...le(0), ...text('WAVE'), ...text('LIST'), ...le(info.length), ...info])).toMatchObject({ title: 'Wind' });
  });

  it('壞掉的檔案不會出錯；沒有標籤時用檔名', async () => {
    expect(await read([...text('ID3'), 3, 0, 0, 127, 127, 127, 127])).toEqual({});
    expect(await read([1, 2, 3])).toEqual({});
    expect(tagsFromName('03 - 某人 - 某曲.mp3')).toEqual({ artist: '某人', title: '某曲' });
    expect(tagsFromName('純音樂.flac')).toEqual({ title: '純音樂' });
  });

  it('只收支援的格式，檔名依數字排序', () => {
    expect(['a.mp3', 'b.FLAC', 'c.txt', '._d.mp3', 'e.opus'].filter(isAudio)).toEqual(['a.mp3', 'b.FLAC', 'e.opus']);
    expect(sortFiles([{ name: '10.mp3', folder: '' }, { name: '2.mp3', folder: '' }]).map((f) => f.name)).toEqual(['2.mp3', '10.mp3']);
  });
});

describe('播放順序', () => {
  it('隨機時每一輪每首各播一次', () => {
    let seed = 1;
    const q = new Queue(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
    q.reset(9);
    q.shuffle = true;
    expect(new Set(Array.from({ length: 9 }, () => q.next(true))).size).toBe(9);
    const last = q.current;
    expect(q.next(true)).not.toBe(last);
  });

  it('重複模式', () => {
    const q = new Queue();
    q.reset(2);
    q.select(1);
    expect(q.next(true)).toBe(0);
    q.repeat = 'one';
    expect(q.next(true)).toBe(0);
    expect(q.next()).toBe(1); // 手動按下一首仍會換歌
    q.repeat = 'off';
    expect(q.next(true)).toBeNull();
    expect(q.previous()).toBe(0);
  });
});

describe('車機', () => {
  it('認得各種 YouTube 網址，拒絕其他網站', () => {
    const id = 'dQw4w9WgXcQ';
    for (const s of [id, `https://www.youtube.com/watch?v=${id}&t=3s`, `youtu.be/${id}?si=x`, `https://youtube.com/shorts/${id}`, `https://m.youtube.com/live/${id}`]) expect(parseVideoId(s), s).toBe(id);
    for (const s of ['', 'abc', `https://example.com/watch?v=${id}`, 'https://youtube.com/watch?v=short', 'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ']) expect(parseVideoId(s), s).toBeNull();
  });

  it('任何網址都能判斷播放方式', () => {
    const at = (s: string) => parseWebMedia(s, 'http://localhost:5173');
    expect(at('https://youtu.be/dQw4w9WgXcQ')).toMatchObject({ kind: 'youtube', id: 'dQw4w9WgXcQ' });
    expect(at('https://a.com/%E9%9B%B2%E6%B5%B7.mp3?x=1')).toMatchObject({ kind: 'file', title: '雲海' });
    expect(at('example.com:8080/v/movie.MP4')).toMatchObject({ kind: 'file', title: 'movie' });
    expect(at('https://vimeo.com/76979871')).toMatchObject({ kind: 'page', url: 'https://player.vimeo.com/video/76979871', source: 'https://vimeo.com/76979871' });
    expect(at('https://www.twitch.tv/abc')).toMatchObject({ url: 'https://player.twitch.tv/?channel=abc&parent=localhost' });
    expect(at('www.example.com/page')).toMatchObject({ kind: 'page', url: 'https://www.example.com/page', title: 'example.com' });
    for (const s of ['', 'javascript:alert(1)', 'data:text/html,x', 'file:///C:/a.mp4', '你好', 'http://localhost:5173/']) expect(at(s), s).toBeNull();
  });

  it('時鐘', () => {
    expect(clock(23.99)).toBe('23:59');
  });

  it('隧道中 GPS 停在最後的位置，出隧道幾秒後才恢復', () => {
    const gps = new Gps();
    const at = (z: number, tunnel: number, dt = 0.1) => gps.update(dt, { x: 0, z, yaw: 0, index: 0, altitude: null, place: '', tunnel });
    at(1, 0);
    at(5, 1);
    at(9, 1);
    expect([gps.lost, gps.searching, gps.fix!.z]).toEqual([true, false, 1]);
    at(12, 0);
    expect([gps.lost, gps.searching, gps.fix!.z]).toEqual([true, true, 1]);
    at(20, 0, 3);
    expect([gps.lost, gps.fix!.z]).toEqual([false, 20]);
  });

  it('舊存檔的 View 與十字鍵改給車機，自訂按鍵保留且不重複', () => {
    const p = restorePad({ lights: 12, diff: 13, reset: 8, camera: 1, handbrake: 0 });
    expect([p.unit, p.volumeUp, p.camera]).toEqual([8, 12, 1]);
    const used = Object.values(p).filter((v) => v >= 0);
    expect(new Set(used).size).toBe(used.length);
    expect(restorePad({ ...p, reset: 12, volumeUp: 11 }).reset).toBe(12); // 新存檔照使用者的設定
  });

  it('油耗、水溫、胎溫在合理範圍', async () => {
    const { car, run, step } = await skidpad('kaze86');
    const s = new CarStatus();
    const drive = (seconds: number, throttle: number, steer = 0, handbrake = false) => {
      for (let i = 0; i < seconds * 120; i++) {
        step({ throttle: car.speed > 18 ? 0 : throttle, steer, handbrake });
        s.update(1 / 120, car, car.car, 15);
      }
    };
    run(1);
    drive(60, 0.5, 0.25); // 繞圈，才不會開出測試場
    expect(s.average).toBeGreaterThan(4);
    expect(s.average).toBeLessThan(28); // 持續繞圈、油門開開關關，比一般行駛耗油
    drive(180, 0.6, 0.25);
    expect(s.coolant).toBeGreaterThan(78);
    expect(s.coolant).toBeLessThan(108);
    const before = s.tyres[2];
    drive(3, 1, 1, true);
    expect(s.tyres[2]).toBeGreaterThan(before + 2);
    expect(Math.max(...s.tyres)).toBeLessThan(150);
  });
});

describe('武嶺天氣', () => {
  it('WMO 代碼對應', () => {
    expect([kindOf(0, 0, 0), kindOf(2, 0, 0), kindOf(45, 0, 0), kindOf(61, 0.5, 0), kindOf(65, 9, 0), kindOf(73, 0, 0.4), kindOf(95, 5, 0)]).toEqual(['晴', '多雲', '濃霧', '小雨', '大雨', '小雪', '雷雨']);
    expect(windName(350)).toBe('北風');
  });

  it('格式不對時回傳 null，缺少的欄位用預設值', () => {
    expect(parseWeather(null, 0)).toBeNull();
    expect(parseWeather({ current: { weather_code: 'x' } }, 0)).toBeNull();
    const w = parseWeather({ current: { weather_code: 3, temperature_2m: 6.4 }, daily: { sunrise: ['2026-12-21T06:31'], sunset: [] } }, 5)!;
    expect(w).toMatchObject({ kind: '陰', temperature: 6.4, sunrise: '06:31', sunset: '--:--', updated: 5 });
  });
});

describe('中控台螢幕上的播放視窗', () => {
  it('四個角都對到螢幕上的位置（含透視）', () => {
    const q = [100, 50, 400, 80, 380, 260, 120, 230];
    const m = quadMatrix(480, 281, q);
    const map = (x: number, y: number) => {
      const w = m[3] * x + m[7] * y + m[15];
      return [(m[0] * x + m[4] * y + m[12]) / w, (m[1] * x + m[5] * y + m[13]) / w];
    };
    const got = [map(0, 0), map(480, 0), map(480, 281), map(0, 281)].flat();
    got.forEach((v, i) => expect(v).toBeCloseTo(q[i], 6));
  });
});
