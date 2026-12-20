import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'flexlayout-react/style/dark.css';
import './styles/theme.css';
import { App } from './App';
import { startRealtime } from './lib/bootstrap';
import { applySettingsToDocument, useSettings } from './state/settings';

applySettingsToDocument(useSettings.getState());
startRealtime();

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
