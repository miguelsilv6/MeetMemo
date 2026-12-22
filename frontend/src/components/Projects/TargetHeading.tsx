import { useState } from 'react';
import type { FormEvent } from 'react';
import { Button, Form } from '@govtechsg/sgds-react';
import { Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface TargetHeadingProps {
  number: string;
  title: string | null;
  count: number;
  /** Saves the number's title ('' removes it). Without it the title cannot be edited. */
  onSave?: (number: string, title: string) => Promise<void>;
}

/** The separator of a target number's audios, with the title the user gives that number. */
export default function TargetHeading({ number, title, count, onSave }: TargetHeadingProps) {
  const { t } = useTranslation();
  // The title being typed; null when not editing.
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    await onSave?.(number, (draft ?? '').trim());
    setSaving(false);
    setDraft(null);
  };

  return (
    <div className="d-flex flex-wrap align-items-center gap-2 small fw-semibold px-3 pt-2 pb-1">
      <span>
        {t('projects.controls.targetNumber', { number })}
        {title && draft === null && ` · ${title}`}{' '}
        <span className="text-muted fw-normal">({count})</span>
      </span>
      {onSave && draft === null && (
        <Button
          variant="link"
          size="sm"
          className="p-0"
          onClick={() => setDraft(title ?? '')}
          aria-label={t('projects.controls.titleOf', { number })}
        >
          <Pencil size={12} className="me-1" />
          {title ? t('common.edit') : t('projects.controls.addTitle')}
        </Button>
      )}
      {draft !== null && (
        <form className="d-flex align-items-center gap-2" onSubmit={save}>
          <Form.Control
            size="sm"
            autoFocus
            maxLength={200}
            value={draft}
            aria-label={t('projects.controls.titleOf', { number })}
            placeholder={t('projects.controls.titlePlaceholder')}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setDraft(null)}
          />
          <Button type="submit" size="sm" disabled={saving}>
            {t('common.save')}
          </Button>
          <Button variant="outline-secondary" size="sm" onClick={() => setDraft(null)}>
            {t('common.cancel')}
          </Button>
        </form>
      )}
    </div>
  );
}
