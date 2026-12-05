import '@mantine/core/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { App } from './App';
import { AppProviders, createQueryClient } from './AppProviders';
import './index.css';

const queryClient = createQueryClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProviders client={queryClient}>
      {/* Hash routes (/admin/#/tenants): the server only ever serves index.html from the folder
          the console is installed in, so the same build works at /admin on the main app's host
          and at the root of an admin subdomain, with no server rewrite rules for deep links. */}
      <HashRouter>
        <App />
      </HashRouter>
    </AppProviders>
  </StrictMode>,
);
