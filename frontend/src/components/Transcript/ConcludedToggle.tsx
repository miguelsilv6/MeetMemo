import { useEffect, useRef, useState } from 'react';
import { Button } from '@govtechsg/sgds-react';
import { CheckCircle2, Circle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getJobStatus, setJobConcluded } from '../../services/api';
import { formatDateTime } from '../../utils/projectDates';

interface Concluded {
  at: string;
  by: string | null;
}

/** Marks the transcription as concluded; pressed again, undoes it. */
export default function ConcludedToggle({
  jobId,
  onChange,
  unsaved = false,
}: {
  jobId: string;
  /** Hears whether it is concluded: once known, and when that changes. */
  onChange?: (concluded: boolean) => void;
  /** Edits are not on the server yet: it is not concluded without them. */
  unsaved?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [concluded, setConcluded] = useState<Concluded | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getJobStatus(jobId)
      .then((status) => {
        if (cancelled) return;
        setConcluded(
          status.concluded_at ? { at: status.concluded_at, by: status.concluded_by ?? null } : null
        );
      })
      .catch(() => {
        // Without the status the button stays hidden; the page says what went wrong.
      });
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  useEffect(() => {
    if (concluded !== undefined) onChangeRef.current?.(!!concluded);
  }, [concluded]);

  if (concluded === undefined) return null;

  const toggle = async () => {
    setSaving(true);
    setError(null);
    try {
      const saved = await setJobConcluded(jobId, !concluded);
      setConcluded(saved.concluded_at ? { at: saved.concluded_at, by: saved.concluded_by } : null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const title = error
    ? t('concluded.failed', { reason: error })
    : concluded
      ? t('concluded.doneTitle', {
          when: formatDateTime(concluded.at, i18n.language),
          who: concluded.by ?? '—',
        })
      : t('concluded.markTitle');

  return (
    <Button
      variant={concluded ? 'success' : 'outline-success'}
      size="sm"
      onClick={toggle}
      disabled={saving || (unsaved && !concluded)}
      aria-pressed={!!concluded}
      title={title}
      data-testid="concluded-toggle"
    >
      {concluded ? (
        <CheckCircle2 size={16} className="me-1" />
      ) : (
        <Circle size={16} className="me-1" />
      )}
      {concluded ? t('concluded.done') : t('concluded.mark')}
    </Button>
  );
}
