import type {
  BoardTile,
  CardDefinition,
  PlayerStatusEffectType,
  SpecialTileType,
  TileStatusType,
  VfxType,
} from "./types.js";
import {
  boardSize,
  cloneBoard,
  createSeededRng,
  DEFAULT_BOARD_SIZE,
  generateBoard,
  scrambleBoardTiles,
  shuffleArray,
  VOWELS,
} from "./dice.js";
import {
  applyBoardOp,
  changedTiles,
  harshLetter,
  lettersOnly,
  MAX_BOARD_SIZE,
  MIN_BOARD_SIZE,
  mirrorCopyPick,
  mutatedLetter,
  nextLetter,
  randomConsonant,
  randomVowel,
  repeatText,
  resizeBoard,
  restoreRewrittenLetters,
  rewriteLetters,
  stampMotion,
  type ChaosBoardOp,
} from "./chaos.js";
import { flavorForCard } from "./cubeMotion.js";

/**
 * What a card does to a tray, written as a short film: a list of board snapshots on a timeline, plus the looks
 * (tray sway, screen filter, aura ...) that are switched on for a while. The spellbook plays it back on a real
 * 3D tray so a player can see a spell before it is ever cast on them.
 *
 * It follows the server's effect handlers step for step, but it is pure and seeded, so a card always plays
 * the same way and the whole catalogue can be tested. Every time in a script is milliseconds from its start;
 * the player adds the real clock when it plays (cube statuses carry relative `expiresAt` stamps for that).
 */

export interface PreviewFrame {
  /** Milliseconds from the start of the film. */
  at: number;
  /** The whole tray from this moment on. */
  board: BoardTile[];
  /** True when the tray should tumble (a shuffle, rotation or re-roll), like the real game's shuffle shake. */
  tumble: boolean;
}

export interface PreviewLook {
  type: PlayerStatusEffectType;
  label: string;
  isDebuff: boolean;
  from: number;
  to: number;
}

export interface PreviewNames {
  /** The player reading the book: the caster in the film. */
  caster: string;
  /** A stand-in rival, for the cards that write the victim's own or the next seat's name. */
  rival: string;
  /** Every seat joined together, for Hall of Names. */
  all: string;
}

export interface PreviewScript {
  cardId: string;
  /** When the film ends and the spellbook turns back to the card. */
  durationMs: number;
  frames: PreviewFrame[];
  looks: PreviewLook[];
  /** An Aegis-style shield dome is up between these times (null when there is none). */
  shield: { from: number; to: number } | null;
  /** A glowing word path over these cubes between these times (the Oracle's Vision). */
  path: { tiles: number[]; from: number; to: number } | null;
  vfx: { type: VfxType; at: number; hostile: boolean; tiles: number[] };
  /** Whose tray the film shows. */
  viewpoint: string;
  /** One plain line on what lasts and what comes back. */
  note: string;
}

const LEAD = 900;
const TAIL = 900;
const HOLD = 3000;
const FAR = 120_000;
const DECOY_LETTERS = "ABCDEFGHJKLMNOPRSTUVWXYZ";
const HIGH_RUNES: SpecialTileType[] = ["2W", "3L", "WILD", "VOLT", "RUNE"];
const GOOD_RUNES: SpecialTileType[] = ["2L", "3L", "2W", "VOLT", "RUNE", "EMBER", "FROST"];
/** Statuses that visibly change the tray or the picture; every other status shows as a glow around the tray. */
const VISUAL_STATUSES: ReadonlySet<string> = new Set([
  "FLIP_180",
  "MIRROR_X",
  "GYRO_SPIN",
  "CAROUSEL_90",
  "FOG_SCREEN",
  "ECLIPSE",
  "ZERO_GRAVITY",
  "BLOOD_MOON",
]);
const BEAT_STATUSES: ReadonlySet<string> = new Set([
  "LETTER_HOP",
  "MUSICAL_CHAIRS",
  "LETTER_MUTATE",
  "BOARD_TWIRL",
  "TRAY_FLIPFLOP",
  "ROW_RUMBA",
  "CONGA_LINE",
  "RIFFLE_HOUR",
  "ROUNDABOUT",
]);

const NOTE = {
  stays: "Letters stay where they land.",
  returns: "Everything snaps back when the spell runs out.",
  beat: "The letters keep moving on the beat.",
  look: "Only the picture changes. The letters stay put.",
  aura: "The glow around the tray shows the spell is working. The cubes stay as they are.",
  cubes: "The marked cubes recover on their own.",
  runes: "Runes stay on the cubes they land on.",
  none: "The cubes do not change: this spell works on scores, cards and combos.",
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const isVowelLetter = (letter: string) => (VOWELS as readonly string[]).includes(letter);

function num(card: CardDefinition, key: string, fallback: number): number {
  const v = card.params[key];
  return typeof v === "number" ? v : typeof v === "string" && v !== "" && Number.isFinite(Number(v)) ? Number(v) : fallback;
}

function viewpointFor(card: CardDefinition): string {
  switch (card.targetScope) {
    case "SELF":
      return "Your tray";
    case "SINGLE_ENEMY":
      return "The leader's tray";
    case "ALL_ENEMIES":
      return "Every rival's tray";
    case "GLOBAL_ALL":
      return "Every tray at the table";
    default:
      return "When the trap springs";
  }
}

export function buildPreviewScript(card: CardDefinition, names: PreviewNames): PreviewScript {
  const seed = (Number(card.id) || 1) * 7919 + 4217;
  const rng = createSeededRng(seed);
  const base = generateBoard(seed, "ARCANE", "MAGIC", DEFAULT_BOARD_SIZE);

  const frames: PreviewFrame[] = [];
  const looks: PreviewLook[] = [];
  let current = base;
  let shield: PreviewScript["shield"] = null;
  let path: PreviewScript["path"] = null;
  let note: string = NOTE.none;
  let vfxTiles: number[] = [];
  let end = LEAD + 1800;

  const push = (at: number, board: BoardTile[], tumble = false) => {
    current = board;
    frames.push({ at, board: cloneBoard(board), tumble });
    end = Math.max(end, at);
  };
  push(0, cloneBoard(base));

  /** Edits a copy of the tray as it stands and keeps the result as the next frame. */
  const mutate = (at: number, edit: (board: BoardTile[]) => void, tumble = false) => {
    const next = cloneBoard(current);
    edit(next);
    push(at, next, tumble);
  };

  const addLook = (type: PlayerStatusEffectType, life: number, label = card.name, isDebuff = card.targetScope !== "SELF") => {
    looks.push({ type, label, isDebuff, from: LEAD, to: LEAD + life });
    end = Math.max(end, LEAD + life);
  };

  /** The choreography this card plays on the cubes it moves or changes (see cubeMotion.ts). */
  const flavor = flavorForCard(card);

  const plainTiles = (board: BoardTile[]) => board.filter((t) => t.special === "none" && !t.status);

  /** Marks cubes with a status now and clears them (with the sky-drop for smashed cubes) when it runs out. */
  const hitTiles = (type: TileStatusType, count: number, ms: number, prefer?: (t: BoardTile) => boolean): number[] => {
    const life = clamp(ms, 3200, 6000);
    let pool = shuffleArray(current.filter((t) => !t.status), rng);
    if (prefer) pool = [...pool.filter(prefer), ...pool.filter((t) => !prefer(t))];
    const picks = pool.slice(0, Math.max(0, count)).map((t) => t.index);
    if (picks.length === 0) return [];
    mutate(LEAD, (board) => {
      for (const i of picks) {
        board[i].status = {
          type,
          expiresAt: LEAD + life,
          decoyLetter:
            type === "DECOY" || type === "GLITCHED" ? DECOY_LETTERS[Math.floor(rng() * DECOY_LETTERS.length)] : undefined,
        };
        if (type === "BLASTED" && board[i].special === "EMBER") board[i].special = "none";
      }
    });
    mutate(LEAD + life, (board) => {
      for (const i of picks) {
        if (board[i].status?.type === "BLASTED") {
          board[i].skyDropSeq = (board[i].skyDropSeq ?? 0) + 1;
          board[i].special = "none";
        }
        board[i].status = null;
      }
    });
    note = NOTE.cubes;
    return picks;
  };

  /** Writes new letters for a while (names, rewrites) and puts the old ones back when the spell ends. */
  const rewriteFor = (pick: (tile: BoardTile, position: number) => string | null, life: number): number[] => {
    let changed: number[] = [];
    mutate(
      LEAD,
      (board) => {
        changed = rewriteLetters(board, pick, LEAD, life, flavor);
      },
      false
    );
    mutate(LEAD + life, (board) => {
      restoreRewrittenLetters(board, LEAD + life, true);
    });
    note = NOTE.returns;
    return changed;
  };

  /** One beat of Letter Hopscotch, Musical Chairs, Twist and Shout ... exactly what the server does each tick. */
  const beat = (status: string, board: BoardTile[]): { board: BoardTile[]; tumble: boolean } => {
    const total = board.length;
    const op = (name: ChaosBoardOp, options?: { count?: number }) => applyBoardOp(board, name, rng, { ...options, flavor });
    switch (status) {
      case "LETTER_HOP": {
        // the swapped cubes fly to their new squares (flightFrom), exactly as they do at the table
        return { board: op("SWAP_PAIRS", { count: Math.max(2, Math.round(total / 8)) }), tumble: false };
      }
      case "MUSICAL_CHAIRS":
        return { board: op("SHIFT_ONE"), tumble: true };
      case "BOARD_TWIRL":
        return { board: op("ROTATE_CW"), tumble: true };
      case "TRAY_FLIPFLOP":
        return { board: op("FLIP_UD"), tumble: true };
      case "ROW_RUMBA":
        return { board: op("ROW_SLIDE"), tumble: true };
      case "CONGA_LINE":
        return { board: op("COL_SLIDE"), tumble: true };
      case "RIFFLE_HOUR":
        return { board: op("RIFFLE"), tumble: true };
      case "ROUNDABOUT":
        return { board: op("RINGS_SPIN"), tumble: true };
      default: {
        // LETTER_MUTATE: a few cubes turn into new letters
        const next = cloneBoard(board);
        for (const t of shuffleArray(next, rng).slice(0, Math.max(2, Math.round(total / 8)))) {
          t.letter = mutatedLetter(t.index, rng);
          t.skyDropSeq = (t.skyDropSeq ?? 0) + 1;
          stampMotion(next, [t.index], flavor ?? "MUTATION");
        }
        return { board: next, tumble: false };
      }
    }
  };

  const statusName = String(card.params.status ?? "") as PlayerStatusEffectType;

  switch (card.effectKey) {
    // ---- a status that lasts a while: auras, tray sways, cube looks, screen filters, beat movers ----
    case "SELF_STATUS":
    case "TARGET_STATUS":
    case "AOE_ENEMIES_STATUS":
    case "GLOBAL_STATUS":
    case "CHAOS_STATUS": {
      const ms = num(card, "durationMs", 7000);
      const isBeat = BEAT_STATUSES.has(statusName);
      const life = isBeat ? clamp(ms, 5200, 7600) : clamp(ms, 4000, 6500);
      const debuff = card.effectKey === "SELF_STATUS" ? false : card.effectKey === "GLOBAL_STATUS" ? statusName === "ZERO_GRAVITY" || statusName === "CAROUSEL_90" : true;
      if (statusName === "SHIELD") shield = { from: LEAD, to: LEAD + life };
      else addLook(statusName, life, String(card.params.label ?? card.name), debuff);
      const chaos = Number(card.id) > 100;
      note = isBeat ? NOTE.beat : chaos || VISUAL_STATUSES.has(statusName) ? NOTE.look : NOTE.aura;

      if (isBeat) {
        const stepMs = clamp(num(card, "stepMs", 1500), 900, 2600);
        for (let t = LEAD + stepMs; t < LEAD + life - 200; t += stepMs) {
          const out = beat(statusName, current);
          push(t, out.board, out.tumble);
        }
        note = NOTE.beat;
      }
      const disable = num(card, "disableCount", 0);
      if (disable > 0) hitTiles("DISABLED", disable, Math.min(ms, 6500));
      const glitch = num(card, "glitchCount", 0);
      if (glitch > 0) hitTiles("GLITCHED", glitch, ms);
      const swaps = num(card, "swapCount", 0);
      if (swaps > 0) {
        const picks = shuffleArray(current.filter((t) => !t.status), rng).slice(0, swaps).map((t) => t.index);
        mutate(LEAD, (board) => {
          for (const i of picks) {
            board[i].letter = mutatedLetter(i, rng);
            board[i].skyDropSeq = (board[i].skyDropSeq ?? 0) + 1;
          }
        });
        vfxTiles = picks;
        note = NOTE.stays;
      }
      break;
    }

    // ---- cubes marked with a status ----
    case "TARGET_TILE_STATUS":
    case "AOE_ENEMIES_TILE_STATUS":
      vfxTiles = hitTiles(card.params.tileStatus as TileStatusType, num(card, "count", 4), num(card, "durationMs", 6000));
      break;

    case "TARGET_PETRIFY_CROSS": {
      const life = clamp(num(card, "durationMs", 5500), 3200, 6000);
      const cross = [7, 11, 12, 13, 17];
      mutate(LEAD, (board) => {
        for (const i of cross) board[i].status = { type: "PETRIFIED", expiresAt: LEAD + life };
      });
      mutate(LEAD + life, (board) => {
        for (const i of cross) board[i].status = null;
      });
      vfxTiles = cross;
      note = NOTE.cubes;
      break;
    }

    case "SPARK_BOLT":
      vfxTiles = hitTiles("STATIC", 3, 4500);
      break;
    case "TRAP_ICE_MIRROR":
      vfxTiles = hitTiles("FROZEN", num(card, "freezeCount", 4), 6000);
      break;
    case "TARGET_BREAK_COMBO":
      vfxTiles = hitTiles("DISABLED", num(card, "disableCount", 2), num(card, "durationMs", 5500));
      break;
    case "AOE_ENEMIES_EMP":
      vfxTiles = hitTiles("DISABLED", num(card, "disableCount", 3), num(card, "durationMs", 6000));
      break;
    case "TARGET_CLEAR_INPUT":
      vfxTiles = hitTiles("VOLATILE", num(card, "volatileCount", 3), num(card, "durationMs", 11000));
      break;
    case "TARGET_SMASH_RUNES":
      vfxTiles = hitTiles("BLASTED", num(card, "blastCount", 4), 5000, (t) => t.special !== "none" && t.special !== "CURSED");
      break;
    case "AOE_ENEMIES_METEOR": {
      vfxTiles = hitTiles("BLASTED", num(card, "count", 3), 5000);
      const armed = shuffleArray(current.filter((t) => !t.status), rng).slice(0, num(card, "volatileCount", 2)).map((t) => t.index);
      mutate(LEAD + 100, (board) => {
        for (const i of armed) board[i].status = { type: "VOLATILE", expiresAt: LEAD + 5000 };
      });
      mutate(LEAD + 5000, (board) => {
        for (const i of armed) if (board[i].status?.type === "VOLATILE") board[i].status = null;
      });
      break;
    }
    case "AOE_ENEMIES_CHAIN_LIGHTNING": {
      const glitched = hitTiles("GLITCHED", num(card, "glitchCount", 3), num(card, "durationMs", 5500));
      const disabled = hitTiles("DISABLED", num(card, "disableCount", 2), num(card, "durationMs", 5500));
      vfxTiles = [...glitched, ...disabled];
      break;
    }

    // ---- letters rewritten in place for good ----
    case "TARGET_CORRUPT_VOWELS": {
      const bads = ["QU", "X", "Z"];
      const picks = shuffleArray(current.filter((t) => isVowelLetter(t.letter)), rng).slice(0, num(card, "count", 3)).map((t) => t.index);
      mutate(LEAD, (board) => {
        for (const i of picks) {
          board[i].letter = bads[Math.floor(rng() * bads.length)];
          board[i].skyDropSeq = (board[i].skyDropSeq ?? 0) + 1;
        }
      });
      vfxTiles = picks;
      note = NOTE.stays;
      break;
    }
    case "AOE_ENEMIES_PLAGUE_Q": {
      const picks = shuffleArray(current, rng).slice(0, num(card, "count", 2)).map((t) => t.index);
      mutate(LEAD, (board) => {
        for (const i of picks) {
          board[i].letter = rng() < 0.65 ? "QU" : "Z";
          board[i].skyDropSeq = (board[i].skyDropSeq ?? 0) + 1;
        }
        stampMotion(board, picks, flavor ?? "PLAGUE");
      });
      vfxTiles = picks;
      note = NOTE.stays;
      break;
    }
    case "SELF_CONVERT_VOWELS": {
      const picks = shuffleArray(current.filter((t) => !isVowelLetter(t.letter)), rng).slice(0, num(card, "count", 3)).map((t) => t.index);
      mutate(LEAD, (board) => {
        for (const i of picks) {
          board[i].letter = VOWELS[Math.floor(rng() * VOWELS.length)];
          board[i].skyDropSeq = (board[i].skyDropSeq ?? 0) + 1;
        }
      });
      vfxTiles = picks;
      note = NOTE.stays;
      break;
    }
    case "REROLL_PLAIN": {
      const picks = shuffleArray(plainTiles(current), rng).slice(0, num(card, "count", 8)).map((t) => t.index);
      mutate(LEAD, (board) => {
        for (const i of picks) {
          board[i].letter = mutatedLetter(i, rng);
          board[i].skyDropSeq = (board[i].skyDropSeq ?? 0) + 1;
        }
      });
      vfxTiles = picks;
      note = NOTE.stays;
      break;
    }

    // ---- runes ----
    case "SELF_CONVERT_SPECIAL": {
      const special = card.params.special as SpecialTileType;
      const picks = shuffleArray(current.filter((t) => t.special !== special), rng).slice(0, num(card, "count", 2)).map((t) => t.index);
      mutate(LEAD, (board) => {
        for (const i of picks) {
          board[i].special = special;
          board[i].status = null;
        }
      });
      vfxTiles = picks;
      note = NOTE.runes;
      break;
    }
    case "SELF_RANDOM_SPECIALS": {
      const picks = shuffleArray(current.filter((t) => t.special === "none"), rng).slice(0, num(card, "count", 3)).map((t) => t.index);
      mutate(LEAD, (board) => {
        for (const i of picks) board[i].special = GOOD_RUNES[Math.floor(rng() * GOOD_RUNES.length)];
      });
      vfxTiles = picks;
      note = NOTE.runes;
      break;
    }
    case "SELF_SPAWN_PORTALS": {
      const pool = shuffleArray(current.filter((t) => t.special !== "PORTAL"), rng);
      const a = pool[0];
      const b = pool.find((t, i) => i > 0 && (Math.abs(t.row - a.row) > 1 || Math.abs(t.col - a.col) > 1)) ?? pool[1];
      mutate(LEAD, (board) => {
        board[a.index].special = "PORTAL";
        board[b.index].special = "PORTAL";
      });
      vfxTiles = [a.index, b.index];
      note = NOTE.runes;
      break;
    }
    case "CENTER_WILD": {
      mutate(LEAD, (board) => {
        board[12].special = "WILD";
        board[12].status = null;
      });
      vfxTiles = [12];
      const rain = num(card, "rainMs", 0);
      if (rain > 0) addLook("WILD_RAIN", clamp(rain, 4000, 6500), "Wild Rain", false);
      note = NOTE.runes;
      break;
    }
    case "GLOBAL_GOLD_RUSH": {
      const picks = shuffleArray(current, rng).slice(0, num(card, "count", 6)).map((t) => t.index);
      mutate(LEAD, (board) => {
        for (const i of picks) {
          board[i].special = rng() < 0.55 ? "2W" : "WILD";
          board[i].status = null;
        }
        stampMotion(board, picks, flavor ?? "GOLD");
      });
      vfxTiles = picks;
      const rain = num(card, "rainMs", 0);
      if (rain > 0) addLook("WILD_RAIN", clamp(rain, 4000, 6500), "Wild Rain", false);
      note = NOTE.runes;
      break;
    }
    case "GLOBAL_SUPERNOVA": {
      const picks = shuffleArray(current, rng).slice(0, 6).map((t) => t.index);
      mutate(LEAD, (board) => {
        for (const i of picks) {
          board[i].special = HIGH_RUNES[Math.floor(rng() * HIGH_RUNES.length)];
          board[i].status = null;
        }
      });
      vfxTiles = picks;
      addLook("DOUBLE_SCORE", 6000, "Supernova 2x", false);
      note = NOTE.runes;
      break;
    }
    case "TARGET_STRIP_SPECIALS": {
      mutate(LEAD, (board) => {
        for (const t of board) if (t.special !== "CURSED") t.special = "none";
      });
      hitTiles("DISABLED", num(card, "disableCount", 4), num(card, "durationMs", 6500));
      vfxTiles = current.filter((t) => t.status).map((t) => t.index);
      note = NOTE.cubes;
      break;
    }
    case "TARGET_ADD_CURSED": {
      const life = clamp(num(card, "durationMs", 12000), 4000, 6500);
      const cursed = shuffleArray(plainTiles(current), rng).slice(0, num(card, "count", 3)).map((t) => t.index);
      const armed = shuffleArray(current.filter((t) => !t.status && !cursed.includes(t.index)), rng)
        .slice(0, num(card, "volatileCount", 4))
        .map((t) => t.index);
      mutate(LEAD, (board) => {
        for (const i of cursed) board[i].special = "CURSED";
        for (const i of armed) board[i].status = { type: "VOLATILE", expiresAt: LEAD + life };
      });
      mutate(LEAD + life, (board) => {
        for (const i of cursed) board[i].special = "none";
        for (const i of armed) board[i].status = null;
      });
      vfxTiles = [...cursed, ...armed];
      note = NOTE.cubes;
      break;
    }

    // ---- the whole tray changes ----
    case "SELF_REROLL_BOARD":
    case "GLOBAL_ROTATE_TRAYS":
    case "GLOBAL_REROLL_ALL": {
      const fresh = generateBoard(Math.floor(rng() * 1_000_000_000), "ARCANE", "MAGIC", DEFAULT_BOARD_SIZE);
      stampMotion(fresh, fresh.map((t) => t.index), flavor ?? (card.effectKey === "GLOBAL_ROTATE_TRAYS" ? "DIMENSION" : "CATACLYSM"));
      push(LEAD, fresh, true);
      note = NOTE.stays;
      if (card.effectKey === "GLOBAL_REROLL_ALL") {
        vfxTiles = hitTiles("VOLATILE", num(card, "volatileCount", 3), 5000);
        note = NOTE.cubes;
      }
      break;
    }
    case "TARGET_SCRAMBLE":
    case "AOE_ENEMIES_SCRAMBLE":
      push(LEAD, scrambleBoardTiles(current, rng, flavor), true);
      note = NOTE.stays;
      break;

    // ---- cards that clean the tray: it starts cursed so the clean-up can be seen ----
    case "SELF_PURGE_TO_GOLD":
    case "SELF_CLEANSE": {
      const marked = shuffleArray(current, rng).slice(0, 4).map((t) => t.index);
      const cursedIdx = marked[3];
      frames[0].board = cloneBoard(base);
      for (const [n, i] of marked.entries()) {
        const tile = frames[0].board[i];
        if (n < 2) tile.status = { type: "FROZEN", expiresAt: FAR };
        else if (n === 2) tile.status = { type: "INKED", expiresAt: FAR };
        else tile.special = "CURSED";
      }
      current = cloneBoard(frames[0].board);
      const gold = card.effectKey === "SELF_PURGE_TO_GOLD";
      mutate(LEAD, (board) => {
        for (const i of marked) {
          board[i].status = null;
          if (gold) board[i].special = "2W";
          else if (i === cursedIdx) board[i].special = "none";
        }
      });
      vfxTiles = marked;
      if (card.params.addShield === true) shield = { from: LEAD, to: LEAD + 5600 };
      note = gold ? "Curses and marks turn into Gold 2W runes." : "Every mark and curse is wiped away.";
      break;
    }

    // ---- an Oracle path over the tray ----
    case "ORACLE_REVEAL":
      path = { tiles: [0, 6, 12, 18, 24], from: LEAD, to: LEAD + 5200 };
      end = Math.max(end, LEAD + 5200);
      note = "A glowing path shows the best long word on your tray.";
      vfxTiles = [...path.tiles];
      break;

    case "SHIELD_AND_DRAW":
      shield = { from: LEAD, to: LEAD + clamp(num(card, "durationMs", 20000), 4000, 6000) };
      end = Math.max(end, shield.to);
      note = "A shield dome guards the tray until a curse breaks it.";
      break;

    case "TARGET_LEECH":
      addLook("WORD_LEECH", clamp(num(card, "durationMs", 18000), 4000, 6500), card.name, true);
      note = NOTE.aura;
      break;

    // ---- chaos relics (#101-#200) ----
    case "CHAOS_BOARD_OP": {
      const op = card.params.op as ChaosBoardOp;
      const next = applyBoardOp(current, op, rng, {
        count: card.params.count === undefined ? undefined : num(card, "count", 4),
        flavor,
      });
      vfxTiles = changedTiles(current, next);
      push(LEAD, next, true);
      end = LEAD + HOLD;
      note = NOTE.stays;
      break;
    }

    case "CHAOS_NAME_BOARD": {
      const mode = String(card.params.mode ?? "CASTER");
      const life = clamp(num(card, "durationMs", 8000), 4500, 6500);
      let text = names.caster;
      if (mode === "TEXT") text = String(card.params.text ?? names.caster);
      else if (mode === "BACKWARDS") text = [...lettersOnly(names.caster)].reverse().join("");
      else if (mode === "OWN" || mode === "NEXT") text = names.rival;
      else if (mode === "ALL") text = names.all;
      vfxTiles = rewriteFor(repeatText(text), life);
      break;
    }

    case "CHAOS_REWRITE": {
      const kind = String(card.params.kind);
      const ratio = num(card, "ratio", 0.5);
      const life = clamp(num(card, "durationMs", 7000), 4500, 6500);
      const chosen = new Map<number, string>();
      if (kind === "CONSONANT_STORM") {
        const vowels = shuffleArray(current.filter((t) => isVowelLetter(t.letter)), rng);
        for (const t of vowels.slice(0, Math.ceil(vowels.length * ratio))) chosen.set(t.index, randomConsonant(rng));
      } else if (kind === "VOWEL_FLOOD") {
        const consonants = shuffleArray(current.filter((t) => !isVowelLetter(t.letter)), rng);
        for (const t of consonants.slice(0, Math.ceil(consonants.length * ratio))) chosen.set(t.index, randomVowel(rng));
      } else if (kind === "CAESAR") {
        for (const t of current) chosen.set(t.index, nextLetter(t.letter));
      } else if (kind === "MIRROR_COPY") {
        const pick = mirrorCopyPick(current);
        current.forEach((t, i) => {
          const letter = pick(t, i);
          if (letter !== null) chosen.set(i, letter);
        });
      } else {
        const echo = card.params.letter !== undefined ? String(card.params.letter) : "AEIOSTRN"[Math.floor(rng() * 8)];
        for (const t of shuffleArray(current, rng).slice(0, Math.ceil(current.length * ratio))) {
          chosen.set(t.index, kind === "HARSH_RAIN" ? harshLetter(rng) : echo);
        }
      }
      vfxTiles = rewriteFor((_t, i) => chosen.get(i) ?? null, life);
      break;
    }

    case "CHAOS_RESIZE": {
      const listed =
        card.params.sizes !== undefined
          ? String(card.params.sizes)
              .split(",")
              .map((n) => Number(n))
              .filter((n) => Number.isFinite(n))
          : [];
      const bound = (n: number) => clamp(Math.round(n), MIN_BOARD_SIZE, MAX_BOARD_SIZE);
      let sizes: number[];
      if (listed.length > 0) sizes = listed.map(bound);
      else if (card.params.size === "random") {
        const options: number[] = [];
        for (let n = MIN_BOARD_SIZE; n <= MAX_BOARD_SIZE; n++) if (n !== DEFAULT_BOARD_SIZE) options.push(n);
        sizes = [options[Math.floor(rng() * options.length)]];
      } else sizes = [bound(num(card, "size", 3))];

      const step = sizes.length > 1 ? clamp(Math.min(num(card, "stepMs", 1500), Math.floor(7000 / sizes.length)), 750, 1700) : 0;
      sizes.forEach((size, k) => push(LEAD + k * step, resizeBoard(current, size, rng, flavor), true));
      const holdAt = LEAD + (sizes.length - 1) * step;
      const life = sizes.length > 1 ? holdAt - LEAD + 1500 : clamp(num(card, "durationMs", 9000), 4000, 6000);
      push(LEAD + life, resizeBoard(current, DEFAULT_BOARD_SIZE, rng, flavor), true);
      note = NOTE.returns;
      break;
    }

    case "CHAOS_SPECIALS": {
      const special = card.params.special as SpecialTileType;
      const life = clamp(num(card, "durationMs", 9000), 4500, 6500);
      let count = num(card, "count", 6);
      if (special === "PORTAL" && count % 2 === 1) count += 1;
      const pool = shuffleArray(current.filter((t) => t.special === "none"), rng);
      const picks = pool.slice(0, special === "PORTAL" ? Math.min(count, pool.length - (pool.length % 2)) : count).map((t) => t.index);
      mutate(LEAD, (board) => {
        for (const i of picks) board[i].special = special;
        stampMotion(board, picks, flavor ?? "PORTAL_PARTY");
      });
      mutate(LEAD + life, (board) => {
        for (const i of picks) board[i].special = "none";
      });
      vfxTiles = picks;
      note = NOTE.returns;
      break;
    }

    default:
      // scores, combos, cards, traps that only block: nothing to move on the tray, the burst of light is the show
      note = NOTE.none;
  }

  frames.sort((a, b) => a.at - b.at);
  const hostile = card.targetScope !== "SELF";
  return {
    cardId: card.id,
    durationMs: Math.round(end + TAIL),
    frames,
    looks,
    shield,
    path,
    vfx: { type: card.vfxType, at: LEAD, hostile, tiles: vfxTiles },
    viewpoint: viewpointFor(card),
    note,
  };
}

/** The tray side of a snapshot (5 for a classic tray), for the player and the tests. */
export function previewTraySize(frame: PreviewFrame): number {
  return boardSize(frame.board);
}
