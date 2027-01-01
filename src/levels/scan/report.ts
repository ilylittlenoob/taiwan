import { ISSUE_NAMES, type Issue, type ScanResult } from './scan';
import type { DriveRun } from './drive';
import { kmAt, routeAt } from '../types';

/** 掃描報告：給人看的 HTML 與給程式比較的 JSON。純字串，Node 與瀏覽器都能用。 */

export interface ScanReport extends ScanResult {
  date: string;
  drives: DriveRun[];
  /** 城市關卡：里程是整個路網接起來的 */
  city?: boolean;
  /** 和上一次比：新增、修好 */
  diff: { added: number; fixed: number; previous: string } | null;
}

/** 里程標示，例如「台14甲 24.3K」 */
export function kmLabel(r: Pick<ScanResult, 'route' | 'kmStart' | 'kms' | 'roads'>, s: number): string {
  if (r.kmStart === undefined) return `${(s / 1000).toFixed(2)} km`;
  return `${routeAt(r, s)} ${kmAt(r, s).toFixed(1)}K`.trim();
}

/** 用來比較兩次掃描的鍵：同類型、同一個 10 m 區段視為同一個問題 */
export const issueKey = (i: Pick<Issue, 'type' | 's'>) => `${i.type}@${Math.round(i.s / 10)}`;

export function diffIssues(now: Issue[], before: Issue[]): { added: number; fixed: number } {
  const a = new Set(before.map(issueKey));
  const b = new Set(now.map(issueKey));
  return { added: [...b].filter((k) => !a.has(k)).length, fixed: [...a].filter((k) => !b.has(k)).length };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const COLOR = { red: '#d93025', yellow: '#e8a400' };

export function reportHtml(r: ScanReport, gameUrl: string): string {
  const red = r.issues.filter((i) => i.severity === 'red');
  const yellow = r.issues.filter((i) => i.severity === 'yellow');
  const types = [...new Set(r.issues.map((i) => i.type))];
  const summary = types
    .map((t) => {
      const list = r.issues.filter((i) => i.type === t);
      const reds = list.filter((i) => i.severity === 'red').length;
      return `<tr><td>${ISSUE_NAMES[t]}</td><td class="n${reds ? ' red' : ''}">${reds}</td><td class="n${list.length - reds ? ' yellow' : ''}">${list.length - reds}</td></tr>`;
    })
    .join('');
  const link = (i: Issue) => `${gameUrl}?level=${encodeURIComponent(r.level)}&at=${Math.round(i.s)}&scan=1`;
  const rows = r.issues
    .map(
      (i, k) =>
        `<tr id="i${k}"><td><span class="dot" style="background:${COLOR[i.severity]}"></span>${i.severity === 'red' ? '紅' : '黃'}</td><td>${esc(kmLabel(r, i.s))}</td><td>${ISSUE_NAMES[i.type]}</td><td class="n">${i.value.toFixed(i.unit === '%' || i.unit === '°' ? 1 : 2)} ${i.unit}</td><td>${esc(i.detail)}${i.length > 1 ? `（長 ${i.length.toFixed(0)} m）` : ''}</td><td>${section(i)}</td><td><a href="${esc(link(i))}" target="_blank">在遊戲中開啟</a></td></tr>`,
    )
    .join('');
  const drives = r.drives
    .map((d) => `<li>${d.speed} km/h：開完 ${(d.distance / 1000).toFixed(2)} km，模擬 ${d.time.toFixed(0)} 秒，最高 ${d.top.toFixed(0)} km/h，重新放回路上 ${d.resets} 次</li>`)
    .join('');
  return `<!doctype html><html lang="zh-Hant-TW"><head><meta charset="utf-8"><title>關卡掃描：${esc(r.name)}</title>
<style>
body{font:14px/1.5 'Noto Sans TC','Microsoft JhengHei UI',sans-serif;margin:24px auto;max-width:1180px;padding:0 16px;color:#1b2126;background:#f6f7f8}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px}.muted{color:#66727a}
.cards{display:flex;gap:12px;margin:16px 0}.card{background:#fff;border-radius:8px;padding:12px 18px;box-shadow:0 1px 3px #0002}.card b{display:block;font-size:28px}
.red{color:${COLOR.red}}.yellow{color:#b07c00}table{border-collapse:collapse;background:#fff;width:100%;box-shadow:0 1px 3px #0002}
td,th{padding:6px 10px;border-bottom:1px solid #e6e9eb;text-align:left;vertical-align:middle}th{background:#eef1f3;font-weight:600}.n{text-align:right;font-variant-numeric:tabular-nums}
.dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px}svg{background:#fff;border-radius:8px;box-shadow:0 1px 3px #0002;display:block}
.views{display:grid;grid-template-columns:1fr 1fr;gap:12px}svg circle{cursor:pointer}
</style></head><body>
<h1>關卡掃描：${esc(r.name)}</h1>
<p class="muted">${esc(r.date)}　全長 ${(r.length / 1000).toFixed(2)} km　${r.stats.samples.toLocaleString()} 個取樣點、${r.stats.triangles.toLocaleString()} 個三角形、${r.stats.props} 個路邊設施，靜態檢查 ${r.stats.ms} ms</p>
<div class="cards"><div class="card"><b class="${red.length ? 'red' : ''}">${red.length}</b>紅色（必須修）</div><div class="card"><b class="${yellow.length ? 'yellow' : ''}">${yellow.length}</b>黃色（注意）</div>${
    r.diff ? `<div class="card"><b>+${r.diff.added} / −${r.diff.fixed}</b>和上次（${esc(r.diff.previous)}）比：新增 / 修好</div>` : ''
  }</div>
${types.length ? `<table><tr><th>類型</th><th class="n">紅</th><th class="n">黃</th></tr>${summary}</table>` : '<p>沒有找到任何問題。</p>'}
<h2>自動駕駛測試</h2><ul>${drives || '<li>這次沒有跑（--no-drive）</li>'}</ul>
<h2>位置</h2><div class="views">${topView(r)}${profile(r)}</div>
<h2>問題清單</h2>
${r.issues.length ? `<table><tr><th>嚴重</th><th>里程</th><th>類型</th><th class="n">數值</th><th>說明</th><th>程度</th><th></th></tr>${rows}</table>` : '<p>沒有問題。</p>'}
<p class="muted">「在遊戲中開啟」需要先執行 npm run dev；遊戲會載入關卡、把車放到問題位置並打開 F4 掃描標記。</p>
</body></html>`;
}

/** 道路俯視圖，問題位置標上顏色點 */
function topView(r: ScanReport): string {
  const W = 560;
  const H = 420;
  const xs = r.path.map((p) => p[0]);
  const zs = r.path.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const k = Math.min((W - 40) / (x1 - x0 || 1), (H - 40) / (z1 - z0 || 1));
  const px = (x: number) => 20 + (x - x0) * k;
  const pz = (z: number) => 20 + (z - z0) * k;
  const line = r.path.map((p) => `${px(p[0]).toFixed(1)},${pz(p[1]).toFixed(1)}`).join(' ');
  const dots = r.issues
    .map((i, n) => `<a href="#i${n}"><circle cx="${px(i.x).toFixed(1)}" cy="${pz(i.z).toFixed(1)}" r="${i.severity === 'red' ? 6 : 4.5}" fill="${COLOR[i.severity]}" stroke="#fff" stroke-width="1.5"><title>${esc(kmLabel(r, i.s))} ${ISSUE_NAMES[i.type]}</title></circle></a>`)
    .join('');
  const [a, b] = [r.path[0], r.path[r.path.length - 1]];
  return `<svg viewBox="0 0 ${W} ${H}" width="100%"><polyline points="${line}" fill="none" stroke="#56626a" stroke-width="2.5" stroke-linejoin="round"/>
<text x="${px(a[0]) + 6}" y="${pz(a[1]) - 6}" font-size="12">起點</text><text x="${px(b[0]) + 6}" y="${pz(b[1]) - 6}" font-size="12">終點</text>${dots}
<text x="12" y="${H - 10}" font-size="11" fill="#66727a">俯視（北在上）</text></svg>`;
}

/** 高度剖面圖 */
function profile(r: ScanReport): string {
  const W = 560;
  const H = 420;
  const ys = r.path.map((p) => p[2]);
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const px = (s: number) => 44 + (s / r.length) * (W - 60);
  const py = (y: number) => H - 36 - ((y - y0) / (y1 - y0 || 1)) * (H - 70);
  const line = r.path.map((p) => `${px(p[3]).toFixed(1)},${py(p[2]).toFixed(1)}`).join(' ');
  const yAt = (s: number) => {
    const p = r.path.reduce((best, q) => (Math.abs(q[3] - s) < Math.abs(best[3] - s) ? q : best), r.path[0]);
    return p[2];
  };
  const dots = r.issues
    .map((i, n) => `<a href="#i${n}"><circle cx="${px(i.s).toFixed(1)}" cy="${py(yAt(i.s)).toFixed(1)}" r="${i.severity === 'red' ? 6 : 4.5}" fill="${COLOR[i.severity]}" stroke="#fff" stroke-width="1.5"><title>${esc(kmLabel(r, i.s))} ${ISSUE_NAMES[i.type]}</title></circle></a>`)
    .join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%"><polyline points="${line}" fill="none" stroke="#56626a" stroke-width="2.5"/>${dots}
<text x="44" y="${H - 12}" font-size="11" fill="#66727a">${esc(kmLabel(r, 0))}</text><text x="${W - 16}" y="${H - 12}" font-size="11" fill="#66727a" text-anchor="end">${esc(kmLabel(r, r.length))}</text>
<text x="8" y="${py(y1) + 4}" font-size="11" fill="#66727a">高</text><text x="8" y="${py(y0) + 4}" font-size="11" fill="#66727a">低</text>
<text x="${W - 16}" y="20" font-size="11" fill="#66727a" text-anchor="end">高度剖面（垂直 ${(y1 - y0).toFixed(0)} m）</text></svg>`;
}

/** 每一項問題的小示意圖：數值對門檻的比例 */
function section(i: Issue): string {
  const v = Math.min(1, Math.abs(i.value) / (i.unit === 'm' ? 2 : i.unit === '%' ? 10 : i.unit === '°' ? 20 : i.unit === 's' ? 10 : 8));
  return `<svg width="80" height="14" style="box-shadow:none;background:none"><rect width="80" height="8" y="3" rx="4" fill="#e6e9eb"/><rect width="${(v * 80).toFixed(0)}" height="8" y="3" rx="4" fill="${COLOR[i.severity]}"/></svg>`;
}
