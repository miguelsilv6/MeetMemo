// How the inquiry's audio list is sorted and searched.

import { useState } from 'react';
import type { ProjectAudio } from '../types/projects';
import { nationalNumber } from './callRecord';

export const AUDIO_SORTS = [
  'imported-desc',
  'imported-asc',
  'call-desc',
  'call-asc',
  'duration-desc',
  'duration-asc',
  'caller',
  'callee',
  'product',
] as const;
export type AudioSort = (typeof AUDIO_SORTS)[number];

/** "17-11-2026 20:31:50" as "2026-11-17 20:31:50", so call times sort as text. */
export function callTimeKey(start: string | null | undefined): string | null {
  const [day, time = ''] = start?.trim().split(/\s+/) ?? [];
  if (!day) return null;
  return `${day.split(/[-/.]/).reverse().join('-')} ${time}`.trim();
}

/** Who a side of the call is, as sorted and searched: the name given, else the number. */
function party(audio: ProjectAudio, side: 'caller' | 'callee'): string | null {
  const call = audio.call;
  if (!call) return null;
  return call[`${side}_name`] || nationalNumber(call[side]) || null;
}

function sortValue(audio: ProjectAudio, sort: AudioSort): string | number | null {
  switch (sort) {
    case 'imported-desc':
    case 'imported-asc':
      return audio.created_at ?? null;
    case 'call-desc':
    case 'call-asc':
      return callTimeKey(audio.call?.start);
    case 'duration-desc':
    case 'duration-asc':
      return audio.call?.duration_seconds ?? null;
    case 'caller':
    case 'callee':
      return party(audio, sort)?.toLocaleLowerCase('pt') ?? null;
    case 'product':
      return audio.call?.target_product_number ?? null;
  }
}

/** A copy of `audios` in the chosen order; audios without the value go last. */
export function sortAudios(audios: ProjectAudio[], sort: AudioSort): ProjectAudio[] {
  const descending = sort.endsWith('-desc');
  return [...audios].sort((a, b) => {
    const x = sortValue(a, sort);
    const y = sortValue(b, sort);
    if (x === null || y === null) return (x === null ? 1 : 0) - (y === null ? 1 : 0);
    const cmp =
      typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y), 'pt', { numeric: true });
    return descending ? -cmp : cmp;
  });
}

/** Whether the audio matches the search: its name, numbers, the names given to them, product. */
export function matchesSearch(audio: ProjectAudio, search: string): boolean {
  const wanted = search.trim().toLocaleLowerCase('pt');
  if (!wanted) return true;
  const call = audio.call;
  const fields = [
    audio.file_name,
    call?.caller,
    nationalNumber(call?.caller ?? null),
    call?.callee,
    nationalNumber(call?.callee ?? null),
    call?.caller_name,
    call?.callee_name,
    call?.target_name,
    call?.target_product_number,
  ];
  return fields.some((field) => field?.toLocaleLowerCase('pt').includes(wanted));
}

function readStoredSort(key: string, fallback: AudioSort): AudioSort {
  try {
    const stored = localStorage.getItem(key);
    // The list used to remember only "newest" / "oldest" (by import).
    if (stored === 'newest') return 'imported-desc';
    if (stored === 'oldest') return 'imported-asc';
    return (AUDIO_SORTS as readonly string[]).includes(stored ?? '')
      ? (stored as AudioSort)
      : fallback;
  } catch {
    return fallback;
  }
}

/** The order chosen for the audio list, remembered in this browser under `key`. */
export function useAudioSort(key: string, fallback: AudioSort) {
  const [sort, setSort] = useState<AudioSort>(() => readStoredSort(key, fallback));
  const changeSort = (next: AudioSort) => {
    setSort(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // Not remembered; the list is still sorted.
    }
  };
  return [sort, changeSort] as const;
}
