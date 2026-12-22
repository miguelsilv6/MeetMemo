// The inquiry's targets as its edit form holds them.

import type { ProjectTarget } from '../types/projects';
import { nationalNumber } from './callRecord';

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

/**
 * The targets once `number` (with or without 351) is called `name`: it leaves
 * the target it was in, and joins the one with that name if there is one.
 * An empty name only takes it out; a target left without numbers goes.
 */
export function withTargetName(
  targets: ProjectTarget[],
  number: string,
  name: string
): ProjectTarget[] {
  const wanted = nationalNumber(number);
  const rest = targets
    .map((target) => ({
      ...target,
      numbers: target.numbers.filter((n) => nationalNumber(n) !== wanted),
    }))
    .filter((target) => target.numbers.length > 0);
  if (!name) return rest;
  const same = rest.find((target) => target.name.toLowerCase() === name.toLowerCase());
  if (!same) return [...rest, { name, numbers: [number] }];
  return rest.map((target) =>
    target === same ? { ...target, numbers: [...target.numbers, number] } : target
  );
}
