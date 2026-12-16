import { createRequire } from "module";
import { buildPrefixTrie, type PrefixTrieNode } from "@wordfactory/shared";

const require = createRequire(import.meta.url);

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
  wordSet: Set<string>;
  trie: PrefixTrieNode;
  isValidWord: (word: string, minLength?: number) => boolean;
}

let cachedDict: GameDictionary | null = null;

export function getDictionary(): GameDictionary {
  if (cachedDict) return cachedDict;

  const rawWords: string[] = require("an-array-of-english-words");
  const wordSet = new Set<string>();

  for (const w of STANDARD_TWO_LETTER_WORDS) {
    wordSet.add(w);
  }

  const alphaRegex = /^[a-z]{2,16}$/;
  for (let i = 0; i < rawWords.length; i++) {
    const raw = rawWords[i];
    if (alphaRegex.test(raw)) {
      wordSet.add(raw.toUpperCase());
    }
  }

  const trie = buildPrefixTrie(wordSet);

  cachedDict = {
    wordSet,
    trie,
    isValidWord(word: string, minLength = 3): boolean {
      const normalized = word.trim().toUpperCase();
      if (normalized.length < minLength) return false;
      return wordSet.has(normalized);
    },
  };

  return cachedDict;
}
