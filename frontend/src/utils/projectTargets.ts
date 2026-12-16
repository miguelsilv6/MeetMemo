// The inquiry's targets as its edit form holds them.

import type { ProjectTarget } from '../types/projects';

/** A target as edited: its numbers as typed, one per line or separated by commas. */
export interface TargetDraft {
  name: string;
  numbers: string;
}

export function toDrafts(targets: ProjectTarget[] = []): TargetDraft[] {
  return targets.map((target) => ({ name: target.name, numbers: target.numbers.join('\n') }));
}

/** The targets to save: rows without a name or a number are left out. */
export function fromDrafts(drafts: TargetDraft[]): ProjectTarget[] {
  return drafts
    .map((draft) => ({
      name: draft.name.trim(),
      numbers: draft.numbers
        .split(/[\n,;]+/)
        .map((n) => n.trim())
        .filter(Boolean),
    }))
    .filter((target) => target.name && target.numbers.length > 0);
}
