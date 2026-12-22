import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ProjectImport from './ProjectImport';
import * as projectsApi from '../../services/projectsApi';

vi.mock('../../services/projectsApi', () => ({
  importProject: vi.fn(),
  importTranscription: vi.fn(),
}));

const file = new File(['zip'], 'caso.zip', { type: 'application/zip' });

function renderAndImport() {
  const props = { onImported: vi.fn(), onOpen: vi.fn(), onError: vi.fn() };
  render(<ProjectImport {...props} />);
  const submit = screen.getByRole('button', { name: 'Verificar e importar' });
  expect(submit).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Ficheiro do inquérito exportado (.zip)'), {
    target: { files: [file] },
  });
  fireEvent.click(submit);
  return props;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ProjectImport', () => {
  it('imports a project, shows its hash and opens it', async () => {
    vi.mocked(projectsApi.importProject).mockResolvedValue({
      uuid: 'new',
      name: 'Caso 1',
      audio_count: 2,
      sha256: 'abc123',
    });
    const props = renderAndImport();
    expect(await screen.findByText('SHA-256: abc123')).toBeInTheDocument();
    expect(projectsApi.importProject).toHaveBeenCalledWith(file);
    expect(props.onImported).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir inquérito' }));
    expect(props.onOpen).toHaveBeenCalledWith('new', 'Caso 1');
  });

  it('says why a package was refused', async () => {
    vi.mocked(projectsApi.importProject).mockRejectedValue(
      Object.assign(new Error('audio.wav does not match its SHA-256'), { status: 422 })
    );
    const props = renderAndImport();
    await waitFor(() =>
      expect(props.onError).toHaveBeenCalledWith(
        'O inquérito não foi importado, porque o ficheiro falhou a verificação: audio.wav does not match its SHA-256'
      )
    );
    expect(props.onImported).not.toHaveBeenCalled();
  });

  it('takes a dropped package, and only a .zip', () => {
    const onError = vi.fn();
    render(<ProjectImport onImported={vi.fn()} onOpen={vi.fn()} onError={onError} />);
    const zone = screen.getByRole('button', { name: /Clica para escolher ou arrasta e larga/ });
    const submit = screen.getByRole('button', { name: 'Verificar e importar' });

    fireEvent.drop(zone, { dataTransfer: { files: [new File(['x'], 'nota.txt')] } });
    expect(onError).toHaveBeenCalledWith(
      '«nota.txt» não é um inquérito exportado: o ficheiro tem de ser .zip.'
    );
    expect(submit).toBeDisabled();

    fireEvent.drop(zone, { dataTransfer: { files: [file] } });
    expect(zone).toHaveTextContent('caso.zip');
    expect(submit).toBeEnabled();
  });

  it('imports one transcription', async () => {
    vi.mocked(projectsApi.importTranscription).mockResolvedValue({
      uuid: 'audio',
      name: 'chamada.wav',
      sha256: 'def456',
    });
    const onOpen = vi.fn();
    render(
      <ProjectImport kind="transcriptions" onImported={vi.fn()} onOpen={onOpen} onError={vi.fn()} />
    );
    fireEvent.change(screen.getByLabelText('Ficheiro da transcrição exportada (.zip)'), {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verificar e importar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Abrir transcrição' }));
    expect(onOpen).toHaveBeenCalledWith('audio', 'chamada.wav');
    expect(projectsApi.importProject).not.toHaveBeenCalled();
  });
});
