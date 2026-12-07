import { app, type BrowserWindow, type RenderProcessGoneDetails } from 'electron';

// Restarts allowed within the window before giving up, so a renderer that dies
// on load cannot loop forever.
const MAX_RESTARTS = 3;
const RESTART_WINDOW_MS = 60_000;

export function createRestartLimiter(max: number, windowMs: number, now = Date.now) {
  let stamps: number[] = [];
  return () => {
    const t = now();
    stamps = stamps.filter((s) => t - s <= windowMs);
    if (stamps.length >= max) return false;
    stamps.push(t);
    return true;
  };
}

export function shouldRecover(reason: RenderProcessGoneDetails['reason']): boolean {
  return reason !== 'clean-exit';
}

// Under memory pressure Windows/Chromium kills the renderer first; the window
// then stays blank or vanishes while the main process keeps running. Reload it.
export function attachRendererRecovery(win: BrowserWindow, onRecovered: () => void): void {
  const allow = createRestartLimiter(MAX_RESTARTS, RESTART_WINDOW_MS);
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error(`Renderer gone: ${details.reason} (exit ${details.exitCode})`);
    if (win.isDestroyed() || !shouldRecover(details.reason)) return;
    if (!allow()) {
      console.error('Renderer keeps dying; giving up on reload.');
      return;
    }
    win.webContents.once('did-finish-load', onRecovered);
    win.webContents.reload();
  });
  app.on('child-process-gone', (_event, details) => {
    console.error(
      `Child process gone: ${details.type} ${details.reason} (exit ${details.exitCode})`,
    );
  });
}
