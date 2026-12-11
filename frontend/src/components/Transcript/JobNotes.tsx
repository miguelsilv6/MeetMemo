import { useEffect, useState } from 'react';
import { Button, Form } from '@govtechsg/sgds-react';
import { NotebookPen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as api from '../../services/api';

const MAX_NOTES = 20000;

/** The user's own notes ("Observações") on the audio, saved when they ask. */
export default function JobNotes({ jobId }: { jobId: string }) {
  const { t } = useTranslation();
  // null until loaded.
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .getJobNotes(jobId)
      .then((notes) => {
        if (cancelled) return;
        setSaved(notes);
        setDraft(notes);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const notes = await api.saveJobNotes(jobId, draft);
      setSaved(notes);
      setDraft(notes);
      setJustSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const changed = saved !== null && draft !== saved;

  return (
    <Form.Group className="info-item mb-3" controlId={`job-notes-${jobId}`}>
      <Form.Label className="small text-muted d-flex align-items-center gap-1 mb-1">
        <NotebookPen size={12} />
        {t('notes.title')}
      </Form.Label>
      <Form.Control
        as="textarea"
        rows={4}
        maxLength={MAX_NOTES}
        value={draft}
        disabled={saved === null}
        placeholder={t('notes.placeholder')}
        onChange={(e) => {
          setDraft(e.target.value);
          setJustSaved(false);
        }}
      />
      <div className="d-flex align-items-center gap-2 mt-1">
        <Button size="sm" variant="outline-primary" disabled={!changed || saving} onClick={save}>
          {saving ? t('notes.saving') : t('notes.save')}
        </Button>
        {changed && <small className="text-warning-emphasis">{t('notes.unsaved')}</small>}
        {justSaved && !changed && <small className="text-success">{t('notes.saved')}</small>}
      </div>
      {error && (
        <small className="text-danger d-block mt-1" role="alert">
          {t('notes.failed', { reason: error })}
        </small>
      )}
    </Form.Group>
  );
}
