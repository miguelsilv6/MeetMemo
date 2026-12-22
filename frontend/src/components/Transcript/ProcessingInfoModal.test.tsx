import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import MeetingInfoSidebar from './MeetingInfoSidebar';
import ProcessingInfoModal from './ProcessingInfoModal';
import * as api from '../../services/api';
import type { JobProcessingInfo } from '../../types/admin';

vi.mock('../../services/api', () => ({
  API_BASE_URL: '/api/v1',
  getJobProcessing: vi.fn(),
  extendAudioExpiry: vi.fn(),
  getJobStatus: vi.fn().mockResolvedValue({ expires_at: null }),
  getCallRecord: vi.fn().mockResolvedValue(null),
  getJobNotes: vi.fn().mockResolvedValue(''),
}));

const INFO: JobProcessingInfo = {
  file_name: 'call.wav',
  duration_seconds: 125.4,
  whisper_model: 'large-v3',
  whisper_models: ['large-v3'],
  detection_model: null,
  language: { code: 'pt', probability: 0.93, forced: false },
  channel_mode: 'mono',
  num_speakers: 2,
  diarization_model: 'nvidia/Nemotron-3-Diarization',
  diarization_by_channels: false,
  settings: {
    portuguese_whisper_model: null,
    beam_size: 7,
    temperature_fallback: true,
    vad_filter: false,
    vad_onset: 0.35,
    hallucination_silence_threshold: null,
    stereo_mode: 'auto',
    default_language: null,
    hallucination_phrases_count: 24,
  },
};

function renderModal() {
  return render(<ProcessingInfoModal show onHide={vi.fn()} jobId="job1" />);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ProcessingInfoModal', () => {
  it('shows the models, the language and the settings the audio was processed with', async () => {
    vi.mocked(api.getJobProcessing).mockResolvedValue(INFO);
    renderModal();

    const body = await screen.findByTestId('processing-info');
    expect(await within(body).findByText('large-v3')).toBeInTheDocument();
    expect(api.getJobProcessing).toHaveBeenCalledWith('job1');
    expect(within(body).getByText('nvidia/Nemotron-3-Diarization')).toBeInTheDocument();
    expect(within(body).getByText('Português (93% de confiança)')).toBeInTheDocument();
    expect(within(body).getByText('Mono (ou canais misturados)')).toBeInTheDocument();
    expect(within(body).getByText('2:05')).toBeInTheDocument();
    // The settings, with the admin panel's labels.
    const row = (label: string) => within(body).getByText(label).closest('tr') as HTMLElement;
    expect(within(row('Beam size')).getByText('7')).toBeInTheDocument();
    expect(within(row('Deteção de voz (VAD)')).getByText('Não')).toBeInTheDocument();
    expect(within(row('Nova tentativa com temperatura')).getByText('Sim')).toBeInTheDocument();
    expect(within(row('Silêncio a saltar (segundos)')).getByText('Desligado')).toBeInTheDocument();
    expect(
      within(row('Idioma de transcrição predefinido')).getByText('Automático')
    ).toBeInTheDocument();
    expect(within(body).getByText('24 frases removidas como alucinação')).toBeInTheDocument();
  });

  it('says so when the speakers came from the channels, and when the language was given', async () => {
    vi.mocked(api.getJobProcessing).mockResolvedValue({
      ...INFO,
      channel_mode: 'split',
      diarization_model: 'channels',
      diarization_by_channels: true,
      language: { code: 'en', probability: null, forced: true },
      num_speakers: null,
    });
    renderModal();

    expect(
      await screen.findByText('Canais (um interlocutor por canal, sem modelo de diarização)')
    ).toBeInTheDocument();
    expect(screen.getByText('Estéreo, transcrito por canal')).toBeInTheDocument();
    expect(screen.getByText('Inglês (indicado, não detetado)')).toBeInTheDocument();
    const given = screen.getByText('Interlocutores indicados').closest('tr') as HTMLElement;
    expect(within(given).getByText('Automático')).toBeInTheDocument(); // none given
  });

  it('shows what it has for an audio processed before its settings were kept', async () => {
    vi.mocked(api.getJobProcessing).mockResolvedValue({
      ...INFO,
      settings: null,
      diarization_model: null,
      channel_mode: null,
      language: null,
    });
    renderModal();

    expect(
      await screen.findByText(
        'Este áudio foi processado antes de as definições ficarem guardadas com ele.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('Ainda não identificados')).toBeInTheDocument();
    expect(screen.getAllByText('Não registado').length).toBeGreaterThan(0);
    expect(screen.queryByText('Beam size')).not.toBeInTheDocument();
  });

  it('says when the information could not be had', async () => {
    vi.mocked(api.getJobProcessing).mockRejectedValue(new Error('boom'));
    renderModal();

    expect(
      await screen.findByText('Não foi possível obter as informações de processamento.')
    ).toBeInTheDocument();
  });

  it('asks again each time it opens', async () => {
    vi.mocked(api.getJobProcessing).mockResolvedValue(INFO);
    const { rerender } = render(<ProcessingInfoModal show onHide={vi.fn()} jobId="job1" />);
    await screen.findByText('large-v3');

    rerender(<ProcessingInfoModal show={false} onHide={vi.fn()} jobId="job1" />);
    rerender(<ProcessingInfoModal show onHide={vi.fn()} jobId="job1" />);

    await screen.findByText('large-v3');
    expect(api.getJobProcessing).toHaveBeenCalledTimes(2);
  });
});

describe('ProcessingInfoModal with the Portuguese model', () => {
  const EP = 'inesc-id/WhisperLv3-EP-X-CPP';

  it('says which model transcribed and which one detected the language', async () => {
    vi.mocked(api.getJobProcessing).mockResolvedValue({
      ...INFO,
      whisper_model: EP,
      whisper_models: [EP],
      detection_model: 'large-v3',
      settings: { ...INFO.settings, portuguese_whisper_model: EP },
    });
    renderModal();

    const body = await screen.findByTestId('processing-info');
    const row = (label: string) => within(body).getByText(label).closest('tr') as HTMLElement;
    expect(await within(body).findAllByText(EP)).toHaveLength(2); // the model, and the setting
    expect(within(row('Modelo Whisper')).getByText(EP)).toBeInTheDocument();
    expect(within(row('Idioma detetado por')).getByText('large-v3')).toBeInTheDocument();
    expect(within(row('Modelo Whisper para português')).getByText(EP)).toBeInTheDocument();
  });

  it('lists both models for a call split by channel, and shows the setting off', async () => {
    vi.mocked(api.getJobProcessing).mockResolvedValue({
      ...INFO,
      channel_mode: 'split',
      whisper_model: EP,
      whisper_models: [EP, 'large-v3'],
    });
    renderModal();

    const body = await screen.findByTestId('processing-info');
    expect(await within(body).findByText(`${EP} · large-v3`)).toBeInTheDocument();
    expect(within(body).getByText('Modelos Whisper')).toBeInTheDocument();
    expect(within(body).queryByText('Idioma detetado por')).not.toBeInTheDocument();
    const off = within(body)
      .getByText('Modelo Whisper para português')
      .closest('tr') as HTMLElement;
    expect(within(off).getByText('Desligado')).toBeInTheDocument();
  });
});

describe('MeetingInfoSidebar processing information', () => {
  const sidebar = (privileged: boolean) =>
    render(
      <MeetingInfoSidebar
        selectedFile={{ name: 'call.wav' }}
        transcript={null}
        handleGenerateSummary={vi.fn()}
        generatingSummary={false}
        summary={null}
        jobId="job1"
        privileged={privileged}
      />
    );

  it('is offered to the administrator, who opens it', async () => {
    vi.mocked(api.getJobProcessing).mockResolvedValue(INFO);
    sidebar(true);

    expect(api.getJobProcessing).not.toHaveBeenCalled(); // nothing asked until opened
    fireEvent.click(screen.getByRole('button', { name: 'Informações de processamento' }));

    expect(await screen.findByText('Como este áudio foi processado')).toBeInTheDocument();
    expect(await screen.findByText('large-v3')).toBeInTheDocument();
  });

  it('offers the whole transcription as a file to privileged users only', () => {
    const { unmount } = sidebar(true);
    expect(screen.getByRole('link', { name: 'Exportar transcrição (.zip)' })).toHaveAttribute(
      'href',
      '/api/v1/jobs/job1/export'
    );
    unmount();
    sidebar(false);
    expect(screen.queryByRole('link', { name: 'Exportar transcrição (.zip)' })).toBeNull();
  });

  it('is not offered to anyone else', () => {
    sidebar(false);

    expect(screen.queryByRole('button', { name: 'Informações de processamento' })).toBeNull();
    expect(api.getJobProcessing).not.toHaveBeenCalled();
  });
});
