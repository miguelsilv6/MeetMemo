import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import * as api from '../services/api';
import { normalizeTranscript } from '../utils/transcript';
import type { ApiError } from '../types/api';
import type { SetCurrentStep, SetError, SetTranscriptWithColors, SetUploading } from '../types/ui';

/**
 * Custom hook for job status polling and workflow state tracking
 * The server's queue runs the steps; the page only follows them, and may be closed
 */
export default function useTranscriptPolling(
  setTranscriptWithColors: SetTranscriptWithColors,
  setCurrentStep: SetCurrentStep,
  setUploading: SetUploading | null,
  setError: SetError
) {
  const { t } = useTranslation();
  const [processingProgress, setProcessingProgress] = useState(0);
  // The server's estimate of how long the audio still takes (null: none yet).
  const [processingEta, setProcessingEta] = useState<{
    seconds: number | null;
    at: string | null;
    waiting?: number | null;
  }>({ seconds: null, at: null });

  // Track polling interval for cleanup
  const pollingIntervalRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Bumped whenever a polling session starts or stops. An answer that arrives
  // for an earlier session is dropped: it would show (and let the user save)
  // one audio's transcript as another's.
  const generation = useRef(0);

  // Track retry attempts for exponential backoff
  // Retries transient errors (5xx, network issues) up to 3 times
  // with exponential backoff: 1s, 2s, 4s (capped at 10s)
  const retryCountRef = useRef(0);
  const maxRetries = 3;

  // Poll job status with workflow state tracking
  const startPolling = (uuid: string) => {
    // Clear any existing polling timeout
    if (pollingIntervalRef.current) {
      clearTimeout(pollingIntervalRef.current ?? undefined);
    }

    setProcessingEta({ seconds: null, at: null });

    // Reset retry count for new polling session
    retryCountRef.current = 0;

    generation.current += 1;
    const mine = generation.current;
    const stale = () => generation.current !== mine;

    // Define the polling function so we can call it immediately
    const pollJobStatus = async () => {
      try {
        const status = await api.getJobStatus(uuid);
        if (stale()) return;

        // Reset retry count on successful poll
        retryCountRef.current = 0;

        setProcessingEta({
          seconds: status.eta_seconds ?? null,
          at: status.eta_at ?? null,
          waiting: status.waiting_position,
        });
        const workflowState = status.workflow_state || 'uploaded';
        const stepProgress = status.current_step_progress || 0;

        // Update progress based on workflow state
        if (workflowState === 'uploaded') {
          setProcessingProgress(0);
        } else if (workflowState === 'transcribing') {
          // Map transcription progress to 0-30%
          // Ensure at least 1% to show as active
          setProcessingProgress(Math.max(1, Math.floor(stepProgress * 0.3)));
        } else if (workflowState === 'transcribed') {
          setProcessingProgress(30);
        } else if (workflowState === 'diarizing') {
          // Map diarization progress to 30-90%
          // Ensure at least 31% to show as active
          setProcessingProgress(Math.max(31, 30 + Math.floor(stepProgress * 0.6)));
        } else if (workflowState === 'diarized') {
          setProcessingProgress(90);
        } else if (workflowState === 'aligning') {
          // Map alignment progress to 90-100%
          // Ensure at least 91% to show as active
          setProcessingProgress(Math.max(91, 90 + Math.floor(stepProgress * 0.1)));
        } else if (workflowState === 'completed') {
          clearTimeout(pollingIntervalRef.current ?? undefined);
          pollingIntervalRef.current = null;
          setProcessingProgress(100);

          // Fetch the transcript with separate error handling
          // (polling is already stopped, so we can't retry)
          try {
            const transcriptData = await api.getTranscript(uuid);
            if (stale()) return;
            setTranscriptWithColors(normalizeTranscript(transcriptData));
            setCurrentStep('transcript');
            if (setUploading) setUploading(false);
          } catch (err) {
            if (stale()) return;
            console.error('Failed to fetch transcript:', err);
            if (setUploading) setUploading(false);
            setError((err as Error).message || t('errors.loadTranscript'));
            // Don't re-throw, we've already handled it
          }
          return;
        } else if (
          workflowState === 'error' ||
          status.status_code === '500' ||
          status.status_code === 500
        ) {
          clearTimeout(pollingIntervalRef.current ?? undefined);
          pollingIntervalRef.current = null;
          const errorMsg = status.error_message || t('errors.processingFailed');
          throw new Error(errorMsg);
        }

        // Schedule next poll with normal interval
        pollingIntervalRef.current = setTimeout(pollJobStatus, 2000);
      } catch (err) {
        if (stale()) return;
        console.error('Polling error:', err);

        const error = err as ApiError;
        // Determine if error is retryable (5xx errors, network errors)
        const isRetryable =
          error.category === 'SERVER_ERROR' ||
          error.category === 'NETWORK_ERROR' ||
          error.message?.includes('network') ||
          error.message?.includes('timeout');

        // Retry logic for transient errors
        if (isRetryable && retryCountRef.current < maxRetries) {
          retryCountRef.current += 1;
          const backoffDelay = Math.min(1000 * Math.pow(2, retryCountRef.current - 1), 10000);
          console.warn(
            `Retrying in ${backoffDelay}ms (attempt ${retryCountRef.current}/${maxRetries})...`
          );
          // Schedule retry with exponential backoff
          pollingIntervalRef.current = setTimeout(pollJobStatus, backoffDelay);
          return;
        }

        // Stop polling after max retries or non-retryable error
        clearTimeout(pollingIntervalRef.current ?? undefined);
        pollingIntervalRef.current = null;
        if (setUploading) setUploading(false);

        // Propagate error to UI
        const errorMessage = error.message || t('errors.processingGeneric');
        setError(errorMessage);
      }
    };

    // Call immediately to avoid initial delay
    pollJobStatus();
  };

  // Stop polling
  const stopPolling = () => {
    generation.current += 1;
    if (pollingIntervalRef.current) {
      clearTimeout(pollingIntervalRef.current ?? undefined);
      pollingIntervalRef.current = null;
    }
  };

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      generation.current += 1;
      if (pollingIntervalRef.current) {
        clearTimeout(pollingIntervalRef.current ?? undefined);
      }
    };
  }, []);

  return {
    processingProgress,
    processingEta,
    startPolling,
    stopPolling,
    setProcessingProgress,
  };
}
