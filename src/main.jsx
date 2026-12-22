import { createRoot } from 'react-dom/client';
import './styles.css';
import './library.css';
import App from './App.jsx';
import * as S from './lib/store.js';
import { initSync } from './lib/sync.js';
import { seedWelcome } from './lib/seed.js';
import { persistStorage } from './lib/db.js';

async function boot() {
  try {
    await S.loadAll();
  } catch (e) {
    console.error('Link Atlas: local storage unavailable, running in memory only.', e);
  }
  // A first-time visitor (not signed in, nothing saved) gets the guided "Welcome" workspace once.
  if (!S.recordCount() && !localStorage.getItem('la-auth') && !localStorage.getItem('la-seeded')) {
    await seedWelcome().catch(console.error);
    localStorage.setItem('la-seeded', '1');
  }
  createRoot(document.getElementById('root')).render(<App />);
  document.getElementById('boot')?.remove();
  initSync().catch((e) => console.error('Link Atlas: sync failed to start', e));
  persistStorage();
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

boot();
