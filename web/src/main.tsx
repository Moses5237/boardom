import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { strings } from './strings.ts';

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root');
createRoot(root).render(
  <StrictMode>
    <main>
      <h1>{strings.appName}</h1>
    </main>
  </StrictMode>,
);
