import './ui/style.css';
import { GameApp } from './game/app';

const previewName = new URLSearchParams(location.search).get('preview');
const appEl = document.getElementById('app')!;
const uiEl = document.getElementById('ui')!;

if (import.meta.env.DEV && previewName) {
  // development-only asset preview harness (tree-shaken from production builds)
  void import('./debug/preview').then(async (m) => {
    await m.runPreview(appEl, uiEl, previewName);
    document.getElementById('splash')?.remove();
  });
} else {
  const app = new GameApp(appEl, uiEl);
  app.start();
  // debug handle for tooling / console inspection
  (window as unknown as { __drivesim: GameApp }).__drivesim = app;
  document.getElementById('splash')?.remove();
}
