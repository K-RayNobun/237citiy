import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initOfflineQueue } from './services/offlineQueue';

// Demo-key quota defense: capture Maps JS auth/quota failures globally.
(window as unknown as Record<string, unknown>).gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};

const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
  origConsoleError.apply(console, args);
  const msg = args.map((a) => String(a)).join(' ');
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};

createRoot(document.getElementById('root')!).render(<App />);

// Amélioration 4 — réveils de la file hors-ligne (online, Background Sync,
// reprise au démarrage).
initOfflineQueue();

// Évolution 15 — PWA : enregistrement du service worker en production
// uniquement (pas de SW en dev, où les assets ne sont pas hashés).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .catch((err) => console.warn('[pwa] enregistrement SW échoué:', err));
  });
}
