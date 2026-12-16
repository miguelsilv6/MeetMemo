// Cutting a transcript line in two at a word, with the mouse.
import type React from 'react';

import type { TranscriptSegment } from '../types/api';
import { matchingWords } from './wordConfidence';

/** The line's words, in order (runs of spaces collapse). */
export const wordsOf = (text: string) => text.trim().split(/\s+/).filter(Boolean);

/** The two halves when the line is cut before its `at`-th word; null if a half would be empty. */
export function cutBeforeWord(text: string, at: number): [string, string] | null {
  const words = wordsOf(text);
  if (at <= 0 || at >= words.length) return null;
  return [words.slice(0, at).join(' '), words.slice(at).join(' ')];
}

/** The halves when the line is cut at character `offset` of its trimmed text, moved to the nearest word boundary. */
export function cutAtOffset(text: string, offset: number): [string, string] | null {
  const trimmed = text.trim();
  let boundaries = 0; // words that end at or before the cut
  let best = { at: 0, distance: Infinity };
  for (const match of trimmed.matchAll(/\S+/g)) {
    const start = match.index;
    const end = start + match[0].length;
    for (const [at, position] of [
      [boundaries, start],
      [boundaries + 1, end],
    ]) {
      const distance = Math.abs(position - offset);
      if (distance < best.distance) best = { at, distance };
    }
    boundaries += 1;
  }
  return cutBeforeWord(trimmed, best.at);
}

/**
 * Where in the segment (0–1) the audio is cut for a first half of `firstText`:
 * between its last word and the next one when the words' times are known,
 * else in proportion to the text.
 */
export function cutRatio(segment: TranscriptSegment, firstText: string): number {
  const start = Number(segment.start);
  const length = Number(segment.end) - start;
  const words = matchingWords(segment.words, segment.text);
  const count = wordsOf(firstText).length;
  if (words && length > 0 && count > 0 && count < words.length) {
    const time = (words[count - 1].end + words[count].start) / 2;
    return Math.min(Math.max((time - start) / length, 0), 1);
  }
  return segment.text.length ? firstText.length / segment.text.trim().length : 0.5;
}

/** The character offset, within `container`'s text, of the point clicked; null if not in it. */
export function textOffsetAtPoint(container: HTMLElement, x: number, y: number): number | null {
  const doc = container.ownerDocument as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  let node: Node | null = null;
  let offset = 0;
  if (doc.caretPositionFromPoint) {
    const position = doc.caretPositionFromPoint(x, y);
    if (position) ({ offsetNode: node, offset } = position);
  } else if (doc.caretRangeFromPoint) {
    const range = doc.caretRangeFromPoint(x, y);
    if (range) [node, offset] = [range.startContainer, range.startOffset];
  }
  if (!node || !container.contains(node)) return null;
  const before = doc.createRange();
  before.setStart(container, 0);
  before.setEnd(node, offset);
  return before.toString().trimStart().length;
}

/**
 * A click handler for a line's text: with Alt held, it cuts the line where it
 * was clicked (via `onCut`, given the character offset) instead of the usual click.
 */
export function altClickCut(onCut: (offset: number) => void) {
  return (event: React.MouseEvent<HTMLElement>) => {
    if (!event.altKey) return;
    const offset = textOffsetAtPoint(event.currentTarget, event.clientX, event.clientY);
    if (offset === null) return;
    event.preventDefault();
    event.stopPropagation();
    onCut(offset);
  };
}

/** Marks the page while Alt is held, so the lines' text shows the scissors pointer. */
export function trackCutKey(): () => void {
  const update = (event: KeyboardEvent | MouseEvent) =>
    document.body.classList.toggle('cut-key', event.altKey);
  const clear = () => document.body.classList.remove('cut-key');
  window.addEventListener('keydown', update);
  window.addEventListener('keyup', update);
  window.addEventListener('mousemove', update);
  window.addEventListener('blur', clear);
  return () => {
    window.removeEventListener('keydown', update);
    window.removeEventListener('keyup', update);
    window.removeEventListener('mousemove', update);
    window.removeEventListener('blur', clear);
    clear();
  };
}
