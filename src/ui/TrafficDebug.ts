import { Vector3, type PerspectiveCamera } from 'three';

/** F6 要畫的一台 AI 車：接下來要走的路、碰撞時間、目標速度、目前的決定 */
export interface Plan {
  id: number;
  kind: string;
  x: number;
  y: number;
  z: number;
  /** [x, y, z]… 前方的路 */
  path: readonly (readonly [number, number, number])[];
  /** m/s */
  v: number;
  target: number;
  ttc: number;
  why: string;
}
export interface TrafficStats {
  red?: number;
  stuck?: number;
  popped: number;
}

const color = (p: Plan) => (p.ttc < 1.5 ? '#ff4040' : p.ttc < 2.5 ? '#ff9a30' : p.ttc < 4 ? '#ffe14a' : p.v < 0.3 ? '#8ab4ff' : '#62e08a');
const KIND: Record<string, string> = { car: '轎車', suv: '休旅', truck: '貨車', semi: '聯結車', bus: '公車', scooter: '機車' };

/** F6：把 AI 車打算走的路、TTC、目標速度和決定畫在畫面上 */
export class TrafficDebug {
  private readonly canvas = document.createElement('canvas');
  private readonly v = new Vector3();

  constructor(root: HTMLElement, private readonly say: (text: string) => void) {
    this.canvas.className = 'traffic-debug';
    this.canvas.hidden = true;
    root.append(this.canvas);
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'F6') return;
      e.preventDefault(); // F6 在瀏覽器是跳到網址列
      this.canvas.hidden = !this.canvas.hidden;
    });
  }

  get visible(): boolean {
    return !this.canvas.hidden;
  }

  draw(camera: PerspectiveCamera, source: { plans(x: number, z: number): Plan[]; stats: TrafficStats; vehicles: { length: number } } | null): void {
    if (!this.visible) return;
    if (!source) {
      this.canvas.hidden = true;
      return this.say('這個關卡沒有車流');
    }
    const [w, h, r] = [innerWidth, innerHeight, Math.min(2, devicePixelRatio)];
    const { canvas, v } = this;
    if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) [canvas.width, canvas.height] = [Math.round(w * r), Math.round(h * r)];
    const g = canvas.getContext('2d')!;
    g.setTransform(r, 0, 0, r, 0, 0);
    g.clearRect(0, 0, w, h);
    const on = (x: number, y: number, z: number): [number, number] | null => {
      v.set(x, y, z).project(camera);
      return v.z < 1 && Math.abs(v.x) < 1.5 && Math.abs(v.y) < 1.5 ? [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h] : null;
    };
    const c = camera.position;
    const list = source.plans(c.x, c.z).sort((a, b) => Math.hypot(b.x - c.x, b.z - c.z) - Math.hypot(a.x - c.x, a.z - c.z));
    g.lineJoin = g.lineCap = 'round';
    g.font = '12px system-ui, sans-serif';
    for (const p of list) {
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      g.strokeStyle = color(p);
      g.lineWidth = Math.max(1.5, Math.min(6, 90 / d));
      g.beginPath();
      let pen = false;
      for (const q of p.path) {
        const s = on(q[0], q[1] + 0.25, q[2]);
        if (s) pen ? g.lineTo(...s) : g.moveTo(...s);
        pen = !!s;
      }
      g.stroke();
      const s = d < 110 ? on(p.x, p.y + (p.kind === 'bus' || p.kind === 'truck' || p.kind === 'semi' ? 3.9 : 2.1), p.z) : null;
      if (!s) continue;
      const rows = [`${KIND[p.kind] ?? p.kind} #${p.id}　${p.why}`, `${(p.v * 3.6).toFixed(0)} → ${(p.target * 3.6).toFixed(0)} km/h　TTC ${p.ttc > 9 ? '—' : `${p.ttc.toFixed(1)} 秒`}`];
      const wide = Math.max(...rows.map((t) => g.measureText(t).width)) + 12;
      g.fillStyle = 'rgba(8, 12, 18, 0.78)';
      g.fillRect(s[0] - wide / 2, s[1] - 38, wide, 34);
      g.fillStyle = color(p);
      g.fillRect(s[0] - wide / 2, s[1] - 38, 3, 34);
      g.fillStyle = '#eef3f8';
      rows.forEach((t, i) => g.fillText(t, s[0] - wide / 2 + 8, s[1] - 24 + i * 15));
    }
    const t = source.stats;
    const head = `F6 車流　${source.vehicles.length} 台　${t.red === undefined ? '' : `闖紅燈 ${t.red}　卡死收掉 ${t.stuck}　`}憑空消失 ${t.popped}　　綠 正常・藍 停著・黃 TTC<4・橘 <2.5・紅 <1.5`;
    g.fillStyle = 'rgba(8, 12, 18, 0.78)';
    g.fillRect(w / 2 - g.measureText(head).width / 2 - 10, 8, g.measureText(head).width + 20, 24);
    g.fillStyle = '#eef3f8';
    g.fillText(head, w / 2 - g.measureText(head).width / 2, 24);
  }
}
