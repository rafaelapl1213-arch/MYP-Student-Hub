/**
 * Web/PWA: a new version has been downloaded and is waiting. Nothing changes until the student chooses to reload;
 * the new service worker then takes over and every open tab reloads once (see registerServiceWorker in main.tsx).
 */
import { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { Button } from './ui';
import { useIsPhone } from '../App';

export function UpdateBanner() {
  const phone = useIsPhone();
  const [waiting, setWaiting] = useState<ServiceWorker | null>(() => (window as any).__mypWaitingWorker ?? null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const on = (e: Event) => setWaiting((e as CustomEvent<ServiceWorker>).detail);
    window.addEventListener('myp:update-ready', on);
    return () => window.removeEventListener('myp:update-ready', on);
  }, []);
  if (!waiting || hidden) return null;
  return (
    <div className="fixed z-[80] right-4 left-4 sm:left-auto sm:max-w-[340px] card shadow-pop p-3 flex items-start gap-2" style={{ bottom: phone ? 'calc(144px + env(safe-area-inset-bottom))' : 16 }} role="status" data-testid="update-ready">
      <RefreshCw size={16} className="text-accent mt-0.5 shrink-0" />
      <div className="flex-1 min-w-0">
        <div className="text-[13.5px] font-semibold text-ink">A new version is ready</div>
        <div className="text-[12.5px] text-muted">Your data is saved. Reload when you’re ready — all open tabs update together.</div>
        <Button size="sm" variant="primary" className="mt-2" onClick={() => waiting.postMessage('SKIP_WAITING')} data-testid="update-reload">Reload to update</Button>
      </div>
      <button className="text-muted hover:text-ink" aria-label="Later" onClick={() => setHidden(true)}><X size={14} /></button>
    </div>
  );
}
