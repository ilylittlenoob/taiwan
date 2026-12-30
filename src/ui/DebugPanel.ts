import type { Renderer } from '../core/Renderer';
import { peakOutput } from '../vehicle/cars';
import { airDensity, airFactor } from '../vehicle/Powertrain';
import type { VehicleSim } from '../vehicle/VehicleSim';
import type { InputManager } from '../input/InputManager';

const DEVICE = { keyboard: '鍵盤', xbox: 'Xbox 搖桿', ps: 'PlayStation 搖桿', touch: '觸控', wheel: '方向盤' } as const;
const AXES = ['左 X', '左 Y', '右 X', '右 Y'];
const BUTTONS = [
  'A/✕', 'B/○', 'X/□', 'Y/△', 'LB/L1', 'RB/R1', 'LT/L2', 'RT/R2', 'View', 'Menu', 'L3', 'R3', '上', '下', '左', '右', 'Home',
];

const signed = (v: number) => (v < 0 ? '-' : '+') + Math.abs(v).toFixed(3);

/** 左上角：效能、目前裝置、搖桿原始數值、處理後的動作。F3 開關。 */
export class DebugPanel {
  private readonly el = document.createElement('section');
  private readonly pre = document.createElement('pre');
  private frameTime = 1 / 60;
  private elapsed = 1;

  constructor(root: HTMLElement) {
    this.el.className = 'debug';
    this.el.hidden = true;
    this.el.append(this.pre);
    root.append(this.el);
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'F3') return;
      e.preventDefault(); // F3 在瀏覽器是搜尋
      this.toggle();
    });
  }

  toggle(): void {
    this.el.hidden = !this.el.hidden;
  }

  get visible(): boolean {
    return !this.el.hidden;
  }

  get fps(): number {
    return 1 / this.frameTime;
  }

  /** 其他系統附加的列，例如分段載入的狀態 */
  extra: (() => string[]) | null = null;

  update(dt: number, input: InputManager, renderer: Renderer, car: VehicleSim, quality: string): void {
    this.frameTime += (dt - this.frameTime) * 0.05;
    this.elapsed += dt;
    if (this.el.hidden || this.elapsed < 0.05) return; // 每秒 20 次就夠讀
    this.elapsed = 0;

    const d = input.drive;
    const pad = input.gamepad.pad;
    const { render, memory } = renderer.gl.info;
    const lines = [
      `${this.fps.toFixed(0)} fps  ${(this.frameTime * 1000).toFixed(1)} ms  畫質 ${quality}`,
      `解析度 ${renderer.resolution}`,
      `draw calls ${render.calls}  三角形 ${(render.triangles / 1e6).toFixed(2)} M`,
      `幾何 ${memory.geometries}  貼圖 ${memory.textures}`,
      ...gpuCost(renderer),
      ...(this.extra?.() ?? []),
      '',
      '[轉向]',
      ...steering(car),
      '',
      '[傳動]',
      ...drivetrain(car),
      '',
      `輸入裝置  ${DEVICE[input.device]}`,
      '',
      '[動作]',
      `throttle  ${d.throttle.toFixed(3)} ${bar(d.throttle)}`,
      `brake     ${d.brake.toFixed(3)} ${bar(d.brake)}`,
      `steer    ${signed(d.steer)} ${centerBar(d.steer)}`,
      `handbrake ${d.handbrake ? '●' : '○'}`,
      '',
      '[鍵盤]',
      input.keyboard.heldCodes().join(' ') || '—',
      '',
      '[搖桿原始值]',
    ];
    if (pad) {
      lines.push(
        pad.id.slice(0, 44),
        `#${pad.index}  mapping: ${pad.mapping || '非標準'}  震動: ${input.haptics.supported ? '支援' : '不支援'}`,
        ...pad.axes.map((v, i) => `軸${i} ${signed(v)} ${centerBar(v)} ${AXES[i] ?? ''}`),
        '按鈕 ' +
          (pad.buttons
            .flatMap((b, i) => (b.value > 0 || b.pressed ? [`${i}:${BUTTONS[i] ?? '?'}=${b.value.toFixed(2)}`] : []))
            .join('  ') || '—'),
      );
    } else {
      lines.push('未偵測到。接上後按任一按鈕喚醒');
    }
    this.pre.textContent = lines.join('\n');
  }
}

/** 每個效果花的 GPU 時間，由高到低；「·」是場景繪製的細項，已包含在 Render 內 */
function gpuCost(renderer: Renderer): string[] {
  const times = renderer.passTimes;
  if (!times.length) return [];
  const line = ([n, ms]: [string, number]) => `${ms.toFixed(2).padStart(6)} ms  ${n}`;
  const by = (sub: boolean) => times.filter(([n]) => n.startsWith('·') === sub).sort((a, b) => b[1] - a[1]);
  const passes = by(false);
  const total = passes.reduce((sum, [, ms]) => sum + ms, 0);
  const scene = by(true);
  return ['', `[GPU 效果]  合計 ${total.toFixed(1)} ms`, ...passes.map(line), ...(scene.length ? ['  場景細項（含在 Render 內）', ...scene.map(line)] : [])];
}

const deg = (rad: number) => `${rad < 0 ? '-' : '+'}${Math.abs(rad * 57.3).toFixed(1)}°`.padStart(7);

function steering(car: VehicleSim): string[] {
  const [fl, fr, rl, rr] = car.wheels.map((w) => (w.alpha * 180) / Math.PI);
  const pair = (a: number, b: number) => `${((a + b) / 2).toFixed(1).padStart(6)}°`;
  return [
    `輸入 steer ${signed(car.steerInput)}　前輪 ${deg(car.steerAngle)}　目前上限 ${(car.steerLimit * 57.3).toFixed(0)}°／最大 ${(car.car.steer.max * 57.3).toFixed(0)}°`,
    `車身滑移角 ${deg(car.slipAngle)}${car.sliding > 0.5 ? '（甩尾：已解除轉向限制）' : ''}　yaw rate ${deg(car.yawRate)}/s`,
    `側滑角　前輪 ${pair(fl, fr)}　後輪 ${pair(rl, rr)}`,
    `反打輔助 ${car.options.counter}　ESC ${car.options.esc}　介入 ${(car.escWork * 100).toFixed(0)}%`,
  ];
}

function drivetrain(car: VehicleSim): string[] {
  const p = car.power;
  const rho = airDensity(car.altitude);
  const n = (v: number, w = 6) => v.toFixed(0).padStart(w);
  return [
    `引擎 ${n(p.rpm)} rpm　輪速換算 ${n(p.wheelRpm)} rpm`,
    `檔位 ${p.gear < 0 ? 'R' : p.gear || 'N'}${p.shifting ? '（換檔中）' : ''}　離合器 ${p.clutch}　增壓 ${p.boost.toFixed(2)}`,
    `引擎扭力 ${n(p.engineNm, 5)} Nm　輪上扭力 ${n(p.wheelNm)} Nm`,
    `風阻 ${n(car.dragForce, 5)} N　空氣密度 ${rho.toFixed(3)}（馬力 ${(peakOutput(car.car).ps * airFactor(car.car, rho)).toFixed(0)} PS）`,
    `輪胎滑移率 ${car.wheels.map((w, i) => `${['左前', '右前', '左後', '右後'][i]} ${(w.kappa * 100).toFixed(0)}%`).join('  ')}`,
  ];
}

const bar = (v: number) => {
  const n = Math.round(v * 12);
  return '#'.repeat(n) + '·'.repeat(12 - n);
};
const centerBar = (v: number) => {
  const at = Math.round((Math.max(-1, Math.min(1, v)) + 1) * 6);
  return Array.from({ length: 13 }, (_, i) => (i === at ? '#' : i === 6 ? '|' : '·')).join('');
};
