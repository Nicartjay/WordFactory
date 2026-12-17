import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CARD_CATALOG } from "../cards.js";
import { BURST_SHEETS, CARD_BURST, SHEET_LOOK, SHEET_REACH, burstArtFor } from "../burstArt.js";

const VFX_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../../client/public/vfx");
const relics = CARD_CATALOG.filter((c) => Number(c.id) >= 81);

describe("burst art table", () => {
  it("only names real cards and real sheets", () => {
    const ids = new Set(CARD_CATALOG.map((c) => c.id));
    const sheets = new Set<string>(BURST_SHEETS);
    for (const [id, art] of Object.entries(CARD_BURST)) {
      expect(ids.has(id), `card ${id}`).toBe(true);
      expect(sheets.has(art.main), `${id} main ${art.main}`).toBe(true);
      expect(sheets.has(art.accent), `${id} accent ${art.accent}`).toBe(true);
      expect(art.main, `${id} uses one sheet twice`).not.toBe(art.accent);
    }
  });

  it("every sheet has a look, and every sheet file ships next to the game", () => {
    for (const name of BURST_SHEETS) {
      expect(SHEET_LOOK[name], name).toBeDefined();
      expect(SHEET_LOOK[name].seconds, name).toBeGreaterThan(0.8);
      expect(existsSync(join(VFX_DIR, `sheet-${name}.webp`)), `sheet-${name}.webp is missing`).toBe(true);
    }
  });

  it("every chaos relic (#101-#200) has art of its own, apart from the pure screen filters", () => {
    // the cards whose whole effect is a filter over the page or a lasting cube look still get a burst when cast
    const missing = relics.filter((c) => Number(c.id) >= 101 && !burstArtFor(c.id)).map((c) => `${c.id} ${c.name}`);
    expect(missing).toEqual([]);
  });

  it("the cards that share a burst family no longer share a look", () => {
    const families = new Map<string, Set<string>>();
    for (const card of relics) {
      const art = burstArtFor(card.id);
      if (!art || art.mode !== "replace") continue;
      const key = `${card.vfxType}`;
      (families.get(key) ?? families.set(key, new Set()).get(key)!).add(`${art.main}+${art.accent}`);
    }
    const count = (cards: string[]) => new Set(cards.map((id) => `${CARD_BURST[id].main}+${CARD_BURST[id].accent}`)).size;
    // the 31 VORTEX cards used one swirl: now almost every one has its own pair
    const vortex = relics.filter((c) => c.vfxType === "VORTEX" && burstArtFor(c.id)).map((c) => c.id);
    expect(vortex.length).toBeGreaterThan(25);
    expect(count(vortex) / vortex.length).toBeGreaterThan(0.8);
    const prism = relics.filter((c) => c.vfxType === "PRISM" && burstArtFor(c.id)).map((c) => c.id);
    expect(count(prism) / prism.length).toBeGreaterThan(0.8);
    const quake = relics.filter((c) => c.vfxType === "QUAKE" && burstArtFor(c.id)).map((c) => c.id);
    expect(count(quake) / quake.length).toBeGreaterThan(0.8);
  });

  it("every sheet is used by at least one card", () => {
    const used = new Set<string>();
    for (const art of Object.values(CARD_BURST)) {
      used.add(art.main);
      used.add(art.accent);
    }
    expect(BURST_SHEETS.filter((n) => !used.has(n))).toEqual([]);
  });

  it("a card with no entry keeps the plain burst of its family", () => {
    expect(burstArtFor("001")).toBeUndefined();
    expect(burstArtFor(undefined)).toBeUndefined();
  });

  it("every sheet says how far it reaches over the tray", () => {
    for (const sheet of BURST_SHEETS) expect(SHEET_REACH[sheet], sheet).toBeDefined();
    const reaches = new Set(Object.values(SHEET_REACH));
    expect(reaches).toEqual(new Set(["sweep", "ring", "pull", "fill"]));
  });
});
