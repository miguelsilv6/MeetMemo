import { Fragment, useContext } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TranscriptSegment } from '../../types/api';
import { SpellCheckerContext } from '../../hooks/useSpellChecker';
import { misspellings } from '../../utils/spelling';
import { LOW_WORD_PROBABILITY, matchingWords } from '../../utils/wordConfidence';

/**
 * The segment's text, with the words the speech model was unsure of
 * underlined (their confidence in a tooltip) so a reviewer checks them
 * against the audio, until the line is reviewed. Misspelt words are underlined
 * in red for as long as they are wrong, edited or reviewed or not. With `onSeek`, a click on a
 * word moves the audio to it (Alt+click is left to cut the line there).
 */
export default function SegmentText({
  segment,
  onSeek,
}: {
  segment: TranscriptSegment;
  onSeek?: (time: number) => void;
}) {
  const { t } = useTranslation();
  const check = useContext(SpellCheckerContext);
  const words = matchingWords(segment.words, segment.text);
  const shown = words ? words.map((w) => w.word).join('') : segment.text;
  const wrong = check ? misspellings(shown, check) : [];

  /** The shown text from `start` to `end`, with its misspelt words marked. */
  const spelled = (start: number, end: number) => {
    const parts: ReactNode[] = [];
    let at = start;
    for (const [from, to] of wrong) {
      if (to <= at || from >= end) continue;
      const begin = Math.max(from, at);
      const stop = Math.min(to, end);
      parts.push(
        shown.slice(at, begin),
        <span key={begin} className="misspelt-word" title={t('transcript.misspelt')}>
          {shown.slice(begin, stop)}
        </span>
      );
      at = stop;
    }
    return parts.length ? [...parts, shown.slice(at, end)] : shown.slice(start, end);
  };

  if (!words) return <>{spelled(0, shown.length)}</>;
  // Where each word starts in the shown text.
  const starts = words.map((_, i) =>
    words.slice(0, i).reduce((length, w) => length + w.word.length, 0)
  );
  return (
    <>
      {words.map((word, i) => {
        const end = starts[i] + word.word.length;
        const text = i === 0 ? word.word.trimStart() : word.word;
        const doubtful = !segment.reviewed && word.probability < LOW_WORD_PROBABILITY;
        if (!doubtful && !onSeek) return <span key={i}>{spelled(end - text.length, end)}</span>;
        const leading = text.match(/^\s*/)?.[0] ?? '';
        return (
          <Fragment key={i}>
            {leading}
            <span
              className={`${doubtful ? 'low-confidence-word' : ''} ${onSeek ? 'segment-word' : ''}`}
              title={
                doubtful
                  ? t('transcript.wordConfidence', {
                      percent: Math.round(word.probability * 100),
                    })
                  : undefined
              }
              onClick={
                onSeek
                  ? (e) => {
                      if (e.altKey) return;
                      e.stopPropagation();
                      onSeek(Number(word.start));
                    }
                  : undefined
              }
            >
              {spelled(end - text.length + leading.length, end)}
            </span>
          </Fragment>
        );
      })}
    </>
  );
}
