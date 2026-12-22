import { describe, it, expect } from 'vitest';
import { render, renderHook, waitFor } from '@testing-library/react';
import SegmentText from './SegmentText';
import { SpellCheckerContext, useSpellChecker } from '../../hooks/useSpellChecker';
import { misspellings } from '../../utils/spelling';
import type { SpellChecker } from '../../utils/spelling';
import type { TranscriptSegment } from '../../types/api';

const loadChecker = async (): Promise<SpellChecker> => {
  const { result } = renderHook(() => useSpellChecker('pt'));
  await waitFor(() => expect(result.current).not.toBeNull());
  return result.current as SpellChecker;
};

const segment = (text: string, extra: Partial<TranscriptSegment> = {}): TranscriptSegment => ({
  speaker: 'A',
  start: 0,
  end: 5,
  text,
  ...extra,
});

describe('spelling of the transcribed lines', () => {
  it('knows Portuguese words, inflected, with pronouns or capitalised', async () => {
    const check = await loadChecker();
    const wrong = (text: string) =>
      misspellings(text, check).map(([start, end]) => text.slice(start, end));
    expect(
      wrong('Telefonámos amanhã; vou-me embora, comprá-lo-ei na segunda-feira. A PJ e o 4x4, João!')
    ).toEqual([]);
    expect(wrong('O telemovel da voçê, fizes-te isso em lisboa')).toEqual([
      'telemovel',
      'voçê',
      'fizes-te',
      'lisboa',
    ]);
  });

  it('marks the errors of an edited line, and of one with its words', async () => {
    const check = await loadChecker();
    const marks = (line: TranscriptSegment) => {
      const { container } = render(
        <SpellCheckerContext value={check}>
          <SegmentText segment={line} onSeek={() => {}} />
        </SpellCheckerContext>
      );
      expect(container).toHaveTextContent(line.text);
      return [...container.querySelectorAll('.misspelt-word')].map((m) => m.textContent);
    };
    // The words are those of the first transcription: the line was edited since.
    const words = [
      { word: ' O', start: 0, end: 1, probability: 1 },
      { word: ' telemovel,', start: 1, end: 2, probability: 0.2 },
      { word: ' sim', start: 2, end: 3, probability: 1 },
    ];
    expect(marks(segment('O telemovel dele', { words, reviewed: true }))).toEqual(['telemovel']);
    expect(marks(segment('O telemóvel dele', { words }))).toEqual([]);
    expect(marks(segment('O telemovel, sim', { words }))).toEqual(['telemovel']);
  });

  it('checks no other language', () => {
    expect(renderHook(() => useSpellChecker('en')).result.current).toBeNull();
  });
});
