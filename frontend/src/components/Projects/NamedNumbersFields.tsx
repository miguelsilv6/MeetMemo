import { useState } from 'react';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import { Button, Form } from '@govtechsg/sgds-react';
import { Plus, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { draftProblem, splitNumbers } from '../../utils/projectTargets';
import type { TargetDraft, UnnamedNumber } from '../../utils/projectTargets';

interface NamedNumbersFieldsProps {
  /** Which list: the targets (named "Alvo") or the contacts (named "De" / "Para"). */
  kind?: 'targets' | 'contacts';
  value: TargetDraft[];
  onChange: (value: TargetDraft[]) => void;
  /** Numbers of the calls that nobody has yet, to add with one click. */
  suggestions?: UnnamedNumber[];
  /** Also point out what is still missing (after an attempt to save). */
  showMissing?: boolean;
}

/** From how many names on the list can be searched. */
const SEARCH_FROM = 6;
const MAX_SUGGESTIONS = 12;

/** A list of the inquiry's edit form: each a name and its phone numbers. */
export default function NamedNumbersFields({
  kind = 'targets',
  value,
  onChange,
  suggestions = [],
  showMissing = false,
}: NamedNumbersFieldsProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  // The row just added, whose name gets the focus.
  const [added, setAdded] = useState<number | null>(null);

  const update = (index: number, change: Partial<TargetDraft>) =>
    onChange(value.map((draft, i) => (i === index ? { ...draft, ...change } : draft)));

  const add = (numbers = '') => {
    setSearch('');
    setAdded(value.length);
    onChange([...value, { name: '', numbers }]);
  };

  const wanted = search.trim().toLocaleLowerCase('pt');
  const matches = (draft: TargetDraft) =>
    `${draft.name}\n${draft.numbers}\n${draft.operator ?? ''}\n${draft.imei ?? ''}`
      .toLocaleLowerCase('pt')
      .includes(wanted);

  return (
    <fieldset className="mb-4">
      <legend className="form-label fs-6 mb-1">
        {t(`projects.${kind}.title`)}{' '}
        <small className="text-muted fw-normal">({value.length})</small>
      </legend>
      <p className="small text-muted mb-2">{t(`projects.${kind}.help`)}</p>
      {value.length >= SEARCH_FROM && (
        <Form.Control
          type="search"
          size="sm"
          className="mb-2 named-numbers-search"
          aria-label={t(`projects.${kind}.search`)}
          placeholder={t(`projects.${kind}.search`)}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      <ul className="list-unstyled mb-2">
        {value.map((draft, index) => {
          const problem = draftProblem(value, index);
          const shown =
            problem && (showMissing || !problem.missing)
              ? t(`projects.namedNumbers.${problem.key}`, { number: problem.number })
              : null;
          // A row with something to correct is never hidden by the search.
          if (wanted && !matches(draft) && !shown) return null;
          return (
            <li key={index} className="named-numbers-row">
              <Form.Control
                size="sm"
                className="named-numbers-name"
                aria-label={t(`projects.${kind}.name`, { index: index + 1 })}
                placeholder={t(`projects.${kind}.namePlaceholder`)}
                value={draft.name}
                maxLength={200}
                autoFocus={index === added}
                onChange={(e) => update(index, { name: e.target.value })}
                // Enter would save the whole form with the entry half made.
                onKeyDown={(e: KeyboardEvent) => e.key === 'Enter' && e.preventDefault()}
              />
              <NumbersInput
                label={t(`projects.${kind}.numbers`, { index: index + 1 })}
                placeholder={t(`projects.${kind}.numbersPlaceholder`)}
                value={draft.numbers}
                onChange={(numbers) => update(index, { numbers })}
              />
              {kind === 'targets' &&
                (['operator', 'imei'] as const).map((field) => (
                  <Form.Control
                    key={field}
                    size="sm"
                    className="named-numbers-new"
                    inputMode={field === 'imei' ? 'numeric' : undefined}
                    aria-label={t(`projects.targets.${field}`, { index: index + 1 })}
                    placeholder={t(`projects.targets.${field}Placeholder`)}
                    value={draft[field] ?? ''}
                    maxLength={field === 'imei' ? 40 : 100}
                    onChange={(e) => update(index, { [field]: e.target.value })}
                    onKeyDown={(e: KeyboardEvent) => e.key === 'Enter' && e.preventDefault()}
                  />
                ))}
              <Button
                variant="link"
                size="sm"
                className="text-danger p-1"
                onClick={() => {
                  setAdded(null);
                  onChange(value.filter((_, i) => i !== index));
                }}
                title={t(`projects.${kind}.remove`, { index: index + 1 })}
                aria-label={t(`projects.${kind}.remove`, { index: index + 1 })}
              >
                <Trash2 size={16} />
              </Button>
              {shown && <small className="text-danger w-100">{shown}</small>}
            </li>
          );
        })}
      </ul>
      <Button variant="outline-secondary" size="sm" onClick={() => add()}>
        <Plus size={14} className="me-1" />
        {t(`projects.${kind}.add`)}
      </Button>
      {suggestions.length > 0 && (
        <div className="mt-3">
          <div className="small text-muted mb-1">{t('projects.namedNumbers.suggestions')}</div>
          <div className="d-flex flex-wrap gap-2">
            {suggestions.slice(0, MAX_SUGGESTIONS).map(({ number, count }) => (
              <Button
                key={number}
                variant="outline-secondary"
                size="sm"
                onClick={() => add(`${number}\n`)}
                aria-label={t('projects.namedNumbers.nameNumber', { number })}
              >
                <Plus size={12} className="me-1" />
                {number}{' '}
                <span className="text-muted">· {t('projects.namedNumbers.calls', { count })}</span>
              </Button>
            ))}
          </div>
        </div>
      )}
    </fieldset>
  );
}

interface NumbersInputProps {
  label: string;
  placeholder: string;
  /** One number per line; what follows the last line break is still being typed. */
  value: string;
  onChange: (value: string) => void;
}

/** Phone numbers, each one removable, and a field that adds another. */
function NumbersInput({ label, placeholder, value, onChange }: NumbersInputProps) {
  const { t } = useTranslation();
  const end = value.lastIndexOf('\n') + 1;
  const numbers = splitNumbers(value.slice(0, end));
  const typing = value.slice(end);
  const save = (all: string[], rest = '') => onChange(all.map((n) => `${n}\n`).join('') + rest);
  const addTyped = (text: string) => save([...new Set([...numbers, ...splitNumbers(text)])]);

  return (
    <div className="named-numbers-list">
      {numbers.map((number) => (
        <span key={number} className="named-numbers-chip">
          {number}
          <button
            type="button"
            onClick={() =>
              save(
                numbers.filter((n) => n !== number),
                typing
              )
            }
            aria-label={t('projects.namedNumbers.removeNumber', { number })}
          >
            <X size={12} aria-hidden />
          </button>
        </span>
      ))}
      <Form.Control
        size="sm"
        className="named-numbers-new"
        inputMode="tel"
        aria-label={label}
        placeholder={numbers.length ? t('projects.namedNumbers.another') : placeholder}
        value={typing}
        onChange={(e) =>
          /[,;]/.test(e.target.value) ? addTyped(e.target.value) : save(numbers, e.target.value)
        }
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          addTyped(typing);
        }}
        onPaste={(e: ClipboardEvent) => {
          // A pasted column: the field alone would join its lines into one number.
          const text = e.clipboardData.getData('text');
          if (!/[\n,;]/.test(text)) return;
          e.preventDefault();
          addTyped(`${typing}\n${text}`);
        }}
        onBlur={() => typing.trim() && addTyped(typing)}
      />
    </div>
  );
}
