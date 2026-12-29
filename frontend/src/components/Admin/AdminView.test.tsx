import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import AdminView from './AdminView';
import * as adminApi from '../../services/adminApi';
import type { AdminSettingsResponse, RuntimeSettings } from '../../types/admin';

vi.mock('../../services/adminApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/adminApi')>();
  return {
    ...actual,
    getAdminSettings: vi.fn(),
    saveAdminSettings: vi.fn(),
    getAdminAudit: vi.fn(),
    getAuditActors: vi.fn(),
    listUsers: vi.fn(),
    changeAdminPassword: vi.fn(),
    getLlmStatus: vi.fn(),
    checkLlmServer: vi.fn(),
  };
});

const settings: RuntimeSettings = {
  whisper_model_name: 'large-v3',
  portuguese_whisper_model: null,
  diarization_model: 'pyannote/speaker-diarization-3.1',
  beam_size: 5,
  temperature_fallback: true,
  vad_filter: true,
  vad_onset: 0.35,
  vad_offset: 0.2,
  vad_min_silence_ms: 1000,
  vad_speech_pad_ms: 400,
  hallucination_silence_threshold: 2,
  low_confidence_avg_logprob: -1,
  low_confidence_no_speech_prob: 0.6,
  low_confidence_compression_ratio: 2.4,
  hallucination_phrases: ['Obrigado por assistir'],
  audio_highpass: true,
  audio_loudnorm: true,
  stereo_mode: 'auto',
  default_language: null,
  language_detection_windows: 4,
  translation_engine: 'llm',
  job_retention_hours: 12,
  project_retention_days: 7,
  max_upload_mb: 100,
  default_daily_tokens: 0,
  llm_mode: 'local',
  llm_external_url: null,
  llm_model_name: 'qwen3:8b',
  llm_timeout: 60,
  llm_summary_system_prompt: 'Default system prompt.',
  llm_summary_request: 'Default request.',
  llm_language_rule: 'Default language rule.',
  llm_language_reminder: 'Default reminder.',
  llm_translation_instructions: 'Default translation instructions.',
};

const settingsResponse: AdminSettingsResponse = {
  settings,
  defaults: settings,
  llm_local_url: 'http://host.docker.internal:11434',
  allowed_models: ['large-v3', 'turbo'],
  allowed_portuguese_whisper_models: ['inesc-id/WhisperLv3-EP-X-CPP'],
  allowed_diarization_models: [
    'pyannote/speaker-diarization-3.1',
    'pyannote/speaker-diarization-community-1',
    'nvidia/Nemotron-3-Diarization',
  ],
  languages: ['en', 'pt'],
  restart_only: {
    hardware_profile: 'cpu',
    device: 'cpu',
    compute_type: 'int8',
  },
  fixed_prompts: {
    translation_output_contract: 'Return ONLY a JSON array.',
    qwen3_no_think: '/no_think',
  },
};

const unauthorized = () => new adminApi.AdminApiError(401, 'Not authenticated');

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  vi.mocked(adminApi.getAdminSettings).mockResolvedValue(settingsResponse);
  vi.mocked(adminApi.getAdminAudit).mockResolvedValue([]);
  vi.mocked(adminApi.getAuditActors).mockResolvedValue(['admin', 'ana']);
  vi.mocked(adminApi.listUsers).mockResolvedValue([]);
  vi.mocked(adminApi.getLlmStatus).mockResolvedValue({
    url: 'http://ollama:11434',
    configured_model: 'qwen3:1.7b',
    reachable: true,
    server: 'ollama',
    version: '0.12.3',
    latency_ms: 12,
    model_available: true,
    model_loaded: false,
    available_models: [],
    loaded_models: [],
    error: null,
    error_code: null,
    error_status: null,
  });
});

const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(`^${name}`) });

function renderPanel() {
  const props = {
    username: 'admin',
    onExit: vi.fn(),
    onLogout: vi.fn(),
    onSessionExpired: vi.fn(),
  };
  const view = render(<AdminView {...props} />);
  return { view, props };
}

async function renderSignedIn() {
  const rendered = renderPanel();
  await screen.findByRole('tablist');
  return rendered;
}

function openTab(name: string) {
  fireEvent.click(tab(name));
}

describe('AdminView', () => {
  it('shows the dashboard for the signed-in administrator', async () => {
    await renderSignedIn();
    expect(tab('Transcrição')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Sessão iniciada como admin')).toBeInTheDocument();
    // There is no separate sign-in form: everyone signs in on the app's page.
    expect(screen.queryByLabelText('Palavra-passe')).not.toBeInTheDocument();
  });

  it('reports an expired session when the dashboard cannot load', async () => {
    vi.mocked(adminApi.getAdminSettings).mockRejectedValue(unauthorized());
    const { props } = renderPanel();
    await waitFor(() => expect(props.onSessionExpired).toHaveBeenCalled());
  });

  it('saves edited settings and refreshes the change history', async () => {
    vi.mocked(adminApi.saveAdminSettings).mockResolvedValue({
      settings: { ...settings, beam_size: 3 },
      changed: ['beam_size'],
    });
    await renderSignedIn();

    fireEvent.change(screen.getByLabelText('Beam size'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));

    expect(await screen.findByText('1 definição guardada.')).toBeInTheDocument();
    expect(adminApi.saveAdminSettings).toHaveBeenCalledWith(
      expect.objectContaining({ beam_size: 3, whisper_model_name: 'large-v3' })
    );
    expect(adminApi.getAdminAudit).toHaveBeenCalledTimes(2);
  });

  it('sends phrases as trimmed lines', async () => {
    vi.mocked(adminApi.saveAdminSettings).mockResolvedValue({ settings, changed: [] });
    await renderSignedIn();

    fireEvent.change(screen.getByLabelText('Frases removidas como alucinação'), {
      target: { value: 'Obrigado por assistir\n\n  Legendas   extra  \n' },
    });
    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));

    await waitFor(() => expect(adminApi.saveAdminSettings).toHaveBeenCalled());
    expect(vi.mocked(adminApi.saveAdminSettings).mock.calls[0][0].hallucination_phrases).toEqual([
      'Obrigado por assistir',
      'Legendas extra',
    ]);
  });

  it('blocks saving while a field is invalid', async () => {
    await renderSignedIn();

    fireEvent.change(screen.getByLabelText('Limiar de silêncio do VAD'), {
      target: { value: '0.5' },
    });
    expect(screen.getByText('Tem de ser inferior ao limiar de voz.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));
    expect(
      await screen.findByText('Corrige os campos assinalados antes de guardar.')
    ).toBeInTheDocument();
    expect(adminApi.saveAdminSettings).not.toHaveBeenCalled();
  });

  it('says there is nothing to save when nothing changed', async () => {
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));
    expect(await screen.findByText('Não há alterações para guardar.')).toBeInTheDocument();
    expect(adminApi.saveAdminSettings).not.toHaveBeenCalled();
  });

  it('reports an expired session when a save is refused', async () => {
    vi.mocked(adminApi.saveAdminSettings).mockRejectedValue(unauthorized());
    const { props } = await renderSignedIn();

    fireEvent.change(screen.getByLabelText('Beam size'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));

    await waitFor(() => expect(props.onSessionExpired).toHaveBeenCalled());
  });

  it('signs out through the app', async () => {
    const { props } = await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: /terminar sessão/i }));
    expect(props.onLogout).toHaveBeenCalled();
  });

  it('lists the change history with readable setting names', async () => {
    vi.mocked(adminApi.getAdminAudit).mockResolvedValue([
      {
        id: 2,
        changed_at: '2026-09-25T10:00:00Z',
        actor: 'admin',
        setting_key: 'beam_size',
        old_value: 5,
        new_value: 3,
      },
      {
        id: 1,
        changed_at: '2026-09-25T09:00:00Z',
        actor: 'admin',
        setting_key: 'admin_password',
        old_value: null,
        new_value: null,
      },
    ]);
    await renderSignedIn();
    openTab('Histórico');

    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(within(rows[1]).getByText('Beam size')).toBeInTheDocument();
    expect(within(rows[1]).getByText('5')).toBeInTheDocument();
    expect(within(rows[1]).getByText('3')).toBeInTheDocument();
    expect(
      within(rows[2]).getByText('Palavra-passe de administrador alterada')
    ).toBeInTheDocument();
  });

  it('saves an edited prompt and resets a prompt to its default', async () => {
    vi.mocked(adminApi.saveAdminSettings).mockResolvedValue({
      settings: { ...settings, llm_summary_request: 'Resume em três pontos.' },
      changed: ['llm_summary_request'],
    });
    await renderSignedIn();
    openTab('Prompts');

    const request = screen.getByLabelText(/Resumo: pedido/);
    fireEvent.change(request, { target: { value: '  Resume em três pontos.\r\n' } });
    expect(
      within(request.closest('.form-group, .mb-4') as HTMLElement).getByText('(editado)')
    ).toBeInTheDocument();

    // Reset another edited prompt back to its default.
    const reminder = screen.getByLabelText(/Lembrete final/);
    fireEvent.change(reminder, { target: { value: 'Other reminder.' } });
    const resetButtons = screen.getAllByRole('button', { name: 'Repor predefinição' });
    fireEvent.click(resetButtons[4]);
    expect(reminder).toHaveValue('Default reminder.');

    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));
    await waitFor(() => expect(adminApi.saveAdminSettings).toHaveBeenCalled());
    const saved = vi.mocked(adminApi.saveAdminSettings).mock.calls[0][0];
    expect(saved.llm_summary_request).toBe('Resume em três pontos.');
    expect(saved.llm_language_reminder).toBe('Default reminder.');
  });

  it('treats an emptied prompt as its default', async () => {
    await renderSignedIn();
    openTab('Prompts');

    fireEvent.change(screen.getByLabelText(/Resumo: instruções de sistema/), {
      target: { value: '   ' },
    });
    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));

    expect(await screen.findByText('Não há alterações para guardar.')).toBeInTheDocument();
    expect(adminApi.saveAdminSettings).not.toHaveBeenCalled();
  });

  it('blocks saving an overlong prompt', async () => {
    await renderSignedIn();
    openTab('Prompts');

    fireEvent.change(screen.getByLabelText(/Lembrete final/), {
      target: { value: 'x'.repeat(1001) },
    });

    expect(screen.getByText('No máximo 1000 caracteres.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));
    expect(adminApi.saveAdminSettings).not.toHaveBeenCalled();
  });

  it('shows the fixed prompt parts read-only', async () => {
    await renderSignedIn();
    openTab('Prompts');
    expect(screen.getByText('Return ONLY a JSON array.')).toBeInTheDocument();
    expect(screen.getByText('/no_think')).toBeInTheDocument();
  });

  it('collapses long prompt changes in the history', async () => {
    const longPrompt = 'A '.repeat(100).trim();
    vi.mocked(adminApi.getAdminAudit).mockResolvedValue([
      {
        id: 3,
        changed_at: '2026-09-25T11:00:00Z',
        actor: 'admin',
        setting_key: 'llm_summary_system_prompt',
        old_value: longPrompt,
        new_value: 'Short.',
      },
    ]);
    await renderSignedIn();
    openTab('Histórico');

    const row = within(screen.getByRole('table')).getAllByRole('row')[1];
    expect(within(row).getByText('Resumo: instruções de sistema')).toBeInTheDocument();
    expect(within(row).getByText(longPrompt)).toBeInTheDocument(); // full text, collapsed
    expect(row.querySelector('details summary')?.textContent?.endsWith('…')).toBe(true);
    expect(within(row).getByText('Short.')).toBeInTheDocument();
  });

  it('shows restart-only configuration read-only', async () => {
    await renderSignedIn();
    openTab('Sistema');
    expect(screen.getByText('int8')).toBeInTheDocument();
    // The diarization model is chosen in the Transcription tab instead.
    expect(screen.queryByText('pyannote/speaker-diarization-3.1')).toBeNull();
    expect(screen.queryByRole('button', { name: /guardar alterações/i })).not.toBeInTheDocument();
  });

  it('shows only the selected tab', async () => {
    await renderSignedIn();
    expect(screen.getByLabelText('Beam size')).toBeInTheDocument();
    expect(screen.queryByLabelText('Tamanho máximo por ficheiro (MB)')).not.toBeInTheDocument();

    openTab('Carregamentos');
    expect(tab('Carregamentos')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Transcrição')).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByLabelText('Tamanho máximo por ficheiro (MB)')).toBeInTheDocument();
    expect(screen.queryByLabelText('Beam size')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Tokens diários por omissão')).toHaveValue(0);

    openTab('Segurança');
    expect(screen.queryByRole('button', { name: /guardar alterações/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /alterar palavra-passe/i })).toBeVisible();
  });

  it('keeps unsaved edits across tabs and marks the tab that has them', async () => {
    vi.mocked(adminApi.saveAdminSettings).mockResolvedValue({
      settings: { ...settings, beam_size: 3 },
      changed: ['beam_size'],
    });
    await renderSignedIn();

    fireEvent.change(screen.getByLabelText('Beam size'), { target: { value: '3' } });
    expect(tab('Transcrição')).toHaveAccessibleName(/alterações por guardar/);
    expect(tab('Carregamentos')).not.toHaveAccessibleName(/alterações por guardar/);

    openTab('Utilizadores');
    openTab('Transcrição');
    expect(screen.getByLabelText('Beam size')).toHaveValue(3);

    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));
    expect(await screen.findByText('1 definição guardada.')).toBeInTheDocument();
    expect(adminApi.saveAdminSettings).toHaveBeenCalledWith(
      expect.objectContaining({ beam_size: 3 })
    );
    await waitFor(() =>
      expect(tab('Transcrição')).not.toHaveAccessibleName(/alterações por guardar/)
    );
  });

  it('jumps to the tab with an invalid field when saving from another tab', async () => {
    await renderSignedIn();
    fireEvent.change(screen.getByLabelText('Limiar de silêncio do VAD'), {
      target: { value: '0.5' },
    });
    expect(tab('Transcrição')).toHaveAccessibleName(/com erros/);

    openTab('Carregamentos');
    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));

    expect(tab('Transcrição')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Tem de ser inferior ao limiar de voz.')).toBeInTheDocument();
    expect(screen.getByText('Corrige os campos assinalados antes de guardar.')).toBeInTheDocument();
    expect(adminApi.saveAdminSettings).not.toHaveBeenCalled();
  });

  it('refreshes the history when its tab is opened', async () => {
    await renderSignedIn();
    expect(adminApi.getAdminAudit).toHaveBeenCalledTimes(1);
    openTab('Histórico');
    await waitFor(() => expect(adminApi.getAdminAudit).toHaveBeenCalledTimes(2));
    openTab('Histórico');
    expect(adminApi.getAdminAudit).toHaveBeenCalledTimes(2);
  });

  it("reads one user's changes alone, labelled in Portuguese", async () => {
    await renderSignedIn();
    vi.mocked(adminApi.getAdminAudit).mockResolvedValue([
      {
        id: 1,
        changed_at: '2026-12-29T10:00:00Z',
        actor: 'ana',
        setting_key: 'request:PATCH /jobs/{uuid}',
        old_value: null,
        new_value: { path: '/api/v1/jobs/j1', status: 200 },
      },
    ]);
    openTab('Histórico');
    const select = await screen.findByLabelText('Ver as alterações de');
    // Disabled while the history loads, and the users listed once it has.
    await waitFor(() => expect(select).toBeEnabled());
    await screen.findByRole('option', { name: 'ana' });
    fireEvent.change(select, { target: { value: 'ana' } });
    await waitFor(() => expect(adminApi.getAdminAudit).toHaveBeenLastCalledWith(100, 'ana'));
    expect(await screen.findByText('Áudio renomeado')).toBeInTheDocument();
  });

  it('moves between tabs with the arrow keys', async () => {
    await renderSignedIn();
    fireEvent.keyDown(tab('Transcrição'), { key: 'ArrowRight' });
    expect(tab('Idioma e retenção')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Idioma e retenção')).toHaveFocus();
    fireEvent.keyDown(tab('Idioma e retenção'), { key: 'End' });
    expect(tab('Sistema')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(tab('Sistema'), { key: 'ArrowRight' });
    expect(tab('Transcrição')).toHaveAttribute('aria-selected', 'true');
  });

  it('reopens on the last tab used', async () => {
    const { view } = await renderSignedIn();
    openTab('Utilizadores');
    view.unmount();

    await renderSignedIn();
    expect(tab('Utilizadores')).toHaveAttribute('aria-selected', 'true');
  });

  it('saves the default daily tokens from the Uploads tab', async () => {
    vi.mocked(adminApi.saveAdminSettings).mockResolvedValue({
      settings: { ...settings, default_daily_tokens: 5 },
      changed: ['default_daily_tokens'],
    });
    await renderSignedIn();
    openTab('Carregamentos');
    const field = screen.getByLabelText('Tokens diários por omissão');
    fireEvent.change(field, { target: { value: '10001' } });
    expect(screen.getByText(/10000/)).toBeInTheDocument();
    fireEvent.change(field, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));
    await waitFor(() =>
      expect(adminApi.saveAdminSettings).toHaveBeenCalledWith(
        expect.objectContaining({ default_daily_tokens: 5 })
      )
    );
  });

  it('checks the LLM server, lists its models and saves the chosen one', async () => {
    const reachable = {
      url: 'http://host.docker.internal:11434',
      configured_model: 'qwen3:8b',
      reachable: true,
      server: 'ollama' as const,
      version: '0.12.3',
      latency_ms: 5,
      model_available: true,
      model_loaded: null,
      available_models: [
        { name: 'qwen3:8b', size: null, parameter_size: '8B', quantization: null },
        { name: 'gemma3:12b', size: null, parameter_size: '12B', quantization: null },
      ],
      loaded_models: null,
      error: null,
      error_code: null,
      error_status: null,
    };
    vi.mocked(adminApi.checkLlmServer).mockResolvedValue(reachable);
    vi.mocked(adminApi.saveAdminSettings).mockResolvedValue({
      settings: {
        ...settings,
        llm_mode: 'external',
        llm_external_url: 'http://192.168.1.20:11434',
        llm_model_name: 'gemma3:12b',
      },
      changed: ['llm_mode', 'llm_external_url', 'llm_model_name'],
    });
    await renderSignedIn();
    openTab('LLM');
    // The saved (local) server is checked when the tab opens.
    expect(await screen.findByText(/2 modelos disponíveis/)).toBeInTheDocument();
    expect(adminApi.checkLlmServer).toHaveBeenCalledWith(
      expect.objectContaining({ llm_mode: 'local' })
    );

    fireEvent.click(screen.getByLabelText('Externo (noutro endereço IP)'));
    const address = screen.getByLabelText('Endereço do servidor');
    expect(screen.getByText('Obrigatório.')).toBeInTheDocument();
    fireEvent.change(address, { target: { value: 'ftp://x' } });
    expect(screen.getByText(/Endereço inválido/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /verificar ligação/i })).toBeDisabled();

    fireEvent.change(address, { target: { value: '192.168.1.20' } });
    fireEvent.keyDown(address, { key: 'Enter' });
    await waitFor(() =>
      expect(adminApi.checkLlmServer).toHaveBeenLastCalledWith(
        expect.objectContaining({ llm_mode: 'external', llm_external_url: '192.168.1.20' })
      )
    );
    await screen.findByText(/2 modelos disponíveis/);
    fireEvent.change(screen.getByLabelText('Modelo'), { target: { value: 'gemma3:12b' } });
    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));
    await waitFor(() =>
      expect(adminApi.saveAdminSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          llm_mode: 'external',
          llm_external_url: '192.168.1.20',
          llm_model_name: 'gemma3:12b',
        })
      )
    );
  });

  it('chooses the translation engine, explaining what NLLB-200 implies', async () => {
    vi.mocked(adminApi.saveAdminSettings).mockResolvedValue({
      settings: { ...settings, translation_engine: 'nllb' },
      changed: ['translation_engine'],
    });
    await renderSignedIn();
    openTab('Idioma');
    const engine = screen.getByLabelText('Motor de tradução');
    expect(engine).toHaveValue('llm');
    expect(screen.getByText(/norma europeia do português/)).toBeInTheDocument();
    fireEvent.change(engine, { target: { value: 'nllb' } });
    expect(
      screen.getByText(/Traduz no próprio servidor com o NLLB-200 da Meta, sem/)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));
    await waitFor(() =>
      expect(adminApi.saveAdminSettings).toHaveBeenCalledWith(
        expect.objectContaining({ translation_engine: 'nllb' })
      )
    );
  });

  it('chooses the diarization model from the allowed ones, without a restart', async () => {
    vi.mocked(adminApi.saveAdminSettings).mockResolvedValue({
      settings: { ...settings, diarization_model: 'nvidia/Nemotron-3-Diarization' },
      changed: ['diarization_model'],
    });
    await renderSignedIn();
    openTab('Transcrição');
    const model = screen.getByLabelText('Modelo de diarização');
    expect(model).toHaveValue('pyannote/speaker-diarization-3.1');
    expect(
      [...model.querySelectorAll('option')].map((option) => option.getAttribute('value'))
    ).toEqual([
      'pyannote/speaker-diarization-3.1',
      'pyannote/speaker-diarization-community-1',
      'nvidia/Nemotron-3-Diarization',
    ]);
    expect(screen.getByText(/sem reiniciar\. Os do pyannote/)).toBeInTheDocument();
    expect(
      screen.getByText(/O Nemotron 3 Diarization \(NVIDIA\) é leve e rápido/)
    ).toBeInTheDocument();
    // No longer listed as restart-only configuration.
    openTab('Sistema');
    expect(screen.queryByText(/Modelo de diarização:/)).toBeNull();
    openTab('Transcrição');
    fireEvent.change(screen.getByLabelText('Modelo de diarização'), {
      target: { value: 'nvidia/Nemotron-3-Diarization' },
    });
    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));
    await waitFor(() =>
      expect(adminApi.saveAdminSettings).toHaveBeenCalledWith(
        expect.objectContaining({ diarization_model: 'nvidia/Nemotron-3-Diarization' })
      )
    );
  });

  it('enables the Portuguese Whisper model, or turns it off again', async () => {
    const EP = 'inesc-id/WhisperLv3-EP-X-CPP';
    vi.mocked(adminApi.saveAdminSettings).mockResolvedValue({
      settings: { ...settings, portuguese_whisper_model: EP },
      changed: ['portuguese_whisper_model'],
    });
    await renderSignedIn();
    openTab('Transcrição');
    const model = screen.getByLabelText('Modelo Whisper para português');
    expect(model).toHaveValue(''); // off
    expect(
      [...model.querySelectorAll('option')].map((option) => option.getAttribute('value'))
    ).toEqual(['', EP]);
    expect(
      screen.getByText(/Desligado \(o modelo acima faz todos os idiomas\)/)
    ).toBeInTheDocument();

    fireEvent.change(model, { target: { value: EP } });
    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));
    await waitFor(() =>
      expect(adminApi.saveAdminSettings).toHaveBeenCalledWith(
        expect.objectContaining({ portuguese_whisper_model: EP })
      )
    );

    // Off again: sent as null (not an empty text), which the server reads as "not used".
    fireEvent.change(screen.getByLabelText('Modelo Whisper para português'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: /guardar alterações/i }));
    await waitFor(() =>
      expect(adminApi.saveAdminSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({ portuguese_whisper_model: null })
      )
    );
  });

  it('reloads the users each time their tab is opened', async () => {
    await renderSignedIn();
    expect(adminApi.listUsers).not.toHaveBeenCalled();
    openTab('Utilizadores');
    await waitFor(() => expect(adminApi.listUsers).toHaveBeenCalledTimes(1));
    openTab('Carregamentos');
    openTab('Utilizadores');
    await waitFor(() => expect(adminApi.listUsers).toHaveBeenCalledTimes(2));
  });
});
