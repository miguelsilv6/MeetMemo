import { describe, it, expect } from 'vitest';
import { withTargetName } from './projectTargets';

describe('withTargetName', () => {
  const targets = [
    { name: 'Rui', numbers: ['351912000000', '913000000'] },
    { name: 'Ana', numbers: ['914000000'] },
  ];

  it('names a new number, or adds it to the target with that name', () => {
    expect(withTargetName(targets, '915000000', 'Zé')).toEqual([
      ...targets,
      { name: 'Zé', numbers: ['915000000'] },
    ]);
    expect(withTargetName(targets, '915000000', 'ana')).toEqual([
      targets[0],
      { name: 'Ana', numbers: ['914000000', '915000000'] },
    ]);
  });

  it('renames only that number, with or without 351, and removes empty targets', () => {
    expect(withTargetName(targets, '912000000', 'Rui B')).toEqual([
      { name: 'Rui', numbers: ['913000000'] },
      targets[1],
      { name: 'Rui B', numbers: ['912000000'] },
    ]);
    expect(withTargetName(targets, '914000000', '')).toEqual([targets[0]]);
  });
});
