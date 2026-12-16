import { createRequire } from "module";
import { PrefixTrie } from "@wordfactory/shared";
import {
  collectDictionaryWords,
  createDictionary,
  setDictionary,
  type GameDictionary,
} from "./dictionary.js";

const require = createRequire(import.meta.url);

let loaded: GameDictionary | null = null;

/** Node only: builds the word list from the npm package and installs it. Safe to call twice. */
export function loadNodeDictionary(): GameDictionary {
  if (loaded) return loaded;
  const raw: string[] = require("an-array-of-english-words");
  loaded = createDictionary(PrefixTrie.fromSortedWords(collectDictionaryWords(raw)));
  setDictionary(loaded);
  return loaded;
}
