import { describe, it, expect } from 'vitest';
import { cutAtOffset, cutBeforeWord, cutRatio, textOffsetAtPoint } from './segmentCut';

describe('segmentCut', () => {
  it('cuts before a word, never leaving a half empty', () => {
    expect(cutBeforeWord(' olá  bom dia ', 1)).toEqual(['olá', 'bom dia']);
    expect(cutBeforeWord('olá bom dia', 0)).toBeNull();
    expect(cutBeforeWord('olá bom dia', 3)).toBeNull();
  });

  it('moves a cut inside a word to the nearest word boundary', () => {
    // "olá bom dia": "bom" spans 4–7
    expect(cutAtOffset(' olá bom dia', 5)).toEqual(['olá', 'bom dia']);
    expect(cutAtOffset('olá bom dia', 6)).toEqual(['olá bom', 'dia']);
    expect(cutAtOffset('olá bom dia', 0)).toBeNull();
  });

  it('cuts the audio between the words when their times are known', () => {
    const segment = {
      speaker: 'A',
      start: 10,
      end: 20,
      text: ' olá bom dia',
      words: [
        { word: ' olá', start: 10, end: 12, probability: 1 },
        { word: ' bom', start: 14, end: 16, probability: 1 },
        { word: ' dia', start: 17, end: 20, probability: 1 },
      ],
    };
    expect(cutRatio(segment, 'olá')).toBeCloseTo(0.3); // (12 + 14) / 2 = 13
    expect(cutRatio({ ...segment, words: undefined }, 'olá')).toBeCloseTo(3 / 11);
  });

  it('reads where in the text a point is', () => {
    const p = document.createElement('p');
    p.innerHTML = 'olá <span>bom</span> dia';
    document.body.append(p);
    const word = p.querySelector('span')!.firstChild!;
    document.caretRangeFromPoint = () => {
      const range = document.createRange();
      range.setStart(word, 1);
      return range;
    };
    expect(textOffsetAtPoint(p, 0, 0)).toBe(5);
    Reflect.deleteProperty(document, 'caretRangeFromPoint');
    p.remove();
  });
});
