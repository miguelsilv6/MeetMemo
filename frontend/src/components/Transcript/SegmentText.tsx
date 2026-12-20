import { useTranslation } from 'react-i18next';
import type { TranscriptSegment } from '../../types/api';
import { LOW_WORD_PROBABILITY, matchingWords } from '../../utils/wordConfidence';

/**
 * The segment's text, with the words the speech model was unsure of
 * underlined (their confidence in a tooltip) so a reviewer checks them
 * against the audio, until the line is reviewed. With `onSeek`, a click on a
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
  const words = matchingWords(segment.words, segment.text);
  if (!words) return <>{segment.text}</>;
  return (
    <>
      {words.map((word, i) => {
        const text = i === 0 ? word.word.trimStart() : word.word;
        const doubtful = !segment.reviewed && word.probability < LOW_WORD_PROBABILITY;
        if (!doubtful && !onSeek) return text;
        const leading = text.match(/^\s*/)?.[0] ?? '';
        return (
          <span key={i}>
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
              {text.slice(leading.length)}
            </span>
          </span>
        );
      })}
    </>
  );
}
