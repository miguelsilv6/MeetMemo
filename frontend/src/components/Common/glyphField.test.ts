import { describe, expect, it } from 'vitest';
import { GLYPH_WORDS, glowIntensity, layoutWords, waveIntensity } from './glyphField';

describe('glyphField', () => {
  it('fills the area with Portuguese words', () => {
    const words = layoutWords(300, 100, 10, () => 0.5);
    expect(words.length).toBeGreaterThan(10);
    expect(words.every((w) => GLYPH_WORDS.includes(w.text))).toBe(true);
    expect(Math.max(...words.map((w) => w.y))).toBeGreaterThanOrEqual(100);
    // Every row reaches the right edge.
    const lastInRow = words.filter((w) => w.y === words[0].y).pop()!;
    expect(lastInRow.x + lastInRow.text.length * 6).toBeGreaterThanOrEqual(300 - 6 * 12);
  });

  it('sends the wave out about 140px in 0.3s and 330px in 1s, then fades it', () => {
    expect(waveIntensity(130, 0.3)).toBeGreaterThan(0);
    expect(waveIntensity(150, 0.3)).toBe(0);
    expect(waveIntensity(325, 1)).toBeGreaterThan(0.6);
    expect(waveIntensity(100, 1)).toBe(0); // behind the ring
    expect(waveIntensity(325, 4.5)).toBe(0);
  });

  it('lights a glow brightest at its centre', () => {
    expect(glowIntensity(0, 100)).toBe(1);
    expect(glowIntensity(50, 100)).toBe(0.25);
    expect(glowIntensity(100, 100)).toBe(0);
  });
});
