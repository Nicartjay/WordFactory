import type { BoardTile, ChaosLevel, SpecialTileType } from "./types.js";

/**
 * Authentic 25-die 5x5 Big Boggle / Word Factory letter distribution.
 * Each die has 6 faces; "QU" is a single die face.
 */
export const FACTORY_DICE_5X5: readonly string[][] = [
  ["A", "A", "A", "F", "R", "S"],
  ["A", "A", "E", "E", "E", "E"],
  ["A", "A", "F", "I", "R", "S"],
  ["A", "D", "E", "N", "N", "N"],
  ["A", "E", "E", "E", "E", "M"],
  ["A", "E", "E", "G", "M", "U"],
  ["A", "E", "G", "M", "N", "N"],
  ["A", "F", "I", "R", "S", "Y"],
  ["B", "J", "K", "QU", "X", "Z"],
  ["C", "C", "E", "N", "S", "T"],
  ["C", "E", "I", "I", "L", "T"],
  ["C", "E", "I", "L", "P", "T"],
  ["C", "E", "I", "P", "S", "T"],
  ["D", "D", "H", "N", "O", "T"],
  ["D", "H", "H", "L", "O", "R"],
  ["D", "H", "L", "N", "O", "R"],
  ["D", "H", "L", "N", "O", "R"],
  ["E", "I", "I", "I", "T", "T"],
  ["E", "M", "O", "T", "T", "T"],
  ["E", "N", "S", "S", "S", "U"],
  ["F", "I", "P", "R", "S", "Y"],
  ["G", "O", "R", "R", "V", "W"],
  ["I", "P", "R", "R", "R", "Y"],
  ["N", "O", "O", "T", "U", "W"],
  ["O", "O", "O", "T", "T", "U"],
];

export const VOWELS = ["A", "E", "I", "O", "U"] as const;
export const HARSH_CONSONANTS = ["Q", "QU", "X", "Z", "J", "V", "K", "W"] as const;

export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleArray<T>(items: T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const SPECIAL_POOL: { type: SpecialTileType; weight: number }[] = [
  { type: "2L", weight: 20 },
  { type: "3L", weight: 10 },
  { type: "2W", weight: 12 },
  { type: "WILD", weight: 7 },
  { type: "EMBER", weight: 10 },
  { type: "FROST", weight: 10 },
  { type: "VOLT", weight: 10 },
  { type: "RUNE", weight: 10 },
  { type: "CURSED", weight: 6 },
];

function pickWeightedSpecial(rng: () => number): SpecialTileType {
  const total = SPECIAL_POOL.reduce((s, p) => s + p.weight, 0);
  let r = rng() * total;
  for (const item of SPECIAL_POOL) {
    r -= item.weight;
    if (r <= 0) return item.type;
  }
  return "2L";
}

export function generateBoard(
  seed: number,
  chaosLevel: ChaosLevel = "ARCANE"
): BoardTile[] {
  const rng = createSeededRng(seed);
  const diceOrder = shuffleArray([...FACTORY_DICE_5X5], rng);

  const tiles: BoardTile[] = diceOrder.map((die, index) => {
    const face = die[Math.floor(rng() * die.length)];
    return {
      index,
      row: Math.floor(index / 5),
      col: index % 5,
      letter: face,
      special: "none",
      status: null,
    };
  });

  // Guarantee healthy vowel balance (at least 6 vowels on 5x5)
  const vowelCount = tiles.filter((t) =>
    (VOWELS as readonly string[]).includes(t.letter)
  ).length;
  if (vowelCount < 6) {
    const consonants = tiles.filter(
      (t) => !(VOWELS as readonly string[]).includes(t.letter)
    );
    const chosen = shuffleArray(consonants, rng).slice(0, 6 - vowelCount);
    for (const tile of chosen) {
      tile.letter = VOWELS[Math.floor(rng() * VOWELS.length)];
    }
  }

  const specialCount =
    chaosLevel === "CLASSIC" ? 4 : chaosLevel === "ARCANE" ? 6 : 9;
  spawnSpecialTiles(tiles, specialCount, rng, chaosLevel !== "CLASSIC");

  return tiles;
}

export function spawnSpecialTiles(
  tiles: BoardTile[],
  count: number,
  rng: () => number = Math.random,
  includePortals = true
): BoardTile[] {
  const available = shuffleArray(
    tiles.filter((t) => t.special === "none"),
    rng
  );

  let remaining = Math.min(count, available.length);
  let cursor = 0;

  // Portals always spawn in linked pairs so they immediately create exciting cross-board jumps!
  if (includePortals && remaining >= 2 && rng() < 0.65) {
    // Pick two tiles not adjacent to each other if possible
    const first = available[cursor++];
    const farIdx = available.findIndex(
      (t, i) =>
        i >= cursor &&
        (Math.abs(t.row - first.row) > 1 || Math.abs(t.col - first.col) > 1)
    );
    if (farIdx !== -1) {
      const [second] = available.splice(farIdx, 1);
      first.special = "PORTAL";
      second.special = "PORTAL";
      remaining -= 2;
    } else {
      cursor--;
    }
  }

  while (remaining > 0 && cursor < available.length) {
    const tile = available[cursor++];
    tile.special = pickWeightedSpecial(rng);
    remaining--;
  }

  return tiles;
}

export function cloneBoard(board: BoardTile[]): BoardTile[] {
  return board.map((tile) => ({
    ...tile,
    status: tile.status ? { ...tile.status } : null,
  }));
}

export function scrambleBoardTiles(
  board: BoardTile[],
  rng: () => number = Math.random
): BoardTile[] {
  const shuffled = shuffleArray(cloneBoard(board), rng);
  return shuffled.map((tile, index) => ({
    ...tile,
    index,
    row: Math.floor(index / 5),
    col: index % 5,
  }));
}
