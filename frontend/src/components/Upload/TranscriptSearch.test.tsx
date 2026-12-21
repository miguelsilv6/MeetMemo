import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import TranscriptSearch from './TranscriptSearch';
import * as api from '../../services/api';

vi.mock('../../services/api');

const searchFor = (text: string) => {
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: text } });
  fireEvent.submit(screen.getByRole('search'));
};

const result = {
  uuid: 'job-1',
  file_name: 'chamada.wav',
  project_uuid: 'p1',
  project_name: 'Inquérito 12',
  line_count: 3,
  lines: [{ start: 75, speaker: 'Ana', text: 'Falei com o João' }],
};

describe('TranscriptSearch', () => {
  it('lists the lines found and opens the transcript at the one chosen', async () => {
    vi.mocked(api.searchTranscripts).mockResolvedValue({ results: [result], more: false });
    const onOpen = vi.fn();
    render(<TranscriptSearch onOpen={onOpen} />);
    expect(screen.getByRole('button', { name: 'Procurar' })).toBeDisabled();

    searchFor(' joao');
    expect(api.searchTranscripts).toHaveBeenCalledWith('joao');
    expect(await screen.findByText('Encontrado em 1 áudio.')).toBeInTheDocument();
    expect(screen.getByText('e mais 2 falas')).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Falei com o João/));
    expect(onOpen).toHaveBeenLastCalledWith(result, 75);
    fireEvent.click(screen.getByRole('button', { name: 'chamada.wav' }));
    expect(onOpen).toHaveBeenLastCalledWith(result);
  });

  it('says when nothing was found, and when the search failed', async () => {
    vi.mocked(api.searchTranscripts).mockResolvedValueOnce({ results: [], more: false });
    render(<TranscriptSearch onOpen={() => {}} />);
    searchFor('xyz');
    expect(await screen.findByText('Nenhuma transcrição tem este texto.')).toBeInTheDocument();

    vi.mocked(api.searchTranscripts).mockRejectedValueOnce(new Error('Servidor em baixo'));
    searchFor('xyzw');
    expect(await screen.findByText('Servidor em baixo')).toBeInTheDocument();
  });
});
