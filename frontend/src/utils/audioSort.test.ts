import { describe, it, expect } from 'vitest';
import { callTimeKey, matchesSearch, sortAudios } from './audioSort';
import type { ProjectAudio } from '../types/projects';

const audio = (file_name: string, call: Partial<NonNullable<ProjectAudio['call']>> | null) =>
  ({
    uuid: file_name,
    file_name,
    created_at: '2026-09-27T10:00:00Z',
    call: call && {
      caller: null,
      callee: null,
      start: null,
      duration_seconds: null,
      target_product_number: null,
      ...call,
    },
  }) as ProjectAudio;

const names = (audios: ProjectAudio[]) => audios.map((a) => a.file_name);

describe('audioSort', () => {
  it('reads a call time day first', () => {
    expect(callTimeKey('17-11-2026 20:31:50')).toBe('2026-11-17 20:31:50');
    expect(callTimeKey(null)).toBeNull();
  });

  const audios = [
    audio('a', { start: '02-12-2026 10:00:00', duration_seconds: 30, caller: '351913000000' }),
    audio('b', { start: '17-11-2026 20:31:50', duration_seconds: 90, caller_name: 'Carla' }),
    audio('c', null),
  ];

  it('sorts by call time, duration and who called, the audios without it last', () => {
    expect(names(sortAudios(audios, 'call-asc'))).toEqual(['b', 'a', 'c']);
    expect(names(sortAudios(audios, 'call-desc'))).toEqual(['a', 'b', 'c']);
    expect(names(sortAudios(audios, 'duration-desc'))).toEqual(['b', 'a', 'c']);
    expect(names(sortAudios(audios, 'caller'))).toEqual(['a', 'b', 'c']);
  });

  it('searches names, numbers with or without 351, and the names given to them', () => {
    expect(matchesSearch(audios[0], '913000')).toBe(true);
    expect(matchesSearch(audios[0], '351913')).toBe(true);
    expect(matchesSearch(audios[1], 'carla')).toBe(true);
    expect(matchesSearch(audios[2], 'carla')).toBe(false);
    expect(matchesSearch(audios[2], ' ')).toBe(true);
  });
});
