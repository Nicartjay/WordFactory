import { describe, expect, it } from "vitest";
import {
  calculateWordScore,
  computeMatchAwards,
  generateBoard,
  type PlayerFinalSummary,
} from "../index.js";

describe("Scoring & MVP Superlative Awards", () => {
  it("applies special cube multipliers, combos, and active magic buffs accurately", () => {
    const board = generateBoard(42, "CLASSIC");
    board[0].letter = "Q";
    board[0].special = "2W";
    board[1].letter = "U";
    board[1].special = "none";
    board[2].letter = "E";
    board[2].special = "3L";
    board[3].letter = "E";
    board[3].special = "none";
    board[4].letter = "N";
    board[4].special = "RUNE";

    const normal = calculateWordScore({
      word: "QUEEN",
      board,
      path: [0, 1, 2, 3, 4],
      combo: 1,
      activeEffects: [],
    });

    const midasCombo = calculateWordScore({
      word: "QUEEN",
      board,
      path: [0, 1, 2, 3, 4],
      combo: 4,
      activeEffects: [
        {
          id: "e1",
          type: "MIDAS_NEXT",
          label: "3x Next",
          isDebuff: false,
          expiresAt: Date.now() + 10000,
          charges: 1,
        },
      ],
    });

    expect(normal.bonusCardDraws).toBe(1);
    expect(midasCombo.points).toBeGreaterThan(normal.points * 4);
  });

  it("computes MVP, Archmage, Master Saboteur, Grand Lexicographer, and Combo Demon awards", () => {
    const rankings: PlayerFinalSummary[] = [
      {
        id: "p1",
        name: "Aria",
        avatar: "arcanist",
        isBot: false,
        rank: 1,
        score: 820,
        words: [],
        stats: {
          wordsFound: 22,
          longestWord: "QUARTZITE",
          bestWord: "QUARTZITE",
          bestWordScore: 240,
          magicCast: 5,
          cursesLanded: 2,
          spellsBlocked: 3,
          trapsTriggered: 2,
          maxCombo: 6,
          distractionsSent: 2,
        },
      },
      {
        id: "p2",
        name: "Vex",
        avatar: "dragonlord",
        isBot: true,
        rank: 2,
        score: 640,
        words: [],
        stats: {
          wordsFound: 17,
          longestWord: "MAGIC",
          bestWord: "MAGIC",
          bestWordScore: 95,
          magicCast: 11,
          cursesLanded: 8,
          spellsBlocked: 1,
          trapsTriggered: 0,
          maxCombo: 3,
          distractionsSent: 4,
        },
      },
    ];

    const awards = computeMatchAwards(rankings);
    const byId = new Map(awards.map((a) => [a.id, a]));
    expect(byId.get("mvp")?.playerId).toBe("p1");
    expect(byId.get("archmage")?.playerId).toBe("p2");
    expect(byId.get("saboteur")?.playerId).toBe("p2");
    expect(byId.get("lexicographer")?.playerId).toBe("p1");
    expect(byId.get("combo_demon")?.playerId).toBe("p1");
    expect(byId.get("untouchable")?.playerId).toBe("p1");
  });

  it("generates pure plain letter cubes in CLASSIC ruleset and special cubes in MAGIC ruleset", () => {
    const classicBoard = generateBoard(1234, "MAYHEM", "CLASSIC");
    expect(classicBoard).toHaveLength(25);
    expect(classicBoard.every((t) => t.special === "none" && t.status === null)).toBe(true);

    const magicBoard = generateBoard(1234, "ARCANE", "MAGIC");
    expect(magicBoard).toHaveLength(25);
    expect(magicBoard.some((t) => t.special !== "none")).toBe(true);
  });
});
