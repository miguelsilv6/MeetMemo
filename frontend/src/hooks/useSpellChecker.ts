import { createContext, useEffect, useState } from 'react';
import { createSpellChecker } from '../utils/spelling';
import type { SpellChecker } from '../utils/spelling';

/** The checker of the transcript on screen; null while there is none (or it is loading). */
export const SpellCheckerContext = createContext<SpellChecker | null>(null);

let portuguese: Promise<SpellChecker> | undefined;

// By path: the package only exports a Node module that reads these files from disk.
const loadPortuguese = () =>
  (portuguese ??= Promise.all([
    import('../../node_modules/dictionary-pt-pt/index.aff?raw'),
    import('../../node_modules/dictionary-pt-pt/index.dic?raw'),
  ]).then(([aff, dic]) => createSpellChecker(aff.default, dic.default)));

/** The spell checker for a language: only European Portuguese has one. */
export function useSpellChecker(language: string | undefined): SpellChecker | null {
  const [checker, setChecker] = useState<SpellChecker | null>(null);
  const supported = language === 'pt';
  useEffect(() => {
    if (!supported) return;
    loadPortuguese()
      .then((loaded) => setChecker(() => loaded))
      // Without the dictionary the text just has no marks; the next transcript tries again.
      .catch(() => {
        portuguese = undefined;
      });
  }, [supported]);
  return supported ? checker : null;
}
