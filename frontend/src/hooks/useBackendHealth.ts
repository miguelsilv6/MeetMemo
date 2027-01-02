import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import * as api from '../services/api';

/**
 * Custom hook for backend health checking and connection management
 * Retries connection up to 30 times (30 seconds) before showing error
 */
export default function useBackendHealth() {
  const { t } = useTranslation();
  const [backendReady, setBackendReady] = useState(false);
  const [backendError, setBackendError] = useState<string | null>(null);

  useEffect(() => {
    const checkBackendHealth = async () => {
      let retryCount = 0;
      const maxRetries = 30; // 30 retries = 30 seconds

      while (retryCount < maxRetries) {
        try {
          await api.healthCheck();
          setBackendReady(true);
          setBackendError(null);
          return;
        } catch {
          retryCount++;
          if (retryCount >= maxRetries) {
            setBackendError(t('loadingScreen.backendNotResponding'));
            return;
          }
          // Wait 1 second before retrying
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    };

    checkBackendHealth();
    // Intentionally runs once on mount; a language switch mid-retry should not
    // restart the 30-attempt health-check loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    backendReady,
    backendError,
  };
}
