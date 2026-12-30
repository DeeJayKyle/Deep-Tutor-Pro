import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import '@fontsource-variable/inter';
import '@fontsource-variable/source-serif-4';
import './index.css';
import { anyRunning } from './state/jobs';
import { flush } from './state/store';
import { isNativeApp } from './lib/exportFormats';
import { requestsInFlight } from './lib/net';
import { getPrefs } from './lib/prefs';

const show = () =>
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
// Android: a new version that was fetched is started before any work is opened.
if (isNativeApp())
  void import('./state/androidUpdate')
    .then((a) => a.beforeStart(getPrefs().autoUpdate))
    .catch(() => false)
    .then((gone) => !gone && show());
else show();

// After an update, a screen of the previous build may ask for a file that no
// longer exists; load the new build instead. Not again within a minute, so a
// file that is really missing shows the error screen instead of looping.
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem('dtp-reloaded-for-update') || 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem('dtp-reloaded-for-update', String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  location.reload();
});

// Lets the Windows shell save pending edits before it restarts to install an
// update, and tells it whether AI work is still running.
(window as { __dtpPrepareForUpdate?: () => Promise<{ busy: boolean }> }).__dtpPrepareForUpdate = async () => {
  await flush().catch(() => undefined);
  return { busy: anyRunning() || requestsInFlight() > 0 };
};

// Android: the whole screen, as on Windows. A swipe from the edge shows the
// system bars; they are hidden again when the app comes back to the front.
if (isNativeApp()) {
  const fill = () => void import('@capacitor/core').then(({ SystemBars }) => SystemBars.hide()).catch(() => undefined);
  fill();
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && fill());
}

// The web build works offline through a service worker. The Windows and
// Android apps load their files from the device, so they do not need one.
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && import.meta.env.PROD && !location.hostname.match(/^(localhost|127\.0\.0\.1)$/)) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        // Look for a newer build every hour, when the app comes back to the
        // foreground and when the connection returns.
        const check = () => void reg.update().catch(() => undefined);
        setInterval(check, 60 * 60 * 1000);
        window.addEventListener('online', check);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check();
        });
      })
      .catch(() => undefined);
    // Fetch the OCR engine in the background, so that scans can be read
    // without a connection from the first time on.
    void navigator.serviceWorker.ready.then((reg) => setTimeout(() => reg.active?.postMessage('fetch-ocr'), 5000));
    // A new build has taken over (the first install of the worker is not an
    // update). It is used the next time the app is opened, or when the tutor
    // comes back after a while (state/updates.ts); the banner offers to switch now.
    let controlled = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (controlled) window.dispatchEvent(new Event('dtp-web-update'));
      controlled = true;
    });
  });
}
