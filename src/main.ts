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
  const splash = document.getElementById('splash');
  const say = async (text: string): Promise<void> => {
    const sub = splash?.querySelector('.sub');
    if (sub) sub.textContent = text;
    // let the browser paint it before the next long step
    if (!document.hidden) await new Promise((r) => setTimeout(r, 30));
  };
  void (async () => {
    await say('Building the city…');
    const app = new GameApp(appEl, uiEl);
    await say('Preparing the graphics…');
    await app.engine.precompile();
    app.start();
    // debug handle for tooling / console inspection
    (window as unknown as { __drivesim: GameApp }).__drivesim = app;
    splash?.remove();
  })();
}
