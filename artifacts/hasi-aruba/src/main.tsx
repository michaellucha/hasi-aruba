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

createRoot(document.getElementById('root')!).render(<App />);
