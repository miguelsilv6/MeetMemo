import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import EditHistoryModal from './EditHistoryModal';
import * as api from '../../services/api';
import type { TranscriptChange } from '../../types/api';

vi.mock('../../services/api', () => ({
  getTranscriptEdits: vi.fn(),
  getTranscriptChanges: vi.fn(),
}));

const line = (index: number, text: string, speaker = 'SPEAKER_00') => ({
  index,
  speaker,
  text,
  start: '61.00',
  end: '62.00',
});
const CHANGE: TranscriptChange = {
  op: 'replace',
  before: [line(1, 'o meu nome é joao')],
  after: [line(1, 'o meu nome é João')],
};

beforeEach(() => {
  vi.mocked(api.getTranscriptChanges).mockResolvedValue({ change_count: 1, changes: [CHANGE] });
  vi.mocked(api.getTranscriptEdits).mockResolvedValue([
    {
      id: 2,
      kind: 'speakers',
      edited_by: 'ana',
      edited_at: '2026-12-20T10:05:00Z',
      change_count: 2,
      changes: [],
    },
    {
      id: 1,
      kind: 'edit',
      edited_by: 'ana',
      edited_at: '2026-12-20T10:00:00Z',
      change_count: 1,
      changes: [CHANGE],
    },
  ]);
});

describe('EditHistoryModal', () => {
  it('shows the changes from the original and who changed what, newest first', async () => {
    render(<EditHistoryModal show onHide={vi.fn()} jobId="job-1" />);
    const entries = await screen.findAllByTestId('edit-history-entry');
    expect(api.getTranscriptEdits).toHaveBeenCalledWith('job-1');
    expect(entries).toHaveLength(2);
    expect(within(entries[0]).getByText('Interlocutores renomeados')).toBeInTheDocument();
    expect(within(entries[1]).getByText('Edição')).toBeInTheDocument();
    expect(within(entries[1]).getByText('por ana')).toBeInTheDocument();

    // Before and after, as removed and added text.
    fireEvent.click(within(entries[1]).getByText('1 fala alterada'));
    const removed = within(entries[1]).getByText('o meu nome é joao', { exact: false });
    expect(removed.closest('del')).not.toBeNull();
    const added = within(entries[1]).getByText('o meu nome é João', { exact: false });
    expect(added.closest('ins')).not.toBeNull();
    expect(within(entries[1]).getAllByText('[1:01]')).toHaveLength(2);
  });

  it('says when the transcript is the automatic one, never edited', async () => {
    vi.mocked(api.getTranscriptChanges).mockResolvedValue({ change_count: 0, changes: [] });
    vi.mocked(api.getTranscriptEdits).mockResolvedValue([]);
    render(<EditHistoryModal show onHide={vi.fn()} jobId="job-1" />);
    expect(await screen.findByText(/é a transcrição automática/)).toBeInTheDocument();
    expect(screen.getByText('Ainda ninguém alterou esta transcrição.')).toBeInTheDocument();
  });

  it('reports a failure to load', async () => {
    vi.mocked(api.getTranscriptEdits).mockRejectedValue(new Error('500'));
    render(<EditHistoryModal show onHide={vi.fn()} jobId="job-1" />);
    expect(await screen.findByText(/Não foi possível obter o histórico/)).toBeInTheDocument();
  });
});
