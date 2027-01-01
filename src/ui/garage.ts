import { CARS, carById, peakOutput, type CarSpec } from '../vehicle/cars';
import { ZERO } from '../vehicle/custom/store';
import { tuningPage } from './tuning';
import { PEOPLE, personById } from '../driver/people';
import type { MenuPage } from './Menu';
import type { GameActions } from './pages';

const DRIVE = { FWD: '前輪驅動', RWD: '後輪驅動', AWD: '四輪驅動' };
const LAYOUT = { front: '前置', mid: '中置', rear: '後置' };
const AXES: [keyof CarSpec['ratings'], string][] = [['accel', '加速'], ['top', '極速'], ['handling', '操控'], ['brake', '煞車'], ['drift', '甩尾難度']];

function radar(c: CarSpec): string {
  const at = (i: number, r: number) => {
    const a = (i / AXES.length) * Math.PI * 2 - Math.PI / 2;
    return [Math.cos(a) * r, Math.sin(a) * r];
  };
  const ring = (r: (i: number) => number) => AXES.map((_, i) => at(i, r(i)).map((v) => v.toFixed(1)).join(',')).join(' ');
  return `<svg class="radar" viewBox="-118 -84 236 160" role="img" aria-label="${AXES.map(([k, l]) => `${l} ${c.ratings[k]}`).join('，')}">
    ${[0.25, 0.5, 0.75, 1].map((k) => `<polygon points="${ring(() => 60 * k)}" class="web"/>`).join('')}
    ${AXES.map((_, i) => `<path d="M0 0L${at(i, 60).join(' ')}" class="web"/>`).join('')}
    <polygon points="${ring((i) => c.ratings[AXES[i][0]] * 6)}" class="value"/>
    ${AXES.map(([, l], i) => {
      const [x, y] = at(i, 72);
      return `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="${Math.abs(x) < 5 ? 'middle' : x > 0 ? 'start' : 'end'}">${l}</text>`;
    }).join('')}
  </svg>`;
}

function specs(c: CarSpec): string {
  const { ps, nm } = peakOutput(c);
  const rows = [
    [c.electric ? '馬達' : '引擎', c.engineLabel], ['馬力', `${ps} PS`], ['扭力', `${nm} Nm`], ['車重', `${c.mass} kg`],
    ['驅動', DRIVE[c.drive.type] + (c.drive.awd?.active ? '（電子分配）' : '') + (c.rearSteer ? '＋四輪轉向' : '')],
    ['變速箱', (c.gearboxLabel ?? `${c.gears.length} 速${c.dct ? '雙離合' : ''}`) + (c.auto ? `／自排時 ${c.auto.label ?? `${c.auto.gears.length} 速`}` : '')],
    ...(c.layout ? [[c.electric ? '電池位置' : '引擎位置', LAYOUT[c.layout]]] : []),
  ];
  return `<dl class="specs">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
}

/** 車庫：左右換車，車子在轉盤上旋轉，切換後立即生效。 */
export function garagePage(a: GameActions): MenuPage {
  const s = a.settings;
  const car = carById(s.car);
  const paint = car.paints.find((p) => p.id === s.paints[car.id]) ?? car.paints[0];
  const step = <T>(list: T[], v: T, d: number) => list[(list.indexOf(v) + d + list.length) % list.length];
  return {
    title: '車庫',
    leave: () => a.showGarage(false),
    body: `${radar(car)}${specs(car)}`,
    items: [
      {
        label: '車款',
        hint: car.description,
        value: () => car.name,
        change: (d) => { s.car = step(CARS, car, d).id; a.apply(); },
        confirm: () => a.menu.back(),
      },
      ...(car.id === ZERO ? [{ label: '改裝', hint: '外觀、輪框、車漆、內裝、引擎、變速箱、底盤，全部都能換', confirm: () => a.menu.push(() => tuningPage(a)) }] : []),
      ...(car.id === ZERO ? [] : [{ label: '塗裝', hint: car.description, value: () => paint.label, change: (d: number) => { s.paints[car.id] = step(car.paints, paint, d).id; a.apply(); } }]),
      ...(car.driver ? [{ label: '駕駛', hint: personById(s.driver).hint, value: () => personById(s.driver).label, change: (d: number) => { s.driver = step(PEOPLE, personById(s.driver), d).id; a.apply(); } }] : []),
      ...(car.shape.wing ? [{ label: '尾翼', hint: '所有車共用這個設定', value: () => (s.spoiler ? '開' : '關'), change: () => { s.spoiler = !s.spoiler; a.apply(); } }] : []),
      { label: '選用這台車', confirm: () => a.menu.back() },
    ],
  };
}
