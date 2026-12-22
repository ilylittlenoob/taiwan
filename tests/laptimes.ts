import fs from 'node:fs';
import { CARS, carById } from '../src/vehicle/cars';
import type { VehicleSim } from '../src/vehicle/VehicleSim';
import { sector } from './pilot';
import { road } from './wulingRoad';

/**
 * 每台車在武嶺的最佳秒數（npm run laptimes）。
 * 先在髮夾彎路段找出不撞護欄的最大側向加速度，再用它開完全程；撞到就降 4% 重來。
 */
const CONDITIONS = [
  { id: 'dry', label: '乾燥', grip: 1 },
  { id: 'rain', label: '雨天', grip: 0.76 },
  { id: 'snow', label: '雪地', grip: 0.5 },
] as const;
const HAIRPINS = [2130, 2450] as const;

const setup = (grip: number) => (c: VehicleSim) => {
  // 自訂驅動模式的車（4WD／2WD）一律用 4WD；其他四驅依路面切換
  if (c.car.drive.awd?.modes) c.diffMode = 'tarmac';
  else c.diffMode = grip < 0.6 ? 'snow' : grip < 1 ? 'gravel' : 'tarmac';
};

async function best(id: string, grip: number, start: number, end: number, lo: number, hi: number) {
  const r = road();
  let ok = lo;
  let time = Infinity;
  for (let k = 0; k < 7; k++) {
    const ay = (lo + hi) / 2;
    const t = await sector(r, id, start, end, ay, grip, setup(grip));
    if (Number.isFinite(t)) {
      lo = ay;
      ok = ay;
      time = Math.min(time, t);
    } else hi = ay;
  }
  return { ay: ok, time };
}

export async function main(argv: string[]): Promise<number> {
  const only = argv.includes('--car') ? argv[argv.indexOf('--car') + 1].split(',') : null;
  const conds = argv.includes('--cond') ? CONDITIONS.filter((c) => argv[argv.indexOf('--cond') + 1].split(',').includes(c.id)) : CONDITIONS;
  const r = road();
  const n = r.samples.length;
  const rows: string[] = [];
  for (const car of CARS.filter((c) => !only || only.includes(c.id))) {
    const cells: string[] = [];
    for (const cond of conds) {
      const t0 = performance.now();
      const hair = await best(car.id, cond.grip, HAIRPINS[0], HAIRPINS[1], 2, 15 * cond.grip);
      let ay = hair.ay;
      let full = Infinity;
      for (let k = 0; k < 14 && !Number.isFinite(full); k++, ay *= 0.95) full = await sector(r, car.id, 20, n - 30, ay, cond.grip, setup(cond.grip));
      const line = `${carById(car.id).name} ${cond.label}：髮夾彎 ${hair.time.toFixed(2)} s、全程 ${fmt(full)}（側向 ${ay.toFixed(1)} m/s²，${((performance.now() - t0) / 1000).toFixed(0)} 秒）`;
      console.log(line);
      cells.push(fmt(full), hair.time.toFixed(2));
    }
    rows.push(`| ${car.name} | ${car.drive.type} | ${car.mass} | ${cells.join(' | ')} |`);
  }
  const head = `| 車款 | 驅動 | 車重 | ${conds.map((c) => `${c.label}全程 | ${c.label}髮夾彎`).join(' | ')} |\n|${'---|'.repeat(3 + conds.length * 2)}`;
  const table = `${head}\n${rows.join('\n')}\n`;
  console.log(`\n${table}`);
  fs.mkdirSync('reports', { recursive: true });
  fs.writeFileSync(`reports/laptimes${only ? '-' + only.join('_') : ''}${argv.includes('--cond') ? '-' + conds.map((c) => c.id).join('_') : ''}.md`, table);
  return 0;
}

const fmt = (t: number) => (Number.isFinite(t) ? `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}` : '—');
