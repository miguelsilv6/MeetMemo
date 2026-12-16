import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import ErrorBoundary from './ErrorBoundary';

function Boom(): never {
  throw new Error('render failed');
}

describe('ErrorBoundary', () => {
  beforeEach(() => {
    // React and the boundary both log the caught error; keep test output clean.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders its children when nothing throws', () => {
    render(
      <ErrorBoundary>
        <p>All good</p>
      </ErrorBoundary>
    );
    expect(screen.getByText('All good')).toBeInTheDocument();
  });

  it('sends the error to the error log', () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>
    );
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/client-errors', expect.anything());
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.message).toBe('Error: render failed');
    expect(body.details).toContain('Boom');
    vi.unstubAllGlobals();
  });

  it('shows the fallback with recovery actions when a child throws', () => {
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Ocorreu um problema');
    expect(screen.getByRole('button', { name: /Recarregar Aplicação/i })).toBeInTheDocument();
  });
});
