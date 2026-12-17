import { describe, expect, it } from "vitest";
import { boardSize, buildPreviewScript, CARD_CATALOG, CARD_MAP, type PreviewNames } from "../index.js";

const NAMES: PreviewNames = { caster: "Mira", rival: "Jonas", all: "MiraJonasPia" };
const card = (id: string) => {
  const c = CARD_MAP.get(id);
  if (!c) throw new Error(`no card ${id}`);
  return c;
};

describe("spellbook board preview scripts", () => {
  it("every card gets a playable film that starts on a classic 5x5 tray", () => {
    for (const c of CARD_CATALOG) {
      const script = buildPreviewScript(c, NAMES);
      expect(script.cardId).toBe(c.id);
      expect(script.frames.length).toBeGreaterThan(0);
      expect(script.frames[0].at).toBe(0);
      expect(boardSize(script.frames[0].board)).toBe(5);
      expect(script.durationMs).toBeGreaterThanOrEqual(2500);
      expect(script.durationMs).toBeLessThanOrEqual(12_000);
      expect(script.note.length).toBeGreaterThan(5);
      expect(script.vfx.type).toBe(c.vfxType);
      for (let i = 1; i < script.frames.length; i++) {
        expect(script.frames[i].at).toBeGreaterThanOrEqual(script.frames[i - 1].at);
      }
      for (const f of script.frames) {
        expect(f.at).toBeLessThanOrEqual(script.durationMs);
        const n = boardSize(f.board);
        expect(n * n).toBe(f.board.length);
        f.board.forEach((t, i) => {
          expect(t.index).toBe(i);
          expect(t.letter.length).toBeGreaterThan(0);
        });
      }
      for (const look of script.looks) expect(look.to).toBeLessThanOrEqual(script.durationMs);
    }
  });

  it("plays the same way every time", () => {
    for (const id of ["016", "101", "129", "137", "159", "180", "192"]) {
      const a = buildPreviewScript(card(id), NAMES);
      const b = buildPreviewScript(card(id), NAMES);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    }
  });

  it("a rearranger moves letters and leaves them where they land", () => {
    const script = buildPreviewScript(card("107"), NAMES); // Backwards Day
    const first = script.frames[0].board.map((t) => t.letter);
    const last = script.frames[script.frames.length - 1].board.map((t) => t.letter);
    expect(last).toEqual([...first].reverse());
    expect(script.frames.some((f) => f.tumble)).toBe(true);
  });

  it("a name card writes the caster's name across the tray, then gives the letters back", () => {
    const script = buildPreviewScript(card("115"), NAMES); // Name in Lights
    const original = script.frames[0].board.map((t) => t.letter).join("");
    const written = script.frames.find((f) => f.at > 0)!;
    const typed = written.board.map((t) => t.letter).join("");
    expect(typed.startsWith("MIRAMIRAMIRA")).toBe(true);
    const last = script.frames[script.frames.length - 1].board.map((t) => t.letter).join("");
    expect(last).toBe(original);
  });

  it("Banana Republic writes BANANA and Hall of Names writes every seat", () => {
    const banana = buildPreviewScript(card("159"), NAMES).frames.find((f) => f.at > 0)!;
    expect(banana.board.map((t) => t.letter).join("").startsWith("BANANABANANA")).toBe(true);
    const hall = buildPreviewScript(card("132"), NAMES).frames.find((f) => f.at > 0)!;
    expect(hall.board.map((t) => t.letter).join("").startsWith("MIRAJONASPIA")).toBe(true);
  });

  it("resize cards visit their sizes and return to 5x5", () => {
    const pocket = buildPreviewScript(card("117"), NAMES); // Pocket Tray 2x2
    const sizes = pocket.frames.map((f) => boardSize(f.board));
    expect(sizes).toContain(2);
    expect(sizes[sizes.length - 1]).toBe(5);

    const growing = buildPreviewScript(card("164"), NAMES); // Growing Pains 2..10
    const walked = growing.frames.map((f) => boardSize(f.board));
    expect(Math.max(...walked)).toBe(10);
    expect(Math.min(...walked)).toBe(2);
    expect(walked[walked.length - 1]).toBe(5);
    expect(growing.durationMs).toBeLessThanOrEqual(12_000);
  });

  it("beat movers keep moving the letters while they last", () => {
    for (const id of ["138", "139", "140", "141", "168", "169", "170", "171", "190", "191"]) {
      const script = buildPreviewScript(card(id), NAMES);
      expect(script.frames.length).toBeGreaterThanOrEqual(4);
      expect(script.looks.length).toBe(1);
    }
  });

  it("look cards switch on a tray, cube or screen look and leave the letters alone", () => {
    for (const id of ["142", "147", "150", "172", "192", "197"]) {
      const script = buildPreviewScript(card(id), NAMES);
      expect(script.looks.length).toBe(1);
      expect(script.frames.length).toBe(1);
    }
  });

  it("portal cards put linked portals on the tray and take them away", () => {
    const script = buildPreviewScript(card("189"), NAMES); // Wormhole Weekend, 16 portals
    const count = (board: { special: string }[]) => board.filter((t) => t.special === "PORTAL").length;
    const before = count(script.frames[0].board);
    const mid = script.frames.find((f) => f.at > 0)!;
    expect(count(mid.board)).toBeGreaterThanOrEqual(before + 2);
    expect((count(mid.board) - before) % 2).toBe(0);
    // the portals the spell made are gone; the ones the tray started with are untouched
    expect(count(script.frames[script.frames.length - 1].board)).toBe(before);
  });

  it("tile status cards mark cubes and clear them again", () => {
    const script = buildPreviewScript(card("029"), NAMES); // Glacial Prison
    const marked = script.frames.find((f) => f.board.some((t) => t.status?.type === "FROZEN"));
    expect(marked).toBeDefined();
    expect(script.frames[script.frames.length - 1].board.some((t) => t.status)).toBe(false);
  });

  it("purge and cleanse cards start with something to clean", () => {
    for (const id of ["017", "057", "065"]) {
      const script = buildPreviewScript(card(id), NAMES);
      const start = script.frames[0].board;
      expect(start.some((t) => t.status || t.special === "CURSED")).toBe(true);
      const end = script.frames[script.frames.length - 1].board;
      expect(end.some((t) => t.status || t.special === "CURSED")).toBe(false);
    }
  });

  it("a score-only card changes nothing on the tray", () => {
    const script = buildPreviewScript(card("003"), NAMES); // Golden Lexicon
    expect(script.frames.length).toBe(1);
    expect(script.looks.length).toBe(0);
  });
});
