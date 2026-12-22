import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Mock } from 'vitest';
import * as api from './api';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
    blob: async () => new Blob([JSON.stringify(body)]),
  } as unknown as Response;
}

let fetchMock: Mock;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  // Silence the service's verbose request/response logging during tests.
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('getAudioUrl', () => {
  it('builds the audio stream URL from the job id', () => {
    expect(api.getAudioUrl('abc123')).toBe('/api/v1/jobs/abc123/audio');
  });
});

describe('apiCall (via getJobStatus / getJobs)', () => {
  it('returns parsed JSON on success', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ jobs: { a: { file_name: 'x.mp3' } } }));
    await expect(api.getJobs()).resolves.toEqual({ jobs: { a: { file_name: 'x.mp3' } } });
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/jobs?limit=1000', expect.objectContaining({}));
  });

  it('categorizes a 404 as NOT_FOUND and surfaces the detail message', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ detail: 'Job missing' }, false, 404));
    await expect(api.getJobStatus('nope')).rejects.toMatchObject({
      status: 404,
      category: 'NOT_FOUND',
      message: 'Job missing',
    });
  });

  it('categorizes a 500 as SERVER_ERROR with a friendly fallback message', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, false, 500));
    await expect(api.getJobStatus('boom')).rejects.toMatchObject({
      status: 500,
      category: 'SERVER_ERROR',
    });
  });

  it('categorizes a thrown fetch (network failure) as NETWORK_ERROR', async () => {
    fetchMock.mockRejectedValue(new Error('connection refused'));
    await expect(api.getJobs()).rejects.toMatchObject({ category: 'NETWORK_ERROR' });
  });
});

describe('uploadAudio', () => {
  it('POSTs multipart form data to /jobs and returns the response', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ uuid: 'abc', status_code: 202 }));
    const file = new File(['audio'], 'meeting.mp3', { type: 'audio/mpeg' });

    await expect(api.uploadAudio(file)).resolves.toEqual({ uuid: 'abc', status_code: 202 });

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/jobs');
    expect(options.method).toBe('POST');
    expect(options.body).toBeInstanceOf(FormData);
    expect((options.body as FormData).get('file')).toBe(file);
  });
});

describe('downloadMarkdown (blob export helper)', () => {
  it('fetches the export, triggers a download, and cleans up the object URL', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, true, 200));

    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      await expect(api.downloadMarkdown('abc', 'meeting.mp3')).resolves.toEqual({
        success: true,
      });

      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/jobs/abc/exports/markdown',
        expect.objectContaining({ method: 'POST' })
      );
      expect(URL.createObjectURL).toHaveBeenCalledOnce();
      expect(clickSpy).toHaveBeenCalledOnce();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('throws when the export request fails', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, false, 500));
    await expect(api.downloadMarkdown('abc', 'meeting.mp3')).rejects.toThrow(/Download failed/);
  });
});

describe('startTranscription', () => {
  it('does not force a model, so the backend applies its configured profile', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    await api.startTranscription('job1');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/jobs/job1/transcriptions',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('passes an explicit model and language when given', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    await api.startTranscription('job1', 'large-v3', 'pt');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/jobs/job1/transcriptions?model_name=large-v3&language=pt',
      expect.objectContaining({ method: 'POST' })
    );
  });
});

describe('updateTranscript versions', () => {
  const line = (text: string) => [{ speaker: 'A', start: 0, end: 1.5, text }];
  const loaded = (text: string, version: string) =>
    jsonResponse({ full_transcript: JSON.stringify(line(text)), version });
  const sent = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);

  it('saves on the version it was opened or last saved with', async () => {
    fetchMock.mockResolvedValueOnce(loaded('a', 'v1'));
    await api.getTranscript('j1');
    fetchMock.mockResolvedValueOnce(jsonResponse({ version: 'v2' }));
    await api.updateTranscript('j1', line('b'));
    expect(sent(1).base_version).toBe('v1');
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 412));
    await expect(api.updateTranscript('j1', line('c'))).rejects.toMatchObject({ status: 412 });
    expect(sent(2).base_version).toBe('v2');
    api.overwriteTranscript('j1');
    fetchMock.mockResolvedValueOnce(jsonResponse({ version: 'v3' }));
    await api.updateTranscript('j1', line('c'));
    expect(sent(3).base_version).toBeUndefined();
  });

  it('does not take its own save, whose answer was lost, for a conflict', async () => {
    fetchMock.mockResolvedValueOnce(loaded('a', 'v1'));
    await api.getTranscript('j2');
    fetchMock.mockRejectedValueOnce(new Error('connection lost'));
    await expect(api.updateTranscript('j2', line('b'))).rejects.toThrow();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({}, false, 412))
      .mockResolvedValueOnce(loaded('b', 'v2'))
      .mockResolvedValueOnce(jsonResponse({ version: 'v3' }));
    await api.updateTranscript('j2', line('c'));
    expect(sent(4)).toEqual({ transcript: line('c'), base_version: 'v2' });
  });

  it('finds the conflict after a rename made on a transcript changed elsewhere', async () => {
    fetchMock.mockResolvedValueOnce(loaded('a', 'v1'));
    await api.getTranscript('j3');
    fetchMock.mockResolvedValueOnce(jsonResponse({ previous_version: 'other', version: 'v9' }));
    await api.updateSpeakers('j3', { A: 'Ana' });
    fetchMock.mockResolvedValueOnce(jsonResponse({ version: 'x' }));
    await api.updateTranscript('j3', line('b'));
    expect(sent(2).base_version).toBe('v1');
  });
});
