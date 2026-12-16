import { describe, expect, it } from "vitest";
import {
  buildPrefixTrie,
  findBestWordPath,
  findPrefixPath,
  solveBoardWords,
  type BoardTile,
} from "../index.js";

function makeBoard(letters: string[]): BoardTile[] {
  return letters.map((letter, index) => ({
    index,
    row: Math.floor(index / 5),
    col: index % 5,
    letter,
    special: "none",
    status: null,
  }));
}

describe("5x5 Auto-Pathfinder", () => {
  it("traces 8-directional paths including diagonals and forbids reusing cubes", () => {
    const board = makeBoard([
      "C", "A", "T", "X", "Z",
      "X", "R", "S", "X", "Z",
      "X", "X", "E", "X", "Z",
      "X", "X", "X", "X", "Z",
      "X", "X", "X", "X", "Z",
    ]);

    const res = findBestWordPath(board, "CARES");
    expect(res).not.toBeNull();
    expect(res!.path).toEqual([0, 1, 6, 12, 7]);

    // Cannot reuse C at index 0
    expect(findBestWordPath(board, "CAC")).toBeNull();
  });

  it("handles QU cubes smoothly for both prefix typing (Q) and full words (QUEEN)", () => {
    const board = makeBoard([
      "QU", "E", "E", "N", "X",
      "X",  "X", "X", "X", "X",
      "X",  "X", "X", "X", "X",
      "X",  "X", "X", "X", "X",
      "X",  "X", "X", "X", "X",
    ]);

    // Typing "Q" highlights the QU cube immediately
    expect(findPrefixPath(board, "Q")).toEqual([0]);
    expect(findPrefixPath(board, "QU")).toEqual([0]);
    expect(findPrefixPath(board, "QUE")).toEqual([0, 1]);

    const full = findBestWordPath(board, "QUEEN");
    expect(full).not.toBeNull();
    expect(full!.path).toEqual([0, 1, 2, 3]);
  });

  it("supports WILD (?) cubes, PORTAL cross-board teleports, and skips FROZEN cubes", () => {
    const board = makeBoard([
      "S", "T", "X", "X", "X",
      "X", "X", "X", "X", "X",
      "X", "X", "X", "X", "X",
      "X", "X", "X", "X", "X",
      "X", "X", "X", "A", "R",
    ]);
    board[1].special = "PORTAL";
    board[23].special = "PORTAL";
    board[24].special = "WILD"; // matches "R" or "P" or anything!

    // S(0) -> T(1, PORTAL) => teleports to A(23, PORTAL) -> WILD(24 as P) = STAP
    const res = findBestWordPath(board, "STAP");
    expect(res).not.toBeNull();
    expect(res!.path).toEqual([0, 1, 23, 24]);

    // Freeze index 1 -> path blocked!
    board[1].status = { type: "FROZEN", expiresAt: Date.now() + 5000 };
    expect(findBestWordPath(board, "STAP")).toBeNull();
  });

  it("prefers the higher-scoring path (2W Gold) when multiple paths spell the same word", () => {
    const board = makeBoard([
      "D", "O", "G", "X", "X",
      "X", "O", "X", "X", "X",
      "X", "X", "G", "X", "X",
      "X", "X", "X", "X", "X",
      "X", "X", "X", "X", "X",
    ]);
    board[6].special = "2W";
    board[12].special = "3L";

    const res = findBestWordPath(board, "DOG");
    expect(res).not.toBeNull();
    expect(res!.path).toEqual([0, 6, 12]);
  });

  it("solves top unfound words on a board via Prefix Trie", () => {
    const board = makeBoard([
      "M", "A", "G", "I", "C",
      "W", "O", "R", "D", "S",
      "X", "X", "X", "X", "X",
      "X", "X", "X", "X", "X",
      "X", "X", "X", "X", "X",
    ]);
    const trie = buildPrefixTrie(["MAGIC", "WORDS", "WORD", "MAGI", "ROAM"]);
    const found = solveBoardWords(board, trie, {
      minLength: 4,
      excludeWords: new Set(["WORD"]),
    });
    const words = found.map((w) => w.word);
    expect(words).toContain("MAGIC");
    expect(words).toContain("WORDS");
    expect(words).not.toContain("WORD");
  });
});
