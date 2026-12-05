import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { initMonitoring } from './utils/monitoring';

const container = document.getElementById('root');
if (!container) throw new Error('Root container not found');

// Default tags from index.html (and the ones the server adds for search bots) are marked data-rh.
// Each page sets its own title/description/share tags, so drop these first to avoid duplicates.
document.head.querySelectorAll('[data-rh="true"]').forEach((el) => el.remove());

initMonitoring();
// A successful start means any earlier reload-after-deploy worked; allow it again next time.
window.addEventListener('load', () => setTimeout(() => sessionStorage.removeItem('apz-chunk-reload'), 10_000));
createRoot(container).render(<App />);

// Installable app + faster repeat visits (production only, so local development never caches).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('Service worker not registered', err));
  });
}
