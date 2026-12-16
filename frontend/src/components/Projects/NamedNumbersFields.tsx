import { Button, Form } from '@govtechsg/sgds-react';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TargetDraft } from '../../utils/projectTargets';

interface NamedNumbersFieldsProps {
  /** Which list: the targets (named "Número do alvo") or the contacts (named "De" / "Para"). */
  kind?: 'targets' | 'contacts';
  value: TargetDraft[];
  onChange: (value: TargetDraft[]) => void;
}

/** A list of the inquiry's edit form: each a name and its phone numbers. */
export default function NamedNumbersFields({
  kind = 'targets',
  value,
  onChange,
}: NamedNumbersFieldsProps) {
  const { t } = useTranslation();
  const update = (index: number, change: Partial<TargetDraft>) =>
    onChange(value.map((draft, i) => (i === index ? { ...draft, ...change } : draft)));

  return (
    <fieldset className="mb-3">
      <legend className="form-label fs-6 mb-1">{t(`projects.${kind}.title`)}</legend>
      <p className="small text-muted mb-2">{t(`projects.${kind}.help`)}</p>
      {value.map((draft, index) => (
        <div key={index} className="d-flex flex-wrap align-items-start gap-2 mb-2">
          <Form.Control
            aria-label={t(`projects.${kind}.name`, { index: index + 1 })}
            placeholder={t(`projects.${kind}.namePlaceholder`)}
            value={draft.name}
            maxLength={200}
            onChange={(e) => update(index, { name: e.target.value })}
            style={{ maxWidth: '16rem' }}
          />
          <Form.Control
            as="textarea"
            rows={Math.max(1, draft.numbers.split('\n').length)}
            aria-label={t(`projects.${kind}.numbers`, { index: index + 1 })}
            placeholder={t(`projects.${kind}.numbersPlaceholder`)}
            value={draft.numbers}
            onChange={(e) => update(index, { numbers: e.target.value })}
            style={{ maxWidth: '16rem' }}
          />
          <Button
            variant="link"
            className="text-danger p-1"
            onClick={() => onChange(value.filter((_, i) => i !== index))}
            aria-label={t(`projects.${kind}.remove`, { index: index + 1 })}
          >
            <Trash2 size={16} />
          </Button>
        </div>
      ))}
      <Button
        variant="outline-secondary"
        size="sm"
        onClick={() => onChange([...value, { name: '', numbers: '' }])}
      >
        <Plus size={14} className="me-1" />
        {t(`projects.${kind}.add`)}
      </Button>
    </fieldset>
  );
}
