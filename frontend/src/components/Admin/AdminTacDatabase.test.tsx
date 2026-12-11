import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AdminTacDatabase from './AdminTacDatabase';
import * as adminApi from '../../services/adminApi';

vi.mock('../../services/adminApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/adminApi')>()),
  getTacDatabase: vi.fn(),
  updateTacDatabase: vi.fn(),
}));

const BUNDLED = {
  source: 'bundled' as const,
  entries: 22524,
  sha256: 'a'.repeat(64),
  source_url: 'http://tacdb.osmocom.org/export/tacdb.csv',
  updated_by: null,
  updated_at: null,
};

beforeEach(() => vi.clearAllMocks());

describe('AdminTacDatabase', () => {
  it('shows the database in use and updates it from Osmocom', async () => {
    vi.mocked(adminApi.getTacDatabase).mockResolvedValue(BUNDLED);
    vi.mocked(adminApi.updateTacDatabase).mockResolvedValue({
      ...BUNDLED,
      source: 'osmocom',
      sha256: 'b'.repeat(64),
      updated_by: 'admin',
      updated_at: '2026-12-11T22:00:00Z',
    });
    const onChanged = vi.fn();
    render(<AdminTacDatabase active onUnauthorized={vi.fn()} onChanged={onChanged} />);

    expect(await screen.findByText('Copy shipped with the application')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Update from Osmocom/ }));

    expect(await screen.findByText('Downloaded from Osmocom')).toBeInTheDocument();
    expect(screen.getByText('b'.repeat(64))).toBeInTheDocument();
    expect(screen.getByText(/TAC database updated/)).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  it('says why an update failed and keeps the database shown', async () => {
    vi.mocked(adminApi.getTacDatabase).mockResolvedValue(BUNDLED);
    vi.mocked(adminApi.updateTacDatabase).mockRejectedValue(
      new Error('The export has only 500 TACs')
    );
    render(<AdminTacDatabase active onUnauthorized={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: /Update from Osmocom/ }));
    expect(
      await screen.findByText(/Could not update: The export has only 500/)
    ).toBeInTheDocument();
    expect(screen.getByText('Copy shipped with the application')).toBeInTheDocument();
  });
});
