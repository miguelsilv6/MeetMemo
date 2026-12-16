import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@govtechsg/sgds/css/sgds.css';
import './themes.css';
import './index.css';
import './i18n';
import App from './App';
import ErrorBoundary from './components/Common/ErrorBoundary';
import { applyTheme, initialTheme } from './utils/theme';
import { reportUncaughtErrors } from './services/errorReporting';

// Before the first render, so the page never flashes in the other theme.
applyTheme(initialTheme(), false);
reportUncaughtErrors();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
