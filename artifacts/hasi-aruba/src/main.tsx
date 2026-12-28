import { createRoot } from 'react-dom/client';

import App from './App';

import './index.css';

// Register service worker for PWA (static app-shell caching only)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const swUrl = import.meta.env.BASE_URL + 'sw.js';
    navigator.serviceWorker
      .register(swUrl, { scope: import.meta.env.BASE_URL })
      .catch(() => {
        // SW registration failure is non-fatal — the app still works
      });
  });
}

// createRoot replaces the body summary, but leaves the initial head in place.
// Give PageHead sole ownership when language or client-side route changes.
document.head.querySelectorAll(
  'title,meta[name="robots"],meta[name="description"],meta[property^="og:"],meta[name^="twitter:"],link[rel="canonical"],link[hreflang],script[type="application/ld+json"]',
).forEach(tag => tag.remove());
createRoot(document.getElementById('root')!).render(<App />);
