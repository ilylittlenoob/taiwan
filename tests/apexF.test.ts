import { describe, expect, it } from 'vitest';
import { sector } from './pilot';
import { skidpad } from './helpers';
import { road } from './wulingRoad';

const G = 9.81;
/** warm：輪胎與煞車固定在工作溫度 */
async function drive(warm: boolean) {
  const { car, step: raw } = await skidpad('apex-f');
  const hot = () => { if (warm) { car.tyreHeat.fill(95); car.brakeHeat.fill(500); } };
  const step: typeof raw = (input) => { hot(); raw(input); };
  const reach = (v: number) => { let t = 0; for (; car.speed < v && t < 20; t += 1 / 120) step({ throttle: 1 }); return t; };
  return { car, step, reach };
}

describe('Apex F', () => {
  it('輪胎熱了以後起步更快、煞車更短', async () => {
    const [cold, warm] = [await drive(false), await drive(true)];
    const [a, b] = [cold.reach(27.8), warm.reach(27.8)];
    expect(b).toBeLessThan(2.1);
    expect(a).toBeGreaterThan(b * 1.04);
    const stop = ({ car, step, reach }: typeof cold) => { reach(50); const v = car.speed; for (let i = 0; i < 48; i++) step({ brake: 1 }); return (v - car.speed) / 0.4 / G; };
    expect(stop(warm)).toBeGreaterThan(stop(cold) * 1.1);
  });

  it('下壓力：車速越快，能承受的側向 G 越大', async () => {
    const lateral = async (v: number) => {
      const { car, step, reach } = await drive(true);
      reach(v);
      let most = 0;
      for (let i = 0; i < 240; i++) { step({ throttle: 0.4, steer: 1 }); if (i > 90) most = Math.max(most, Math.abs(car.speed * car.yawRate) / G); }
      return most;
    };
    const [slow, fast] = [await lateral(18), await lateral(65)];
    expect(slow).toBeGreaterThan(2.4); // 慢速彎也要黏，遠高於一般跑車的 1.2 G
    expect(fast).toBeGreaterThan(slow * 1.35);
  });

  it('開快車胎溫會上升；高速時底板壓到路面會磨地', async () => {
    const { car, step, reach } = await drive(false);
    reach(40);
    expect(car.scrape).toBe(0);
    let scraped = 0;
    for (let i = 0; i < 120 * 14; i++) { step({ throttle: 1 }); scraped = Math.max(scraped, car.scrape); }
    expect(scraped).toBeGreaterThan(300);
    expect(car.tyreHeat[2]).toBeGreaterThan(55);
    expect(car.speed * 3.6).toBeGreaterThan(300);
    expect(car.speed * 3.6).toBeLessThan(340);
  });

  it('武嶺的髮夾彎開得過', async () => {
    const t = await sector(road(), 'apex-f', 2130, 2450, 8, 1);
    expect(Number.isFinite(t)).toBe(true);
    expect(t).toBeLessThan(40);
  }, 30000);
});
