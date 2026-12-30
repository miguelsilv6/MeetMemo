import { useRef, useState } from 'react';
import type { ClipboardEvent, FormEvent, KeyboardEvent } from 'react';
import { Button, Form } from '@govtechsg/sgds-react';
import { Crosshair, Pencil, Plus, Trash2, User, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { draftProblem, splitNumbers, toDrafts } from '../../utils/projectTargets';
import type { TargetDraft, UnnamedNumber } from '../../utils/projectTargets';
import type { ProjectTarget } from '../../types/projects';

interface NamedNumbersPanelProps {
  /** Which list: the targets (named "Alvo") or the contacts (named "De" / "Para"). */
  kind: 'targets' | 'contacts';
  entries: ProjectTarget[];
  /** Numbers of the calls that nobody has yet, to add with one click. */
  suggestions?: UnnamedNumber[];
  /** Saves the list with one change made to it; rejects if it was not saved. */
  onSave: (change: (current: ProjectTarget[]) => ProjectTarget[]) => Promise<void>;
}

/** From how many names on the list can be searched. */
const SEARCH_FROM = 6;
const MAX_SUGGESTIONS = 12;

/** The inquiry's targets or contacts, each added, edited and removed (and saved) on its own. */
export default function NamedNumbersPanel({
  kind,
  entries,
  suggestions = [],
  onSave,
}: NamedNumbersPanelProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  // The entry being typed: `name` is the one it had, null for a new one.
  const [editing, setEditing] = useState<{ name: string | null; draft: TargetDraft } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  // Saving was tried with something still to be filled in.
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const Icon = kind === 'targets' ? Crosshair : User;

  const edit = (name: string | null, draft: TargetDraft) => {
    setRemoving(null);
    setRefused(false);
    setError(null);
    setEditing({ name, draft });
  };

  const run = async (change: (current: ProjectTarget[]) => ProjectTarget[]) => {
    setBusy(true);
    setError(null);
    try {
      await onSave(change);
      setEditing(null);
      setRemoving(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const others = toDrafts(entries.filter((entry) => entry.name !== editing?.name));
  const problem = editing && draftProblem([...others, editing.draft], others.length);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (problem) {
      setRefused(true);
      return;
    }
    const { name } = editing;
    const saved = { name: editing.draft.name.trim(), numbers: splitNumbers(editing.draft.numbers) };
    run((current) =>
      current.some((entry) => entry.name === name)
        ? current.map((entry) => (entry.name === name ? saved : entry))
        : [...current, saved]
    );
  };

  const setDraft = (change: Partial<TargetDraft>) =>
    setEditing((now) => now && { ...now, draft: { ...now.draft, ...change } });

  const form = editing && (
    <Form className="named-numbers-form" onSubmit={submit}>
      <Form.Group controlId={`${kind}-name`} className="mb-2">
        <Form.Label>{t('projects.namedNumbers.name')}</Form.Label>
        <Form.Control
          size="sm"
          autoFocus
          maxLength={200}
          placeholder={t(`projects.${kind}.namePlaceholder`)}
          value={editing.draft.name}
          onChange={(e) => setDraft({ name: e.target.value })}
        />
      </Form.Group>
      <NumbersInput
        id={`${kind}-numbers`}
        value={editing.draft.numbers}
        onChange={(numbers) => setDraft({ numbers })}
      />
      {problem && (refused || !problem.missing) && (
        <p className="text-danger small mt-2 mb-0" role="alert">
          {t(`projects.namedNumbers.${problem.key}`, { number: problem.number })}
        </p>
      )}
      <div className="d-flex gap-2 mt-3">
        <Button type="submit" variant="primary" size="sm" disabled={busy}>
          {t('common.save')}
        </Button>
        <Button
          variant="outline-secondary"
          size="sm"
          disabled={busy}
          onClick={() => setEditing(null)}
        >
          {t('common.cancel')}
        </Button>
      </div>
    </Form>
  );

  const renderEntry = (entry: ProjectTarget) => {
    if (editing?.name === entry.name) return form;
    if (removing === entry.name) {
      return (
        <div className="d-flex flex-wrap align-items-center gap-2" role="alert">
          <span className="me-auto">
            {t('projects.namedNumbers.confirmRemove', { name: entry.name })}
          </span>
          <Button
            variant="danger"
            size="sm"
            disabled={busy}
            onClick={() => run((current) => current.filter((e) => e.name !== entry.name))}
          >
            {t('projects.namedNumbers.remove')}
          </Button>
          <Button
            variant="outline-secondary"
            size="sm"
            disabled={busy}
            onClick={() => setRemoving(null)}
          >
            {t('common.cancel')}
          </Button>
        </div>
      );
    }
    return (
      <div className="d-flex align-items-start gap-2">
        <div className="me-auto named-numbers-entry">
          <strong>{entry.name}</strong>
          <div className="small text-muted">{entry.numbers.join(', ')}</div>
        </div>
        <Button
          variant="link"
          size="sm"
          className="p-1 text-nowrap"
          disabled={busy}
          onClick={() => edit(entry.name, toDrafts([entry])[0])}
          aria-label={t('projects.namedNumbers.editNamed', { name: entry.name })}
        >
          <Pencil size={14} className="me-1" />
          {t('common.edit')}
        </Button>
        <Button
          variant="link"
          size="sm"
          className="p-1 text-nowrap text-danger"
          disabled={busy}
          onClick={() => {
            setEditing(null);
            setError(null);
            setRemoving(entry.name);
          }}
          aria-label={t('projects.namedNumbers.removeNamed', { name: entry.name })}
        >
          <Trash2 size={14} className="me-1" />
          {t('projects.namedNumbers.remove')}
        </Button>
      </div>
    );
  };

  const wanted = search.trim().toLocaleLowerCase('pt');
  // The entry being edited is never hidden by the search.
  const shown = entries.filter(
    (entry) =>
      entry.name === editing?.name ||
      `${entry.name}\n${entry.numbers.join('\n')}`.toLocaleLowerCase('pt').includes(wanted)
  );
  const typed = splitNumbers(editing?.draft.numbers ?? '');
  const unnamed = suggestions.filter(({ number }) => !typed.includes(number));

  return (
    <section data-testid={`project-${kind}`} aria-labelledby={`${kind}-title`}>
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-1">
        <h6 className="mb-0" id={`${kind}-title`}>
          <Icon size={16} className="me-1" aria-hidden />
          {t(`projects.${kind}.title`)}{' '}
          <small className="text-muted fw-normal">({entries.length})</small>
        </h6>
        <Button
          variant="outline-primary"
          size="sm"
          disabled={busy || editing?.name === null}
          onClick={() => edit(null, { name: '', numbers: '' })}
        >
          <Plus size={14} className="me-1" />
          {t(`projects.${kind}.add`)}
        </Button>
      </div>
      <p className="small text-muted mb-2">{t(`projects.${kind}.help`)}</p>
      {error && (
        <p className="text-danger small" role="alert">
          {error}
        </p>
      )}
      {editing?.name === null && form}
      {entries.length >= SEARCH_FROM && (
        <Form.Control
          type="search"
          size="sm"
          className="mb-2"
          aria-label={t(`projects.${kind}.search`)}
          placeholder={t(`projects.${kind}.search`)}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      <ul className="list-unstyled mb-2 named-numbers-entries">
        {shown.map((entry) => (
          <li key={entry.name}>{renderEntry(entry)}</li>
        ))}
      </ul>
      {unnamed.length > 0 && (
        <>
          <div className="small text-muted mb-1">
            {t(`projects.namedNumbers.${editing ? 'suggestionsEditing' : 'suggestions'}`)}
          </div>
          <div className="d-flex flex-wrap gap-2">
            {unnamed.slice(0, MAX_SUGGESTIONS).map(({ number, count }) => (
              <Button
                key={number}
                variant="outline-secondary"
                size="sm"
                disabled={busy}
                onClick={() =>
                  editing
                    ? setDraft({ numbers: [...typed, number].map((n) => `${n}\n`).join('') })
                    : edit(null, { name: '', numbers: `${number}\n` })
                }
                aria-label={t(`projects.namedNumbers.${editing ? 'useNumber' : 'nameNumber'}`, {
                  number,
                })}
              >
                <Plus size={12} className="me-1" />
                {number}{' '}
                <span className="text-muted">· {t('projects.namedNumbers.calls', { count })}</span>
              </Button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

interface NumbersInputProps {
  id: string;
  /** One number per line; what follows the last line break is still being typed. */
  value: string;
  onChange: (value: string) => void;
}

/** Phone numbers, each one removable, and a field that adds another. */
function NumbersInput({ id, value, onChange }: NumbersInputProps) {
  const { t } = useTranslation();
  const field = useRef<HTMLInputElement>(null);
  const end = value.lastIndexOf('\n') + 1;
  const numbers = splitNumbers(value.slice(0, end));
  const typing = value.slice(end);
  const save = (all: string[], rest = '') => onChange(all.map((n) => `${n}\n`).join('') + rest);
  const addTyped = (text: string) => save([...new Set([...numbers, ...splitNumbers(text)])]);

  return (
    <Form.Group controlId={id}>
      <Form.Label>{t('projects.namedNumbers.numbers')}</Form.Label>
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
          ref={field}
          size="sm"
          className="named-numbers-new"
          inputMode="tel"
          placeholder={t('projects.namedNumbers.numbersPlaceholder')}
          value={typing}
          onChange={(e) =>
            /[,;]/.test(e.target.value) ? addTyped(e.target.value) : save(numbers, e.target.value)
          }
          onKeyDown={(e: KeyboardEvent) => {
            if (e.key !== 'Enter' || !typing.trim()) return;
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
        />
        <Button
          variant="outline-secondary"
          size="sm"
          onClick={() => {
            addTyped(typing);
            field.current?.focus();
          }}
        >
          <Plus size={14} className="me-1" />
          {t('projects.namedNumbers.addNumber')}
        </Button>
      </div>
    </Form.Group>
  );
}
