import { describe, expect, it } from 'vitest';
import { CARS, carById, peakOutput } from '../src/vehicle/cars';
import { skidpad } from './helpers';
import { sector } from './pilot';
import { road } from './wulingRoad';

const HAIRPINS = [2130, 2450] as const;
const wuling = road();
const time = (id: string, ay: number, grip = 1) =>
  sector(wuling, id, HAIRPINS[0], HAIRPINS[1], ay, grip, (c) => { c.diffMode = grip < 0.6 ? 'snow' : grip < 1 ? 'gravel' : 'tarmac'; });

describe('車款', () => {
  it('二十一台車，馬力與扭力符合設定', () => {
    const spec: Record<string, [number, number]> = {
      kaze86: [128, 149], 'kaze-roadster': [115, 135], 'hayate-sport': [140, 230], raijin70: [230, 324],
      raijin80: [280, 440], 'tsumuji-r': [280, 314], 'rai-evo9': [280, 400],
      'kaiju-r35': [573, 637], 'kaiju-r32': [280, 353], 'bayern-m4': [530, 650], 'bayern-m2': [480, 550], 'stuttgart-gt3': [510, 450], 'stuttgart-gt4': [420, 420], 'apex-f': [1000, 653], 'dirt-hunter': [380, 485], 'volt-x': [1400, 2000], 'zero-custom': [150, 204], yoruha: [620, 1400], akarai: [505, 620], gale: [204, 310], genbu: [491, 850],
    };
    expect(CARS.map((c) => c.id).sort()).toEqual(Object.keys(spec).sort());
    for (const c of CARS) {
      const { ps, nm } = peakOutput(c);
      expect(Math.abs(ps - spec[c.id][0]), `${c.name} ${ps} PS`).toBeLessThanOrEqual(5);
      expect(Math.abs(nm - spec[c.id][1]), `${c.name} ${nm} Nm`).toBeLessThanOrEqual(5);
    }
  });

  it('每台車都能平穩停住、起步與煞停', async () => {
    for (const c of CARS) {
      const { car, run } = await skidpad(c.id);
      run(2);
      expect(car.wheels.every((w) => w.grounded), c.name).toBe(true);
      run(4, { throttle: 1 });
      expect(car.speed, c.name).toBeGreaterThan(10);
      expect(Math.abs(car.position.x), c.name).toBeLessThan(0.5);
      run(Math.max(4, car.speed / 7), { brake: 0.9 }); // 加速越快的車，煞停要的時間越久
      expect(car.speed, c.name).toBeLessThan(1);
    }
  });

  it('Raijin 70 的渦輪遲滯比 Hayate 明顯', async () => {
    const build = async (id: string) => {
      const { car, step } = await skidpad(id);
      for (let i = 0; i < 480; i++) { step({ throttle: 1 }); if (car.boost > 0.7) return i; }
      return 480;
    };
    expect(await build('raijin70')).toBeGreaterThan((await build('hayate-sport')) * 1.5);
  });

  it('髮夾彎：大馬力不一定快', async () => {
    const [kaze, heavy] = [await time('kaze86', 11.2), await time('raijin70', 9.4)];
    expect(kaze).toBeLessThan(heavy);
  }, 20000); // GitHub 的機器比較慢，本機約 2.6 秒

  it('雨天與雪地：四驅優勢明顯', async () => {
    const [evo, gt] = [await time('rai-evo9', 7, 0.76), await time('raijin80', 7, 0.76)];
    expect(evo).toBeLessThan(gt * 0.97);
    const [evoSnow, kazeSnow] = [await time('rai-evo9', 4.2, 0.5), await time('kaze86', 4.2, 0.5)];
    expect(evoSnow).toBeLessThan(kazeSnow * 0.95);
    expect(carById('rai-evo9').drive.type).toBe('AWD');
  }, 60000); // 四趟模擬，慢的機器要 20 秒以上
});
