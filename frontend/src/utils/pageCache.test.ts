import { expect, it } from 'vitest';
import { cachedPage, clearPages, pageWriter } from './pageCache';

it('drops an answer asked for in a session that has ended', () => {
  const late = pageWriter('/projects/1');
  clearPages();
  late('of the previous account');
  expect(cachedPage('/projects/1')).toBeUndefined();

  pageWriter('/projects/1')('of this one');
  expect(cachedPage('/projects/1')).toBe('of this one');
});
