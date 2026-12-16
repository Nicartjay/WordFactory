import { PrefixTrie } from "@wordfactory/shared";

/**
 * The word list the game checks against. This file is portable (no Node imports) so it runs in a
 * Cloudflare Worker too; `dictionaryNode.ts` is the Node loader and the Worker loads a prebuilt
 * binary trie (see scripts/build-dictionary.mjs).
 */

const STANDARD_TWO_LETTER_WORDS = [
  "AA", "AB", "AD", "AE", "AG", "AH", "AI", "AL", "AM", "AN", "AR", "AS", "AT", "AW", "AX", "AY",
  "BA", "BE", "BI", "BO", "BY", "DA", "DE", "DO", "ED", "EF", "EH", "EL", "EM", "EN", "ER", "ES",
  "ET", "EX", "FA", "FE", "GI", "GO", "HA", "HE", "HI", "HM", "HO", "ID", "IF", "IN", "IS", "IT",
  "JO", "KA", "KI", "LA", "LI", "LO", "MA", "ME", "MI", "MM", "MO", "MU", "MY", "NA", "NE", "NO",
  "NU", "OD", "OE", "OF", "OH", "OI", "OK", "OM", "ON", "OP", "OR", "OS", "OW", "OX", "OY", "PA",
  "PE", "PI", "PO", "QI", "RE", "SH", "SI", "SO", "TA", "TI", "TO", "UH", "UM", "UN", "UP", "US",
  "UT", "WE", "WO", "XI", "XU", "YA", "YE", "YO", "ZA",
];

export interface GameDictionary {
  trie: PrefixTrie;
  /** Number of words in the list. */
  size: number;
  isValidWord: (word: string, minLength?: number) => boolean;
}

/**
 * Turns the raw lowercase word list into the game's word list: 2 to 16 letters, upper case,
 * unique and sorted, plus the standard two letter words.
 */
export function collectDictionaryWords(rawWords: readonly string[]): string[] {
  const words = new Set<string>(STANDARD_TWO_LETTER_WORDS);
  const alpha = /^[a-z]{2,16}$/;
  for (let i = 0; i < rawWords.length; i++) {
    const raw = rawWords[i];
    if (alpha.test(raw)) words.add(raw.toUpperCase());
  }
  return Array.from(words).sort();
}

export function createDictionary(trie: PrefixTrie): GameDictionary {
  return {
    trie,
    size: trie.wordCount,
    isValidWord(word: string, minLength = 3): boolean {
      const normalized = word.trim().toUpperCase();
      if (normalized.length < minLength) return false;
      return trie.contains(normalized);
    },
  };
}

let current: GameDictionary | null = null;

/** Installs the dictionary every engine call uses. Call once at startup. */
export function setDictionary(dictionary: GameDictionary): void {
  current = dictionary;
}

export function getDictionary(): GameDictionary {
  if (!current) {
    throw new Error("The word dictionary is not loaded. Call setDictionary() at startup.");
  }
  return current;
}
