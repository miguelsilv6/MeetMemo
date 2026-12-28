import { describe, it, expect } from 'vitest';
import { draftProblem, fromDrafts, toDrafts, withTargetName } from './projectTargets';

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

describe('the operator and IMEI of a target', () => {
  const target = { name: 'Rui', numbers: ['912000000'], operator: 'MEO', imei: '356759041234569' };

  it('survive editing, and are left out when empty', () => {
    expect(fromDrafts(toDrafts([target]))).toEqual([target]);
    expect(fromDrafts([{ ...toDrafts([target])[0], operator: ' ', imei: '' }])).toEqual([
      { name: 'Rui', numbers: ['912000000'] },
    ]);
  });

  it('stay with a target that is only renamed, not with a number that leaves it', () => {
    expect(withTargetName([target], '912000000', 'Rui B')).toEqual([{ ...target, name: 'Rui B' }]);
    const two = { ...target, numbers: ['912000000', '913000000'] };
    expect(withTargetName([two], '913000000', 'Ana')).toEqual([
      target,
      { name: 'Ana', numbers: ['913000000'] },
    ]);
  });

  it('are refused without a name, or with an IMEI that is not one', () => {
    expect(draftProblem([{ name: '', numbers: '', operator: 'MEO' }], 0)?.key).toBe('noName');
    const [draft] = toDrafts([target]);
    expect(draftProblem([draft], 0)).toBeNull();
    expect(draftProblem([{ ...draft, imei: '35-675904-123456-9' }], 0)).toBeNull();
    expect(draftProblem([{ ...draft, imei: '1234' }], 0)?.key).toBe('badImei');
  });
});
