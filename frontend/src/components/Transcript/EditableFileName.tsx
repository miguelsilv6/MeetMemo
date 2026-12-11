import { useState } from 'react';
import type { FormEvent } from 'react';
import { Button, Form } from '@govtechsg/sgds-react';
import { Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as api from '../../services/api';

interface EditableFileNameProps {
  jobId: string | null;
  name: string;
  /** The name as the server saved it (it drops characters a file name cannot have). */
  onRenamed?: (name: string) => void;
}

/** The audio's file name, which its owner can change (only the name shown). */
export default function EditableFileName({ jobId, name, onRenamed }: EditableFileNameProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!jobId || !draft.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const { new_name } = await api.renameJob(jobId, draft.trim());
      onRenamed?.(new_name);
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <div className="d-flex align-items-center gap-1">
        <span className="text-break">{name}</span>
        {jobId && (
          <Button
            variant="link"
            size="sm"
            className="p-0"
            onClick={() => {
              setDraft(name);
              setError(null);
              setEditing(true);
            }}
            aria-label={t('fileName.edit')}
            title={t('fileName.edit')}
          >
            <Pencil size={14} />
          </Button>
        )}
      </div>
    );
  }

  return (
    <Form onSubmit={save}>
      <Form.Control
        size="sm"
        value={draft}
        maxLength={255}
        autoFocus
        aria-label={t('fileName.label')}
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className="d-flex gap-2 mt-1">
        <Button type="submit" size="sm" variant="primary" disabled={saving || !draft.trim()}>
          {t('common.save')}
        </Button>
        <Button size="sm" variant="outline-secondary" onClick={() => setEditing(false)}>
          {t('common.cancel')}
        </Button>
      </div>
      {error && (
        <small className="text-danger d-block mt-1" role="alert">
          {error}
        </small>
      )}
    </Form>
  );
}
