import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';

/**
 * Service worker updates never take over a running page. A new version waits until the student chooses
 * "Reload to update" (see UpdateBanner); then every open tab reloads once onto the new version together.
 */
async function registerServiceWorker() {
  try {
    const hadController = !!navigator.serviceWorker.controller;
    const reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    const announce = (w: ServiceWorker | null) => {
      if (!w || !navigator.serviceWorker.controller) return;
      (window as any).__mypWaitingWorker = w; // read by UpdateBanner if it mounts after this fires
      window.dispatchEvent(new CustomEvent('myp:update-ready', { detail: w }));
    };
    announce(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed') announce(w); });
    });
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return; // first install: nothing to reload
      reloading = true;
      location.reload();
    });
    // Look for a new version now and then (and when the app comes back to the foreground).
    setInterval(() => void reg.update().catch(() => {}), 30 * 60000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void reg.update().catch(() => {}); });
  } catch {
    /* no service worker: the app still works online */
  }
}

async function boot() {
  // In the Mac app the preload script provides window.api; in Safari / the Home Screen app we create it here.
  if (!(window as any).api) {
    const { installWebApi } = await import('./platform/web');
    await installWebApi();
    if ('serviceWorker' in navigator) void registerServiceWorker();
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
boot().catch((e) => {
  document.body.innerHTML = `<div style="font-family:system-ui;padding:32px;max-width:520px"><h2>MYP Student Hub could not start</h2><p>${String(e?.message ?? e).replace(/</g, '&lt;')}</p><p>Your data has not been changed. Try reloading. If you use Private Browsing, switch it off — the app needs to store data on this device.</p></div>`;
});
