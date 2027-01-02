// Global test setup: registers jest-dom matchers on Vitest's `expect`
// and augments its types (e.g. `toBeInTheDocument`).
import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
// The interface (and so every assertion) is in European Portuguese only.
import '../i18n';
import { clearPages } from '../utils/pageCache';

// Vitest runs without global test hooks, so React Testing Library's automatic
// cleanup is not registered. Unmount rendered trees after each test to keep the
// shared jsdom document isolated between tests.
afterEach(() => {
  cleanup();
  clearPages();
});
