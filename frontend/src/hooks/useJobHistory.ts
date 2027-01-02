import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import * as api from '../services/api';
import { normalizeTranscript } from '../utils/transcript';
import type { ApiError, RecentJob } from '../types/api';
import type {
  HandleUpload,
  SetCurrentStep,
  SetError,
  SetJobId,
  SetSelectedFile,
  SetTranscriptWithColors,
} from '../types/ui';

/**
 * Custom hook for managing recent jobs history
 * Handles fetching, loading, and deleting jobs
 */
export default function useJobHistory(
  backendReady: boolean,
  setTranscriptWithColors: SetTranscriptWithColors,
  setCurrentStep: SetCurrentStep,
  setJobId: SetJobId,
  setSelectedFile: SetSelectedFile,
  setError: SetError,
  handleUpload: HandleUpload,
  /** Whether this audio is still the one open (another may be opened meanwhile). */
  isOpen: (uuid: string) => boolean
) {
  const { t } = useTranslation();
  const [recentJobs, setRecentJobs] = useState<RecentJob[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(false);
  // A transcript is being opened: the page shows a spinner meanwhile.
  const [openingJob, setOpeningJob] = useState(false);
  const lastLoad = useRef(0);

  // Fetch recent jobs
  const fetchRecentJobs = async () => {
    try {
      setLoadingJobs(true);
      const response = await api.getJobs();

      // Convert jobs object to array
      const jobsArray: RecentJob[] = Object.entries(response.jobs || {}).map(([uuid, job]) => ({
        uuid,
        filename: job.file_name,
        ...(job.owner ? { owner: job.owner } : {}),
        status_code: job.status_code,
        created_at: job.created_at,
        has_summary: job.has_summary ?? false,
        ...(job.detected_language ? { detected_language: job.detected_language } : {}),
        ...(typeof job.language_probability === 'number'
          ? { language_probability: job.language_probability }
          : {}),
      }));

      // Newest first; the list shows the first few and can show them all
      // (up to what the server returns), in either order.
      const sortedJobs = jobsArray.sort((a, b) =>
        (b.created_at || '').localeCompare(a.created_at || '')
      );
      setRecentJobs(sortedJobs);
    } catch (err) {
      console.error('Failed to fetch recent jobs:', err);
      // Don't show error to user - recent jobs is optional feature
      // User can still upload new files even if history fails to load
    } finally {
      setLoadingJobs(false);
    }
  };

  // Fetch recent jobs on mount (only after backend is ready).
  // fetchRecentJobs sets a loading flag synchronously so the spinner shows
  // immediately; this one-shot data fetch is an intentional effect.
  // The list stays on screen while it is refreshed, so it is emptied when the
  // session changes: nobody sees another account's.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount with an immediate loading indicator
    setRecentJobs([]);
    if (!backendReady) return;
    fetchRecentJobs();
  }, [backendReady]);

  // Load a past job. False if another audio was opened before it arrived.
  // With `summary` (asked for alongside), both are waited for together and the
  // page goes straight to the summary, without showing the transcript first.
  const handleLoadJob = async (job: RecentJob, summary?: Promise<unknown>): Promise<boolean> => {
    lastLoad.current += 1;
    const mine = lastLoad.current;
    setOpeningJob(true);
    try {
      setError(null);
      setJobId(job.uuid);
      setSelectedFile({ name: job.filename || t('recentJobs.untitled') });

      // Check if job is still processing
      if (job.status_code === 202 || job.status_code === '202') {
        setCurrentStep('processing');
        // Resume polling for this job
        handleUpload(null, job.uuid);
        return true;
      }

      // Try to fetch transcript
      try {
        const [transcriptData] = await Promise.all([
          api.getTranscript(job.uuid),
          // Its failure is told by whoever asked for it; the transcript opens all the same.
          summary?.catch(() => {}),
        ]);
        if (!isOpen(job.uuid)) return false;
        setTranscriptWithColors(normalizeTranscript(transcriptData));
        setCurrentStep('transcript');
      } catch (err) {
        if (!isOpen(job.uuid)) return false;
        // Transcript not found - might be incomplete job
        if ((err as ApiError).status === 404) {
          setError(t('errors.transcriptNotFound'));
        } else {
          throw err;
        }
      }
    } catch (err) {
      setError((err as Error).message || t('errors.loadJob'));
    } finally {
      if (lastLoad.current === mine) setOpeningJob(false);
    }
    return true;
  };

  // Delete a job
  const handleDeleteJob = async (uuid: string) => {
    try {
      setError(null);
      await api.deleteJob(uuid);

      // Refresh the jobs list
      await fetchRecentJobs();
    } catch (err) {
      setError((err as Error).message || t('errors.deleteMeeting'));
    }
  };

  return {
    recentJobs,
    loadingJobs,
    fetchRecentJobs,
    handleLoadJob,
    openingJob,
    handleDeleteJob,
  };
}
