import { describe, it, expect } from 'vitest';
import i18n from '../i18n';
import {
  doubtfulWordCount,
  needsReview,
  nextReviewIndex,
  reviewHint,
  reviewTime,
} from './wordConfidence';
import type { TranscriptSegment } from '../types/api';

const t = i18n.t.bind(i18n);
const word = (text: string, probability: number) => ({ start: 0, end: 1, word: text, probability });
const line = (extra: Partial<TranscriptSegment> = {}): TranscriptSegment => ({
  speaker: 'SPEAKER_00',
  start: 0,
  end: 2,
  text: 'Hello there friend',
  words: [word(' Hello', 0.9), word(' there', 0.37), word(' friend', 0.42)],
  ...extra,
});

describe('doubtfulWordCount', () => {
  it('counts the words below the threshold while they spell the text', () => {
    expect(doubtfulWordCount(line())).toBe(2);
    expect(doubtfulWordCount(line({ text: 'Hello there pal' }))).toBe(0); // edited
    expect(doubtfulWordCount(line({ words: undefined }))).toBe(0);
  });
});

describe('reviewHint', () => {
  it('says why a line should be checked, or nothing', () => {
    expect(reviewHint(line(), t)).toBe('2 palavras com baixa confiança: confirma com o áudio');
    expect(reviewHint(line({ words: [word(' Hello there friend', 0.3)] }), t)).toBe(
      '1 palavra com baixa confiança: confirma com o áudio'
    );
    expect(reviewHint(line({ low_confidence: true }), t)).toBe(
      'Baixa confiança: confirma esta frase com o áudio'
    );
    expect(reviewHint(line({ words: [word(' Hello there friend', 0.9)] }), t)).toBeNull();
    expect(reviewHint(line({ text: 'editado' }), t)).toBeNull();
  });
});

describe('review navigation', () => {
  const ok = line({ words: [word(' Hello there friend', 0.9)] });
  const flagged = line({ low_confidence: true, words: undefined, start: 7 });

  it('drops a line once reviewed', () => {
    expect(needsReview(line())).toBe(true);
    expect(needsReview(flagged)).toBe(true);
    expect(needsReview(ok)).toBe(false);
    expect(needsReview(line({ reviewed: true }))).toBe(false);
    expect(reviewHint(line({ reviewed: true }), t)).toBeNull();
  });

  it('listens from the first doubtful word, or the line start', () => {
    const words = [
      { start: 1, end: 2, word: ' Hello', probability: 0.9 },
      { start: 2, end: 3, word: ' there', probability: 0.3 },
      { start: 3, end: 4, word: ' friend', probability: 0.2 },
    ];
    expect(reviewTime(line({ words }))).toBe(2);
    expect(reviewTime(flagged)).toBe(7);
  });

  it('finds the next and previous line to review, wrapping around', () => {
    const segments = [flagged, ok, line(), ok];
    expect(nextReviewIndex(segments, -1, 1)).toBe(0);
    expect(nextReviewIndex(segments, 0, 1)).toBe(2);
    expect(nextReviewIndex(segments, 2, 1)).toBe(0);
    expect(nextReviewIndex(segments, -1, -1)).toBe(2);
    expect(nextReviewIndex(segments, 2, -1)).toBe(0);
    expect(nextReviewIndex(segments, 0, -1)).toBe(2);
    expect(nextReviewIndex([ok, ok], 0, 1)).toBeNull();
    expect(nextReviewIndex([], -1, 1)).toBeNull();
  });
});
