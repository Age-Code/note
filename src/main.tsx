import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { isDesktop } from './desktop/platform';
import { routeExternalLinks } from './desktop/links';

if (isDesktop) routeExternalLinks();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
