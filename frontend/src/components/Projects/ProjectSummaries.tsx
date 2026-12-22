import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@govtechsg/sgds-react';
import { FileDown, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  getProjectSummaries,
  projectSummariesDocxUrl,
  summarizeProject,
} from '../../services/projectsApi';
import type { ProjectAudio, ProjectSummariesState } from '../../types/projects';
import { LLM_POLL_MS } from '../../utils/llmTasks';

interface ProjectSummariesProps {
  projectUuid: string;
  audios: ProjectAudio[];
  /** Another summary is ready: the list of audios shows which have one. */
  onSummarized: () => void;
  onError: (message: string) => void;
}

/** Summarizes all the project's audios and downloads the summaries as one document. */
export default function ProjectSummaries({
  projectUuid,
  audios,
  onSummarized,
  onError,
}: ProjectSummariesProps) {
  const { t } = useTranslation();
  const [state, setState] = useState<ProjectSummariesState | null>(null);
  const [asking, setAsking] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await getProjectSummaries(projectUuid));
    } catch (err) {
      onError((err as Error).message);
      // A new object, so a poll under way goes on after a passing failure.
      setState((current) => current && { ...current });
    }
  }, [projectUuid, onError]);

  // Again whenever an audio is transcribed, summarized or deleted.
  const transcribed = audios.filter((a) => a.status === 'completed').length;
  const listed = audios.filter((a) => a.has_summary).length;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount
    load();
  }, [load, transcribed, listed]);

  useEffect(() => {
    if (!state?.pending) return undefined;
    const timer = setTimeout(load, LLM_POLL_MS);
    return () => clearTimeout(timer);
  }, [state, load]);

  const summarized = state?.summarized;
  const seen = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (seen.current !== undefined && summarized !== seen.current) onSummarized();
    seen.current = summarized;
  }, [summarized, onSummarized]);

  if (!state?.total) return null;

  const summarizeAll = async () => {
    setAsking(true);
    try {
      await summarizeProject(projectUuid);
      await load();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setAsking(false);
    }
  };

  const missing = state.total - state.summarized - state.pending;
  return (
    <>
      {state.pending > 0 && (
        <small className="text-muted" role="status">
          {t('projects.summaries.progress', { done: state.summarized, total: state.total })}
        </small>
      )}
      {state.failed > 0 && (
        <small className="text-danger">
          {t('projects.summaries.failed', { failed: state.failed })}
        </small>
      )}
      {missing > 0 && (
        <Button
          variant="outline-primary"
          size="sm"
          className="btn-ai"
          onClick={summarizeAll}
          disabled={asking}
        >
          <Sparkles size={14} className="me-1" />
          {t('projects.summaries.generate', { missing })}
        </Button>
      )}
      {state.summarized > 0 && (
        <a
          className="btn btn-outline-primary btn-sm"
          href={projectSummariesDocxUrl(projectUuid)}
          title={t('projects.summaries.downloadHint')}
          download
        >
          <FileDown size={14} className="me-1" />
          {t('projects.summaries.download')}
        </a>
      )}
    </>
  );
}
