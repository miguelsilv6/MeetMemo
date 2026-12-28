// The inquiry's targets as its edit form holds them.

import type { ProjectAudio, ProjectTarget } from '../types/projects';
import { nationalNumber } from './callRecord';

/** A name as edited: one number per line (what follows the last line break is being typed). */
export interface TargetDraft {
  name: string;
  numbers: string;
  operator?: string;
  imei?: string;
}

export function toDrafts(targets: ProjectTarget[] = []): TargetDraft[] {
  return targets.map((target) => ({
    ...target,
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

/** The targets to save, once no row has a problem: empty rows are left out. */
export function fromDrafts(drafts: TargetDraft[]): ProjectTarget[] {
  return drafts
    .map((draft) => ({
      name: draft.name.trim(),
      numbers: splitNumbers(draft.numbers),
      ...(draft.operator?.trim() ? { operator: draft.operator.trim() } : {}),
      ...(draft.imei?.trim() ? { imei: draft.imei.trim() } : {}),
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
  // A target with no other number is only renamed: it keeps its operator and IMEI.
  const renamed = targets.find((t) => t.numbers.every((n) => nationalNumber(n) === wanted));
  if (!same) return [...rest, { ...renamed, name, numbers: [number] }];
  return rest.map((target) =>
    target === same ? { ...target, numbers: [...target.numbers, number] } : target
  );
}

/** Why a row cannot be saved: a text key, and the number it is about. */
export interface DraftProblem {
  key: 'noName' | 'noNumbers' | 'duplicateName' | 'duplicateNumber' | 'badImei';
  number?: string;
  /** Something is still to be filled in, rather than wrong. */
  missing: boolean;
}

/** What is wrong with a row, as the server would see it; null if nothing (or it is empty). */
export function draftProblem(drafts: TargetDraft[], index: number): DraftProblem | null {
  const name = drafts[index].name.trim();
  const numbers = splitNumbers(drafts[index].numbers);
  const imei = drafts[index].imei?.trim();
  if (!name && numbers.length === 0 && !imei && !drafts[index].operator?.trim()) return null;
  const others = drafts.filter((_, i) => i !== index);
  if (name && others.some((d) => d.name.trim().toLowerCase() === name.toLowerCase())) {
    return { key: 'duplicateName', missing: false };
  }
  const taken = new Set(others.flatMap((d) => splitNumbers(d.numbers).map(nationalNumber)));
  const number = numbers.find((n) => taken.has(nationalNumber(n)));
  if (number) return { key: 'duplicateNumber', number, missing: false };
  if (imei && !/^\d{14,16}$/.test(imei.replace(/[\s-]/g, ''))) {
    return { key: 'badImei', missing: false };
  }
  if (!name) return { key: 'noName', missing: true };
  return numbers.length === 0 ? { key: 'noNumbers', missing: true } : null;
}

/** A number of the calls without a name, and in how many calls it is. */
export interface UnnamedNumber {
  number: string;
  count: number;
}

/** The "De" and "Para" numbers of the calls that no row has, the most frequent first. */
export function unnamedNumbers(audios: ProjectAudio[], drafts: TargetDraft[]): UnnamedNumber[] {
  const named = new Set(drafts.flatMap((d) => splitNumbers(d.numbers).map(nationalNumber)));
  const counts = new Map<string, number>();
  for (const { call } of audios) {
    for (const value of new Set([call?.caller, call?.callee].map(nationalNumber))) {
      if (value && /^\+?\d+$/.test(value) && !named.has(value)) {
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
  }
  return [...counts]
    .map(([number, count]) => ({ number, count }))
    .sort((a, b) => b.count - a.count || a.number.localeCompare(b.number));
}
