import { describe, expect, it } from "vitest";
import { PrefixTrie, buildPrefixTrie, decodeRequest, decodeServerMessage, encodeMessage } from "../index.js";

function randomWords(count: number, seed: number): string[] {
  let s = seed;
  const next = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  const out = new Set<string>();
  while (out.size < count) {
    const len = 2 + Math.floor(next() * 9);
    let w = "";
    for (let i = 0; i < len; i++) w += String.fromCharCode(65 + Math.floor(next() * 6)); // A-F: lots of shared prefixes
    out.add(w);
  }
  return Array.from(out);
}

describe("PrefixTrie", () => {
  it("matches a plain Set on membership, prefixes and word flags", () => {
    const words = randomWords(3000, 11);
    const set = new Set(words);
    const trie = buildPrefixTrie(words);
    expect(trie.wordCount).toBe(set.size);
    for (const w of words) expect(trie.contains(w)).toBe(true);
    for (const w of randomWords(3000, 99)) expect(trie.contains(w)).toBe(set.has(w));
    // every proper prefix of a word is a node, and only words are flagged as words
    for (const w of words.slice(0, 500)) {
      let node = trie.root;
      for (let i = 0; i < w.length; i++) {
        node = trie.child(node, w.charCodeAt(i));
        expect(node).toBeGreaterThan(0);
        expect(trie.isWord(node)).toBe(set.has(w.slice(0, i + 1)));
      }
    }
    expect(trie.contains("")).toBe(false);
    expect(trie.contains("ZZZ")).toBe(false);
  });

  it("lists children in ascending letter order", () => {
    const trie = buildPrefixTrie(["CAT", "CAB", "COT", "CUT", "DOG"]);
    const seen: string[] = [];
    trie.forEachChild(trie.root, (l) => seen.push(l));
    expect(seen).toEqual(["C", "D"]);
    const second: string[] = [];
    trie.forEachChild(trie.child(trie.root, 67), (l) => second.push(l));
    expect(second).toEqual(["A", "O", "U"]);
  });

  it("round-trips through its binary form, also from an unaligned view", () => {
    const words = randomWords(2000, 5);
    const trie = buildPrefixTrie(words);
    const bin = trie.toBinary();
    for (const copy of [PrefixTrie.fromBinary(bin), PrefixTrie.fromBinary(new Uint8Array(bin))]) {
      expect(copy.nodeCount).toBe(trie.nodeCount);
      expect(copy.wordCount).toBe(trie.wordCount);
      for (const w of words) expect(copy.contains(w)).toBe(true);
      expect(copy.contains("FFFFFFFFFFF")).toBe(false);
    }
    // a view that starts at an odd offset inside a bigger buffer
    const padded = new Uint8Array(bin.byteLength + 3);
    padded.set(new Uint8Array(bin), 3);
    const odd = PrefixTrie.fromBinary(padded.subarray(3));
    for (const w of words.slice(0, 200)) expect(odd.contains(w)).toBe(true);
  });

  it("rejects bad input", () => {
    expect(() => PrefixTrie.fromSortedWords(["B", "A"])).toThrow();
    expect(() => PrefixTrie.fromSortedWords(["A", "A"])).toThrow();
    expect(() => PrefixTrie.fromBinary(new ArrayBuffer(8))).toThrow();
    const bin = buildPrefixTrie(["AB"]).toBinary();
    expect(() => PrefixTrie.fromBinary(bin.slice(0, bin.byteLength - 1))).toThrow();
    new Uint8Array(bin)[0] = 0;
    expect(() => PrefixTrie.fromBinary(bin)).toThrow();
  });
});

describe("wire protocol", () => {
  it("round-trips requests and server messages", () => {
    expect(decodeRequest(encodeMessage({ e: "room:join", d: { roomCode: "ABCD" }, i: 3 }))).toEqual({
      e: "room:join",
      d: { roomCode: "ABCD" },
      i: 3,
    });
    expect(decodeServerMessage(encodeMessage({ a: 3, d: { ok: true } }))).toEqual({ a: 3, d: { ok: true } });
    expect(decodeServerMessage(encodeMessage({ e: "room:state", d: 1 }))).toEqual({ e: "room:state", d: 1 });
  });

  it("drops malformed frames", () => {
    for (const bad of ["", "nope", "[]", "null", "1", '{"d":1}', '{"e":""}', '{"e":5}', '{"e":"x","i":-1}', '{"e":"x","i":1.5}', '{"e":"x","i":"1"}']) {
      expect(decodeRequest(bad)).toBeNull();
    }
    expect(decodeRequest(undefined)).toBeNull();
    expect(decodeRequest(new ArrayBuffer(4))).toBeNull();
    expect(decodeRequest(JSON.stringify({ e: "x".repeat(41) }))).toBeNull();
    expect(decodeRequest(JSON.stringify({ e: "x", d: "y".repeat(70_000) }))).toBeNull();
    expect(decodeServerMessage('{"a":-2}')).toBeNull();
    expect(decodeServerMessage("{}")).toBeNull();
  });
});
