import { describe, it, expect } from 'vitest';
import { speakerChannel } from './speakerChannel';
import type { ChannelLanguage } from '../types/api';

const channel = (n: number, display_name?: string) =>
  ({ channel: n, speaker: `SPEAKER_0${n}`, display_name }) as ChannelLanguage;

describe('speakerChannel', () => {
  it('finds the channel by the name shown, or else by the original label', () => {
    const channels = [channel(0, 'Ana'), channel(1)];
    expect(speakerChannel('Ana', channels)).toBe(0);
    expect(speakerChannel('SPEAKER_01', channels)).toBe(1);
    // A rename undone in the lines.
    expect(speakerChannel('SPEAKER_00', channels)).toBe(0);
    // Labels swapped by renaming: what is shown counts.
    expect(speakerChannel('SPEAKER_01', [channel(0, 'SPEAKER_01'), channel(1, 'SPEAKER_00')])).toBe(
      0
    );
  });

  it('is unknown for a mixed recording, another speaker, or one name on both channels', () => {
    expect(speakerChannel('SPEAKER_00', undefined)).toBeUndefined();
    expect(speakerChannel('Rui', [channel(0), channel(1)])).toBeUndefined();
    expect(speakerChannel('Ana', [channel(0, 'Ana'), channel(1, 'Ana')])).toBeUndefined();
  });
});
