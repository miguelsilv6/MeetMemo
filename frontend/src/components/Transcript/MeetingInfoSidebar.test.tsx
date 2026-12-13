import type { ComponentProps } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import MeetingInfoSidebar from './MeetingInfoSidebar';

function renderSidebar(overrides: Partial<ComponentProps<typeof MeetingInfoSidebar>> = {}) {
  const props = {
    selectedFile: { name: 'meeting.mp3' },
    transcript: null,
    handleGenerateSummary: vi.fn(),
    generatingSummary: false,
    summary: null,
    jobId: 'job1',
    ...overrides,
  };
  return { ...render(<MeetingInfoSidebar {...props} />), props };
}

describe('MeetingInfoSidebar detected language', () => {
  it('renders nothing language-related when the transcript has no language', () => {
    renderSidebar({ transcript: { segments: [] } });
    expect(screen.queryByText('Idioma Detetado')).not.toBeInTheDocument();
  });

  it('shows a green badge for high-confidence detection', () => {
    renderSidebar({
      transcript: { segments: [], language: 'pt', language_probability: 0.95 },
    });

    const badge = screen.getByText('95%');
    expect(badge).toHaveClass('bg-success');
    expect(screen.getByText('Portuguese')).toBeInTheDocument();
  });

  it('shows a yellow badge for medium-confidence detection', () => {
    renderSidebar({
      transcript: { segments: [], language: 'en', language_probability: 0.6 },
    });

    expect(screen.getByText('60%')).toHaveClass('bg-warning');
  });

  it('shows a red badge for low-confidence detection', () => {
    renderSidebar({
      transcript: { segments: [], language: 'en', language_probability: 0.2 },
    });

    expect(screen.getByText('20%')).toHaveClass('bg-danger');
  });

  it('omits the confidence badge when the probability is unknown', () => {
    renderSidebar({ transcript: { segments: [], language: 'pt' } });

    expect(screen.getByText('Portuguese')).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });
});

describe('MeetingInfoSidebar re-transcription', () => {
  it('is not offered when the language was detected with high confidence', () => {
    renderSidebar({
      transcript: { segments: [], language: 'pt', language_probability: 0.8 },
      onRetranscribe: vi.fn(),
    });
    expect(screen.queryByTestId('low-confidence')).not.toBeInTheDocument();
  });

  it('is not offered without a way to start it', () => {
    renderSidebar({ transcript: { segments: [], language: 'en', language_probability: 0.3 } });
    expect(screen.queryByTestId('low-confidence')).not.toBeInTheDocument();
  });

  it('lets the user choose another language on low confidence and warns what is lost', async () => {
    const onRetranscribe = vi.fn().mockResolvedValue(undefined);
    renderSidebar({
      transcript: { segments: [], language: 'en', language_probability: 0.62 },
      onRetranscribe,
    });

    expect(screen.getByTestId('low-confidence')).toHaveTextContent(/confiança baixa/i);
    fireEvent.click(screen.getByRole('button', { name: /Escolher idioma e transcrever de novo/i }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Idioma detetado: English/)).toBeInTheDocument();
    expect(within(dialog).getByText(/o resumo, as traduções e as exportações/)).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: /^transcrever de novo$/i });
    expect(confirm).toBeDisabled(); // no language chosen yet
    const select = within(dialog).getByLabelText('Idioma da comunicação');
    // The detected language is not offered again.
    expect(within(select).queryByRole('option', { name: 'English (en)' })).toBeNull();
    fireEvent.change(select, { target: { value: 'pt' } });
    fireEvent.click(confirm);

    await waitFor(() => expect(onRetranscribe).toHaveBeenCalledWith('pt'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('keeps the dialog open with the reason when it cannot start', async () => {
    const onRetranscribe = vi
      .fn()
      .mockRejectedValue(
        new Error('Only an audio whose processing has finished can be transcribed again.')
      );
    renderSidebar({
      transcript: { segments: [], language: 'en', language_probability: 0.2 },
      onRetranscribe,
      retranscribeLanguage: 'pt',
    });
    fireEvent.click(screen.getByRole('button', { name: /Escolher idioma e transcrever de novo/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Idioma da comunicação')).toHaveValue('pt');
    fireEvent.click(within(dialog).getByRole('button', { name: /^transcrever de novo$/i }));

    expect(await within(dialog).findByText(/processing has finished/)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('MeetingInfoSidebar language detection details', () => {
  const detected = {
    language: 'pt',
    probability: 0.86,
    candidates: [
      ['pt', 0.86],
      ['es', 0.09],
      ['gl', 0.004],
    ] as [string, number][],
    windows: [],
    agreement: 1,
    flags: [],
  };

  it('lists the other candidate languages', () => {
    renderSidebar({
      transcript: {
        segments: [],
        language: 'pt',
        language_probability: 0.86,
        language_detection: detected,
      },
    });
    // Below 1% is noise and left out.
    expect(screen.getByTestId('language-candidates')).toHaveTextContent(
      'Outros candidatos: Spanish 9%'
    );
  });

  it('warns about each flag and offers to transcribe again, suggesting the runner-up', async () => {
    renderSidebar({
      transcript: {
        segments: [],
        language: 'pt',
        language_probability: 0.86,
        language_detection: { ...detected, flags: ['mixed_languages', 'possibly_unsupported'] },
      },
      onRetranscribe: vi.fn(),
      retranscribeLanguage: 'en',
    });

    expect(screen.getByTestId('language-flag-mixed_languages')).toHaveTextContent(
      /O idioma parece mudar ao longo da gravação \(podem ser/
    );
    expect(screen.getByTestId('language-flag-possibly_unsupported')).toHaveTextContent(
      /Pode ser um idioma que o modelo não reconhece \(ex\.:/
    );
    // Offered despite 86%: the flags say the detection deserves a second look.
    fireEvent.click(screen.getByRole('button', { name: /Escolher idioma e transcrever de novo/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Idioma da comunicação')).toHaveValue('es');
  });

  it('says when the language was set rather than detected', () => {
    renderSidebar({
      transcript: {
        segments: [],
        language: 'ro',
        language_probability: null,
        language_detection: { forced: true },
      },
      onRetranscribe: vi.fn(),
    });
    expect(screen.getByText('Idioma definido (não detetado).')).toBeInTheDocument();
    expect(screen.queryByText('Idioma Detetado')).not.toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('low-confidence')).not.toBeInTheDocument();
  });
});

describe('MeetingInfoSidebar calls transcribed per channel', () => {
  const channelTranscript = {
    segments: [],
    language: 'pt',
    language_probability: 0.96,
    language_detection: {
      language: 'pt',
      probability: 0.96,
      candidates: [['pt', 0.96]] as [string, number][],
      flags: [],
      channels: [
        {
          channel: 0,
          speaker: 'SPEAKER_00',
          language: 'pt',
          probability: 0.96,
          flags: [],
          forced: false,
          speech_seconds: 40,
        },
        {
          channel: 1,
          speaker: 'SPEAKER_01',
          language: 'ro',
          probability: 0.55,
          flags: ['uncertain' as const],
          forced: false,
          speech_seconds: 20,
        },
      ],
    },
  };

  it("shows each side's language and the doubts about either", async () => {
    renderSidebar({ transcript: channelTranscript, onRetranscribe: vi.fn() });

    const list = screen.getByTestId('channel-languages');
    expect(list).toHaveTextContent('Canal esquerdo (SPEAKER_00)Portuguese96%');
    expect(list).toHaveTextContent('Canal direito (SPEAKER_01)Romanian55%');
    // The right side's doubt is shown and offers a new transcription…
    expect(screen.getByTestId('language-flag-uncertain')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Escolher idioma e transcrever de novo/i }));
    // …warning that the choice applies to both sides.
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('channels-differ')).toHaveTextContent(/aos dois canais/);
  });

  it('names each side by its renamed speaker', () => {
    const detection = channelTranscript.language_detection!;
    renderSidebar({
      transcript: {
        ...channelTranscript,
        language_detection: {
          ...detection,
          channels: detection.channels!.map((channel) =>
            channel.channel === 0 ? { ...channel, display_name: 'Ana Silva' } : channel
          ),
        },
      },
    });

    const list = screen.getByTestId('channel-languages');
    expect(list).toHaveTextContent('Canal esquerdo (Ana Silva)');
    expect(list).toHaveTextContent('Canal direito (SPEAKER_01)');
  });
});

describe('MeetingInfoSidebar transcribing again from the start', () => {
  it('offers it only when given (the administrator)', () => {
    renderSidebar();
    expect(
      screen.queryByRole('button', { name: 'Transcrever de novo desde o início' })
    ).not.toBeInTheDocument();
  });

  it('warns what is replaced and kept, then starts over', async () => {
    const onReprocess = vi.fn().mockResolvedValue(undefined);
    renderSidebar({ onReprocess });

    fireEvent.click(screen.getByRole('button', { name: 'Transcrever de novo desde o início' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(/O áudio volta a passar por todo o processo — preparação do/)
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Mantêm-se o áudio, os cue points/)).toBeInTheDocument();
    expect(within(dialog).getByText(/não podem ser recuperados/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Transcrever de novo' }));
    await waitFor(() => expect(onReprocess).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows why it could not start over and stays open', async () => {
    const onReprocess = vi
      .fn()
      .mockRejectedValue(
        new Error('Only an audio whose processing has finished can be transcribed again.')
      );
    renderSidebar({ onReprocess });

    fireEvent.click(screen.getByRole('button', { name: 'Transcrever de novo desde o início' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Transcrever de novo' }));

    expect(await within(dialog).findByText(/processing has finished/)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('MeetingInfoSidebar summary error', () => {
  it('shows why the summary failed under its button, but not while it is being made', () => {
    const { rerender, props } = renderSidebar({
      summaryError: 'The language model did not answer in time.',
    });
    expect(screen.getByTestId('summary-error')).toHaveTextContent('did not answer in time');

    rerender(
      <MeetingInfoSidebar
        {...props}
        summaryError="The language model did not answer in time."
        generatingSummary
      />
    );
    expect(screen.queryByTestId('summary-error')).not.toBeInTheDocument();
  });
});

describe('MeetingInfoSidebar summary estimate', () => {
  const task = {
    id: 1,
    kind: 'summary' as const,
    status: 'queued' as const,
    progress_done: 0,
    progress_total: 0,
    queue_position: 2,
    error_code: null,
    error: null,
    eta_seconds: 150,
    eta_at: new Date(Date.now() + 150_000).toISOString(),
  };

  it('shows how long the summary still takes while it is made', () => {
    renderSidebar({ generatingSummary: true, summaryTask: task });
    expect(screen.getByTestId('eta')).toHaveTextContent(/Faltam cerca de 3 min/);
  });

  it('shows no estimate when no summary is being made', () => {
    renderSidebar({ summaryTask: task });
    expect(screen.queryByTestId('eta')).not.toBeInTheDocument();
  });
});
