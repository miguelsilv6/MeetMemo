import { useEffect, useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Button, Form } from '@govtechsg/sgds-react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { findMatches } from '../../utils/textSearch';
import type { SearchOptions } from '../../utils/textSearch';

const HIGHLIGHT = 'transcript-find';

interface FindBarProps {
  /** The lines' texts as shown (a translation, if that is on screen). */
  texts: string[];
  /** Shows a line and moves the audio to it. */
  onGoTo: (index: number) => void;
  /** Replaces in those lines; left out when the text cannot be changed. */
  onReplace?: (
    indices: number[],
    query: string,
    replacement: string,
    options: SearchOptions
  ) => void;
  onClose: () => void;
}

/** Finds a text in the transcript, line by line, and replaces it. */
export default function FindBar({ texts, onGoTo, onReplace, onClose }: FindBarProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [options, setOptions] = useState<SearchOptions>({});
  // The line last gone to (-1: none yet).
  const [current, setCurrent] = useState(-1);

  const lines = useMemo(
    () => texts.flatMap((text, i) => (findMatches(text, query, options).length ? [i] : [])),
    [texts, query, options]
  );
  const position = lines.indexOf(current);

  // Marks what was found, where the browser can (CSS Custom Highlight API).
  useEffect(() => {
    if (typeof Highlight === 'undefined' || !CSS.highlights) return undefined;
    const mark = () => {
      const ranges = lines.flatMap((index) => {
        const line = document.querySelector(`[data-segment-index="${index}"] p`);
        if (!line) return [];
        const nodes: Text[] = [];
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) nodes.push(walker.currentNode as Text);
        const pointAt = (offset: number, isEnd: boolean): [Text, number] | null => {
          let left = offset;
          for (const node of nodes) {
            if (left < node.length || (isEnd && left === node.length)) return [node, left];
            left -= node.length;
          }
          return null;
        };
        const text = nodes.map((node) => node.data).join('');
        return findMatches(text, query, options).flatMap(([from, to]) => {
          const start = pointAt(from, false);
          const end = pointAt(to, true);
          if (!start || !end) return [];
          const range = document.createRange();
          range.setStart(...start);
          range.setEnd(...end);
          return [range];
        });
      });
      CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges));
    };
    mark();
    // The lines are drawn again when the view changes or one is edited.
    const board = document.querySelector('.transcript-card');
    const observer = new MutationObserver(mark);
    if (board) observer.observe(board, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      CSS.highlights.delete(HIGHLIGHT);
    };
  }, [lines, query, options]);

  const go = (direction: 1 | -1) => {
    if (lines.length === 0) return;
    const next =
      direction === 1
        ? (lines.find((i) => i > current) ?? lines[0])
        : ([...lines].reverse().find((i) => i < current) ?? lines[lines.length - 1]);
    setCurrent(next);
    onGoTo(next);
  };

  const onFindKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      go(e.shiftKey ? -1 : 1);
    }
  };

  return (
    <div
      className="find-bar d-flex flex-wrap gap-2 align-items-center px-3 py-2 border-bottom"
      role="search"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <Form.Control
        autoFocus
        size="sm"
        className="find-bar-field"
        value={query}
        placeholder={t('find.find')}
        aria-label={t('find.find')}
        onChange={(e) => {
          setQuery(e.target.value);
          setCurrent(-1);
        }}
        onKeyDown={onFindKey}
      />
      <span className="small text-muted text-nowrap" role="status">
        {query.trim() &&
          (position >= 0
            ? t('find.position', { position: position + 1, count: lines.length })
            : t('find.lines', { count: lines.length }))}
      </span>
      <Button
        variant="outline-secondary"
        size="sm"
        onClick={() => go(-1)}
        disabled={!lines.length}
        title={`${t('find.previous')} (Shift+Enter)`}
      >
        <ChevronUp size={16} />
      </Button>
      <Button
        variant="outline-secondary"
        size="sm"
        onClick={() => go(1)}
        disabled={!lines.length}
        title={`${t('find.next')} (Enter)`}
      >
        <ChevronDown size={16} />
      </Button>
      {onReplace && (
        <>
          <Form.Control
            size="sm"
            className="find-bar-field"
            value={replacement}
            placeholder={t('find.replaceWith')}
            aria-label={t('find.replaceWith')}
            onChange={(e) => setReplacement(e.target.value)}
          />
          <Button
            variant="outline-primary"
            size="sm"
            disabled={position < 0}
            title={t('find.replaceTitle')}
            onClick={() => {
              onReplace([current], query, replacement, options);
              go(1);
            }}
          >
            {t('find.replace')}
          </Button>
          <Button
            variant="outline-primary"
            size="sm"
            disabled={!lines.length}
            onClick={() => onReplace(lines, query, replacement, options)}
          >
            {t('find.replaceAll')}
          </Button>
        </>
      )}
      <Form.Check
        type="checkbox"
        id="find-exact"
        className="small mb-0"
        checked={!!options.exact}
        onChange={(e) => setOptions({ ...options, exact: e.target.checked })}
        label={t('find.exact')}
      />
      <Form.Check
        type="checkbox"
        id="find-whole-word"
        className="small mb-0"
        checked={!!options.wholeWord}
        onChange={(e) => setOptions({ ...options, wholeWord: e.target.checked })}
        label={t('find.wholeWord')}
      />
      <Button
        variant="link"
        size="sm"
        className="p-0 ms-auto"
        onClick={onClose}
        title={t('common.close')}
      >
        <X size={16} />
      </Button>
    </div>
  );
}
