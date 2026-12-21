import { describe, it, expect } from 'vitest';
import { findMatches, replaceInSegments } from './textSearch';

describe('findMatches', () => {
  it('ignores case and accents unless asked not to', () => {
    expect(findMatches('O João e o joao', 'JOAO')).toEqual([
      [2, 6],
      [11, 15],
    ]);
    expect(findMatches('O João e o joao', 'joao', { exact: true })).toEqual([[11, 15]]);
  });

  it('finds whole words only when asked', () => {
    expect(findMatches('banana da Ana', 'ana', { wholeWord: true })).toEqual([[10, 13]]);
    expect(findMatches('Ana, anã', 'ana', { wholeWord: true })).toHaveLength(2);
  });

  it('keeps positions right around characters that fold to more than one', () => {
    expect(findMatches('İ ola 😀 olá', 'ola')).toEqual([
      [2, 5],
      [9, 12],
    ]);
  });

  it('finds nothing for a blank query', () => {
    expect(findMatches('a b', ' ')).toEqual([]);
  });
});

describe('replaceInSegments', () => {
  const line = (text: string, extra = {}) => ({ speaker: 'A', start: 0, end: 1, text, ...extra });

  it('replaces in the given lines only', () => {
    const segments = [line('o joao e o joao'), line('joao')];
    const updated = replaceInSegments(segments, [0], 'joao', 'João');
    expect(updated?.map((s) => s.text)).toEqual(['o João e o João', 'joao']);
  });

  it('keeps a line flagged for review until someone checks it', () => {
    const words = [{ start: 0, end: 1, word: ' joao', probability: 0.2 }];
    const updated = replaceInSegments([line('joao', { words })], [0], 'joao', 'João');
    expect(updated).toEqual([line('João', { low_confidence: true })]);
  });

  it('changes nothing when there is nothing to change, and never empties a line', () => {
    expect(replaceInSegments([line('João')], [0], 'joao', 'João')).toBeNull();
    expect(replaceInSegments([line('hum')], [0], 'hum', '')).toBeNull();
  });
});
