// Spell checking with a Hunspell dictionary, in the browser: no text leaves it.
// shortcut: only the affix rules the Portuguese dictionary uses (PFX and SFX, one
// of each per word); use a Hunspell port before adding another language's.

/** Whether a word is spelt right. */
export type SpellChecker = (word: string) => boolean;

interface Affix {
  flag: string;
  /** What the affix replaced in the dictionary's word. */
  strip: string;
  condition: RegExp;
}

/** A checker from the text of a Hunspell dictionary's .aff and .dic files. */
export function createSpellChecker(aff: string, dic: string): SpellChecker {
  const affixes = { PFX: new Map<string, Affix[]>(), SFX: new Map<string, Affix[]>() };
  for (const line of aff.split('\n')) {
    const [kind, flag, strip, add, condition] = line.trim().split(/\s+/);
    if (kind !== 'PFX' && kind !== 'SFX') continue;
    // A group's header ("SFX a Y 12"), not one of its rules.
    if (/^[YN]$/.test(strip) && /^\d+$/.test(add)) continue;
    const key = add === '0' ? '' : add;
    const same = affixes[kind].get(key) ?? [];
    same.push({
      flag,
      strip: strip === '0' ? '' : strip,
      condition: new RegExp(kind === 'PFX' ? `^${condition}` : `${condition}$`),
    });
    affixes[kind].set(key, same);
  }

  /** Dictionary word → the flags of the affixes it takes. */
  const stems = new Map<string, string>();
  for (const line of dic.split('\n').slice(1)) {
    const [word, flags = ''] = line.trim().split(/\s/)[0].split('/');
    if (word) stems.set(word, (stems.get(word) ?? '') + flags);
  }

  const suffixed = (word: string, prefixFlag = '') => {
    for (let at = word.length; at > 0; at--) {
      for (const { flag, strip, condition } of affixes.SFX.get(word.slice(at)) ?? []) {
        const stem = word.slice(0, at) + strip;
        const flags = stems.get(stem);
        if (flags?.includes(flag) && flags.includes(prefixFlag) && condition.test(stem)) {
          return true;
        }
      }
    }
    return false;
  };
  const prefixed = (word: string) => {
    for (let at = 1; at < word.length; at++) {
      for (const { flag, strip, condition } of affixes.PFX.get(word.slice(0, at)) ?? []) {
        const stem = strip + word.slice(at);
        if (!condition.test(stem)) continue;
        if (stems.get(stem)?.includes(flag) || suffixed(stem, flag)) return true;
      }
    }
    return false;
  };
  const inDictionary = (word: string) => stems.has(word) || suffixed(word) || prefixed(word);

  const checked = new Map<string, boolean>();
  const check: SpellChecker = (word) => {
    let right = checked.get(word);
    if (right === undefined) {
      right =
        inDictionary(word) ||
        // A capital is right on any word; a small letter on a name is not.
        inDictionary(word[0].toLowerCase() + word.slice(1)) ||
        (word.includes('-') && word.split('-').every(check));
      checked.set(word, right);
    }
    return right;
  };
  return check;
}

/** Where the misspelt words of a text are. Acronyms and words with digits are not checked. */
export function misspellings(text: string, check: SpellChecker): [start: number, end: number][] {
  return [...text.matchAll(/[\p{L}\p{M}\p{N}]+(?:-[\p{L}\p{M}\p{N}]+)*/gu)]
    .filter(([word]) => {
      if (/\p{N}/u.test(word) || word === word.toUpperCase()) return false;
      return !check(word.normalize('NFC'));
    })
    .map((match) => [match.index, match.index + match[0].length]);
}
