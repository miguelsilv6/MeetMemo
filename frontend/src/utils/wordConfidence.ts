import type { TFunction } from 'i18next';
import type { TranscriptSegment, TranscriptWord } from '../types/api';

/** Words the speech model was less than this sure of are highlighted for review. */
export const LOW_WORD_PROBABILITY = 0.5;

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * The segment's words, if they still spell its text. Once a segment is edited
 * (or split) its words no longer match, and the plain text is shown instead.
 */
export function matchingWords(
  words: TranscriptWord[] | undefined,
  text: string
): TranscriptWord[] | null {
  if (!words || words.length === 0) return null;
  return squash(words.map((w) => w.word).join('')) === squash(text) ? words : null;
}

/** How many of the segment's words (while they still spell its text) the model was unsure of. */
export function doubtfulWordCount(segment: TranscriptSegment): number {
  const words = matchingWords(segment.words, segment.text);
  return words ? words.filter((w) => w.probability < LOW_WORD_PROBABILITY).length : 0;
}

/**
 * Why a line should be checked against the audio, or null when it need not:
 * the whole line is doubtful (the model's own signals for it), or some of
 * its words are.
 */
export function reviewHint(segment: TranscriptSegment, t: TFunction): string | null {
  if (segment.reviewed) return null;
  if (segment.low_confidence) return t('transcript.lowConfidenceHint');
  const count = doubtfulWordCount(segment);
  return count > 0 ? t('transcript.lowConfidenceWords', { count }) : null;
}

/** Whether a line still has to be checked against the audio. */
export function needsReview(segment: TranscriptSegment): boolean {
  return !segment.reviewed && (!!segment.low_confidence || doubtfulWordCount(segment) > 0);
}

/** Where to listen to a line under review: its first doubtful word, or its start. */
export function reviewTime(segment: TranscriptSegment): number {
  const words = matchingWords(segment.words, segment.text);
  const doubtful = words?.find((w) => w.probability < LOW_WORD_PROBABILITY);
  return Number(doubtful ? doubtful.start : segment.start);
}

/**
 * The next (direction 1) or previous (-1) line still under review after line
 * `from` (-1: none yet), wrapping around the transcript; null when none is left.
 */
export function nextReviewIndex(
  segments: TranscriptSegment[],
  from: number,
  direction: 1 | -1
): number | null {
  const n = segments.length;
  const origin = from < 0 && direction === -1 ? n : from;
  for (let step = 1; step <= n; step++) {
    const index = (((origin + direction * step) % n) + n) % n;
    if (needsReview(segments[index])) return index;
  }
  return null;
}
