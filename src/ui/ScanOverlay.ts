import type { Camera } from 'three';
import { Vector3 } from 'three';
import { scanCity } from '../city/cityScan';
import { scanNeon } from '../neon/scan';
import { loadTile } from '../city/load';
import type { Level } from '../levels/Level';
import { kmLabel } from '../levels/scan/report';
import { ISSUE_NAMES, scanLevel, type ScanResult } from '../levels/scan/scan';

/**
 * F4：在遊戲裡跑和 npm run scan 相同的靜態檢查（第一層），
 * 問題位置在畫面上標出紅、黃點，右側列出清單，點一下就把車移過去。
 */
export class ScanOverlay {
  /** 點清單時呼叫：移到道路里程 s（公尺） */
  onJump: (s: number) => void = () => {};
  private readonly panel = document.createElement('div');
  private readonly marks = document.createElement('div');
  private result: ScanResult | null = null;
  private level: Level | null = null;
  private readonly v = new Vector3();

  constructor(root: HTMLElement, private readonly current: () => Level | null, private readonly here: () => { x: number; z: number }) {
    this.panel.className = 'scan-panel';
    this.marks.className = 'scan-marks';
    this.panel.hidden = this.marks.hidden = true;
    root.append(this.marks, this.panel);
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'F4') return;
      e.preventDefault();
      if (this.panel.hidden) void this.open();
      else this.close();
    });
    this.panel.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('[data-s]');
      if (row) this.onJump(Number(row.dataset.s));
    });
  }

  get visible(): boolean {
    return !this.panel.hidden;
  }

  /** 換關卡時清掉舊結果 */
  reset(): void {
    this.result = null;
    this.level = null;
    this.close();
  }

  async open(): Promise<void> {
    const level = this.current();
    if (!level) return;
    this.panel.hidden = this.marks.hidden = false;
    const city = level.def.city?.city;
    // 城市只掃車子周圍 3×3 格（1.5 km 見方），每次打開重掃
    if (this.level !== level || !this.result || city) {
      this.panel.innerHTML = '<b>掃描中…</b>';
      await new Promise((r) => setTimeout(r, 30));
      if (city) {
        const { bounds: b, tile } = city.info;
        const [x, z] = [this.here().x, this.here().z];
        const [ci, cj] = [Math.floor((x - b[0]) / tile), Math.floor((z - b[1]) / tile)];
        const near = [-1, 0, 1].flatMap((j) => [-1, 0, 1].map((i) => ({ i: ci + i, j: cj + j })));
        this.result = await scanCity(level.def.city!, (i, j) => loadTile(`${import.meta.env.BASE_URL}levels/${city.info.id}/`, i, j).catch(() => null), near);
      } else if (level.def.neon) this.result = scanNeon(level.def);
      else this.result = scanLevel(level.def, { road: level.road, terrain: level.terrain, edges: level.edges, corridor: level.corridor });
      this.level = level;
    }
    const r = this.result;
    const red = r.issues.filter((i) => i.severity === 'red').length;
    this.panel.innerHTML =
      `<b>關卡掃描</b>　<span class="red">紅 ${red}</span>　<span class="yellow">黃 ${r.issues.length - red}</span>` +
      `<div class="muted">${r.stats.samples.toLocaleString()} 個取樣點，${r.stats.ms} ms。點一下移過去；F4 關閉</div>` +
      (r.issues.length
        ? r.issues
            .slice(0, 200)
            .map((i) => `<div class="row" data-s="${Math.round(i.s)}"><i class="${i.severity}"></i>${kmLabel(r, i.s)}　${ISSUE_NAMES[i.type]}<small>${i.detail}</small></div>`)
            .join('')
        : '<div class="muted">沒有問題</div>');
    this.marks.innerHTML = r.issues.map((i) => `<i class="${i.severity}" title="${ISSUE_NAMES[i.type]}"></i>`).join('');
  }

  close(): void {
    this.panel.hidden = this.marks.hidden = true;
  }

  /** 每一幀把問題位置投影到畫面上（300 m 內） */
  update(camera: Camera, width: number, height: number): void {
    if (this.marks.hidden || !this.result) return;
    const dots = this.marks.children;
    this.result.issues.forEach((issue, k) => {
      const el = dots[k] as HTMLElement;
      this.v.set(issue.x, issue.y + 0.5, issue.z);
      const far = this.v.distanceTo(camera.position) > 300;
      this.v.project(camera);
      const show = !far && this.v.z < 1 && Math.abs(this.v.x) < 1.1 && Math.abs(this.v.y) < 1.1;
      el.style.display = show ? '' : 'none';
      if (show) el.style.transform = `translate(${((this.v.x + 1) / 2) * width}px, ${((1 - this.v.y) / 2) * height}px)`;
    });
  }
}
