import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AdminErrorLog from './AdminErrorLog';
import * as adminApi from '../../services/adminApi';
import type { ErrorLogEntry } from '../../types/admin';

vi.mock('../../services/adminApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/adminApi')>();
  return { ...actual, getErrorLog: vi.fn(), clearErrorLog: vi.fn() };
});

const entry: ErrorLogEntry = {
  id: 1,
  logged_at: '2026-12-16T10:00:00Z',
  source: 'browser',
  logger: null,
  message: 'TypeError: boom',
  details: 'at CellMap',
  username: 'ana',
  url: 'https://meetmemo/projects/p1',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AdminErrorLog', () => {
  it('reads the log when the tab opens and shows each error', async () => {
    vi.mocked(adminApi.getErrorLog).mockResolvedValue([entry]);
    const { rerender } = render(<AdminErrorLog active={false} onUnauthorized={vi.fn()} />);
    expect(adminApi.getErrorLog).not.toHaveBeenCalled();

    rerender(<AdminErrorLog active onUnauthorized={vi.fn()} />);
    const row = await screen.findByTestId('error-log-entry');
    expect(row).toHaveTextContent('Browser');
    expect(row).toHaveTextContent('ana');
    expect(row).toHaveTextContent('TypeError: boom');
    expect(row).toHaveTextContent('at CellMap');
  });

  it('clears the log once confirmed', async () => {
    vi.mocked(adminApi.getErrorLog).mockResolvedValueOnce([entry]).mockResolvedValue([]);
    vi.mocked(adminApi.clearErrorLog).mockResolvedValue({ deleted: 1 });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<AdminErrorLog active onUnauthorized={vi.fn()} />);
    await screen.findByTestId('error-log-entry');

    fireEvent.click(screen.getByRole('button', { name: /Limpar registo/ }));
    await waitFor(() => expect(adminApi.clearErrorLog).toHaveBeenCalled());
    expect(await screen.findByText('Não há erros registados.')).toBeInTheDocument();
  });

  it('asks to sign in again when the admin session has ended', async () => {
    vi.mocked(adminApi.getErrorLog).mockRejectedValue(new adminApi.AdminApiError(401, 'x'));
    const onUnauthorized = vi.fn();
    render(<AdminErrorLog active onUnauthorized={onUnauthorized} />);
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
  });
});
