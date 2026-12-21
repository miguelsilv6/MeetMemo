import { describe, it, expect } from 'vitest';
import { getLanguageName } from './languages';

describe('getLanguageName', () => {
  it('resolves a known code to its display name', () => {
    expect(getLanguageName('pt')).toBe('Português');
    expect(getLanguageName('en')).toBe('Inglês');
  });

  it('falls back to the raw code for an unrecognized language', () => {
    expect(getLanguageName('xx')).toBe('xx');
  });

  it('says so for a missing code', () => {
    expect(getLanguageName(null)).toBe('Desconhecido');
    expect(getLanguageName(undefined)).toBe('Desconhecido');
    expect(getLanguageName('')).toBe('Desconhecido');
  });
});
