import { clamp, lerp, smoothstep } from '../../core/math';
import BASE from '../cars/zeroCustom';
import { peakOutput } from '../cars/output';
import type { CarSpec, EngineSpec, SoundSpec, Turbo } from '../cars/types';
import { GATE_6 } from '../../driver/types';
import { fieldOf, FIELDS, optionOf, valueOf, type ZeroBuild } from './parts';

/** 改裝 → 車輛規格。純計算：物理、聲音、車庫都只讀算出來的 CarSpec */

/** 引擎形式：排氣量範圍（公升）、汽缸數、重量、重心位置 */
const ENGINES = [
  { cyl: 4, litre: [1.3, 2.6], kg: 128, at: 0.96 },
  { cyl: 6, litre: [2.0, 3.6], kg: 178, at: 1.0 },
  { cyl: 6, litre: [2.4, 4.2], kg: 166, at: 0.95 },
  { cyl: 8, litre: [3.4, 6.6], kg: 205, at: 0.97 },
  { cyl: 4, litre: [1.1, 2.0], kg: 108, at: 0.86 },
  { cyl: 0, litre: [150, 700], kg: 430, at: 0.5 },
];
/** 輪胎：抓地、濕滑損失、滾動 */
const TYRES = [
  { grip: 1.02, slick: 1, falloff: 1.38 }, { grip: 1.18, slick: 1, falloff: 1.34 }, { grip: 1.32, slick: 1.3, falloff: 1.32 },
  { grip: 1.48, slick: 1.95, falloff: 1.3 }, { grip: 1.0, slick: 0.42, falloff: 1.36 }, { grip: 1.06, slick: 0.5, falloff: 1.36 },
];
const BRAKES = [0.92, 1.05, 1.18, 1.26, 1.34];
const DIFFS = [[0, 0.02], [45, 0.3], [95, 0.42], [170, 0.58]];
/** 寬體讓輪拱往外多少（公尺） */
export const WIDE = [0, 0.022, 0.045, 0.058, 0.055, 0.065];
/** 輪拱外緣離車身中心（原車）、輪胎內側最多能到哪裡 */
const ARCH = 0.912;
const INNER = 0.53;
const PS = 7023.5;

/** 引擎的幾何與限制 */
export function engineFacts(b: ZeroBuild) {
  const e = ENGINES[b.engine];
  const size = lerp(e.litre[0], e.litre[1], valueOf(b, 'disp') / 100);
  const ev = b.engine === 5;
  const rotary = b.engine === 4;
  const bs = valueOf(b, 'bore');
  const cyl = size / 1000 / Math.max(e.cyl, 1);
  const stroke = rotary ? 0.074 : Math.cbrt((4 * cyl) / (Math.PI * bs * bs));
  /** 平均活塞速度 26 m/s 是極限 */
  const most = ev ? 15500 : rotary ? 10000 : Math.floor((26 * 30) / stroke / 50) * 50;
  const redline = ev ? 15000 : Math.min(valueOf(b, 'redline'), most);
  const boosted = !ev && b.induction > 0;
  const boost = boosted ? valueOf(b, 'boost') : 0;
  /** 爆震：壓縮比與增壓一起算，超過的部分要退點火 */
  const knock = ev ? 0 : Math.max(0, valueOf(b, 'cr') * (1 + 0.55 * boost) - 15.5);
  return { ...e, size, ev, rotary, bs, bore: stroke * bs, stroke, most, redline, boost, knock };
}

/** 各轉速的扭力：進氣效率 × 平均有效壓力 × 增壓 − 摩擦 */
function torqueCurve(b: ZeroBuild): EngineSpec {
  const f = engineFacts(b);
  if (f.ev) {
    const kw = f.size;
    const base = 4600;
    const nm = (kw * 9549) / base;
    const rpm = [0, 2500, base, 5600, 7000, 9000, 11500, 14000, 15600];
    return { curve: rpm.map((r) => [r, Math.round(r <= base ? nm : (nm * base) / r)]), idle: 0, redline: f.redline, limiter: 15400, inertia: 0.03 };
  }
  const cam = b.cam;
  const cr = valueOf(b, 'cr');
  const eff = (1 - cr ** -0.3) / (1 - 10.5 ** -0.3);
  const peak = (f.rotary ? 5200 : 3500 + (f.bs - 0.95) * 2200 + (0.086 / f.stroke - 1) * 2200) + cam * 900;
  const [low, high] = [4300 - cam * 320, 4300 + cam * 420];
  const fill = 0.94 + 0.045 * cam;
  const retard = Math.max(0.5, 1 - 0.055 * f.knock);
  const charge = (1 + f.boost * 0.82) * (b.induction === 3 ? 1 - 0.07 * f.boost : 1) * retard;
  const litre = f.rotary ? f.size * 1.55 : f.size; // 轉子每轉的做功次數是活塞引擎的兩倍，效率較差
  const at = (rpm: number) => {
    const d = (rpm - peak) / (rpm < peak ? low : high);
    const na = ((litre * 1e-3 * 13.4e5) / (4 * Math.PI)) * eff * fill * Math.exp(-d * d);
    // 大渦輪高轉能撐住；雙渦輪（小顆）高轉先沒氣
    const top = b.induction === 2 ? 1 - 0.1 * smoothstep(6000, 9000, rpm) : 1;
    return Math.max(20, na * charge * top - litre * 2.1 * (rpm / 1000) ** 1.25 * 0.5);
  };
  const rpms = [900];
  for (let r = 1500; r < f.redline; r += 500) rpms.push(r);
  rpms.push(f.redline, f.redline + 250);
  const gain = 1 + f.boost * 0.82;
  const share = 1 - 1 / gain;
  const scale = 2 / Math.max(litre, 1);
  const from = 1500 + 950 * f.boost * scale;
  const turbo = (k: number, s: number): Turbo => ({ share: s, from: Math.min(f.redline * 0.55, from * k), full: Math.min(f.redline * 0.82, (from + 900 + 500 * f.boost) * k), lag: (0.14 + 0.3 * f.boost) * k });
  return {
    curve: rpms.map((r) => [r, Math.round(at(r))]),
    idle: 800 + cam * 130,
    redline: f.redline,
    limiter: f.redline + 150,
    inertia: 0.05 + 0.02 * litre + (f.rotary ? -0.03 : 0),
    ...(b.induction === 1 ? { turbos: [turbo(1, share)] } : b.induction === 2 ? { turbos: [turbo(0.72, share / 2), turbo(0.84, share / 2)] } : {}),
  };
}

const SOUNDS: SoundSpec[] = [
  { firings: 4, pulse: 0.48, uneven: 0.15, resonance: [[120, 1, 16], [260, 0.7, 9], [520, 0.3, 5]], cutoff: 2000, intake: 0.45, turbo: 0, crackle: 0.5, brap: 0 },
  { firings: 6, pulse: 0.46, uneven: 0.12, resonance: [[105, 1, 17], [220, 0.85, 9], [460, 0.4, 5]], cutoff: 2000, intake: 0.5, turbo: 0, crackle: 0.5, brap: 0 },
  { firings: 6, pulse: 0.44, uneven: 0.2, banks: 0.1, resonance: [[110, 1, 16], [240, 0.8, 9], [480, 0.35, 5]], cutoff: 1950, intake: 0.45, turbo: 0, crackle: 0.5, brap: 0 },
  { firings: 8, pulse: 0.52, uneven: 0.34, banks: 0.2, resonance: [[85, 1, 20], [180, 0.9, 11], [380, 0.35, 6]], cutoff: 1700, intake: 0.35, turbo: 0, crackle: 0.6, brap: 0 },
  { firings: 4, pulse: 0.32, uneven: 0.1, resonance: [[170, 0.9, 11], [380, 0.9, 8], [820, 0.35, 5]], cutoff: 2500, intake: 0.45, turbo: 0, crackle: 0.65, brap: 1 },
  { firings: 8, pulse: 0.9, uneven: 0, resonance: [[150, 0.5, 14], [380, 0.7, 10], [620, 0.25, 6]], cutoff: 2300, intake: 0.1, turbo: 0, crackle: 0, brap: 0, motor: true },
];
/** 排氣：[低頻共鳴、截止頻率、回火] */
const PIPES = [[1, 0.95, 0.7], [1, 1, 1], [1.05, 1, 1], [1, 1.05, 1.1], [1.15, 1.08, 1.5], [0.95, 1.1, 1.3], [0.95, 1.14, 1.3]];

function sound(b: ZeroBuild, boost: number): SoundSpec {
  const s = SOUNDS[b.engine];
  if (s.motor) return s;
  const [res, cut, pop] = PIPES[b.exhaust];
  return {
    ...s,
    resonance: s.resonance.map(([hz, k, ms], i) => [hz, clamp(k * (i ? 1 : res), 0, 1.1), ms]),
    cutoff: Math.min(2700, s.cutoff * cut),
    intake: clamp(s.intake + (b.induction === 3 ? 0.3 : 0) + b.cam * 0.04, 0, 0.85),
    turbo: b.induction === 1 || b.induction === 2 ? clamp(0.3 + boost * 0.25, 0, 0.8) : 0,
    crackle: clamp(s.crackle * pop, 0, 1),
    uneven: clamp(s.uneven + b.cam * 0.04, 0, 0.5),
    brap: s.brap || (b.cam === 3 ? 0.5 : 0),
  };
}

/** 輪胎與輪拱：寬度、ET 超出能放的範圍時修正 */
export function fitment(b: ZeroBuild) {
  const outer = ARCH + WIDE[b.flare];
  const width = Math.min(valueOf(b, 'tyreWidth') / 1000, outer - INNER);
  const want = 0.785 + (35 - valueOf(b, 'et')) / 1000;
  const half = clamp(want, INNER + width / 2, outer - width / 2);
  return { width, half, outer, trimmed: Math.abs(half - want) > 0.0005 || width < valueOf(b, 'tyreWidth') / 1000 - 0.0005 };
}

export function derive(b: ZeroBuild): CarSpec {
  const f = engineFacts(b);
  const engine = torqueCurve(b);
  const fit = fitment(b);
  const litre = f.ev ? 0 : f.size;
  // ── 重量與重心：每個零件各自的位置 ──
  let mass = 0;
  let moment = 0;
  const load = (kg: number, at = 0.5) => { mass += kg; moment += kg * at; };
  load(868, 0.475);
  load(f.ev ? f.kg + f.size * 0.16 : f.kg + litre * 9, f.at);
  let [cd, down, cool] = [0.325, 0.06, 1];
  for (const o of FIELDS) {
    if (!o.options || (o.when && !o.when(b))) continue;
    const p = o.options[b[o.key]];
    if (p.kg) load(p.kg, p.at ?? (o.page === 'engine' ? 0.95 : o.key === 'box' ? 0.68 : 0.5));
    cd += p.cd ?? 0;
    down += p.down ?? 0;
    cool += p.cool ?? 0;
  }
  const rimIn = valueOf(b, 'rimSize');
  load((rimIn - 18) * 5 + (fit.width - 0.245) * 160 + 38, 0.5);
  load(valueOf(b, 'ballast'), valueOf(b, 'ballastAt') / 100);
  if (!f.ev) load((valueOf(b, 'gears') - 6) * 3, 0.66);
  const frontWeight = clamp(moment / mass, 0.38, 0.64);
  mass = Math.round(mass);

  // ── 抓地 ──
  const t = TYRES[b.tyre];
  const wide = (fit.width / 0.245) ** 0.2;
  const camber = (deg: number) => 1.02 - 0.0055 * (Math.abs(deg) - 2.5) ** 2;
  const [spring, damper, barF, barR] = ['spring', 'damper', 'barF', 'barR'].map((k) => valueOf(b, k));
  const settled = 1 - 0.0022 * (spring - 5.5) ** 2 - 0.0016 * (damper - 5.5) ** 2;
  const lean = (barF - barR) * 0.006;
  const grip = t.grip * wide * settled;
  const ride = valueOf(b, 'ride') / 1000;

  // ── 傳動 ──
  const type = (['RWD', 'FWD', 'AWD'] as const)[b.layout];
  const [pre, lock] = DIFFS[b.diff];
  const gears = f.ev ? [1] : Array.from({ length: valueOf(b, 'gears') }, (_, i) => valueOf(b, `g${i + 1}`)).sort((a, c) => c - a);
  const final = valueOf(b, 'final') * (f.ev ? 1.75 : 1);
  const names = ['手排', '序列式', '雙離合'];
  const ps = peakOutput({ engine } as CarSpec).ps;
  const front = valueOf(b, 'split') / 100;
  const box = f.ev ? 1 : b.box;
  const gate = box === 0 && gears.length <= 6 ? GATE_6 : Object.fromEntries([-1, ...gears.map((_, i) => i + 1)].map((g) => [g, [0, g % 2 ? 1 : -1]]));
  const color = optionOf(b, 'color').color!;
  const area = 2.02 + WIDE[b.flare] * 1.4 + Math.max(0, ride) * 1.5;
  cd += (fit.width - 0.245) * 0.12 + ride * 0.25;
  const spec: CarSpec = {
    ...BASE,
    engineLabel: f.ev ? `${Math.round(f.size)} kW 電動馬達` : `${f.size.toFixed(1)}L ${['直四', '直六', 'V6', 'V8', '雙轉子'][b.engine]}${['', '單渦輪', '雙渦輪', '機械增壓'][b.induction]}`,
    custom: { ...b },
    ride,
    mass, frontWeight,
    comHeight: (f.ev ? -0.07 : 0) + ride * 0.8,
    yawInertia: 0.92,
    track: fit.half * 2,
    wheelWidth: fit.width,
    engine,
    cooling: f.ev ? undefined : { load: Math.min(3.2, (ps / (300 * Math.max(0.5, cool))) * (1 + 0.3 * f.boost) + f.knock * 0.12) },
    gears, finalDrive: final, reverse: f.ev ? 1 : 3.4,
    shiftTime: f.ev ? 0.05 : [0.24, 0.075, 0.06][box],
    dct: !f.ev && box === 2,
    gearboxLabel: f.ev ? '單速直驅' : `${gears.length} 速${names[box]}`,
    electric: f.ev ? { regen: 0.12 } : undefined,
    drive: {
      type, lsdPreload: pre, lsdRatio: lock,
      ...(type === 'AWD' ? { awd: { front, center: { tarmac: 60, gravel: 220, snow: 420 }, yaw: 0.06 } } : {}),
    },
    suspension: { sag: lerp(0.115, 0.05, (spring - 1) / 9), damping: lerp(0.28, 0.68, (damper - 1) / 9), rollFront: 5000 + 2700 * barF, rollRear: 3500 + 1900 * barR },
    tire: {
      gripFront: grip * camber(valueOf(b, 'camberF')) * (1 - lean), gripRear: grip * camber(valueOf(b, 'camberR')) * (1 + lean) * 1.015,
      peakFront: 0.118 - (rimIn - 18) * 0.004, peakRear: 0.108 - (rimIn - 18) * 0.004, falloff: t.falloff, slickLoss: t.slick,
    },
    brake: { power: BRAKES[b.brake], front: valueOf(b, 'bias') / 100 },
    steer: { max: 0.62 - Math.max(0, fit.width - 0.245) * 1.6, rate: 6.6, reach: 1.05 },
    aero: { cd: Math.max(0.24, cd), area },
    downforce: Math.max(0, down),
    sound: sound(b, f.boost),
    paints: [{ id: 'custom', label: '自訂', upper: color, lower: color, metalness: [0, 0, 0.26, 0.16, 0.4][b.finish] }],
    cabin: {
      ...BASE.cabin!,
      screen: b.gauge === 3 || b.gauge === 4 ? (f.ev ? 'volt' : 'race') : 'analog',
      tacho: f.ev ? 16000 : 10000,
      under: glow(b),
    },
    shape: { ...BASE.shape, exhausts: f.ev ? [] : EXITS[b.exhaust] },
    driver: BASE.driver && { ...BASE.driver, shift: BASE.driver.shift && { ...BASE.driver.shift, gate: gate as Record<number, readonly [number, number]> } },
  };
  const e = estimate(spec);
  const score = (v: number, lo: number, hi: number) => clamp(Math.round(1 + ((v - lo) / (hi - lo)) * 9), 1, 10);
  spec.ratings = {
    accel: score(-e.t100, -9, -2.6), top: score(e.top, 170, 340), handling: score(grip * (1400 / mass) ** 0.25 + spec.downforce! * 0.06, 0.95, 1.6),
    brake: score(BRAKES[b.brake] * grip * (1400 / mass) ** 0.2, 0.9, 2), drift: type === 'RWD' ? clamp(4 + b.diff * 2, 1, 10) : type === 'AWD' ? 4 : 1,
  };
  return spec;
}

/** 各排氣款式尾管的位置（和模型一致） */
const EXITS = [[-0.42], [-0.42, 0.42], [-0.46, -0.34, 0.34, 0.46], [-0.065, 0.065], [-0.42], [-0.44, 0.44], [-0.11, 0, 0.11]];

function glow(b: ZeroBuild): [number, number, number] | undefined {
  const c = optionOf(b, 'glow').color;
  if (c === undefined) return undefined;
  const k = (i: number) => (((c >> i) & 255) / 255) ** 2.2;
  return [k(16), k(8), k(0)];
}

/** 估計 0～100 km/h 秒數與極速（km/h）：直線加速，有抓地、換檔、風阻與渦輪遲滯 */
export function estimate(c: CarSpec): { t100: number; top: number } {
  const torque = (rpm: number) => {
    const k = c.engine.curve;
    if (rpm >= c.engine.limiter) return 0;
    for (let i = 1; i < k.length; i++) if (rpm <= k[i][0]) return lerp(k[i - 1][1], k[i][1], clamp((rpm - k[i - 1][0]) / (k[i][0] - k[i - 1][0]), 0, 1));
    return k[k.length - 1][1];
  };
  const R = c.wheelRadius;
  const rpmAt = (v: number, g: number) => (v / R) * c.gears[g] * c.finalDrive * 9.549;
  const eff = c.drive.type === 'AWD' ? 0.88 : 0.9;
  const air = 0.5 * 1.225 * c.aero.cd * c.aero.area;
  const grip = Math.min(c.tire.gripFront, c.tire.gripRear);
  let [v, g, t, t100, a, hold, spool] = [0, 0, 0, 99, 0, 0, 0];
  const dt = 0.01;
  const rpmStart = c.electric ? 0 : c.engine.redline * (c.engine.turbos ? 0.55 : 0.45);
  for (; t < 90; t += dt) {
    const rpm = Math.max(rpmAt(v, g), v < 12 ? rpmStart : c.engine.idle);
    const turbo = c.engine.turbos;
    let full = torque(rpm);
    if (turbo) {
      const share = turbo.reduce((s, q) => s + q.share, 0);
      const ready = smoothstep(turbo[0].from, turbo[0].full, rpm);
      spool += (ready - spool) * Math.min(1, dt / turbo[0].lag);
      full *= 1 - share * (1 - spool);
    }
    hold -= dt;
    const pull = hold > 0 ? 0 : (full * c.gears[g] * c.finalDrive * eff) / R;
    const shift = (a * 0.5) / 9.81 / c.wheelBase;
    const share = c.drive.type === 'AWD' ? 1 : c.drive.type === 'RWD' ? 1 - c.frontWeight + shift : c.frontWeight - shift;
    const most = grip * 0.93 * (c.mass * 9.81 + (c.downforce ?? 0) * v * v) * share;
    a = (Math.min(pull, most) - air * v * v - c.mass * 0.13) / c.mass;
    v = Math.max(0, v + a * dt);
    if (t100 === 99 && v >= 27.78) t100 = t;
    // 下一檔比較有力，或到了紅線
    if (hold <= 0 && g + 1 < c.gears.length) {
      const now = torque(rpm) * c.gears[g];
      if (rpmAt(v, g) > c.engine.redline * 0.985 || (rpmAt(v, g) > c.engine.redline * 0.6 && torque(rpmAt(v, g + 1)) * c.gears[g + 1] > now)) {
        g++;
        hold = c.dct ? 0.02 : c.shiftTime;
      }
    }
    if (t > 8 && Math.abs(a) < 0.015 && hold <= 0) break;
  }
  return { t100, top: v * 3.6 };
}

/** 給玩家看的警告 */
export function warnings(b: ZeroBuild, c: CarSpec): string[] {
  const f = engineFacts(b);
  const out: string[] = [];
  if (!f.ev && valueOf(b, 'redline') > f.most) out.push(`行程太長，紅線限制在 ${f.most} rpm`);
  if (f.knock > 0) out.push(`壓縮比加增壓太高，爆震退點火：動力少 ${Math.min(50, Math.round(f.knock * 5.5))}%`);
  if ((c.cooling?.load ?? 0) > 1.45) out.push('散熱不足，長時間全油門會過熱掉馬力');
  if (c.engine.turbos && c.engine.turbos[0].lag > 0.55) out.push('渦輪遲滯很明顯');
  if (!f.ev && c.gears[0] * c.finalDrive < 7) out.push('一檔與終傳比太小，起步會沒有力');
  if (fitment(b).trimmed) out.push('輪子超出輪拱，寬度或 ET 已自動修正（換寬體可以放更寬）');
  if (b.tyre === 3) out.push('光頭胎不適合雨雪');
  return out;
}

/** 顯示用的文字 */
export function showValue(b: ZeroBuild, key: string): string {
  const f = fieldOf(key);
  if (f.when && !f.when(b)) return '—';
  if (f.options) return f.options[b[key]].label;
  if (key === 'disp') {
    const e = engineFacts(b);
    return e.ev ? `${Math.round(e.size)} kW` : `${e.size.toFixed(2)} L`;
  }
  if (key === 'bore') {
    const e = engineFacts(b);
    return `${valueOf(b, key).toFixed(2)}（${(e.bore * 1000).toFixed(0)}×${(e.stroke * 1000).toFixed(0)} mm）`;
  }
  return `${valueOf(b, key).toFixed(f.digits ?? 0)}${f.unit ?? ''}`;
}
export { PS };
