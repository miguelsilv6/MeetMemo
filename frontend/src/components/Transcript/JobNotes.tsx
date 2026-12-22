import { useEffect, useState } from 'react';
import { Button, Form, Modal } from '@govtechsg/sgds-react';
import { NotebookPen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as api from '../../services/api';

const MAX_NOTES = 20000;

/**
 * The user's own notes ("Observações") on the audio: shown only when there
 * are some, written in a window opened from a button.
 */
export default function JobNotes({
  jobId,
  hideEmpty = false,
}: {
  jobId: string;
  /** Show nothing while there are no notes (nor a problem reading them). */
  hideEmpty?: boolean;
}) {
  const { t } = useTranslation();
  // null until loaded.
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getJobNotes(jobId)
      .then((notes) => {
        if (!cancelled) setSaved(notes);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  const open = () => {
    setDraft(saved ?? '');
    setError(null);
    setEditing(true);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      setSaved(await api.saveJobNotes(jobId, draft));
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const changed = saved !== null && draft !== saved;

  if (hideEmpty && !saved && !error && !editing) return null;

  return (
    <div className="info-item mb-3">
      <small className="text-muted d-flex align-items-center gap-1 mb-1">
        <NotebookPen size={12} />
        {t('notes.title')}
      </small>
      {saved && (
        <div
          className="small border rounded p-2 mb-1 text-break"
          style={{ whiteSpace: 'pre-wrap' }}
          data-testid="job-notes-text"
        >
          {saved}
        </div>
      )}
      <Button variant="link" size="sm" className="p-0" disabled={saved === null} onClick={open}>
        {t(saved ? 'notes.edit' : 'notes.add')}
      </Button>
      {error && !editing && (
        <small className="text-danger d-block mt-1" role="alert">
          {t('notes.failed', { reason: error })}
        </small>
      )}
      <Modal show={editing} onHide={() => setEditing(false)} size="lg">
        <Modal.Header closeButton>
          <Modal.Title>{t('notes.title')}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Form.Group controlId={`job-notes-${jobId}`}>
            <Form.Label className="visually-hidden">{t('notes.title')}</Form.Label>
            <Form.Control
              as="textarea"
              rows={10}
              maxLength={MAX_NOTES}
              value={draft}
              placeholder={t('notes.placeholder')}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
            />
          </Form.Group>
          {error && (
            <small className="text-danger d-block mt-1" role="alert">
              {t('notes.failed', { reason: error })}
            </small>
          )}
        </Modal.Body>
        <Modal.Footer>
          {changed && <small className="text-warning-emphasis me-auto">{t('notes.unsaved')}</small>}
          <Button variant="outline-secondary" onClick={() => setEditing(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!changed || saving} onClick={save}>
            {saving ? t('notes.saving') : t('notes.save')}
          </Button>
        </Modal.Footer>
      </Modal>
    </div>
  );
}
