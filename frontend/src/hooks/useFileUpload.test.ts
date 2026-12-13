import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type React from 'react';
import useFileUpload from './useFileUpload';
import * as api from '../services/api';

vi.mock('../services/api');

function setup() {
  const setError = vi.fn();
  const setCurrentStep = vi.fn();
  const setProcessingProgress = vi.fn();
  const setJobId = vi.fn();
  const setTranscriptWithColors = vi.fn();
  const startPolling = vi.fn();
  const hook = renderHook(() =>
    useFileUpload(
      setError,
      setCurrentStep,
      setProcessingProgress,
      setJobId,
      setTranscriptWithColors,
      startPolling
    )
  );
  return { hook, setError, setCurrentStep, setJobId, startPolling, setTranscriptWithColors };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useFileUpload.handleUpload', () => {
  it('uploads a file and starts polling when the backend accepts it (202)', async () => {
    vi.mocked(api.uploadAudio).mockResolvedValue({ uuid: 'new-job', status_code: 202 });
    const { hook, setJobId, startPolling } = setup();
    const file = new File(['x'], 'meeting.mp3', { type: 'audio/mpeg' });

    await act(async () => {
      await hook.result.current.handleUpload(file);
    });

    expect(api.uploadAudio).toHaveBeenCalledWith(file, null, 'auto', null);
    expect(setJobId).toHaveBeenCalledWith('new-job');
    expect(startPolling).toHaveBeenCalledWith('new-job');
  });

  it('sends how many people speak when the user said', async () => {
    vi.mocked(api.uploadAudio).mockResolvedValue({ uuid: 'j', status_code: 202 });
    const { hook } = setup();
    const file = new File(['x'], 'call.wav', { type: 'audio/wav' });

    act(() => {
      hook.result.current.setSelectedSpeakers(2);
    });
    await act(async () => {
      await hook.result.current.handleUpload(file);
    });

    expect(api.uploadAudio).toHaveBeenCalledWith(file, null, 'auto', 2);
  });

  it('resumes an existing job without re-uploading', async () => {
    const { hook, setJobId, startPolling } = setup();

    await act(async () => {
      await hook.result.current.handleUpload(null, 'existing-job');
    });

    expect(api.uploadAudio).not.toHaveBeenCalled();
    expect(setJobId).toHaveBeenCalledWith('existing-job');
    expect(startPolling).toHaveBeenCalledWith('existing-job');
  });

  it('passes the selected language to the upload', async () => {
    vi.mocked(api.uploadAudio).mockResolvedValue({ uuid: 'j', status_code: 202 });
    const { hook } = setup();
    const file = new File(['x'], 'meeting.mp3');

    act(() => {
      hook.result.current.setSelectedLanguage('es');
    });
    await act(async () => {
      await hook.result.current.handleUpload(file);
    });

    expect(api.uploadAudio).toHaveBeenCalledWith(file, null, 'es', null);
  });

  it('preselects the admin default language until the user picks one', async () => {
    vi.mocked(api.uploadAudio).mockResolvedValue({ uuid: 'j', status_code: 202 });
    const { hook } = setup();

    act(() => hook.result.current.applyDefaultLanguage('pt'));
    expect(hook.result.current.selectedLanguage).toBe('pt');

    // An explicit "Deteção automática" choice sticks, and is sent as 'auto'.
    act(() => hook.result.current.setSelectedLanguage(null));
    act(() => hook.result.current.applyDefaultLanguage('pt'));
    expect(hook.result.current.selectedLanguage).toBeNull();

    const file = new File(['x'], 'call.wav');
    await act(async () => {
      await hook.result.current.handleUpload(file);
    });
    expect(api.uploadAudio).toHaveBeenCalledWith(file, null, 'auto', null);
  });

  it('normalizes the transcript on immediate completion (200)', async () => {
    vi.mocked(api.uploadAudio).mockResolvedValue({
      uuid: 'j',
      status_code: 200,
      transcript: {
        full_transcript: JSON.stringify([{ speaker: 'SPEAKER_00', start: 0, end: 1, text: 'hi' }]),
      },
    });
    const { hook, setTranscriptWithColors } = setup();
    const file = new File(['x'], 'meeting.mp3');

    await act(async () => {
      await hook.result.current.handleUpload(file);
    });

    expect(setTranscriptWithColors).toHaveBeenCalledWith(
      expect.objectContaining({
        segments: [{ speaker: 'SPEAKER_00', start: 0, end: 1, text: 'hi' }],
      })
    );
  });

  it('reports an error and returns to the upload step on failure', async () => {
    vi.mocked(api.uploadAudio).mockRejectedValue(new Error('too big'));
    const { hook, setError, setCurrentStep } = setup();
    const file = new File(['x'], 'meeting.mp3');

    await act(async () => {
      await hook.result.current.handleUpload(file);
    });

    expect(setError).toHaveBeenCalledWith('too big');
    expect(setCurrentStep).toHaveBeenCalledWith('upload');
  });
});

describe('useFileUpload upload limit', () => {
  const MIB = 1024 * 1024;
  const fileOf = (bytes: number) => {
    const file = new File(['x'], 'long call.wav', { type: 'audio/wav' });
    Object.defineProperty(file, 'size', { value: bytes });
    return file;
  };
  const select = (file: File) =>
    ({ target: { files: [file] } }) as unknown as React.ChangeEvent<HTMLInputElement>;

  it('refuses a file over the admin limit without uploading it', () => {
    const { hook, setError, setCurrentStep } = setup();
    act(() => hook.result.current.applyUploadLimit(100));

    act(() => hook.result.current.handleFileSelect(select(fileOf(150 * MIB))));

    expect(setError).toHaveBeenCalledWith(
      'O ficheiro «long call.wav» tem 150.0 MB e excede o limite de 100 MB por ficheiro.'
    );
    expect(api.uploadAudio).not.toHaveBeenCalled();
    expect(setCurrentStep).not.toHaveBeenCalled();
    expect(hook.result.current.maxUploadMb).toBe(100);
  });

  it('uploads a file within the limit', async () => {
    vi.mocked(api.uploadAudio).mockResolvedValue({ uuid: 'job-1', status_code: 202 });
    const { hook } = setup();
    act(() => hook.result.current.applyUploadLimit(100));

    await act(async () => {
      hook.result.current.handleFileSelect(select(fileOf(99 * MIB)));
    });

    expect(api.uploadAudio).toHaveBeenCalled();
  });
});

describe('useFileUpload.handleFolderSelect', () => {
  const inFolder = (path: string, type = '') => {
    const file = new File(['x'], path.slice(path.lastIndexOf('/') + 1), { type });
    Object.defineProperty(file, 'webkitRelativePath', { value: path });
    return file;
  };
  const choose = (files: File[]) =>
    ({ target: { files } }) as unknown as React.ChangeEvent<HTMLInputElement>;

  it('uploads the audio of a product folder, then its TranslatedPRI.xml', async () => {
    vi.mocked(api.uploadAudio).mockResolvedValue({ uuid: 'new-job', status_code: 202 });
    vi.mocked(api.uploadCallRecord).mockResolvedValue({} as never);
    const { hook, startPolling } = setup();
    const audio = inFolder('2414/__CLIENT__/e153c371.wav', 'audio/wav');
    const xml = inFolder('2414/TranslatedPRI.xml');

    await act(async () => {
      hook.result.current.handleFolderSelect(
        choose([inFolder('2414/RawData/e153.vsf'), audio, xml, inFolder('2414/Pri.json')])
      );
    });

    expect(api.uploadAudio).toHaveBeenCalledWith(audio, null, 'auto', null);
    expect(api.uploadCallRecord).toHaveBeenCalledWith('new-job', xml);
    expect(startPolling).toHaveBeenCalledWith('new-job');
    expect(hook.result.current.selectedFile).toBe(audio);
  });

  it('uploads an audio without a record when the folder has none', async () => {
    vi.mocked(api.uploadAudio).mockResolvedValue({ uuid: 'j', status_code: 202 });
    const { hook } = setup();

    await act(async () => {
      hook.result.current.handleFolderSelect(choose([inFolder('p/__CLIENT__/a.wav')]));
    });

    expect(api.uploadAudio).toHaveBeenCalled();
    expect(api.uploadCallRecord).not.toHaveBeenCalled();
  });

  it('keeps processing the audio when its record is refused, and says so', async () => {
    vi.mocked(api.uploadAudio).mockResolvedValue({ uuid: 'j', status_code: 202 });
    vi.mocked(api.uploadCallRecord).mockRejectedValue(new Error('Not a readable XML file'));
    const { hook, setError, startPolling } = setup();

    await act(async () => {
      hook.result.current.handleFolderSelect(
        choose([inFolder('p/__CLIENT__/a.wav'), inFolder('p/TranslatedPRI.xml')])
      );
    });

    expect(startPolling).toHaveBeenCalledWith('j');
    expect(setError).toHaveBeenLastCalledWith(
      'Não foi possível importar o TranslatedPRI.xml: Not a readable XML file'
    );
  });

  it('refuses a folder with no audio or with several', async () => {
    const { hook, setError } = setup();

    act(() => {
      hook.result.current.handleFolderSelect(choose([inFolder('p/TranslatedPRI.xml')]));
    });
    expect(setError).toHaveBeenLastCalledWith('A pasta escolhida não tem nenhum áudio.');

    act(() => {
      hook.result.current.handleFolderSelect(
        choose([inFolder('c/1/__CLIENT__/a.wav'), inFolder('c/2/__CLIENT__/b.wav')])
      );
    });
    expect(setError).toHaveBeenLastCalledWith(
      'A pasta tem 2 áudios. Para vários áudios, usa um inquérito.'
    );
    expect(api.uploadAudio).not.toHaveBeenCalled();
  });
});
