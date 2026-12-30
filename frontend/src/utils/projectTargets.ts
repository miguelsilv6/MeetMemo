// The inquiry's targets and contacts, as they are edited.

import type { ProjectDetail, ProjectTarget } from '../types/projects';
import { nationalNumber } from './callRecord';

/** A name as edited: one number per line (what follows the last line break is being typed). */
export interface TargetDraft {
  name: string;
  numbers: string;
}

export function toDrafts(targets: ProjectTarget[] = []): TargetDraft[] {
  return targets.map((target) => ({
    name: target.name,
    numbers: target.numbers.map((n) => `${n}\n`).join(''),
  }));
}

/** The numbers in a text: one per line, or separated by commas or semicolons. */
export function splitNumbers(text: string): string[] {
  return text
    .split(/[\n,;]+/)
    .map((n) => n.trim())
    .filter(Boolean);
}

/** Why a row cannot be saved: a text key, and the number it is about. */
export interface DraftProblem {
  key: 'noName' | 'noNumbers' | 'duplicateName' | 'duplicateNumber';
  number?: string;
  /** Something is still to be filled in, rather than wrong. */
  missing: boolean;
}

/** What is wrong with a row, as the server would see it; null if nothing. */
export function draftProblem(drafts: TargetDraft[], index: number): DraftProblem | null {
  const name = drafts[index].name.trim();
  const numbers = splitNumbers(drafts[index].numbers);
  const others = drafts.filter((_, i) => i !== index);
  if (name && others.some((d) => d.name.trim().toLowerCase() === name.toLowerCase())) {
    return { key: 'duplicateName', missing: false };
  }
  const taken = new Set(others.flatMap((d) => splitNumbers(d.numbers).map(nationalNumber)));
  const number = numbers.find((n) => taken.has(nationalNumber(n)));
  if (number) return { key: 'duplicateNumber', number, missing: false };
  if (!name) return { key: 'noName', missing: true };
  return numbers.length === 0 ? { key: 'noNumbers', missing: true } : null;
}

/** A number of the calls without a name, and in how many calls it is. */
export interface UnnamedNumber {
  number: string;
  count: number;
}

/**
 * The numbers of the calls still to be named, the most frequent first: each
 * "Alvo" for the targets, "De" and "Para" for the contacts (a number that is
 * an "Alvo" is only named with the targets).
 */
export function unnamedNumbers(
  { audios, targets = [], contacts = [] }: Pick<ProjectDetail, 'audios' | 'targets' | 'contacts'>,
  kind: 'targets' | 'contacts'
): UnnamedNumber[] {
  const named = new Set(
    (kind === 'targets'
      ? targets.flatMap((target) => target.numbers)
      : [
          ...[...targets, ...contacts].flatMap((entry) => entry.numbers),
          ...audios.map(({ call }) => call?.target),
        ]
    ).map(nationalNumber)
  );
  const counts = new Map<string, number>();
  for (const { call } of audios) {
    const numbers = kind === 'targets' ? [call?.target] : [call?.caller, call?.callee];
    for (const value of new Set(numbers.map(nationalNumber))) {
      if (value && /^\+?\d+$/.test(value) && !named.has(value)) {
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
  }
  return [...counts]
    .map(([number, count]) => ({ number, count }))
    .sort((a, b) => b.count - a.count || a.number.localeCompare(b.number));
}
