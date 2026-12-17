import type { BoardTile } from "./types.js";
import { boardSize, FACTORY_DICE_5X5, minVowelsFor, shuffleArray, VOWELS } from "./dice.js";

/**
 * Pure board tricks for the chaos relics (#101-#200). None of them touches a score: they only move,
 * rewrite or resize cubes. Every function returns a NEW board and leaves the one it was given alone.
 */

export type ChaosBoardOp =
  | "SWAP_PAIRS"
  | "ROW_SLIDE"
  | "COL_SLIDE"
  | "ROW_SHUFFLE"
  | "COL_SHUFFLE"
  | "REVERSE"
  | "MIRROR_LR"
  | "ROTATE_CW"
  | "ROTATE_CCW"
  | "TRANSPOSE"
  | "SPIRAL"
  | "QUADRANT_SPIN"
  | "COL_ROLL_RANDOM"
  | "SHIFT_ONE"
  | "SORT_ALPHA"
  | "VOWEL_TOP"
  | "VOWEL_CHECKER"
  | "SPECIAL_SHUFFLE"
  | "LETTERS_ONLY"
  // second wave (#151-#200)
  | "FLIP_UD"
  | "ANTI_TRANSPOSE"
  | "RINGS_SPIN"
  | "STAIRCASE"
  | "SNAKE_ROWS"
  | "SORT_ROWS"
  | "SORT_COLS"
  | "VOWEL_CENTER"
  | "VOWEL_RING"
  | "PAIR_SWAP"
  | "RIFFLE"
  | "SORT_ALPHA_DESC"
  | "DIAG_SLIDE"
  | "SPIRAL_REVERSE";

export interface ChaosOpOptions {
  /** SWAP_PAIRS: how many pairs of cubes trade places. */
  count?: number;
  /** The choreography the cubes play (a key of FLAVORS in cubeMotion.ts); the plain board trick when left out. */
  flavor?: string;
}

export const MIN_BOARD_SIZE = 2;
export const MAX_BOARD_SIZE = 10;

const isVowel = (letter: string) => (VOWELS as readonly string[]).includes(letter.toUpperCase());

/** The number the next board trick stamps on the cubes it moves: always bigger than any trick before it. */
export function nextFlightSeq(board: BoardTile[]): number {
  return board.reduce((top, t) => Math.max(top, t.flightSeq ?? 0), 0) + 1;
}

/**
 * Marks cubes that change in place (a new letter, a new rune) with a choreography, so every client plays the spell's own
 * animation on them instead of the plain sky drop. `floor` is the highest flight number the old tray carried, which keeps
 * the new number bigger than anything a cube has already shown.
 */
export function stampMotion(board: BoardTile[], indices: Iterable<number>, flavor: string, floor = 0): void {
  const seq = Math.max(nextFlightSeq(board), floor + 1);
  for (const i of indices) {
    const tile = board[i];
    if (!tile) continue;
    tile.flightSeq = seq;
    tile.flightOp = flavor;
    delete tile.flightFrom;
  }
}

function cloneTile(tile: BoardTile): BoardTile {
  return { ...tile, status: tile.status ? { ...tile.status } : null };
}

/**
 * Builds a board where position i holds the cube that used to sit at `from[i]` (the cube travels with its rune).
 * Every cube is stamped with this trick's `flightSeq`, and a cube that changed square also remembers where it came
 * from (`flightFrom`), so the table can lift it out of the tray and fly it there. With `hopUnmoved`, a cube that
 * stayed put hops on the spot, so a whole-tray trick lifts every cube; Swap Pairs leaves the cubes it did not
 * touch standing still.
 */
function place(board: BoardTile[], from: number[], hopUnmoved = true, flavor?: string): BoardTile[] {
  const n = boardSize(board);
  const seq = nextFlightSeq(board);
  return from.map((src, i) => {
    const tile: BoardTile = {
      ...cloneTile(board[src]),
      index: i,
      row: Math.floor(i / n),
      col: i % n,
    };
    tile.flightSeq = seq;
    if (flavor) tile.flightOp = flavor;
    else delete tile.flightOp;
    if (src !== i || hopUnmoved) tile.flightFrom = src;
    else delete tile.flightFrom;
    return tile;
  });
}

function identity(count: number): number[] {
  return Array.from({ length: count }, (_, i) => i);
}

/** Row-major indices of a spiral that starts top-left and winds inward. */
function spiralOrder(n: number): number[] {
  const out: number[] = [];
  let top = 0;
  let bottom = n - 1;
  let left = 0;
  let right = n - 1;
  while (top <= bottom && left <= right) {
    for (let c = left; c <= right; c++) out.push(top * n + c);
    top++;
    for (let r = top; r <= bottom; r++) out.push(r * n + right);
    right--;
    if (top <= bottom) {
      for (let c = right; c >= left; c--) out.push(bottom * n + c);
      bottom--;
    }
    if (left <= right) {
      for (let r = bottom; r >= top; r--) out.push(r * n + left);
      left++;
    }
  }
  return out;
}

/** Cells of concentric ring `k` of an n x n tray, clockwise from its top-left corner. */
function ringCells(n: number, k: number): number[] {
  const lo = k;
  const hi = n - 1 - k;
  if (lo > hi) return [];
  if (lo === hi) return [lo * n + lo];
  const out: number[] = [];
  for (let c = lo; c <= hi; c++) out.push(lo * n + c);
  for (let r = lo + 1; r <= hi; r++) out.push(r * n + hi);
  for (let c = hi - 1; c >= lo; c--) out.push(hi * n + c);
  for (let r = hi - 1; r > lo; r--) out.push(r * n + lo);
  return out;
}

/** Positions ordered by how far they sit from the middle of the tray (nearest first, reading order breaks ties). */
function byDistanceFromCenter(n: number): number[] {
  const mid = (n - 1) / 2;
  return identity(n * n).sort((a, b) => {
    const da = (Math.floor(a / n) - mid) ** 2 + ((a % n) - mid) ** 2;
    const db = (Math.floor(b / n) - mid) ** 2 + ((b % n) - mid) ** 2;
    return da - db || a - b;
  });
}

/** A random order of 0..n-1 that is never the identity (so a "shuffle" always visibly moves something). */
function movedOrder(n: number, rng: () => number): number[] {
  const order = shuffleArray(identity(n), rng);
  if (n > 1 && order.every((v, i) => v === i)) order.push(order.shift() as number);
  return order;
}

function mappingFor(
  board: BoardTile[],
  op: ChaosBoardOp,
  rng: () => number,
  options: ChaosOpOptions
): number[] {
  const n = boardSize(board);
  const total = n * n;
  const from = identity(total);
  const rc = (i: number) => [Math.floor(i / n), i % n] as const;

  switch (op) {
    case "SWAP_PAIRS": {
      const pairs = Math.max(1, Math.min(Math.floor(total / 2), options.count ?? Math.max(1, Math.floor(total / 3))));
      const spots = shuffleArray(identity(total), rng);
      for (let k = 0; k < pairs; k++) {
        const a = spots[k * 2];
        const b = spots[k * 2 + 1];
        from[a] = b;
        from[b] = a;
      }
      return from;
    }
    case "ROW_SLIDE":
      return from.map((_, i) => {
        const [r, c] = rc(i);
        const step = r % 2 === 0 ? 1 : -1;
        return r * n + ((c - step + n * 2) % n);
      });
    case "COL_SLIDE":
      return from.map((_, i) => {
        const [r, c] = rc(i);
        const step = c % 2 === 0 ? 1 : -1;
        return ((r - step + n * 2) % n) * n + c;
      });
    case "ROW_SHUFFLE": {
      const order = movedOrder(n, rng);
      return from.map((_, i) => {
        const [r, c] = rc(i);
        return order[r] * n + c;
      });
    }
    case "COL_SHUFFLE": {
      const order = movedOrder(n, rng);
      return from.map((_, i) => {
        const [r, c] = rc(i);
        return r * n + order[c];
      });
    }
    case "REVERSE":
      return from.map((_, i) => total - 1 - i);
    case "MIRROR_LR":
      return from.map((_, i) => {
        const [r, c] = rc(i);
        return r * n + (n - 1 - c);
      });
    case "ROTATE_CW":
      return from.map((_, i) => {
        const [r, c] = rc(i);
        return (n - 1 - c) * n + r;
      });
    case "ROTATE_CCW":
      return from.map((_, i) => {
        const [r, c] = rc(i);
        return c * n + (n - 1 - r);
      });
    case "TRANSPOSE":
      return from.map((_, i) => {
        const [r, c] = rc(i);
        return c * n + r;
      });
    case "SPIRAL": {
      const spiral = spiralOrder(n);
      // The k-th cube in reading order moves onto the k-th square of the spiral
      spiral.forEach((cell, k) => {
        from[cell] = k;
      });
      return from;
    }
    case "QUADRANT_SPIN": {
      const h = Math.floor(n / 2);
      if (h === 0) return from;
      const far = n - h;
      for (let r = 0; r < h; r++) {
        for (let c = 0; c < h; c++) {
          const tl = r * n + c;
          const tr = r * n + (far + c);
          const br = (far + r) * n + (far + c);
          const bl = (far + r) * n + c;
          from[tr] = tl; // top-left slides to top-right
          from[br] = tr;
          from[bl] = br;
          from[tl] = bl;
        }
      }
      return from;
    }
    case "COL_ROLL_RANDOM": {
      if (n < 2) return from;
      const shifts = Array.from({ length: n }, () => 1 + Math.floor(rng() * (n - 1)));
      return from.map((_, i) => {
        const [r, c] = rc(i);
        return ((r - shifts[c] + n * 2) % n) * n + c;
      });
    }
    case "SHIFT_ONE":
      return from.map((_, i) => (i - 1 + total) % total);
    case "SORT_ALPHA":
      return from.sort(
        (a, b) => board[a].letter.localeCompare(board[b].letter) || a - b
      );
    case "VOWEL_TOP": {
      const vowels = from.filter((i) => isVowel(board[i].letter));
      const rest = from.filter((i) => !isVowel(board[i].letter));
      return [...vowels, ...rest];
    }
    case "VOWEL_CHECKER": {
      const vowels = shuffleArray(
        from.filter((i) => isVowel(board[i].letter)),
        rng
      );
      const consonants = shuffleArray(
        from.filter((i) => !isVowel(board[i].letter)),
        rng
      );
      const dark = from.filter((i) => {
        const [r, c] = rc(i);
        return (r + c) % 2 === 0;
      });
      const light = from.filter((i) => {
        const [r, c] = rc(i);
        return (r + c) % 2 === 1;
      });
      const out = new Array<number>(total);
      const darkSlots = [...dark];
      const lightSlots = [...light];
      for (const v of vowels) {
        const slot = darkSlots.shift() ?? lightSlots.shift();
        if (slot !== undefined) out[slot] = v;
      }
      for (const c of consonants) {
        const slot = lightSlots.shift() ?? darkSlots.shift();
        if (slot !== undefined) out[slot] = c;
      }
      return out;
    }
    case "FLIP_UD":
      return from.map((_, i) => {
        const [r, c] = rc(i);
        return (n - 1 - r) * n + c;
      });
    case "ANTI_TRANSPOSE":
      return from.map((_, i) => {
        const [r, c] = rc(i);
        return (n - 1 - c) * n + (n - 1 - r);
      });
    case "RINGS_SPIN": {
      for (let k = 0; k < Math.ceil(n / 2); k++) {
        const ring = ringCells(n, k);
        const len = ring.length;
        if (len < 2) continue;
        // Even rings turn clockwise (each cube moves to the next square), odd rings the other way
        ring.forEach((cell, j) => {
          from[cell] = k % 2 === 0 ? ring[(j - 1 + len) % len] : ring[(j + 1) % len];
        });
      }
      return from;
    }
    case "STAIRCASE":
      return from.map((_, i) => {
        const [r, c] = rc(i);
        return r * n + ((c - (r % n) + n) % n);
      });
    case "SNAKE_ROWS":
      return from.map((_, i) => {
        const [r, c] = rc(i);
        return r % 2 === 1 ? r * n + (n - 1 - c) : i;
      });
    case "SORT_ROWS": {
      for (let r = 0; r < n; r++) {
        const row = identity(n).map((c) => r * n + c);
        row.sort((a, b) => board[a].letter.localeCompare(board[b].letter) || a - b);
        row.forEach((src, c) => {
          from[r * n + c] = src;
        });
      }
      return from;
    }
    case "SORT_COLS": {
      for (let c = 0; c < n; c++) {
        const col = identity(n).map((r) => r * n + c);
        col.sort((a, b) => board[a].letter.localeCompare(board[b].letter) || a - b);
        col.forEach((src, r) => {
          from[r * n + c] = src;
        });
      }
      return from;
    }
    case "VOWEL_CENTER":
    case "VOWEL_RING": {
      const slots = byDistanceFromCenter(n);
      if (op === "VOWEL_RING") slots.reverse();
      const vowels = from.filter((i) => isVowel(board[i].letter));
      const rest = from.filter((i) => !isVowel(board[i].letter));
      [...vowels, ...rest].forEach((src, k) => {
        from[slots[k]] = src;
      });
      return from;
    }
    case "PAIR_SWAP":
      return from.map((_, i) => {
        const [r, c] = rc(i);
        if (c % 2 === 0) return c + 1 < n ? r * n + c + 1 : i;
        return r * n + c - 1;
      });
    case "RIFFLE": {
      const half = Math.ceil(total / 2);
      return from.map((_, i) => (i % 2 === 0 ? i / 2 : half + (i - 1) / 2));
    }
    case "SORT_ALPHA_DESC":
      return from.sort(
        (a, b) => board[b].letter.localeCompare(board[a].letter) || a - b
      );
    case "DIAG_SLIDE":
      return from.map((_, i) => {
        const [r, c] = rc(i);
        return ((r - 1 + n) % n) * n + ((c - 1 + n) % n);
      });
    case "SPIRAL_REVERSE": {
      const spiral = spiralOrder(n);
      // The first cube in reading order lands on the last square of the spiral, which is the middle
      for (let k = 0; k < total; k++) from[spiral[total - 1 - k]] = k;
      return from;
    }
    default:
      return from;
  }
}

/**
 * Applies one board trick. Cubes travel with their runes and locks. SPECIAL_SHUFFLE moves only the runes
 * (letters stay put) and LETTERS_ONLY moves only the letters (runes stay put).
 */
export function applyBoardOp(
  board: BoardTile[],
  op: ChaosBoardOp,
  rng: () => number,
  options: ChaosOpOptions = {}
): BoardTile[] {
  if (board.length < 2) return board.map(cloneTile);

  if (op === "SPECIAL_SHUFFLE") {
    const runes = shuffleArray(
      board.map((t) => ({ special: t.special, specialExpiresAt: t.specialExpiresAt })),
      rng
    );
    const out = board.map((t, i) => {
      const next = cloneTile(t);
      next.special = runes[i].special;
      if (runes[i].specialExpiresAt !== undefined) next.specialExpiresAt = runes[i].specialExpiresAt;
      else delete next.specialExpiresAt;
      return next;
    });
    stampMotion(out, identity(out.length), options.flavor ?? "SPECIAL_SHUFFLE");
    return out;
  }

  if (op === "LETTERS_ONLY") {
    const letters = shuffleArray(
      board.map((t) => t.letter),
      rng
    );
    const out = board.map((t, i) => {
      const next = cloneTile(t);
      next.letter = letters[i];
      return next;
    });
    stampMotion(out, identity(out.length), options.flavor ?? "LETTERS_ONLY");
    return out;
  }

  return place(board, mappingFor(board, op, rng, options), op !== "SWAP_PAIRS", options.flavor ?? op);
}

/** Indices whose letter or rune differs between two boards of the same size (what a viewer sees move). */
export function changedTiles(before: BoardTile[], after: BoardTile[]): number[] {
  const out: number[] = [];
  const count = Math.min(before.length, after.length);
  for (let i = 0; i < count; i++) {
    if (before[i].letter !== after[i].letter || before[i].special !== after[i].special) out.push(i);
  }
  return out;
}

function freshLetter(index: number, rng: () => number): string {
  const die = FACTORY_DICE_5X5[index % FACTORY_DICE_5X5.length];
  return die[Math.floor(rng() * die.length)];
}

/**
 * Which old square each square of a resized tray comes from (-1 for a brand-new cube). The old tray sits in the
 * middle of the new one; the extra row/column goes on the far side both ways, so growing 5 -> 10 and shrinking
 * 10 -> 5 again puts every original cube back where it started. The table uses this to slide the surviving cubes
 * into their new squares, bring the new ones in from the sides, and send the ones that no longer fit out of the tray.
 */
export function resizeSources(oldN: number, size: number): number[] {
  const n = Math.max(MIN_BOARD_SIZE, Math.min(MAX_BOARD_SIZE, Math.round(size)));
  const lead = Math.ceil(Math.abs(oldN - n) / 2);
  const offset = oldN >= n ? lead : -lead;
  const out: number[] = [];
  for (let i = 0; i < n * n; i++) {
    const oldR = Math.floor(i / n) + offset;
    const oldC = (i % n) + offset;
    out.push(oldR >= 0 && oldR < oldN && oldC >= 0 && oldC < oldN ? oldR * oldN + oldC : -1);
  }
  return out;
}

/**
 * Builds an N x N tray from an existing one. Cubes that still fit keep their place (the old tray is centred
 * over the new one), so a tray growing to 10x10 keeps its letters in the middle and a tray shrinking to 2x2
 * keeps the four middle cubes. New squares get fresh dice letters, and the vowel floor is topped up.
 */
export function resizeBoard(board: BoardTile[], size: number, rng: () => number, flavor?: string): BoardTile[] {
  const n = Math.max(MIN_BOARD_SIZE, Math.min(MAX_BOARD_SIZE, Math.round(size)));
  const oldN = boardSize(board);
  const sources = resizeSources(oldN, n);
  const fresh = new Set<number>();

  const out: BoardTile[] = [];
  for (let i = 0; i < n * n; i++) {
    const r = Math.floor(i / n);
    const c = i % n;
    if (sources[i] >= 0) {
      out.push({ ...cloneTile(board[sources[i]]), index: i, row: r, col: c });
    } else {
      fresh.add(i);
      out.push({ index: i, row: r, col: c, letter: freshLetter(i, rng), special: "none", status: null });
    }
  }

  const need = minVowelsFor(out.length);
  let have = out.filter((t) => isVowel(t.letter)).length;
  if (have < need) {
    // Swap fresh consonants first, then any plain consonant, until the tray is playable
    const order = [
      ...shuffleArray(out.filter((t) => fresh.has(t.index) && !isVowel(t.letter)), rng),
      ...shuffleArray(out.filter((t) => !fresh.has(t.index) && !isVowel(t.letter) && t.special === "none"), rng),
      ...shuffleArray(out.filter((t) => !fresh.has(t.index) && !isVowel(t.letter) && t.special !== "none"), rng),
    ];
    for (const tile of order) {
      if (have >= need) break;
      delete tile.baseLetter;
      delete tile.letterExpiresAt;
      tile.letter = VOWELS[Math.floor(rng() * VOWELS.length)];
      have++;
    }
  }
  // every cube of the new tray names the spell's choreography, so the table knows how the cubes come in and go out
  if (flavor) stampMotion(out, identity(out.length), flavor, board.reduce((top, t) => Math.max(top, t.flightSeq ?? 0), 0));
  return out;
}

/** Keeps only A-Z so a player name can be written onto cubes ("Zoë O'Neil" becomes "ZOEONEIL"). */
export function lettersOnly(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
}

/**
 * Rewrites cube letters for a while. `pick` returns the new letter for a cube, or null to leave it alone.
 * The first rewrite remembers the original letter in `baseLetter`; `letterExpiresAt` brings it back.
 */
export function rewriteLetters(
  board: BoardTile[],
  pick: (tile: BoardTile, position: number) => string | null,
  now: number,
  durationMs: number,
  flavor?: string
): number[] {
  const changed: number[] = [];
  board.forEach((tile, i) => {
    const next = pick(tile, i);
    if (next === null || next === tile.letter) return;
    if (tile.baseLetter === undefined) tile.baseLetter = tile.letter;
    tile.letter = next;
    tile.letterExpiresAt = now + durationMs;
    tile.skyDropSeq = (tile.skyDropSeq ?? 0) + 1;
    changed.push(i);
  });
  // the spell's own animation plays on the cubes that changed (the sky drop only plays when it has none)
  if (flavor && changed.length > 0) stampMotion(board, changed, flavor);
  return changed;
}

/**
 * Cubes whose rewrite has run out go back to the letter they had before. With `force` every rewritten cube
 * goes back at once (the spell was cleansed or ended). Returns the indices that changed.
 */
export function restoreRewrittenLetters(board: BoardTile[], now: number, force = false): number[] {
  const changed: number[] = [];
  for (const tile of board) {
    if (tile.baseLetter === undefined && tile.letterExpiresAt === undefined) continue;
    if (!force && (tile.letterExpiresAt ?? 0) > now) continue;
    if (tile.baseLetter !== undefined) tile.letter = tile.baseLetter;
    delete tile.baseLetter;
    delete tile.letterExpiresAt;
    tile.skyDropSeq = (tile.skyDropSeq ?? 0) + 1;
    changed.push(tile.index);
  }
  if (changed.length > 0) stampMotion(board, changed, "REVERT");
  return changed;
}

/** Forgets any pending letter rewrite on one cube (a cube that was re-rolled or blasted is simply new). */
export function clearLetterRewrite(tile: BoardTile): void {
  if (tile.baseLetter !== undefined) delete tile.baseLetter;
  if (tile.letterExpiresAt !== undefined) delete tile.letterExpiresAt;
}

/** The letters one rewrite card writes: `text` repeated over the whole tray, in reading order. */
export function repeatText(text: string): (tile: BoardTile, position: number) => string {
  const clean = lettersOnly(text) || "WORDFACTORY";
  return (_tile, position) => clean[position % clean.length];
}

/** Caesar shift: every letter becomes the next one in the alphabet (Z wraps to A, QU becomes R). */
export function nextLetter(letter: string): string {
  if (letter === "QU") return "R";
  const code = letter.charCodeAt(0);
  if (code >= 65 && code <= 90) return String.fromCharCode(code === 90 ? 65 : code + 1);
  return letter;
}

/**
 * The right half of the tray becomes a mirror image of the left half. Odd-sized trays keep their middle
 * column. Returns a pick function for `rewriteLetters`.
 */
export function mirrorCopyPick(board: BoardTile[]): (tile: BoardTile, position: number) => string | null {
  const n = boardSize(board);
  return (_tile, position) => {
    const r = Math.floor(position / n);
    const c = position % n;
    if (c < Math.ceil(n / 2)) return null;
    return board[r * n + (n - 1 - c)].letter;
  };
}

const HARSH_RAIN = ["Z", "X", "J", "K", "V", "W", "QU"] as const;

/** Turns a share of the cubes into awkward letters (Z X J K V W QU). */
export function harshLetter(rng: () => number): string {
  return HARSH_RAIN[Math.floor(rng() * HARSH_RAIN.length)];
}

const CONSONANTS = "BCDFGHKLMNPRSTWY".split("");

export function randomConsonant(rng: () => number): string {
  return CONSONANTS[Math.floor(rng() * CONSONANTS.length)];
}

export function randomVowel(rng: () => number): string {
  return VOWELS[Math.floor(rng() * VOWELS.length)];
}

/** One fresh die face for a cube position, used by the "mutating letters" curse. */
export function mutatedLetter(index: number, rng: () => number): string {
  return freshLetter(index, rng);
}
