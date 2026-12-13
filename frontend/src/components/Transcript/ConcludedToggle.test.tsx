import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ConcludedToggle from './ConcludedToggle';
import * as api from '../../services/api';

vi.mock('../../services/api', () => ({ getJobStatus: vi.fn(), setJobConcluded: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

describe('ConcludedToggle', () => {
  it('marks the transcription as concluded and undoes it', async () => {
    vi.mocked(api.getJobStatus).mockResolvedValue({ concluded_at: null });
    vi.mocked(api.setJobConcluded)
      .mockResolvedValueOnce({ concluded_at: '2026-12-13T10:00:00Z', concluded_by: 'ana' })
      .mockResolvedValueOnce({ concluded_at: null, concluded_by: null });
    render(<ConcludedToggle jobId="j1" />);

    fireEvent.click(await screen.findByRole('button', { name: /Marcar como concluída/ }));
    const done = await screen.findByRole('button', { name: /Concluída/ });
    expect(done).toHaveAttribute('aria-pressed', 'true');
    expect(done.title).toMatch(/por ana\. Clica para anular/);
    expect(api.setJobConcluded).toHaveBeenLastCalledWith('j1', true);

    fireEvent.click(done);
    expect(await screen.findByRole('button', { name: /Marcar como concluída/ })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(api.setJobConcluded).toHaveBeenLastCalledWith('j1', false);
  });

  it('starts as concluded when it already is', async () => {
    vi.mocked(api.getJobStatus).mockResolvedValue({
      concluded_at: '2026-12-13T10:00:00Z',
      concluded_by: 'ana',
    });
    render(<ConcludedToggle jobId="j1" />);
    expect(await screen.findByRole('button', { name: /Concluída/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });
});
