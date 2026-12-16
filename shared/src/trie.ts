/**
 * Compact prefix trie for the word list.
 *
 * The old Map-per-node trie held about 600,000 nodes and needed roughly 157 MB of heap, which does
 * not fit in a 128 MB Cloudflare Worker isolate. This one stores the same trie in three typed
 * arrays (about 4 MB) using a first-child / next-sibling layout:
 *
 *  - nodes are numbered in depth-first order, node 0 is the root;
 *  - the first child of a node, if it has one, is always the node right after it;
 *  - the other children are reached through `siblings`, in ascending letter order.
 */

const HAS_CHILD = 1;
const IS_WORD = 2;

/** "PTR1" as a big-endian u32, the first four bytes of the binary form. */
const MAGIC = 0x50545231;
const HEADER_BYTES = 16;

function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}

export class PrefixTrie {
  private constructor(
    private readonly letters: Uint16Array,
    private readonly flags: Uint8Array,
    private readonly siblings: Uint32Array,
    /** Number of stored words. */
    readonly wordCount: number
  ) {}

  /** The root node (the empty prefix). */
  readonly root = 0;

  /** Number of nodes, root included. */
  get nodeCount(): number {
    return this.letters.length;
  }

  /**
   * Builds a trie from words that are already unique, non-empty and sorted ascending
   * (plain `<` string order). Throws if they are not, because the layout depends on it.
   */
  static fromSortedWords(words: readonly string[]): PrefixTrie {
    // Pass 1: every word adds (length - shared prefix with the previous word) nodes.
    let total = 1;
    let wordCount = 0;
    let prev = "";
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (w.length === 0) continue;
      if (!(prev < w)) throw new Error(`PrefixTrie: words must be unique and sorted (at "${w}")`);
      total += w.length - commonPrefixLength(prev, w);
      wordCount++;
      prev = w;
    }

    const letters = new Uint16Array(total);
    const flags = new Uint8Array(total);
    const siblings = new Uint32Array(total);

    // Pass 2: stack[d] is the node for the first d letters of the previous word.
    const stack: number[] = [0];
    let count = 1;
    prev = "";
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (w.length === 0) continue;
      const lcp = commonPrefixLength(prev, w);
      for (let d = lcp + 1; d <= w.length; d++) {
        const idx = count++;
        letters[idx] = w.charCodeAt(d - 1);
        // The previous word went deeper than the shared prefix, so the node it left at this depth
        // is the sibling just before the new one.
        if (d === lcp + 1 && prev.length > lcp) siblings[stack[d]] = idx;
        flags[stack[d - 1]] |= HAS_CHILD;
        stack[d] = idx;
      }
      flags[stack[w.length]] |= IS_WORD;
      prev = w;
    }

    return new PrefixTrie(letters, flags, siblings, wordCount);
  }

  /**
   * The whole trie as one buffer: a 16 byte header ("PTR1", node count, word count), then the
   * letters (u16), the flags (u8) and the sibling links (u32, 4 byte aligned). Typed arrays use
   * the machine's byte order, which is little endian everywhere this runs.
   */
  toBinary(): ArrayBuffer {
    const n = this.letters.length;
    const siblingsAt = (HEADER_BYTES + n * 3 + 3) & ~3;
    const buf = new ArrayBuffer(siblingsAt + n * 4);
    const view = new DataView(buf);
    view.setUint32(0, MAGIC, false);
    view.setUint32(4, n, true);
    view.setUint32(8, this.wordCount, true);
    new Uint16Array(buf, HEADER_BYTES, n).set(this.letters);
    new Uint8Array(buf, HEADER_BYTES + n * 2, n).set(this.flags);
    new Uint32Array(buf, siblingsAt, n).set(this.siblings);
    return buf;
  }

  /** Reads a trie written by `toBinary`. The arrays are views on the buffer, nothing is parsed. */
  static fromBinary(input: ArrayBuffer | ArrayBufferView): PrefixTrie {
    let bytes =
      input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    // Typed array views need aligned offsets; a stray Buffer slice may not be.
    if (bytes.byteOffset % 4 !== 0) bytes = bytes.slice();
    if (bytes.byteLength < HEADER_BYTES) throw new Error("PrefixTrie: buffer too small");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(0, false) !== MAGIC) throw new Error("PrefixTrie: not a trie buffer");
    const n = view.getUint32(4, true);
    const wordCount = view.getUint32(8, true);
    const siblingsAt = (HEADER_BYTES + n * 3 + 3) & ~3;
    if (n < 1 || bytes.byteLength !== siblingsAt + n * 4) {
      throw new Error("PrefixTrie: buffer length does not match its header");
    }
    const base = bytes.byteOffset;
    return new PrefixTrie(
      new Uint16Array(bytes.buffer, base + HEADER_BYTES, n),
      new Uint8Array(bytes.buffer, base + HEADER_BYTES + n * 2, n),
      new Uint32Array(bytes.buffer, base + siblingsAt, n),
      wordCount
    );
  }

  isWord(node: number): boolean {
    return (this.flags[node] & IS_WORD) !== 0;
  }

  hasChildren(node: number): boolean {
    return (this.flags[node] & HAS_CHILD) !== 0;
  }

  /** The child of `node` for this UTF-16 code unit, or -1. */
  child(node: number, charCode: number): number {
    if ((this.flags[node] & HAS_CHILD) === 0) return -1;
    let c = node + 1;
    while (c !== 0) {
      const l = this.letters[c];
      if (l === charCode) return c;
      if (l > charCode) return -1; // siblings are ascending
      c = this.siblings[c];
    }
    return -1;
  }

  /** Calls `visit` for every child of `node` in ascending letter order. */
  forEachChild(node: number, visit: (letter: string, child: number) => void): void {
    if ((this.flags[node] & HAS_CHILD) === 0) return;
    let c = node + 1;
    while (c !== 0) {
      visit(String.fromCharCode(this.letters[c]), c);
      c = this.siblings[c];
    }
  }

  /** True when `word` is exactly one of the stored words. */
  contains(word: string): boolean {
    if (word.length === 0) return false;
    let node = 0;
    for (let i = 0; i < word.length; i++) {
      node = this.child(node, word.charCodeAt(i));
      if (node < 0) return false;
    }
    return this.isWord(node);
  }
}
