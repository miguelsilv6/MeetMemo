import type { TranscriptSegment } from '../types/api';
import { needsReview } from './wordConfidence';

export interface SearchOptions {
  /** Case and accents must match too ("joao" does not find "João"). */
  exact?: boolean;
  /** Only whole words ("Ana" does not find "banana"). */
  wholeWord?: boolean;
}

// Without case and accents, one character for each of the original's, so
// positions found in it are positions in the text.
const fold = (text: string) =>
  Array.from({ length: text.length }, (_, i) => {
    const plain = text[i].normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    return plain.length === 1 ? plain : text[i];
  }).join('');

const isWordChar = (char: string | undefined) => !!char && /[\p{L}\p{N}\p{M}]/u.test(char);

/** Where `query` is in the text, as [start, end) positions. */
export function findMatches(
  text: string,
  query: string,
  { exact = false, wholeWord = false }: SearchOptions = {}
): [number, number][] {
  if (!query.trim()) return [];
  const haystack = exact ? text : fold(text);
  const needle = exact ? query : fold(query);
  const matches: [number, number][] = [];
  for (let at = haystack.indexOf(needle); at !== -1;) {
    const end = at + needle.length;
    const whole = !isWordChar(text[at - 1]) && !isWordChar(text[end]);
    if (!wholeWord || whole) matches.push([at, end]);
    at = haystack.indexOf(needle, !wholeWord || whole ? end : at + 1);
  }
  return matches;
}

/**
 * The segments with `query` replaced in the lines at `indices`, or null when
 * nothing changes. A line still to be reviewed stays so: replacing a word is
 * not checking the line against the audio.
 */
export function replaceInSegments(
  segments: TranscriptSegment[],
  indices: number[],
  query: string,
  replacement: string,
  options?: SearchOptions
): TranscriptSegment[] | null {
  const updated = [...segments];
  let changed = false;
  for (const index of indices) {
    const segment = segments[index];
    if (!segment) continue;
    let text = '';
    let from = 0;
    for (const [start, end] of findMatches(segment.text, query, options)) {
      text += segment.text.slice(from, start) + replacement;
      from = end;
    }
    text = (text + segment.text.slice(from)).trim();
    // A line is deleted with its own button, never emptied by a replacement.
    if (!text || text === segment.text) continue;
    // The words (and their confidence) only describe the text as heard.
    const { words: _words, ...rest } = segment;
    updated[index] = { ...rest, text, ...(needsReview(segment) ? { low_confidence: true } : {}) };
    changed = true;
  }
  return changed ? updated : null;
}
