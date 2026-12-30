import React from 'react';
import ReactDOM from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import App from './App';
import { I18nProvider } from './i18n/I18nContext';
import './index.css';

// Recover cleanly if a stale Service Worker or mid-deploy chunk preload ever fails
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  window.location.reload();
});

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Beklenmeyen bir hata oluştu.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex items-center justify-center p-6">
          <div className="max-w-sm w-full border-t-2 border-t-[var(--signal-red)] border-x border-b border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4">
            <div className="font-mono-swiss text-xs font-semibold uppercase tracking-widest text-[var(--signal-red)]">
              KELİMAT
            </div>
            <p className="text-sm text-[var(--text-primary)] leading-relaxed">
              Yeni sürüm güncellenirken geçici bir ekran hatası oluştu.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full h-10 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold uppercase tracking-wider transition-colors"
            >
              Sayfayı Yenile
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// In dev mode (or localhost), actively clear any previously registered Service Worker & caches
// so code/data updates ALWAYS appear immediately without stale SW cache!
if ('serviceWorker' in navigator) {
  if (import.meta.env.DEV || Capacitor.isNativePlatform()) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
    if ('caches' in window) {
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .catch(() => {});
    }
  } else {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let swReloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || swReloading) return;
      swReloading = true;
      window.location.reload();
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' })
        .then((reg) => {
          reg.update().catch(() => {});
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              reg.update().catch(() => {});
            }
          });
        })
        .catch(() => {});
    });
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <I18nProvider>
        <App />
      </I18nProvider>
    </AppErrorBoundary>
  </React.StrictMode>
);
