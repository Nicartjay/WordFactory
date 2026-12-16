import { describe, expect, it } from "vitest";
import {
  applyBoardOp,
  boardSize,
  buildPrefixTrie,
  CARD_CATALOG,
  createSeededRng,
  findBestWordPath,
  generateBoard,
  lettersOnly,
  minVowelsFor,
  repeatText,
  resizeBoard,
  restoreRewrittenLetters,
  rewriteLetters,
  solveBoardWords,
  validateExplicitPath,
  VOWELS,
  type BoardTile,
  type ChaosBoardOp,
} from "../index.js";

const ALL_OPS: ChaosBoardOp[] = [
  "SWAP_PAIRS",
  "ROW_SLIDE",
  "COL_SLIDE",
  "ROW_SHUFFLE",
  "COL_SHUFFLE",
  "REVERSE",
  "MIRROR_LR",
  "ROTATE_CW",
  "ROTATE_CCW",
  "TRANSPOSE",
  "SPIRAL",
  "QUADRANT_SPIN",
  "COL_ROLL_RANDOM",
  "SHIFT_ONE",
  "SORT_ALPHA",
  "VOWEL_TOP",
  "VOWEL_CHECKER",
  "SPECIAL_SHUFFLE",
  "LETTERS_ONLY",
  "FLIP_UD",
  "ANTI_TRANSPOSE",
  "RINGS_SPIN",
  "STAIRCASE",
  "SNAKE_ROWS",
  "SORT_ROWS",
  "SORT_COLS",
  "VOWEL_CENTER",
  "VOWEL_RING",
  "PAIR_SWAP",
  "RIFFLE",
  "SORT_ALPHA_DESC",
  "DIAG_SLIDE",
  "SPIRAL_REVERSE",
];

const sortedLetters = (b: BoardTile[]) => b.map((t) => t.letter).sort().join("");
const isVowel = (l: string) => (VOWELS as readonly string[]).includes(l);

function labelled(size: number): BoardTile[] {
  const base = generateBoard(99, "ARCANE", "MAGIC", size);
  return base.map((t, i) => ({ ...t, letter: String.fromCharCode(65 + (i % 26)) }));
}

describe("variable board size", () => {
  it("generates a playable tray of every size from 2x2 to 10x10", () => {
    for (let n = 2; n <= 10; n++) {
      const board = generateBoard(n * 31, "ARCANE", "MAGIC", n);
      expect(board).toHaveLength(n * n);
      expect(boardSize(board)).toBe(n);
      board.forEach((t, i) => {
        expect(t.index).toBe(i);
        expect(t.row).toBe(Math.floor(i / n));
        expect(t.col).toBe(i % n);
      });
      expect(board.filter((t) => isVowel(t.letter)).length).toBeGreaterThanOrEqual(minVowelsFor(n * n));
    }
  });

  it("keeps the classic 5x5 tray the same as before", () => {
    expect(generateBoard(12345, "ARCANE")).toHaveLength(25);
    expect(boardSize(generateBoard(12345, "ARCANE"))).toBe(5);
  });

  it("finds words and validates swipe paths on boards that are not 5x5", () => {
    const board = generateBoard(1, "CLASSIC", "CLASSIC", 3).map((t, i) => ({
      ...t,
      letter: "CATXXXXXX"[i],
    }));
    const hit = findBestWordPath(board, "CAT");
    expect(hit?.path).toEqual([0, 1, 2]);
    expect(validateExplicitPath(board, [0, 1, 2], "CAT")).toBe(true);
    expect(validateExplicitPath(board, [0, 1, 9], "CAT")).toBe(false);

    const trie = buildPrefixTrie(["CAT", "ACT"]);
    expect(solveBoardWords(board, trie, { minLength: 3 }).map((w) => w.word)).toContain("CAT");
  });

  it("solves a 10x10 tray without choking", () => {
    const board = generateBoard(5, "ARCANE", "MAGIC", 10);
    const trie = buildPrefixTrie(["TEA", "EAT", "ATE", "TEN", "NET", "RAT", "ART", "TAR"]);
    expect(() => solveBoardWords(board, trie, { minLength: 3 })).not.toThrow();
  });
});

describe("chaos board operations", () => {
  it.each(ALL_OPS)("%s keeps every cube and never changes a 5x5 or 4x4 tray size", (op) => {
    for (const n of [4, 5]) {
      const before = labelled(n);
      const after = applyBoardOp(before, op, createSeededRng(7), { count: 4 });
      expect(after).toHaveLength(before.length);
      expect(sortedLetters(after)).toBe(sortedLetters(before));
      after.forEach((t, i) => {
        expect(t.index).toBe(i);
        expect(t.row).toBe(Math.floor(i / n));
        expect(t.col).toBe(i % n);
      });
    }
  });

  it.each(ALL_OPS)("%s does not change the board it was handed", (op) => {
    const before = labelled(5);
    const snapshot = JSON.stringify(before);
    applyBoardOp(before, op, createSeededRng(3));
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it("moves the letters for the ops that promise movement", () => {
    const before = labelled(5);
    for (const op of ["SWAP_PAIRS", "ROW_SLIDE", "COL_SLIDE", "REVERSE", "MIRROR_LR", "ROTATE_CW", "SPIRAL", "SHIFT_ONE"] as ChaosBoardOp[]) {
      const after = applyBoardOp(before, op, createSeededRng(11), { count: 5 });
      expect(after.map((t) => t.letter).join(""), op).not.toBe(before.map((t) => t.letter).join(""));
    }
  });

  it("rotating four times returns to the start, and mirroring twice does too", () => {
    const before = labelled(5);
    let b = before;
    for (let i = 0; i < 4; i++) b = applyBoardOp(b, "ROTATE_CW", createSeededRng(1));
    expect(b.map((t) => t.letter)).toEqual(before.map((t) => t.letter));
    b = applyBoardOp(applyBoardOp(before, "MIRROR_LR", createSeededRng(1)), "MIRROR_LR", createSeededRng(1));
    expect(b.map((t) => t.letter)).toEqual(before.map((t) => t.letter));
    b = applyBoardOp(applyBoardOp(before, "REVERSE", createSeededRng(1)), "REVERSE", createSeededRng(1));
    expect(b.map((t) => t.letter)).toEqual(before.map((t) => t.letter));
  });

  it("rotate clockwise sends the top-left cube to the top-right", () => {
    const before = labelled(5);
    const after = applyBoardOp(before, "ROTATE_CW", createSeededRng(1));
    expect(after[4].letter).toBe(before[0].letter);
    expect(after[24].letter).toBe(before[4].letter);
  });

  it("runes travel with their cubes, but SPECIAL_SHUFFLE moves only runes and LETTERS_ONLY only letters", () => {
    const before = labelled(5);
    before[3].special = "3L";
    before[10].special = "WILD";
    const rotated = applyBoardOp(before, "ROTATE_CW", createSeededRng(1));
    const at = rotated.findIndex((t) => t.letter === before[3].letter);
    expect(rotated[at].special).toBe("3L");

    const runes = applyBoardOp(before, "SPECIAL_SHUFFLE", createSeededRng(2));
    expect(runes.map((t) => t.letter)).toEqual(before.map((t) => t.letter));
    expect(runes.map((t) => t.special).sort()).toEqual(before.map((t) => t.special).sort());

    const letters = applyBoardOp(before, "LETTERS_ONLY", createSeededRng(2));
    expect(letters.map((t) => t.special)).toEqual(before.map((t) => t.special));
    expect(sortedLetters(letters)).toBe(sortedLetters(before));
  });

  it("sorts alphabetically, lifts vowels to the top and checkers them", () => {
    const board = generateBoard(8, "ARCANE");
    const sorted = applyBoardOp(board, "SORT_ALPHA", createSeededRng(1));
    const letters = sorted.map((t) => t.letter);
    expect([...letters].sort((a, b) => a.localeCompare(b))).toEqual(letters);

    const vowelsUp = applyBoardOp(board, "VOWEL_TOP", createSeededRng(1));
    const vowelCount = board.filter((t) => isVowel(t.letter)).length;
    expect(vowelsUp.slice(0, vowelCount).every((t) => isVowel(t.letter))).toBe(true);

    const checker = applyBoardOp(board, "VOWEL_CHECKER", createSeededRng(1));
    const onDark = checker.filter((t) => (t.row + t.col) % 2 === 0);
    expect(onDark.filter((t) => isVowel(t.letter)).length).toBe(Math.min(vowelCount, onDark.length));
  });

  it("runs on tiny and huge trays", () => {
    for (const n of [2, 3, 10]) {
      for (const op of ALL_OPS) {
        const board = labelled(n);
        const after = applyBoardOp(board, op, createSeededRng(5), { count: 3 });
        expect(after).toHaveLength(n * n);
        expect(sortedLetters(after), `${op} on ${n}x${n}`).toBe(sortedLetters(board));
      }
    }
  });
});

describe("resizing a tray", () => {
  it("grows to 10x10 and shrinks to 2x2, with a legal grid every time", () => {
    const start = generateBoard(21, "ARCANE");
    for (const n of [10, 2, 3, 7, 9, 4, 5]) {
      const next = resizeBoard(start, n, createSeededRng(n));
      expect(next).toHaveLength(n * n);
      next.forEach((t, i) => {
        expect(t.index).toBe(i);
        expect(t.row).toBe(Math.floor(i / n));
        expect(t.col).toBe(i % n);
      });
      expect(next.filter((t) => isVowel(t.letter)).length).toBeGreaterThanOrEqual(minVowelsFor(n * n));
    }
  });

  it("keeps the old cubes in the middle and gives the same tray back after 5 -> 10 -> 5", () => {
    const start = generateBoard(21, "ARCANE");
    const big = resizeBoard(start, 10, createSeededRng(1));
    const back = resizeBoard(big, 5, createSeededRng(2));
    expect(back.map((t) => t.letter)).toEqual(start.map((t) => t.letter));
    expect(back.map((t) => t.special)).toEqual(start.map((t) => t.special));
  });

  it("keeps a 2x2 patch from the middle (the centre cube and its three neighbours) when shrinking 5x5 to 2x2", () => {
    const start = labelled(5);
    const small = resizeBoard(start, 2, createSeededRng(1));
    // A 5x5 has one centre cube, so the patch is rows 2-3, columns 2-3: cubes 12, 13, 17 and 18, in that order
    const keep = [12, 13, 17, 18].map((i) => start[i].letter);
    // A 2x2 needs one vowel, so at most one kept cube is swapped for a vowel
    const same = small.filter((t, i) => t.letter === keep[i]).length;
    expect(same).toBeGreaterThanOrEqual(3);
  });

  it("clamps silly sizes into 2..10", () => {
    expect(resizeBoard(generateBoard(1, "ARCANE"), 0, createSeededRng(1))).toHaveLength(4);
    expect(resizeBoard(generateBoard(1, "ARCANE"), 99, createSeededRng(1))).toHaveLength(100);
  });
});

describe("name boards and rewritten letters", () => {
  it("strips a name down to the letters A to Z", () => {
    expect(lettersOnly("Zoë O'Neil")).toBe("ZOEONEIL");
    expect(lettersOnly("  Ada-Lovelace 99 ")).toBe("ADALOVELACE");
    expect(lettersOnly("12345")).toBe("");
  });

  it("writes a name over the whole tray, repeating it, and brings the old letters back", () => {
    const board = generateBoard(3, "ARCANE");
    const original = board.map((t) => t.letter);
    const now = 1_000_000;
    const changed = rewriteLetters(board, repeatText("Mira"), now, 8000);
    expect(board.map((t) => t.letter).join("")).toBe("MIRAMIRAMIRAMIRAMIRAMIRAM");
    expect(changed.length).toBeGreaterThan(0);

    expect(restoreRewrittenLetters(board, now + 4000)).toHaveLength(0);
    restoreRewrittenLetters(board, now + 8001);
    expect(board.map((t) => t.letter)).toEqual(original);
    expect(board.every((t) => t.baseLetter === undefined && t.letterExpiresAt === undefined)).toBe(true);
  });

  it("falls back to a default word when the name has no letters", () => {
    const board = generateBoard(3, "ARCANE");
    rewriteLetters(board, repeatText("1234"), 0, 1000);
    expect(board.map((t) => t.letter).join("").startsWith("WORDFACTORY")).toBe(true);
  });

  it("a second rewrite on top of the first still restores the very first letters", () => {
    const board = generateBoard(3, "ARCANE");
    const original = board.map((t) => t.letter);
    rewriteLetters(board, repeatText("AB"), 0, 5000);
    rewriteLetters(board, repeatText("XYZ"), 1000, 5000);
    restoreRewrittenLetters(board, 6001);
    expect(board.map((t) => t.letter)).toEqual(original);
  });

  it("force-restores every rewritten cube even before the timer runs out", () => {
    const board = generateBoard(3, "ARCANE");
    const original = board.map((t) => t.letter);
    rewriteLetters(board, repeatText("AB"), 0, 50_000);
    restoreRewrittenLetters(board, 10, true);
    expect(board.map((t) => t.letter)).toEqual(original);
  });
});

describe("the chaos relics (#101 - #200)", () => {
  const chaos = CARD_CATALOG.filter((c) => Number(c.id) >= 101);

  it("are exactly 100 area relics in two waves, each 25 against rivals and 25 on every tray", () => {
    expect(chaos).toHaveLength(100);
    for (const [from, to] of [[101, 150], [151, 200]]) {
      const wave = chaos.filter((c) => Number(c.id) >= from && Number(c.id) <= to);
      expect(wave).toHaveLength(50);
      expect(wave.filter((c) => c.targetScope === "ALL_ENEMIES")).toHaveLength(25);
      expect(wave.filter((c) => c.targetScope === "GLOBAL_ALL")).toHaveLength(25);
    }
    expect(chaos.filter((c) => Number(c.id) <= 125 || (Number(c.id) >= 151 && Number(c.id) <= 175)).every((c) => c.targetScope === "ALL_ENEMIES")).toBe(true);
    expect(chaos.every((c) => c.category === "RELIC")).toBe(true);
  });

  it("never name a score effect: no score, points or drain params and no score statuses", () => {
    for (const card of chaos) {
      const keys = Object.keys(card.params).join(" ").toLowerCase();
      expect(keys, card.name).not.toMatch(/score|points|drain|bonus|tithe|steal|pts/);
      expect(String(card.effectKey)).not.toMatch(/SCORE|TITHE|STEAL|DRAIN|LOTTERY|EQUILIBRIUM/);
    }
  });

  it("draw less often than the old cards", () => {
    expect(chaos.every((c) => (c.drawWeight ?? 1) < 1)).toBe(true);
  });

  it("have a name, a tag and a description that fits on a card", () => {
    for (const card of chaos) {
      expect(card.name.length).toBeGreaterThan(2);
      expect(card.name.length).toBeLessThanOrEqual(22);
      expect(card.shortTag.length).toBeLessThanOrEqual(10);
      expect(card.description.length).toBeLessThanOrEqual(150);
    }
  });
});
