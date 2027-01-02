import type { ComponentProps } from 'react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SummaryView from './SummaryView';
import * as api from '../../services/api';

vi.mock('../../services/api');

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  vi.mocked(api.getCallRecord).mockResolvedValue(null);
  vi.mocked(api.getJobNotes).mockResolvedValue('');
  vi.mocked(api.getJobStatus).mockRejectedValue(new Error('none'));
});

function renderView(overrides: Partial<ComponentProps<typeof SummaryView>> = {}) {
  const props = {
    summary: { summary: 'The team discussed the roadmap.' },
    transcript: { segments: [{ speaker: 'SPEAKER_00', start: 0, end: 2, text: 'Hello' }] },
    selectedFile: { name: 'meeting.mp3' },
    jobId: 'job1',
    handleEditSummary: vi.fn(),
    handleRegenerateSummary: vi.fn(),
    handleStartNewMeeting: vi.fn(),
    setCurrentStep: vi.fn(),
    ...overrides,
  };
  return { ...render(<SummaryView {...props} />), props };
}

describe('SummaryView', () => {
  it('navigates back to the transcript step', () => {
    const setCurrentStep = vi.fn();
    renderView({ setCurrentStep });

    fireEvent.click(screen.getByText('Voltar à Transcrição'));

    expect(setCurrentStep).toHaveBeenCalledWith('transcript');
  });

  it('shows the call’s information, only to be read', async () => {
    const { container, unmount } = renderView();
    const labels = [...container.querySelectorAll('.info-item > small')].map((l) => l.textContent);
    expect(labels.slice(0, 2)).toEqual(['Interlocutores', 'Nome do Ficheiro']);
    expect(screen.queryByRole('button', { name: 'Mudar o nome do ficheiro' })).toBeNull();
    await waitFor(() => expect(api.getJobNotes).toHaveBeenCalled());
    expect(screen.queryByText('Observações')).not.toBeInTheDocument();
    expect(screen.getByText('Informação da Comunicação')).toBeInTheDocument();
    expect(screen.getByText('SPEAKER_00')).toBeInTheDocument();
    expect(screen.queryByText('Próximos Passos')).not.toBeInTheDocument();
    unmount();

    vi.mocked(api.getJobNotes).mockResolvedValue('Falam em código.');
    renderView();
    expect(await screen.findByText('Falam em código.')).toBeInTheDocument();
    expect(screen.getByText('Observações')).toBeInTheDocument();
  });

  it('opens the edit modal via the handler', () => {
    const handleEditSummary = vi.fn();
    renderView({ handleEditSummary });

    fireEvent.click(screen.getByText('Editar'));

    expect(handleEditSummary).toHaveBeenCalled();
  });

  it('disables editing when there is no summary yet', () => {
    renderView({ summary: null });
    expect(screen.getByText('Editar').closest('button')).toBeDisabled();
  });

  it('offers a new summary to the administrator, and to anyone once it is outdated', () => {
    const { rerender, props } = renderView();
    expect(screen.queryByText('Novo resumo')).not.toBeInTheDocument();

    const outdated = { ...props.summary, outdated: true };
    rerender(<SummaryView {...props} summary={outdated} />);
    expect(screen.getByText('Novo resumo')).toBeInTheDocument();
    expect(screen.getByText(/alterada depois de este resumo/)).toBeInTheDocument();

    // Not while the transcription is concluded.
    rerender(<SummaryView {...props} summary={{ ...outdated, concluded: true }} privileged />);
    expect(screen.queryByText('Novo resumo')).not.toBeInTheDocument();
    expect(screen.getByText('Editar').closest('button')).toBeDisabled();
  });

  it('asks before replacing the summary, and starts it once confirmed', () => {
    const handleRegenerateSummary = vi.fn();
    renderView({ handleRegenerateSummary, privileged: true });

    fireEvent.click(screen.getByText('Novo resumo'));
    expect(
      screen.getByText(/O resumo atual é substituído pelo novo, incluindo as/)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText('Cancelar'));
    expect(handleRegenerateSummary).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Novo resumo'));
    fireEvent.click(screen.getByText('Gerar novo resumo'));
    expect(handleRegenerateSummary).toHaveBeenCalledTimes(1);
  });

  it('shows a new summary being made, and why it failed', () => {
    const { rerender, props } = renderView({
      privileged: true,
      generatingSummary: true,
    });
    expect(screen.getByText('A gerar...').closest('button')).toBeDisabled();
    expect(screen.getByText('Editar').closest('button')).toBeDisabled();

    rerender(<SummaryView {...props} generatingSummary={false} summaryError="LLM down" />);
    expect(screen.getByRole('alert')).toHaveTextContent('LLM down');
  });
});
