import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AdminLlmStatus from './AdminLlmStatus';
import * as adminApi from '../../services/adminApi';
import type { LlmStatus } from '../../types/admin';
import { formatDateTime } from '../../utils/projectDates';

vi.mock('../../services/adminApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/adminApi')>();
  return { ...actual, getLlmStatus: vi.fn() };
});

const ollama: LlmStatus = {
  url: 'http://ollama:11434',
  configured_model: 'qwen3:1.7b',
  reachable: true,
  server: 'ollama',
  version: '0.12.3',
  latency_ms: 35,
  model_available: true,
  model_loaded: true,
  available_models: [
    { name: 'qwen3:1.7b', size: 1_400_000_000, parameter_size: '2.0B', quantization: 'Q4_K_M' },
    { name: 'llama3.2:latest', size: 2_000_000_000 },
  ],
  loaded_models: [
    {
      name: 'qwen3:1.7b',
      size: 2_100_000_000,
      size_vram: 0,
      expires_at: '2026-10-09T01:10:00Z',
    },
  ],
  error: null,
  error_code: null,
  error_status: null,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AdminLlmStatus', () => {
  it('checks the server when its tab opens, not before', async () => {
    vi.mocked(adminApi.getLlmStatus).mockResolvedValue(ollama);
    const { rerender } = render(<AdminLlmStatus active={false} onUnauthorized={vi.fn()} />);
    expect(adminApi.getLlmStatus).not.toHaveBeenCalled();

    rerender(<AdminLlmStatus active onUnauthorized={vi.fn()} />);
    expect(await screen.findByText('Disponível')).toHaveClass('bg-success');
    expect(adminApi.getLlmStatus).toHaveBeenCalledTimes(1);
  });

  it('shows the Ollama server, the configured model and what is loaded', async () => {
    vi.mocked(adminApi.getLlmStatus).mockResolvedValue(ollama);
    render(<AdminLlmStatus active onUnauthorized={vi.fn()} />);

    expect(await screen.findByText('Ollama 0.12.3')).toBeInTheDocument();
    expect(screen.getByText('responde em 35 ms')).toBeInTheDocument();
    expect(screen.getByText('http://ollama:11434')).toBeInTheDocument();
    expect(screen.getByText('instalado')).toHaveClass('bg-success');
    expect(screen.getByText('carregado em memória')).toHaveClass('bg-success');
    const row = screen.getAllByText('qwen3:1.7b')[1].closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('2.1 GB');
    expect(row).toHaveTextContent('0 MB'); // on CPU: nothing in VRAM
    expect(row).toHaveTextContent(formatDateTime('2026-10-09T01:10:00Z', 'pt'));
    expect(screen.getByText('2 modelos instalados no servidor')).toBeInTheDocument();

    vi.mocked(adminApi.getLlmStatus).mockResolvedValue({ ...ollama, loaded_models: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));
    expect(
      await screen.findByText(/Nenhum modelo carregado\. O Ollama carrega o modelo no/)
    ).toBeInTheDocument();
    expect(adminApi.getLlmStatus).toHaveBeenCalledTimes(2);
  });

  it('reports a server that is down and a model that is missing', async () => {
    vi.mocked(adminApi.getLlmStatus).mockResolvedValue({
      ...ollama,
      reachable: false,
      server: null,
      version: null,
      latency_ms: null,
      model_available: null,
      model_loaded: null,
      available_models: [],
      loaded_models: null,
      error: 'Ligação recusada ou servidor inacessível.',
      error_code: 'unreachable',
    });
    render(<AdminLlmStatus active onUnauthorized={vi.fn()} />);

    expect(await screen.findByText('Indisponível')).toHaveClass('bg-danger');
    expect(screen.getByText('Ligação recusada ou servidor inacessível.')).toBeInTheDocument();
  });

  it('shows the problem in the panel language, not the backend English', async () => {
    vi.mocked(adminApi.getLlmStatus).mockResolvedValue({
      ...ollama,
      loaded_models: null,
      model_loaded: null,
      error: 'HTTP 502 from the server.',
      error_code: 'http',
      error_status: 502,
    });
    {
      render(<AdminLlmStatus active onUnauthorized={vi.fn()} />);
      expect(
        await screen.findByText('O servidor respondeu com o erro HTTP 502.')
      ).toBeInTheDocument();
      expect(screen.queryByText('HTTP 502 from the server.')).not.toBeInTheDocument();
    }
  });

  it('shows a LiteLLM gateway and where the configured model is sent', async () => {
    vi.mocked(adminApi.getLlmStatus).mockResolvedValue({
      ...ollama,
      url: 'http://litellm:4000',
      configured_model: 'meetmemo-llm',
      server: 'litellm',
      version: null,
      model_loaded: null,
      loaded_models: null,
      available_models: [
        {
          name: 'meetmemo-llm',
          size: null,
          routes_to: 'ollama_chat/qwen2.5:14b @ http://ollama:11434',
        },
      ],
    });
    render(<AdminLlmStatus active onUnauthorized={vi.fn()} />);

    expect(await screen.findByText('LiteLLM (gateway)')).toBeInTheDocument();
    expect(screen.getByText('Encaminhado para').parentElement).toHaveTextContent(
      'Encaminhado para ollama_chat/qwen2.5:14b @ http://ollama:11434'
    );
  });

  it('says what an OpenAI-compatible server cannot tell', async () => {
    vi.mocked(adminApi.getLlmStatus).mockResolvedValue({
      ...ollama,
      server: 'openai',
      version: null,
      model_available: false,
      model_loaded: null,
      loaded_models: null,
      available_models: [{ name: 'other-model', size: null }],
    });
    render(<AdminLlmStatus active onUnauthorized={vi.fn()} />);

    expect(await screen.findByText('Compatível com OpenAI (não é Ollama)')).toBeInTheDocument();
    expect(screen.getByText('não instalado')).toHaveClass('bg-danger');
    expect(
      screen.getByText(/Este servidor não indica que modelos estão carregados\./)
    ).toBeInTheDocument();
  });

  it('asks to sign in again when the session expired', async () => {
    const onUnauthorized = vi.fn();
    vi.mocked(adminApi.getLlmStatus).mockRejectedValue(
      new adminApi.AdminApiError(401, 'Not authenticated')
    );
    render(<AdminLlmStatus active onUnauthorized={onUnauthorized} />);
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
  });
});
