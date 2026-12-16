// Builds worker/dictionary.bin, the prebuilt word trie the Cloudflare Worker loads at startup.
// Run after `npm run build -w @wordfactory/shared -w @wordfactory/server` (the root build does).
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

const { PrefixTrie } = await import(resolve(root, "shared/dist/index.js"));
const { collectDictionaryWords } = await import(resolve(root, "server/dist/dictionary.js"));

const words = collectDictionaryWords(require(resolve(root, "node_modules/an-array-of-english-words")));
const trie = PrefixTrie.fromSortedWords(words);
const binary = new Uint8Array(trie.toBinary());

// Read it back and check every word before shipping it.
const check = PrefixTrie.fromBinary(binary);
for (const w of words) {
  if (!check.contains(w)) throw new Error(`dictionary.bin is missing "${w}"`);
}
if (check.contains("ZZZZZZ") || check.wordCount !== words.length) {
  throw new Error("dictionary.bin failed its self check");
}

const out = resolve(root, "worker/dictionary.bin");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, binary);
console.log(
  `dictionary.bin: ${words.length.toLocaleString()} words, ${trie.nodeCount.toLocaleString()} nodes, ` +
    `${(binary.byteLength / 1048576).toFixed(2)} MiB`
);
