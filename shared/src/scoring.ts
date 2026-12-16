import type {
  ActiveStatusEffect,
  BoardTile,
  SpecialTileType,
} from "./types.js";

const LETTER_VALUES: Record<string, number> = {
  A: 1, E: 1, I: 1, O: 1, U: 1, L: 1, N: 1, S: 1, T: 1, R: 1,
  D: 2, G: 2,
  B: 3, C: 3, M: 3, P: 3,
  F: 4, H: 4, V: 4, W: 4, Y: 4,
  K: 5,
  J: 8, X: 8,
  Q: 10, QU: 10, Z: 10,
};

export function getLetterValue(letter: string): number {
  return LETTER_VALUES[letter.toUpperCase()] ?? 2;
}

export function getBaseLengthScore(length: number): number {
  if (length <= 2) return 6;
  if (length === 3) return 10;
  if (length === 4) return 18;
  if (length === 5) return 30;
  if (length === 6) return 48;
  if (length === 7) return 75;
  return 110 + (length - 8) * 28;
}

export function getComboMultiplier(combo: number, hyperFrenzy = false): number {
  const base =
    combo <= 1
      ? 1.0
      : combo === 2
      ? 1.2
      : combo === 3
      ? 1.4
      : combo === 4
      ? 1.65
      : combo === 5
      ? 1.9
      : combo === 6
      ? 2.2
      : 2.5;
  return hyperFrenzy ? Number((1 + (base - 1) * 2).toFixed(2)) : base;
}

export interface ScoreCalculationResult {
  points: number;
  basePoints: number;
  comboMultiplier: number;
  specialsUsed: SpecialTileType[];
  surgeGain: number;
  bonusCardDraws: number;
  guaranteedRarePlus: boolean;
  cursedBackfire: boolean;
  emberTriggered: boolean;
  frostTriggered: boolean;
}

export function calculateWordScore(params: {
  word: string;
  board: BoardTile[];
  path: number[];
  combo: number;
  activeEffects: ActiveStatusEffect[];
  now?: number;
}): ScoreCalculationResult {
  const { word, board, path, combo, activeEffects } = params;
  const now = params.now ?? Date.now();
  const len = word.length;
  const liveEffects = activeEffects.filter((e) => e.expiresAt > now);

  const hasEffect = (type: ActiveStatusEffect["type"]) =>
    liveEffects.some((e) => e.type === type);

  // Short-Word Hex: 3 and 4 letter words give 0 points
  if (hasEffect("SHORT_WORD_HEX") && len <= 4) {
    return {
      points: 0,
      basePoints: 0,
      comboMultiplier: 1,
      specialsUsed: [],
      surgeGain: 0,
      bonusCardDraws: 0,
      guaranteedRarePlus: false,
      cursedBackfire: false,
      emberTriggered: false,
      frostTriggered: false,
    };
  }

  let letterBonus = 0;
  let wordMult = 1;
  let bonusCardDraws = 0;
  let guaranteedRarePlus = false;
  let cursedBackfire = false;
  let emberTriggered = false;
  let frostTriggered = false;
  let voltBonusSurge = 0;
  const specialsUsed: SpecialTileType[] = [];

  for (const idx of path) {
    const tile = board[idx];
    if (!tile) continue;
    const val = getLetterValue(tile.letter);
    if (tile.special !== "none") specialsUsed.push(tile.special);

    switch (tile.special) {
      case "2L":
        letterBonus += val * 3;
        break;
      case "3L":
        letterBonus += val * 5;
        break;
      case "2W":
        wordMult *= 2;
        break;
      case "EMBER":
        letterBonus += 10;
        emberTriggered = true;
        break;
      case "FROST":
        letterBonus += 10;
        frostTriggered = true;
        break;
      case "VOLT":
        letterBonus += 8;
        voltBonusSurge += 25;
        guaranteedRarePlus = true;
        break;
      case "RUNE":
        bonusCardDraws += 1;
        break;
      case "PORTAL":
        letterBonus += 8;
        break;
      case "CURSED":
        if (len >= 5) {
          wordMult *= 1.5;
        } else if (len <= 3) {
          cursedBackfire = true;
        }
        break;
      default:
        letterBonus += val;
        break;
    }
  }

  const baseLength = getBaseLengthScore(len);
  const basePoints = baseLength + letterBonus;

  const hyperFrenzy = hasEffect("HYPER_FRENZY");
  const comboMultiplier = getComboMultiplier(combo, hyperFrenzy);

  let total = basePoints * wordMult * comboMultiplier;

  // Apply active card buff/debuff modifiers
  if (hasEffect("MIDAS_NEXT")) total *= 3;
  if (hasEffect("TWIN_ECHO")) total *= 2;
  if (hasEffect("DOUBLE_SCORE")) total *= 2;
  if (hasEffect("ADRENALINE")) total *= 1.5;
  if (hasEffect("FINAL_BARRIER")) total *= 1.5;
  // Zero Gravity flips the scoring: short words are worth double, long words half
  if (hasEffect("ZERO_GRAVITY") && total > 0) {
    if (len <= 4) total *= 2;
    else if (len >= 6) total *= 0.5;
  }
  if (hasEffect("LONGWORD_BONUS") && len >= 5) total += 30;
  if (hasEffect("BLOOD_MOON")) {
    if (len === 3) {
      total = -15;
    } else {
      total *= 2;
    }
  }
  if (hasEffect("HEAVY_TAX") && total > 0) total *= 0.5;
  if (hasEffect("SIREN_DECREE") && len < 5 && total > 0) total *= 0.5;
  if (hasEffect("SCORE_CAP_10") && total > 10) total = 10;

  const points = Math.round(total);
  const surgeGain = Math.min(
    100,
    18 + Math.max(0, len - 3) * 12 + combo * 6 + voltBonusSurge
  );

  return {
    points,
    basePoints,
    comboMultiplier,
    specialsUsed,
    surgeGain,
    bonusCardDraws,
    guaranteedRarePlus,
    cursedBackfire,
    emberTriggered,
    frostTriggered,
  };
}
