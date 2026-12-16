import { describe, expect, it } from "vitest";
import { CARD_CATALOG, CARD_MAP, drawRandomCardDefinition } from "../index.js";

describe("200 Yu-Gi-Oh Magic Card Catalog", () => {
  it("contains exactly 200 unique cards numbered 001 to 200 with unique names", () => {
    expect(CARD_CATALOG.length).toBe(200);
    expect(CARD_MAP.size).toBe(200);

    const names = new Set<string>();
    for (let i = 1; i <= 200; i++) {
      const expectedId = String(i).padStart(3, "0");
      const card = CARD_MAP.get(expectedId);
      expect(card, `Missing card ${expectedId}`).toBeDefined();
      expect(names.has(card!.name), `Duplicate name ${card!.name}`).toBe(false);
      names.add(card!.name);
      expect(card!.rarity).toBeGreaterThanOrEqual(1);
      expect(card!.rarity).toBeLessThanOrEqual(5);
      expect(card!.description.length).toBeGreaterThan(8);
      expect(card!.shortTag.length).toBeGreaterThan(2);
    }
  });

  it("covers all target scopes: SELF, SINGLE_ENEMY, ALL_ENEMIES, GLOBAL_ALL, and TRAP", () => {
    const scopes = new Set(CARD_CATALOG.map((c) => c.targetScope));
    expect(scopes.has("SELF")).toBe(true);
    expect(scopes.has("SINGLE_ENEMY")).toBe(true);
    expect(scopes.has("ALL_ENEMIES")).toBe(true);
    expect(scopes.has("GLOBAL_ALL")).toBe(true);
    expect(scopes.has("TRAP")).toBe(true);
  });

  it("draws only solo-compatible cards when hasOpponents is false", () => {
    for (let i = 0; i < 60; i++) {
      const drawn = drawRandomCardDefinition({
        wordLength: 5,
        combo: 3,
        hasOpponents: false,
      });
      expect(drawn.targetScope).not.toBe("SINGLE_ENEMY");
      expect(drawn.targetScope).not.toBe("ALL_ENEMIES");
    }
  });
});
