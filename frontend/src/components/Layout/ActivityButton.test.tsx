import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import ActivityButton from './ActivityButton';
import { getActivity } from '../../services/api';
import type { Activity, ActivityTask } from '../../types/api';

vi.mock('../../services/api');

const GIB = 1024 ** 3;
const task = (over: Partial<ActivityTask>): ActivityTask => ({
  kind: 'transcription',
  status: 'queued',
  step: null,
  progress: null,
  position: 1,
  job_uuid: 'a1',
  project_uuid: 'p1',
  file_name: 'chamada1.wav',
  eta_seconds: null,
  eta_at: null,
  ...over,
});
const activity: Activity = {
  tasks: [
    task({ status: 'running', step: 'diarizing', progress: 60, position: null }),
    task({ job_uuid: 'a2', file_name: 'chamada2.wav', position: 3 }),
    task({ kind: 'summary', job_uuid: 'a3', file_name: 'chamada3.wav', status: 'running' }),
    task({ job_uuid: 'a4', file_name: 'avulsa.wav', project_uuid: null }),
  ],
  others: 2,
  machine: {
    cpu_percent: 37,
    memory: { used: 8 * GIB, total: 32 * GIB },
    gpu: { percent: null, memory_used: 23 * GIB, memory_total: 24 * GIB },
    disk: null,
  },
};
const open = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Atividade' }));
  });
};

describe('ActivityButton', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(getActivity).mockReset().mockResolvedValue(activity);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the tasks, how many are of others, and the machine', async () => {
    render(<ActivityButton />);
    expect(getActivity).not.toHaveBeenCalled();
    await open();

    expect(screen.getByText('A separar interlocutores')).toBeInTheDocument();
    expect(screen.getByText('A processar · 60%')).toBeInTheDocument();
    expect(screen.getByText('Em fila (n.º 3)')).toBeInTheDocument();
    expect(screen.getByText('chamada1.wav')).toHaveAttribute('href', '#/projects/p1');
    expect(screen.getByText('chamada3.wav')).toHaveAttribute('href', '#/jobs/a3');
    expect(screen.getByText('avulsa.wav')).not.toHaveAttribute('href');
    expect(screen.getByText(/2 tarefas de outros utilizadores/)).toBeInTheDocument();

    expect(screen.getByText('37%')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Processador (CPU)' })).toHaveStyle({
      width: '37%',
    });
    expect(screen.getByText('23 de 24 GB')).toBeInTheDocument();
    // What the server could not read (the card's load, the disk) is said, not shown as zero.
    expect(screen.getAllByText('N/D')).toHaveLength(2);
  });

  it('shows no machine to who is not the administrator', async () => {
    vi.mocked(getActivity).mockResolvedValue({ ...activity, machine: null });
    render(<ActivityButton />);
    await open();
    expect(screen.getByText('chamada1.wav')).toBeInTheDocument();
    expect(screen.queryByText('Processador (CPU)')).toBeNull();
  });

  it('asks again only while it is open, also after a failure', async () => {
    vi.mocked(getActivity).mockRejectedValueOnce(new Error('sem rede'));
    render(<ActivityButton />);
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent('sem rede');

    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(getActivity).toHaveBeenCalledTimes(2);

    // Opening a task's page closes the panel.
    await act(async () => {
      fireEvent.click(screen.getByText('chamada1.wav'));
    });
    await act(() => vi.advanceTimersByTimeAsync(10000));
    expect(getActivity).toHaveBeenCalledTimes(2);
  });
});
