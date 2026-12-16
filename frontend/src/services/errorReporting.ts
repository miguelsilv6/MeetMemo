// Errors met in the browser, sent to the server's error log (read in the admin panel).

import { REQUEST_HEADER } from './api';

// The same error over and over (a render loop) is sent once.
const sent = new Set<string>();

/** Send an error to the server's error log; never throws (and needs no answer). */
export function reportClientError(error: unknown, details?: string | null): void {
  const message = (error instanceof Error ? `${error.name}: ${error.message}` : String(error))
    .slice(0, 2000)
    .trim();
  const stack = [error instanceof Error ? error.stack : null, details]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 20000);
  const key = `${message}\n${stack.slice(0, 200)}`;
  if (!message || sent.has(key)) return;
  sent.add(key);
  try {
    fetch('/api/v1/client-errors', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...REQUEST_HEADER },
      body: JSON.stringify({
        message,
        details: stack || null,
        url: window.location.href.slice(0, 500),
      }),
    }).catch(() => {
      // Signed out or offline: the console still has it.
    });
  } catch {
    // No fetch (tests, very old browsers).
  }
}

/** Also report errors no component caught (event handlers, promises left unhandled). */
export function reportUncaughtErrors(): void {
  window.addEventListener('error', (event) => reportClientError(event.error ?? event.message));
  window.addEventListener('unhandledrejection', (event) => reportClientError(event.reason));
}
