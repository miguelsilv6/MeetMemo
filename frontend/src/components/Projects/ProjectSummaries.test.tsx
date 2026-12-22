import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as projectsApi from '../../services/projectsApi';
import { LLM_POLL_MS } from '../../utils/llmTasks';
import ProjectSummaries from './ProjectSummaries';

vi.mock('../../services/projectsApi', () => ({
  getProjectSummaries: vi.fn(),
  summarizeProject: vi.fn().mockResolvedValue(undefined),
  projectSummariesDocxUrl: (uuid: string) => `/api/v1/projects/${uuid}/summaries/docx`,
}));

const state = (summarized: number, pending = 0, failed = 0) => ({
  total: 3,
  summarized,
  pending,
  failed,
});

const flush = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

async function show() {
  const props = { projectUuid: 'p1', audios: [], onSummarized: vi.fn(), onError: vi.fn() };
  render(<ProjectSummaries {...props} />);
  await flush();
  return props;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('ProjectSummaries', () => {
  it('summarizes the audios without a summary, follows them and offers the document', async () => {
    vi.mocked(projectsApi.getProjectSummaries)
      .mockResolvedValueOnce(state(0))
      .mockResolvedValueOnce(state(0, 3))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(state(3));
    const props = await show();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Resumir todos (3)' }));
    await flush();
    expect(projectsApi.summarizeProject).toHaveBeenCalledWith('p1');
    expect(screen.getByRole('status')).toHaveTextContent('A resumir: 0 de 3 prontos');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    await flush(LLM_POLL_MS); // fails, and is tried again
    expect(props.onError).toHaveBeenCalledWith('offline');
    await flush(LLM_POLL_MS);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Resumos em Word' })).toHaveAttribute(
      'href',
      '/api/v1/projects/p1/summaries/docx'
    );
    expect(props.onSummarized).toHaveBeenCalledTimes(1);

    const calls = vi.mocked(projectsApi.getProjectSummaries).mock.calls.length;
    await flush(LLM_POLL_MS * 3);
    expect(projectsApi.getProjectSummaries).toHaveBeenCalledTimes(calls); // done: no more polling
  });

  it('says how many failed and lets them be asked for again', async () => {
    vi.mocked(projectsApi.getProjectSummaries).mockResolvedValue(state(2, 0, 1));
    await show();
    expect(screen.getByText('Resumos que falharam: 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resumir todos (1)' })).toBeEnabled();
  });
});
