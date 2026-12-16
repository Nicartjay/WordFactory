import { describe, expect, it } from "vitest";
import {
  CARD_CATALOG,
  drawRandomCardDefinition,
  generateBoard,
  isBoardOnlyCard,
  isBoardOnlyRuleset,
  rulesetHasSpells,
} from "../index.js";

/** Params and effect keys that pay, steal, drain, multiply or otherwise move points or combo. */
const SCORE_PARAMS = ["amount", "bonusScore", "fallbackScore", "gain", "drain", "perEnemy", "winnerPts", "consolation", "perVowel", "base", "perWord", "jackpot", "ratio", "fraction", "bonusPerStack", "pullRatio", "comboAdd"];
const SCORE_EFFECTS = new Set([
  "GAIN_SCORE", "SCORE_PER_WORD", "RANDOM_SCORE", "SCORE_PER_VOWEL", "STEAL_SCORE", "STEAL_RUNES",
  "TARGET_BREAK_COMBO", "CLONE_BEST_WORD", "ADD_COMBO", "BOOST_COMBO_WINDOW", "SPARK_BOLT", "STEAL_FROM_LEADER",
  "LUCKY_COIN", "AOE_ENEMIES_EMP", "AOE_ENEMIES_METEOR", "AOE_ENEMIES_CHAIN_LIGHTNING", "AOE_ENEMIES_TITHE",
  "GLOBAL_LOTTERY", "GLOBAL_EQUILIBRIUM", "GLOBAL_SUPERNOVA", "RITUAL_MYTHIC", "TARGET_CLEAR_INPUT",
  "EXTEND_BUFFS", "SELF_CLEANSE", "SELF_PURGE_TO_GOLD", "UPGRADE_RUNES",
  "SELF_RANDOM_SPECIALS", "GLOBAL_GOLD_RUSH", "TARGET_LEECH", "TRAP_SOLEMN_COUNTER", "TRAP_MAGIC_CYLINDER",
  "TRAP_BOUNTY_SNARE", "TRAP_PHOENIX_WARD", "TRAP_VENGEANCE", "TRAP_FINAL_BARRIER",
]);
/** Cubes that add points to a word. WILD (any letter) and PORTAL (a teleport link) are board tricks, not bonuses. */
const SCORING_CUBES = new Set(["2L", "3L", "2W", "EMBER", "FROST", "VOLT", "RUNE", "CURSED"]);
const SCORE_STATUSES = new Set([
  "MIDAS_NEXT", "TWIN_ECHO", "DOUBLE_SCORE", "LONGWORD_BONUS", "HEAVY_TAX", "SHORT_WORD_HEX", "SCORE_CAP_10",
  "SIREN_DECREE", "BLOOD_MOON", "ZERO_GRAVITY", "HYPER_FRENZY", "GAMBLE_RUSH", "COMBO_ANCHOR", "ADRENALINE",
  "WORD_LEECH", "FINAL_BARRIER",
]);

describe("Board Chaos ruleset", () => {
  it("is a spell ruleset that is board-only, while Classic has no spells", () => {
    expect(rulesetHasSpells("MAGIC")).toBe(true);
    expect(rulesetHasSpells("BOARD_CHAOS")).toBe(true);
    expect(rulesetHasSpells("CLASSIC")).toBe(false);
    expect(isBoardOnlyRuleset("BOARD_CHAOS")).toBe(true);
    expect(isBoardOnlyRuleset("MAGIC")).toBe(false);
  });

  it("admits every chaos relic and a real slice of the core set, but no score card", () => {
    const allowed = CARD_CATALOG.filter(isBoardOnlyCard);
    expect(allowed.length).toBeGreaterThanOrEqual(80);
    expect(CARD_CATALOG.filter((c) => Number(c.id) > 100).every(isBoardOnlyCard)).toBe(true);
    for (const card of allowed) {
      expect(SCORE_EFFECTS.has(card.effectKey), `${card.id} ${card.name} ${card.effectKey}`).toBe(false);
      const cube = card.params.special as string | undefined;
      if (cube) expect(SCORING_CUBES.has(cube), `${card.id} ${card.name} cube ${cube}`).toBe(false);
      const status = card.params.status as string | undefined;
      if (status) expect(SCORE_STATUSES.has(status), `${card.id} ${card.name} ${status}`).toBe(false);
      // Chaos relics (101+) reuse names like "ratio" for tray maths and are proven score-free in effectEngine.test.ts
      if (Number(card.id) > 100) continue;
      for (const key of SCORE_PARAMS) {
        expect(card.params[key], `${card.id} ${card.name} param ${key}`).toBeUndefined();
      }
    }
  });

  it("keeps the well-known score cards out", () => {
    for (const id of ["001", "002", "003", "004", "044", "060", "070", "072", "075", "079", "080", "090", "092", "098", "100"]) {
      expect(isBoardOnlyCard({ id }), id).toBe(false);
    }
  });

  it("only ever draws score-free cards when boardOnly is set, with or without rivals", () => {
    let seed = 7;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 800; i++) {
      const card = drawRandomCardDefinition({
        boardOnly: true,
        hasOpponents: i % 2 === 0,
        wordLength: 3 + (i % 6),
        minRarity: i % 7 === 0 ? 4 : 1,
        rng,
      });
      expect(isBoardOnlyCard(card), `${card.id} ${card.name}`).toBe(true);
    }
  });

  it("still deals special cubes on the starting tray", () => {
    const board = generateBoard(99, "ARCANE", "BOARD_CHAOS");
    expect(board.some((t) => t.special !== "none")).toBe(true);
    expect(generateBoard(99, "ARCANE", "CLASSIC").every((t) => t.special === "none")).toBe(true);
  });
});
