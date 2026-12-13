import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import useTranslation from './useTranslation';
import * as api from '../services/api';
import type { LlmTask, TranscriptSegment } from '../types/api';
import { LLM_POLL_MS } from '../utils/llmTasks';

vi.mock('../services/api');

const segments: TranscriptSegment[] = [
  { speaker: 'SPEAKER_00', start: 0, end: 2, text: 'Hello' },
  { speaker: 'SPEAKER_01', start: 2, end: 4, text: 'Hi there' },
];

const translated: TranscriptSegment[] = [
  { speaker: 'SPEAKER_00', start: 0, end: 2, text: 'Ola' },
  { speaker: 'SPEAKER_01', start: 2, end: 4, text: 'Ola tambem' },
];

const task = (overrides: Partial<LlmTask> = {}): LlmTask => ({
  id: 7,
  kind: 'translation',
  status: 'running',
  progress_done: 0,
  progress_total: 20,
  queue_position: null,
  error_code: null,
  error: null,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getTranslation).mockResolvedValue({ status: 'none', segments: [], task: null });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useTranslation', () => {
  it('shows a translation that already exists at once', async () => {
    vi.mocked(api.translateTranscript).mockResolvedValue({
      status: 'cached',
      target_language: 'pt-PT',
      segments: translated,
    });
    const { result } = renderHook(() => useTranslation('job1', vi.fn()));

    await act(async () => {
      await result.current.handleToggleTranslation(segments);
    });

    expect(api.translateTranscript).toHaveBeenCalledWith('job1');
    expect(result.current.showTranslation).toBe(true);
    expect(result.current.translatedSegments).toEqual(translated);
  });

  it('hides the translation on the next toggle without refetching', async () => {
    vi.mocked(api.translateTranscript).mockResolvedValue({
      status: 'cached',
      segments: translated,
    });
    const { result } = renderHook(() => useTranslation('job1', vi.fn()));

    await act(async () => {
      await result.current.handleToggleTranslation(segments);
    });
    await act(async () => {
      await result.current.handleToggleTranslation(segments);
    });

    expect(result.current.showTranslation).toBe(false);
    expect(result.current.translatedSegments).toBeNull();

    await act(async () => {
      await result.current.handleToggleTranslation(segments);
    });
    expect(api.translateTranscript).toHaveBeenCalledTimes(1);
    expect(result.current.showTranslation).toBe(true);
  });

  it('refetches once the transcript changed since the last translation, not for a copy', async () => {
    vi.mocked(api.translateTranscript).mockResolvedValue({
      status: 'cached',
      segments: translated,
    });
    const { result } = renderHook(() => useTranslation('job1', vi.fn()));

    await act(async () => {
      await result.current.handleToggleTranslation(segments);
    });
    await act(async () => {
      await result.current.handleToggleTranslation(segments);
    });
    // The same lines in a new array (e.g. after renaming a speaker): still lines up.
    await act(async () => {
      await result.current.handleToggleTranslation(
        segments.map((s) => ({ ...s, speaker: `${s.speaker} renamed` }))
      );
    });
    expect(api.translateTranscript).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.handleToggleTranslation(segments);
    });
    // A line edited: translated again.
    await act(async () => {
      await result.current.handleToggleTranslation([segments[0], { ...segments[1], text: 'Hi!' }]);
    });
    expect(api.translateTranscript).toHaveBeenCalledTimes(2);
  });

  it('stops showing a translation that no longer lines up with the transcript', async () => {
    vi.mocked(api.translateTranscript).mockResolvedValue({
      status: 'cached',
      segments: translated,
    });
    const { result, rerender } = renderHook(
      ({ current }: { current: TranscriptSegment[] }) => useTranslation('job1', vi.fn(), current),
      { initialProps: { current: segments } }
    );

    await act(async () => {
      await result.current.handleToggleTranslation(segments);
    });
    expect(result.current.translatedSegments).toEqual(translated);

    // Renaming a speaker keeps it lined up.
    rerender({ current: segments.map((s) => ({ ...s, speaker: 'Ana' })) });
    expect(result.current.translatedSegments).toEqual(translated);

    // Moving a line (another order) would put translations under the wrong bubbles.
    rerender({ current: [segments[1], segments[0]] });
    expect(result.current.showTranslation).toBe(false);
    expect(result.current.translatedSegments).toBeNull();

    // The next toggle translates the transcript as it is now.
    await act(async () => {
      await result.current.handleToggleTranslation([segments[1], segments[0]]);
    });
    expect(api.translateTranscript).toHaveBeenCalledTimes(2);
  });

  it('surfaces an error and does not show a translation when the request fails', async () => {
    const setError = vi.fn();
    vi.mocked(api.translateTranscript).mockRejectedValue(new Error('Server error'));
    const { result } = renderHook(() => useTranslation('job1', setError));

    await act(async () => {
      await result.current.handleToggleTranslation(segments);
    });

    expect(result.current.showTranslation).toBe(false);
    expect(result.current.translating).toBe(false);
    expect(setError).toHaveBeenCalledWith('Server error');
  });

  it('follows a background translation, showing its progress, until it is ready', async () => {
    vi.useFakeTimers();
    vi.mocked(api.translateTranscript).mockResolvedValue({
      status: 'queued',
      segments: [],
      total: 20,
      task: task({ status: 'queued', progress_total: 0, queue_position: 1 }),
    });
    vi.mocked(api.getTranslation)
      .mockResolvedValueOnce({ status: 'none', segments: [], task: null }) // on mount
      .mockResolvedValueOnce({
        status: 'running',
        segments: [],
        total: 20,
        task: task({ progress_done: 15, eta_seconds: 40, eta_at: '2026-11-07T12:00:40Z' }),
      })
      .mockResolvedValueOnce({ status: 'cached', segments: translated, total: 2, task: null });
    const { result } = renderHook(() => useTranslation('job1', vi.fn()));

    let done: Promise<void> = Promise.resolve();
    await act(async () => {
      done = result.current.handleToggleTranslation(segments);
    });
    expect(result.current.translating).toBe(true);
    expect(result.current.translationProgress).toEqual({
      done: 0,
      total: 20,
      queued: true,
      position: 1,
      preparing: false,
      etaSeconds: null,
      etaAt: null,
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LLM_POLL_MS);
    });
    expect(result.current.translationProgress).toEqual({
      done: 15,
      total: 20,
      queued: false,
      position: null,
      preparing: false,
      etaSeconds: 40,
      etaAt: '2026-11-07T12:00:40Z',
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LLM_POLL_MS);
      await done;
    });
    expect(result.current.translatedSegments).toEqual(translated);
    expect(result.current.showTranslation).toBe(true);
    expect(result.current.translating).toBe(false);
    expect(result.current.translationProgress).toBeNull();
  });

  it('says the offline engine is being prepared, then shows which engine translated', async () => {
    vi.useFakeTimers();
    vi.mocked(api.translateTranscript).mockResolvedValue({
      status: 'running',
      engine: 'nllb',
      segments: [],
      total: 20,
      task: task({ progress_total: 0 }),
    });
    vi.mocked(api.getTranslation)
      .mockResolvedValueOnce({ status: 'none', segments: [], task: null }) // on mount
      .mockResolvedValueOnce({
        status: 'cached',
        engine: 'nllb',
        segments: translated,
        total: 2,
        task: null,
      });
    const { result } = renderHook(() => useTranslation('job1', vi.fn()));

    let done: Promise<void> = Promise.resolve();
    await act(async () => {
      done = result.current.handleToggleTranslation(segments);
    });
    expect(result.current.translationProgress).toMatchObject({ preparing: true, total: 20 });
    expect(result.current.translationEngine).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LLM_POLL_MS);
      await done;
    });
    expect(result.current.translatedSegments).toEqual(translated);
    expect(result.current.translationEngine).toBe('nllb');
  });

  it('does not call a language model task that has not started yet "preparing"', async () => {
    vi.mocked(api.translateTranscript).mockResolvedValue({
      status: 'running',
      engine: 'llm',
      segments: [],
      total: 20,
      task: task({ progress_total: 0 }),
    });
    vi.mocked(api.getTranslation).mockImplementation(() => new Promise(() => {}));
    const { result } = renderHook(() => useTranslation('job1', vi.fn()));

    act(() => {
      result.current.handleToggleTranslation(segments);
    });

    await waitFor(() => expect(result.current.translationProgress).not.toBeNull());
    expect(result.current.translationProgress?.preparing).toBe(false);
  });

  it('explains why a background translation failed', async () => {
    vi.useFakeTimers();
    const setError = vi.fn();
    vi.mocked(api.translateTranscript).mockResolvedValue({
      status: 'running',
      segments: [],
      task: task(),
    });
    vi.mocked(api.getTranslation)
      .mockResolvedValueOnce({ status: 'none', segments: [], task: null }) // on mount
      .mockResolvedValueOnce({
        status: 'error',
        segments: [],
        task: task({ status: 'error', error_code: 'timeout', error: 'no answer in 60 s' }),
      });
    const { result } = renderHook(() => useTranslation('job1', setError));

    let done: Promise<void> = Promise.resolve();
    await act(async () => {
      done = result.current.handleToggleTranslation(segments);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LLM_POLL_MS);
      await done;
    });

    expect(setError).toHaveBeenLastCalledWith(
      expect.stringMatching(/O modelo de linguagem não respondeu a tempo\. O/i)
    );
    expect(setError).toHaveBeenLastCalledWith(expect.stringContaining('no answer in 60 s'));
    expect(result.current.showTranslation).toBe(false);
    expect(result.current.translating).toBe(false);
  });

  it('picks up a translation still being made when the transcript is opened', async () => {
    vi.mocked(api.getTranslation).mockResolvedValue({
      status: 'running',
      segments: [],
      total: 20,
      task: task({ progress_done: 5 }),
    });
    const { result } = renderHook(() => useTranslation('job1', vi.fn()));

    await waitFor(() => expect(result.current.translating).toBe(true));
    expect(result.current.translationProgress).toMatchObject({ done: 5, total: 20 });
  });

  it('hides the translation when the job changes (another job, or transcribed again)', async () => {
    vi.mocked(api.translateTranscript).mockResolvedValue({
      status: 'cached',
      engine: 'llm',
      segments: translated,
    });
    const { result, rerender } = renderHook(
      ({ jobId }: { jobId: string | null }) => useTranslation(jobId, vi.fn()),
      { initialProps: { jobId: 'job1' as string | null } }
    );
    await act(async () => {
      await result.current.handleToggleTranslation(segments);
    });
    expect(result.current.translatedSegments).toEqual(translated);

    rerender({ jobId: null });
    rerender({ jobId: 'job1' });
    await waitFor(() => expect(result.current.showTranslation).toBe(false));
    expect(result.current.translatedSegments).toBeNull();
    expect(result.current.translationEngine).toBeNull();
  });
});
