import type { ChannelLanguage } from '../types/api';

/**
 * The channel (0: left) a speaker is on, in a call transcribed per channel;
 * undefined when it is not known (a mixed recording, or a speaker added by hand).
 */
export function speakerChannel(
  speaker: string,
  channels: ChannelLanguage[] | undefined
): number | undefined {
  const shown = channels?.filter((c) => (c.display_name ?? c.speaker) === speaker) ?? [];
  // A rename undone in the lines goes back to the label it was transcribed with.
  const matches = shown.length ? shown : (channels?.filter((c) => c.speaker === speaker) ?? []);
  return matches.length === 1 ? matches[0].channel : undefined;
}
