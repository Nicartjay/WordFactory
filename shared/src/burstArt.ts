/**
 * Which painted burst art each spell plays when it is cast. The sheets are transparent 5 x 5 flipbooks
 * (client/public/vfx/sheet-<name>.webp, made by scripts/generate-gemini-vfx-burst.mjs), 25 frames each so a burst
 * plays smoothly. A spell names a main sheet and an accent sheet, picked from what the spell is called and what its
 * card shows (Whirlwind Tempest is wind and leaves, Golden Age is coins and a starburst, Plughole is a whirlpool
 * that implodes ...). Two cards that share a vfxType no longer share a look.
 *
 * Plain data, no three.js, so the tests can check every relic has art and every sheet exists.
 */

export const BURST_SHEETS = [
  "wind", "ribbons", "whirlpool", "portal", "mirror", "rewind", "steam", "cards", "coins", "stardust",
  "runes", "dust", "slash", "marquee", "shockwave", "implode", "growth", "ash", "leaves", "rain",
  "venom", "notes", "confetti", "disco", "goo", "bubbles", "heartbeat", "cracks", "dragonfire", "blizzard",
  "emp", "speed", "starburst", "smoke", "bounce", "static",
] as const;
export type BurstSheetName = (typeof BURST_SHEETS)[number];

export interface SheetLook {
  /** "flat" lies on the tray like a decal; "billboard" faces the camera. */
  mode: "billboard" | "flat";
  /** World size of the quad (the tray frame is about 5 units wide). */
  size: number;
  /** Height above the tray for a billboard. */
  y: number;
  /** Seconds the flipbook plays for. */
  seconds: number;
  /** Colour of the light the burst throws on the table. */
  light: string;
}

/** How each sheet is drawn when it is the main layer of a spell. */
export const SHEET_LOOK: Record<BurstSheetName, SheetLook> = {
  wind: { mode: "flat", size: 5.4, y: 0, seconds: 1.7, light: "#cfe8ff" },
  ribbons: { mode: "billboard", size: 4.8, y: 1.3, seconds: 1.9, light: "#ff9fb0" },
  whirlpool: { mode: "flat", size: 5.2, y: 0, seconds: 1.9, light: "#7ec8ff" },
  portal: { mode: "billboard", size: 4.6, y: 1.4, seconds: 1.9, light: "#b48cff" },
  mirror: { mode: "billboard", size: 4.4, y: 1.5, seconds: 1.7, light: "#dfeaff" },
  rewind: { mode: "billboard", size: 4.4, y: 1.5, seconds: 1.8, light: "#ffd36b" },
  steam: { mode: "billboard", size: 4.6, y: 1.2, seconds: 2.0, light: "#e6f4e0" },
  cards: { mode: "billboard", size: 5.0, y: 1.4, seconds: 1.8, light: "#9fb4ff" },
  coins: { mode: "billboard", size: 4.8, y: 1.4, seconds: 1.8, light: "#ffd36b" },
  stardust: { mode: "billboard", size: 4.6, y: 1.3, seconds: 1.9, light: "#ffe9a8" },
  runes: { mode: "flat", size: 5.2, y: 0, seconds: 2.0, light: "#6fe8d0" },
  dust: { mode: "billboard", size: 3.8, y: 1.0, seconds: 1.7, light: "#d8c3a0" },
  slash: { mode: "billboard", size: 4.8, y: 1.5, seconds: 1.3, light: "#cdefff" },
  marquee: { mode: "flat", size: 5.2, y: 0, seconds: 2.0, light: "#ffd45a" },
  shockwave: { mode: "flat", size: 5.8, y: 0, seconds: 1.5, light: "#ffffff" },
  implode: { mode: "billboard", size: 4.0, y: 1.2, seconds: 1.5, light: "#ffffff" },
  growth: { mode: "billboard", size: 4.8, y: 1.2, seconds: 2.0, light: "#9be37a" },
  ash: { mode: "billboard", size: 4.4, y: 1.3, seconds: 2.0, light: "#c8a46a" },
  leaves: { mode: "billboard", size: 4.8, y: 1.3, seconds: 2.0, light: "#9be37a" },
  rain: { mode: "billboard", size: 5.0, y: 1.8, seconds: 1.9, light: "#8fc8ff" },
  venom: { mode: "billboard", size: 4.6, y: 1.2, seconds: 2.0, light: "#8dd35f" },
  notes: { mode: "billboard", size: 4.8, y: 1.5, seconds: 1.9, light: "#ffd45a" },
  confetti: { mode: "billboard", size: 5.2, y: 1.6, seconds: 1.9, light: "#ffb0e0" },
  disco: { mode: "billboard", size: 4.6, y: 1.8, seconds: 1.9, light: "#ffa0f0" },
  goo: { mode: "billboard", size: 4.0, y: 1.1, seconds: 1.8, light: "#ff9fcf" },
  bubbles: { mode: "billboard", size: 4.6, y: 1.4, seconds: 2.0, light: "#bfe9ff" },
  heartbeat: { mode: "billboard", size: 4.4, y: 1.4, seconds: 2.0, light: "#ff7a9a" },
  cracks: { mode: "flat", size: 5.4, y: 0, seconds: 1.9, light: "#ff9a3c" },
  dragonfire: { mode: "billboard", size: 5.4, y: 1.4, seconds: 1.7, light: "#ff8a2a" },
  blizzard: { mode: "billboard", size: 5.2, y: 1.5, seconds: 2.0, light: "#cfeaff" },
  emp: { mode: "flat", size: 5.2, y: 0, seconds: 1.5, light: "#9fd0ff" },
  speed: { mode: "billboard", size: 4.8, y: 1.5, seconds: 1.4, light: "#ffffff" },
  starburst: { mode: "billboard", size: 4.6, y: 1.8, seconds: 1.8, light: "#ffe27a" },
  smoke: { mode: "billboard", size: 4.8, y: 1.3, seconds: 2.0, light: "#a08cd0" },
  bounce: { mode: "billboard", size: 4.0, y: 1.2, seconds: 1.6, light: "#fff1a0" },
  static: { mode: "billboard", size: 4.4, y: 1.4, seconds: 1.4, light: "#bff6ff" },
};

/**
 * How far a sheet's effect reaches once it plays on a tray:
 *  - "sweep": a wall of it travels across the whole board (a breath of fire, a gust, a slash) and every cube it passes
 *    hops, leans away and flashes its colour;
 *  - "ring": it bursts out of the struck cube (or the middle) as a wave that crosses the whole board;
 *  - "pull": it gathers the board in toward the middle (whirlpools, portals, implosions);
 *  - "fill": it covers the board in patches that bloom one after another, with a soft wave through the cubes.
 */
export type SheetReach = "sweep" | "ring" | "pull" | "fill";

export const SHEET_REACH: Record<BurstSheetName, SheetReach> = {
  dragonfire: "sweep", slash: "sweep", wind: "sweep", blizzard: "sweep", speed: "sweep", leaves: "sweep",
  ribbons: "sweep", cards: "sweep",
  shockwave: "ring", emp: "ring", cracks: "ring", runes: "ring", marquee: "ring", heartbeat: "ring", disco: "ring",
  bounce: "ring", static: "ring", starburst: "ring", mirror: "ring",
  whirlpool: "pull", implode: "pull", portal: "pull", rewind: "pull",
  smoke: "fill", venom: "fill", steam: "fill", rain: "fill", bubbles: "fill", dust: "fill", ash: "fill", goo: "fill",
  growth: "fill", stardust: "fill", coins: "fill", confetti: "fill", notes: "fill",
};

export interface CardBurstArt {
  /** The big centrepiece. */
  main: BurstSheetName;
  /** A smaller accent that lands on each struck cube (or beside the centrepiece when no cube was struck). */
  accent: BurstSheetName;
  /**
   * "replace": the spell's own art stands in for the generic burst of its vfxType (the family look that dozens of
   * cards share). "add": the old 3D burst stays (lightning, meteor ...) and this art plays on top of it.
   */
  mode: "replace" | "add";
}

const r = (main: BurstSheetName, accent: BurstSheetName): CardBurstArt => ({ main, accent, mode: "replace" });
const a = (main: BurstSheetName, accent: BurstSheetName): CardBurstArt => ({ main, accent, mode: "add" });

export const CARD_BURST: Record<string, CardBurstArt> = {
  // ---- the first AOE relics: the ones with their own 3D burst keep it and gain art on top ----
  "081": r("dragonfire", "shockwave"),
  "082": a("blizzard", "stardust"),
  "084": a("emp", "static"),
  "085": r("venom", "static"),
  "086": r("wind", "leaves"),
  "087": a("cracks", "dust"),
  "089": r("notes", "shockwave"),
  "090": a("coins", "starburst"),
  "091": a("cracks", "dust"),
  "093": r("portal", "whirlpool"),
  "094": r("coins", "starburst"),
  "096": r("mirror", "marquee"),
  "097": r("speed", "starburst"),
  "098": r("coins", "confetti"),
  "099": r("implode", "whirlpool"),
  "100": a("starburst", "confetti"),

  // ---- board tricks that move cubes ----
  "101": r("bounce", "confetti"),
  "102": r("marquee", "notes"),
  "103": r("speed", "dust"),
  "104": r("coins", "marquee"),
  "105": r("confetti", "disco"),
  "106": r("wind", "marquee"),
  "107": r("rewind", "static"),
  "108": r("mirror", "disco"),
  "109": r("wind", "leaves"),
  "110": r("whirlpool", "leaves"),
  "111": r("stardust", "implode"),
  "112": r("runes", "smoke"),
  "113": r("runes", "starburst"),
  "114": r("steam", "bubbles"),
  "126": r("rewind", "whirlpool"),
  "127": r("runes", "wind"),
  "128": r("slash", "mirror"),
  "129": r("coins", "marquee"),
  "151": r("confetti", "steam"),
  "152": r("slash", "stardust"),
  "153": r("marquee", "growth"),
  "154": r("dust", "cracks"),
  "155": r("cracks", "growth"),
  "156": r("bubbles", "stardust"),
  "157": r("heartbeat", "starburst"),
  "158": r("notes", "disco"),
  "176": r("growth", "speed"),
  "177": r("whirlpool", "bubbles"),
  "178": r("rewind", "cards"),
  "179": r("speed", "slash"),
  "180": r("cards", "dust"),
  "181": r("whirlpool", "implode"),

  // ---- names on the tray ----
  "115": r("marquee", "starburst"),
  "116": r("mirror", "static"),
  "130": r("confetti", "marquee"),
  "131": r("notes", "cards"),
  "132": r("starburst", "marquee"),
  "159": r("leaves", "confetti"),
  "160": r("mirror", "bubbles"),
  "161": r("notes", "confetti"),
  "182": r("starburst", "confetti"),
  "183": r("wind", "notes"),

  // ---- trays that change size ----
  "117": r("implode", "dust"),
  "118": r("starburst", "growth"),
  "119": r("implode", "steam"),
  "120": r("shockwave", "confetti"),
  "121": r("disco", "bounce"),
  "133": r("emp", "implode"),
  "134": r("growth", "shockwave"),
  "136": r("coins", "disco"),
  "137": r("notes", "bounce"),
  "162": r("implode", "dust"),
  "163": r("coins", "starburst"),
  "164": r("growth", "cracks"),
  "184": r("starburst", "static"),
  "185": r("coins", "dust"),

  // ---- letters rewritten ----
  "122": r("ash", "dust"),
  "123": r("slash", "static"),
  "124": r("shockwave", "notes"),
  "125": r("smoke", "stardust"),
  "165": r("leaves", "steam"),
  "166": r("rain", "bubbles"),
  "167": r("venom", "leaves"),
  "186": r("mirror", "starburst"),
  "187": r("confetti", "heartbeat"),

  // ---- runes ----
  "135": r("portal", "confetti"),
  "188": r("portal", "rain"),
  "189": r("portal", "whirlpool"),

  // ---- looks and beats that last a while ----
  "138": r("bounce", "dust"),
  "139": r("notes", "confetti"),
  "140": r("venom", "goo"),
  "141": r("wind", "speed"),
  "142": r("bubbles", "steam"),
  "143": r("whirlpool", "rain"),
  "144": r("heartbeat", "shockwave"),
  "145": r("bounce", "confetti"),
  "146": r("mirror", "stardust"),
  "147": r("goo", "bubbles"),
  "148": r("disco", "notes"),
  "149": r("bubbles", "bounce"),
  "150": r("static", "emp"),
  "168": r("cards", "bounce"),
  "169": r("notes", "speed"),
  "170": r("confetti", "bounce"),
  "171": r("cards", "wind"),
  "172": r("steam", "bubbles"),
  "173": r("implode", "dust"),
  "174": r("cracks", "dust"),
  "175": r("smoke", "static"),
  "190": r("whirlpool", "wind"),
  "191": r("marquee", "notes"),
  "192": r("rain", "wind"),
  "193": r("ribbons", "notes"),
  "194": r("dust", "bubbles"),
  "195": r("bounce", "dust"),
  "196": r("dust", "cracks"),
  "197": r("disco", "ribbons"),
  "198": r("dust", "steam"),
  "199": r("confetti", "shockwave"),
  "200": r("bubbles", "stardust"),
};

/** The painted art of a spell, or undefined when it keeps the plain burst of its family. */
export function burstArtFor(cardId: string | undefined): CardBurstArt | undefined {
  return cardId ? CARD_BURST[cardId] : undefined;
}
