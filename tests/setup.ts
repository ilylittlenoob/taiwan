import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { setCrowd } from '../src/crowd/Crowd';
import { setTraffic } from '../src/traffic/baked';

// 車流、機車、停著的車與路人都要用這兩份模型；測試直接從磁碟讀
const read = (name: string): ArrayBuffer => {
  const raw = gunzipSync(fs.readFileSync(`public/models/${name}`));
  return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length) as ArrayBuffer;
};
setTraffic(read('traffic.bin.gz'));
setCrowd(read('crowd.bin.gz'));
