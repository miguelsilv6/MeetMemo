import { useLayoutEffect, useRef, useState } from 'react';
import type { SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * A line's text edited right in its bubble (opened with a double click):
 * Enter saves, Shift+Enter starts a new line, Escape cancels, and leaving the
 * field saves too (nothing typed is lost). Tab / Alt+↓ save and open the next
 * line, Shift+Tab / Alt+↑ the previous one, and Ctrl+Space plays or pauses
 * this line, so a transcript is reviewed without the mouse. Clicks, keys and
 * pointer presses stay in the field, so the bubble does not play, seek or
 * start a drag.
 */
export default function InlineTextEditor({
  text,
  onSave,
  onCancel,
  onPlay,
}: {
  text: string;
  /** `move` is set when the next (1) or previous (-1) line should open after saving. */
  onSave: (text: string, move?: 1 | -1) => void;
  onCancel: () => void;
  /** Plays or pauses this line's audio (Ctrl+Space). */
  onPlay?: () => void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(text);
  // Saved or cancelled already: the blur that follows must not save again.
  const [done, setDone] = useState(false);
  const field = useRef<HTMLTextAreaElement | null>(null);

  const finish = (save: boolean, move?: 1 | -1) => {
    if (done) return;
    setDone(true);
    if (!save) onCancel();
    else if (move) onSave(value, move);
    else onSave(value);
  };

  // As tall as its text, so it reads like the bubble it replaces.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  const stop = (e: SyntheticEvent) => e.stopPropagation();

  return (
    <textarea
      ref={field}
      className="inline-text-editor form-control form-control-sm"
      value={value}
      rows={1}
      aria-label={t('transcript.inlineTextLabel')}
      title={t('transcript.inlineEditShortcuts')}
      autoFocus
      // Caret at the end, not the text selected: opened with Tab, a key typed
      // at once would otherwise replace the whole line.
      onFocus={(e) => {
        const end = e.currentTarget.value.length;
        e.currentTarget.setSelectionRange(end, end);
      }}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          finish(true);
        }
        if (e.key === 'Escape') finish(false);
        if (e.key === 'Tab' || (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp'))) {
          e.preventDefault();
          finish(true, e.shiftKey || e.key === 'ArrowUp' ? -1 : 1);
        }
        if (e.key === ' ' && e.ctrlKey) {
          e.preventDefault();
          onPlay?.();
        }
      }}
      onClick={stop}
      onDoubleClick={stop}
      onPointerDown={stop}
      onMouseDown={stop}
    />
  );
}
