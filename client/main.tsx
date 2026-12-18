import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App.tsx';
import './theme/tokens.css';
import './app/app.css';
import { applyTheme } from './theme/theme.ts';
import * as shared from '../shared/index.ts';
import { store } from './store/store.ts';

// Dev-only hooks for the browser checks (e2e/) and the console.
if (import.meta.env.DEV) Object.assign(window, { __shared: shared, __store: store });
applyTheme();

// A phone hides the page when the app is switched or the screen locks: when it is back, check the link at once.
const wake = () => document.visibilityState === 'visible' && store.conn.wake();
document.addEventListener('visibilitychange', wake);
window.addEventListener('pageshow', wake);
window.addEventListener('online', wake);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
