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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
