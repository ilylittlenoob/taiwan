import { loadCrowd } from './crowd/Crowd';
import { loadTraffic } from './traffic/baked';
import RAPIER from '@dimforge/rapier3d-compat';
import { detectQuality } from './core/autoQuality';
import { Game } from './core/Game';
import { hasSavedSettings } from './core/Settings';
import './ui/styles.css';
import './ui/headunit/headunit.css';
import './ui/touch.css';

const ui = document.querySelector<HTMLElement>('#ui')!;

try {
  // 手機沒有開發者工具：?eruda=1 在畫面上開一個主控台
  if (new URLSearchParams(location.search).get('eruda') === '1') (await import('eruda')).default.init();
  await Promise.all([RAPIER.init(), loadTraffic(), loadCrowd()]);
  const first = !hasSavedSettings();
  const picked = first ? await detectQuality() : null;
  const game = new Game(document.querySelector<HTMLCanvasElement>('#view')!, ui, picked);
  if (import.meta.env.DEV) Object.assign(window, { game }); // 開發時方便從主控台檢查
  await game.start(first);
} catch (err) {
  console.error(err);
  const p = document.createElement('p');
  p.className = 'loading';
  p.textContent =
    err instanceof Error && err.message.includes('build-wuling') ? err.message : '無法啟動遊戲。請確認瀏覽器已開啟硬體加速並支援 WebGL 2。';
  ui.replaceChildren(p);
}
