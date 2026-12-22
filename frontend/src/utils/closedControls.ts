import { useState } from 'react';

const STORAGE_KEY = 'meetmemo-closed-controls';

function readClosed(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

/** The controls (by UUID) whose audios are hidden, remembered in this browser. */
export function useClosedControls() {
  const [closed, setClosed] = useState<string[]>(readClosed);
  const toggle = (uuid: string) => {
    const next = closed.includes(uuid) ? closed.filter((c) => c !== uuid) : [...closed, uuid];
    setClosed(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Not remembered; the control is still closed or opened.
    }
  };
  return [closed, toggle] as const;
}
