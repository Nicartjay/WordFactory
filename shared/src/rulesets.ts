import type { Ruleset } from "./types.js";

/** Spell cards are in play (Magic and Board Chaos); Classic is a pure word game. */
export function rulesetHasSpells(ruleset: Ruleset): boolean {
  return ruleset !== "CLASSIC";
}

/** Board Chaos: spells may only reshape trays, never touch a score, combo or word value. */
export function isBoardOnlyRuleset(ruleset: Ruleset): boolean {
  return ruleset === "BOARD_CHAOS";
}

/**
 * Core cards (001-100) that never move a score, a combo or a word's value.
 * Everything else in the core set (gold, steals, drains, multipliers, bonus-point traps, scoring
 * cubes, combo tricks) is left out of Board Chaos. Chaos relics (101-200) are all score-free.
 */
const BOARD_ONLY_CORE_IDS: ReadonlySet<string> = new Set([
  // Self: tray tinkering and word rules
  "009", "013", "014", "016", "018", "019", "020", "021", "023", "026",
  // Single-rival curses that only bend the tray
  "029", "030", "031", "032", "033", "034", "035", "037", "038", "039", "040", "041", "042",
  "045", "048", "051", "053", "054",
  // Quick plays
  "059", "061", "062", "066",
  // Traps that only react to spells
  "069", "071", "074", "076", "077", "078",
  // Rival-wide relics
  "081", "082", "083", "085", "086",
  // Global relics
  "091", "093", "096",
]);

export function isBoardOnlyCard(card: { id: string }): boolean {
  return Number(card.id) > 100 || BOARD_ONLY_CORE_IDS.has(card.id);
}
