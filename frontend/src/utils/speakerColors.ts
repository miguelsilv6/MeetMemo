// Speaker color mapping — a different color for each speaker of the transcript

import type { TranscriptSegment } from '../types/api';

export interface SpeakerColor {
  bg: string;
  text: string;
}

// Eight hues far apart from one another, so speakers are told apart in the
// transcript and on the waveform even in calls with many of them; each is dark
// enough for white text (contrast of at least 4.5:1).
export const SPEAKER_PALETTE: SpeakerColor[] = [
  { bg: '#1c64d6', text: '#fff' }, // blue
  { bg: '#c2410c', text: '#fff' }, // orange
  { bg: '#237032', text: '#fff' }, // green
  { bg: '#c92a2a', text: '#fff' }, // red
  { bg: '#7048e8', text: '#fff' }, // purple
  { bg: '#8a5a2b', text: '#fff' }, // brown
  { bg: '#c2255c', text: '#fff' }, // pink
  { bg: '#0b7285', text: '#fff' }, // teal
];

// Each speaker's place in the palette.
const speakerColorMap = new Map<string, number>();

// The first palette entry no speaker has yet; once all are taken they repeat in order.
function nextColorIndex(): number {
  const taken = new Set(speakerColorMap.values());
  for (let i = 0; i < SPEAKER_PALETTE.length; i++) {
    if (!taken.has(i)) return i;
  }
  return speakerColorMap.size % SPEAKER_PALETTE.length;
}

export function getSpeakerColor(speakerLabel: string | null | undefined): SpeakerColor {
  if (!speakerLabel) return SPEAKER_PALETTE[0];

  let index = speakerColorMap.get(speakerLabel);
  if (index === undefined) {
    index = nextColorIndex();
    speakerColorMap.set(speakerLabel, index);
  }
  return SPEAKER_PALETTE[index];
}

/**
 * Give the transcript's speakers their colors in the order they first speak:
 * no two share a color (up to the palette's eight), and renaming a speaker
 * keeps its color, since the order of the lines does not change.
 */
export function initializeSpeakerColors(segments: TranscriptSegment[] | null | undefined): void {
  if (!segments || !Array.isArray(segments)) return;

  speakerColorMap.clear();
  for (const segment of segments) {
    if (segment.speaker) getSpeakerColor(segment.speaker);
  }
}

export function getSpeakerBorderColor(speakerLabel: string | null | undefined): string {
  return getSpeakerColor(speakerLabel).bg;
}
