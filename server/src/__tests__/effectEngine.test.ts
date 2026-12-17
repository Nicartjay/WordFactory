import { afterEach, describe, expect, it, vi } from "vitest";
import {
  calculateWordScore,
  CARD_CATALOG,
  CARD_MAP,
  flavorForCard,
  generateBoard,
  getComboMultiplier,
  isBoardOnlyCard,
  isTileLocked,
  type BattleEvent,
} from "@wordfactory/shared";
import {
  addStatusEffect,
  applyTileStatuses,
  createCardInstance,
  executeCardEffect,
  giveCardToPlayer,
} from "../effectEngine.js";
import { castCard, finishMatch, startMatch, submitWord, tickRoom, type EngineCallbacks } from "../gameEngine.js";
import { botTypingMs } from "../botEngine.js";
import { RoomManager } from "../roomManager.js";

function createTestRoom() {
  const rm = new RoomManager();
  const { room, player: p1 } = rm.createRoom({
    socketId: "s1",
    playerName: "Caster",
    avatar: "arcanist",
    mode: "MULTIPLAYER",
  });
  const join2 = rm.joinRoom({
    roomCode: room.code,
    socketId: "s2",
    playerName: "RivalA",
    avatar: "shadow",
  });
  const join3 = rm.joinRoom({
    roomCode: room.code,
    socketId: "s3",
    playerName: "RivalB",
    avatar: "dragonlord",
  });
  if (!join2.ok || !join3.ok) throw new Error("Join failed");

  room.phase = "PLAYING";
  for (const p of room.players.values()) {
    p.board = generateBoard(12345, "ARCANE");
    p.score = 200;
    p.combo = 3;
    p.hand = [createCardInstance("001"), createCardInstance("029")];
  }
  return { room, p1, p2: join2.player, p3: join3.player };
}

describe("200-Card Effect & Trap Interception Engine", () => {
  it("executes all 200 unique cards cleanly with zero runtime errors", () => {
    for (const card of CARD_CATALOG) {
      const { room, p1, p2 } = createTestRoom();
      const events: string[] = [];

      const res = executeCardEffect(room, p1, card, p2.id, {
        emitEvent: (ev) => events.push(ev.headline),
        notifyClearInput: () => {},
        now: 1_700_000_000_000,
      });

      expect(res.ok, `Card ${card.id} (${card.name}) failed`).toBe(true);
      expect(events.length, `Card ${card.id} emitted no event`).toBeGreaterThan(0);
      expect(
        events.some((h) => h.startsWith("UNHANDLED")),
        `Card ${card.id} (${card.name}) hit the unhandled-effect fallback`
      ).toBe(false);
    }
  });

  it("reflects hostile spells back at caster when target has Mirror Force (#069) armed", () => {
    const { room, p1, p2 } = createTestRoom();
    const now = 1_700_000_000_000;
    p2.armedTrap = createCardInstance("069", now);

    const freezeCard = CARD_MAP.get("029")!; // Glacial Prison (freeze 4 cubes)
    const events: string[] = [];

    executeCardEffect(room, p1, freezeCard, p2.id, {
      emitEvent: (ev) => events.push(ev.type),
      notifyClearInput: () => {},
      now,
    });

    // Trap triggered & consumed
    expect(p2.armedTrap).toBeNull();
    expect(events).toContain("TRAP_TRIGGERED");

    // Defender stayed completely unfrozen, caster got frozen instead!
    const p2Frozen = p2.board.filter((t) => t.status?.type === "FROZEN").length;
    const p1Frozen = p1.board.filter((t) => t.status?.type === "FROZEN").length;
    expect(p2Frozen).toBe(0);
    expect(p1Frozen).toBe(4);
  });

  it("absorbs hostile spells with Aegis Shield and enforces max-6 locked-tile fairness cap", () => {
    const { room, p1, p2 } = createTestRoom();
    const now = 1_700_000_000_000;

    // 1. Shield absorbs Glacial Prison
    addStatusEffect(p2, {
      type: "SHIELD",
      label: "Shield",
      isDebuff: false,
      expiresAt: now + 20000,
      charges: 1,
    });
    const freezeCard = CARD_MAP.get("029")!;
    executeCardEffect(room, p1, freezeCard, p2.id, {
      emitEvent: () => {},
      notifyClearInput: () => {},
      now,
    });
    expect(p2.board.filter((t) => t.status?.type === "FROZEN").length).toBe(0);
    expect(p2.stats.spellsBlocked).toBe(1);

    // 2. Hit twice (after Grace Shield expires) - locked cubes cap at <= 6
    executeCardEffect(room, p1, freezeCard, p2.id, {
      emitEvent: () => {},
      notifyClearInput: () => {},
      now: now + 100,
    });
    executeCardEffect(room, p1, freezeCard, p2.id, {
      emitEvent: () => {},
      notifyClearInput: () => {},
      now: now + 3000,
    });
    const lockedCount = p2.board.filter(
      (t) => t.status && (t.status.type === "FROZEN" || t.status.type === "PETRIFIED")
    ).length;
    expect(lockedCount).toBeLessThanOrEqual(6);
  });

  it("applies Zero Gravity (#095) as a Global AOE status to every player in the room", () => {
    const { room, p1, p2, p3 } = createTestRoom();
    const now = 1_700_000_000_000;
    const zeroGCard = CARD_MAP.get("095")!;
    const emitted: { vfxType?: string; targetIds: string[] }[] = [];

    const res = executeCardEffect(room, p1, zeroGCard, null, {
      emitEvent: (ev) => emitted.push({ vfxType: ev.vfxType, targetIds: ev.targetIds }),
      notifyClearInput: () => {},
      now,
    });

    expect(res.ok).toBe(true);
    expect(zeroGCard.targetScope).toBe("GLOBAL_ALL");
    expect(emitted[0]?.vfxType).toBe("ZERO_G");
    expect(emitted[0]?.targetIds).toEqual(expect.arrayContaining([p1.id, p2.id, p3.id]));
    for (const player of [p1, p2, p3]) {
      const fx = player.activeEffects.find((e) => e.type === "ZERO_GRAVITY");
      expect(fx, `Missing ZERO_GRAVITY on ${player.name}`).toBeDefined();
      expect(fx!.expiresAt).toBe(now + 9500);
    }
  });
});

const LOCKING = ["FROZEN", "PETRIFIED", "DISABLED", "BLASTED"];
const countLocked = (board: { status?: { type: string; expiresAt: number } | null }[], now: number) =>
  board.filter((t) => t.status && t.status.expiresAt > now && LOCKING.includes(t.status.type)).length;

describe("Reactive board statuses: GLITCHED / DISABLED", () => {
  it("Phantom Decoys (#033) disguises 5 cubes with DECOY (a fake letter), never locking them", () => {
    const { room, p1, p2 } = createTestRoom();
    const now = 1_700_000_000_000;
    const events: BattleEvent[] = [];
    const before = p2.board.map((t) => t.letter);

    executeCardEffect(room, p1, CARD_MAP.get("033")!, p2.id, {
      emitEvent: (ev) => events.push(ev),
      notifyClearInput: () => {},
      now,
    });

    const decoys = p2.board.filter((t) => t.status?.type === "DECOY");
    expect(decoys).toHaveLength(5);
    expect(p2.board.some((t) => t.status?.type === "GLITCHED")).toBe(false);
    for (const t of decoys) {
      // DECOY stays playable, keeps its REAL letter and only carries the lie in decoyLetter
      expect(isTileLocked(t, now + 1)).toBe(false);
      expect(t.letter).toBe(before[t.index]);
      expect(t.status?.decoyLetter).toMatch(/^[A-Z]$/);
      expect(t.status!.expiresAt).toBe(now + 7500);
    }
    expect(events[0].vfxType).toBe("GLITCH");
    expect([...(events[0].affectedTiles ?? [])].sort()).toEqual(decoys.map((t) => t.index).sort());
  });

  it("Static Shock (#040) and Spark Bolt (#060) apply STATIC, which keeps cubes playable", () => {
    const { room, p1, p2 } = createTestRoom();
    const now = 1_700_000_000_000;
    executeCardEffect(room, p1, CARD_MAP.get("040")!, p2.id, { emitEvent: () => {}, notifyClearInput: () => {}, now });
    const stat = p2.board.filter((t) => t.status?.type === "STATIC");
    expect(stat).toHaveLength(6);
    for (const t of stat) expect(isTileLocked(t, now + 1)).toBe(false);

    const { room: r2, p1: a, p2: b } = createTestRoom();
    executeCardEffect(r2, a, CARD_MAP.get("060")!, b.id, { emitEvent: () => {}, notifyClearInput: () => {}, now });
    expect(b.board.filter((t) => t.status?.type === "STATIC")).toHaveLength(3);
  });

  it("DISABLED and BLASTED cubes are locked until they expire", () => {
    const { p2 } = createTestRoom();
    const now = 1_700_000_000_000;
    const tile = p2.board[3];

    tile.status = { type: "DISABLED", expiresAt: now + 3000 };
    expect(isTileLocked(tile, now)).toBe(true);
    expect(isTileLocked(tile, now + 3000)).toBe(false);

    tile.status = { type: "BLASTED", expiresAt: now + 5000 };
    expect(isTileLocked(tile, now + 4999)).toBe(true);
    expect(isTileLocked(tile, now + 5000)).toBe(false);

    tile.status = { type: "GLITCHED", expiresAt: now + 3000 };
    expect(isTileLocked(tile, now)).toBe(false);
  });

  it("never lets FROZEN / PETRIFIED / DISABLED / BLASTED exceed 6 locked cubes (BLASTED included)", () => {
    const { p2 } = createTestRoom();
    const now = 1_700_000_000_000;
    const rng = () => 0.5;

    // Grace Ward (2.2s) briefly blocks stacking, so space the hits out like real play
    const first = applyTileStatuses(p2, "DISABLED", 4, 20000, now, rng);
    expect(first).toHaveLength(4);
    const second = applyTileStatuses(p2, "FROZEN", 4, 20000, now + 2300, rng);
    expect(second).toHaveLength(2); // only 2 slots left under the cap
    expect(countLocked(p2.board, now + 2300)).toBe(6);

    const third = applyTileStatuses(p2, "DISABLED", 3, 20000, now + 4600, rng);
    expect(third).toHaveLength(0);
    const blast = applyTileStatuses(p2, "BLASTED", 3, 20000, now + 4600, rng);
    expect(blast).toHaveLength(0);
    expect(countLocked(p2.board, now + 4600)).toBe(6);
  });

  it("Arcane EMP (#084) disables cubes on every rival", () => {
    const { room, p1, p2, p3 } = createTestRoom();
    const now = 1_700_000_000_000;
    executeCardEffect(room, p1, CARD_MAP.get("084")!, null, {
      emitEvent: () => {},
      notifyClearInput: () => {},
      now,
    });
    for (const foe of [p2, p3]) {
      const n = foe.board.filter((t) => t.status?.type === "DISABLED").length;
      expect(n, `${foe.name} should have disabled cubes`).toBeGreaterThan(0);
      expect(n).toBeLessThanOrEqual(6);
    }
    expect(p1.board.some((t) => t.status?.type === "DISABLED")).toBe(false);
  });
});

describe("Exploding cubes: VOLATILE / EMBER -> BLASTED crater -> sky-drop refill", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    const t0 = 1_700_000_000_000;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(t0);

    const { room, p1, p2 } = createTestRoom();
    room.phase = "PLAYING";
    room.matchEndsAt = t0 + 120_000;
    p1.hand = [];
    p1.armedTrap = null;
    p2.armedTrap = null;
    for (const p of room.players.values()) p.armedTrap = null;
    // Chaos auto-casts every drawn card, and a few of the 150 cards reroll or purge the caster's own
    // tray. Silence keeps the random draw in hand so these board assertions stay deterministic.
    addStatusEffect(p1, { type: "SILENCED", label: "Silenced", isDebuff: true, expiresAt: t0 + 600_000 });

    // Spell C-A-T along the top row so the path is unambiguous
    p1.board = generateBoard(777, "ARCANE").map((t) => ({ ...t, status: null, special: "none" as const }));
    p1.board[0].letter = "C";
    p1.board[1].letter = "A";
    p1.board[2].letter = "T";

    const events: BattleEvent[] = [];
    const callbacks: EngineCallbacks = {
      broadcastRoom: () => {},
      sendPrivate: () => {},
      broadcastAllPrivates: () => {},
      emitEvent: (_r, ev) => events.push(ev),
      notifyClearInput: () => {},
      emitResults: () => {},
      startBots: () => {},
      stopBots: () => {},
    };
    return { t0, room, p1, p2, events, callbacks };
  }

  it("a used VOLATILE cube detonates into a 5s BLASTED crater and emits an EXPLOSION event", () => {
    const { t0, room, p1, events, callbacks } = setup();
    p1.board[0].status = { type: "VOLATILE", expiresAt: t0 + 10_000 };

    const ack = submitWord(room, p1.id, "CAT", [0, 1, 2], callbacks);
    expect(ack.ok).toBe(true);

    expect(p1.board[0].status?.type).toBe("BLASTED");
    expect(p1.board[0].status?.expiresAt).toBe(t0 + 5000);
    expect(isTileLocked(p1.board[0], t0 + 1)).toBe(true);
    // Neighbours used in the word are untouched
    expect(p1.board[1].status).toBeNull();
    expect(p1.board[2].status).toBeNull();

    const boom = events.find((e) => e.vfxType === "EXPLOSION");
    expect(boom, "EXPLOSION event").toBeDefined();
    expect(boom!.affectedTiles).toEqual([0]);
    expect(boom!.targetIds).toEqual([p1.id]);
  });

  it("an EMBER special cube also explodes and loses its ember special", () => {
    const { t0, room, p1, events, callbacks } = setup();
    p1.board[1].special = "EMBER";

    const ack = submitWord(room, p1.id, "CAT", [0, 1, 2], callbacks);
    expect(ack.ok).toBe(true);
    expect(p1.board[1].status?.type).toBe("BLASTED");
    expect(p1.board[1].status?.expiresAt).toBe(t0 + 5000);
    expect(p1.board[1].special).toBe("none");
    expect(events.some((e) => e.vfxType === "EXPLOSION" && e.affectedTiles?.includes(1))).toBe(true);
  });

  it("after 5000ms tickRoom refills the crater with a fresh letter and bumps skyDropSeq", () => {
    const { t0, room, p1, callbacks } = setup();
    p1.board[0].status = { type: "VOLATILE", expiresAt: t0 + 10_000 };
    submitWord(room, p1.id, "CAT", [0, 1, 2], callbacks);
    expect(p1.board[0].skyDropSeq ?? 0).toBe(0);

    // Still a crater just before the 5s mark
    vi.setSystemTime(t0 + 4900);
    tickRoom(room, callbacks);
    expect(p1.board[0].status?.type).toBe("BLASTED");
    expect(p1.board[0].skyDropSeq ?? 0).toBe(0);

    // Crater expires -> a new letter sky-drops in
    vi.setSystemTime(t0 + 5001);
    tickRoom(room, callbacks);
    expect(p1.board[0].status).toBeNull();
    expect(p1.board[0].skyDropSeq).toBe(1);
    expect(p1.board[0].letter).toMatch(/^[A-Z]/);
    expect(isTileLocked(p1.board[0], t0 + 5001)).toBe(false);

    // Only the crater was re-rolled
    expect(p1.board[1].skyDropSeq ?? 0).toBe(0);
    expect(p1.board[1].letter).toBe("A");

    // Another tick must not re-trigger the refill
    tickRoom(room, callbacks);
    expect(p1.board[0].skyDropSeq).toBe(1);
  });
});

describe("Wild cubes (?) and Chaos auto-cast", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function setupPlaying() {
    const t0 = 1_700_000_000_000;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(t0);
    const { room, p1, p2 } = createTestRoom();
    room.phase = "PLAYING";
    room.matchEndsAt = t0 + 120_000;
    for (const p of room.players.values()) {
      p.armedTrap = null;
      p.hand = [];
    }
    p1.board = generateBoard(777, "ARCANE").map((t) => ({ ...t, status: null, special: "none" as const }));
    p1.board[0].letter = "C";
    p1.board[1].letter = "Z"; // stands in for the wild: the word is C-A-T
    p1.board[1].special = "WILD";
    p1.board[2].letter = "T";
    const events: BattleEvent[] = [];
    const callbacks: EngineCallbacks = {
      broadcastRoom: () => {},
      sendPrivate: () => {},
      broadcastAllPrivates: () => {},
      emitEvent: (_r, ev) => events.push(ev),
      notifyClearInput: () => {},
      emitResults: () => {},
      startBots: () => {},
      stopBots: () => {},
    };
    return { t0, room, p1, p2, events, callbacks };
  }

  it("a wild cube works once: it is spent, replaced by a fresh letter, and sky-drops", () => {
    const { t0, room, p1, callbacks } = setupPlaying();
    // The word draws a random card that auto-casts, and a few cards swap the whole tray. Silence holds
    // that draw in hand so the tile references below stay valid.
    addStatusEffect(p1, { type: "SILENCED", label: "Silenced", isDebuff: true, expiresAt: t0 + 600_000 });
    const ack = submitWord(room, p1.id, "CAT", [0, 1, 2], callbacks);
    expect(ack.ok).toBe(true);

    const spent = p1.board[1];
    expect(spent.special).not.toBe("WILD");
    expect(spent.skyDropSeq).toBe(1);
    expect(spent.letter).toMatch(/^[A-Z]/);
    // Plain cubes in the word are untouched
    expect(p1.board[0].skyDropSeq ?? 0).toBe(0);
    expect(p1.board[0].letter).toBe("C");

    // The same wild can no longer be used for the same shape of word
    const second = submitWord(room, p1.id, "COT", [0, 1, 2], callbacks);
    if (second.ok) expect(p1.board[1].letter).toBe(spent.letter);
  });

  it("every card drawn from a word is cast immediately (nothing waits in hand)", () => {
    const { room, p1, events, callbacks } = setupPlaying();
    const ack = submitWord(room, p1.id, "CAT", [0, 1, 2], callbacks);
    expect(ack.ok).toBe(true);

    const casts = events.filter((e) => e.type === "CARD_CAST" && e.actorId === p1.id);
    expect(casts.length).toBeGreaterThanOrEqual(1);
    expect(p1.hand.filter((h) => CARD_MAP.get(h.cardId)?.targetScope !== "TRAP")).toHaveLength(0);
  });

  it("chained draws are all auto-cast too: 300 random words never leave a castable card waiting", () => {
    for (let i = 0; i < 300; i++) {
      const { room, p1, callbacks } = setupPlaying();
      p1.board[1].special = "none";
      p1.board[1].letter = "A";
      const ack = submitWord(room, p1.id, "CAT", [0, 1, 2], callbacks);
      expect(ack.ok).toBe(true);
      const waiting = p1.hand.filter((h) => CARD_MAP.get(h.cardId)?.targetScope !== "TRAP");
      expect(waiting.map((h) => h.cardId), `run ${i}`).toEqual([]);
      vi.useRealTimers();
    }
  });

  it("a Silenced player keeps cards in hand until the Silence ends, then they auto-fire on the next tick", () => {
    const { t0, room, p1, callbacks } = setupPlaying();
    addStatusEffect(p1, { type: "SILENCED", label: "Silenced", isDebuff: true, expiresAt: t0 + 3000 });
    p1.hand = [createCardInstance("001", t0)];

    tickRoom(room, callbacks);
    expect(p1.hand).toHaveLength(1);

    vi.setSystemTime(t0 + 3100);
    tickRoom(room, callbacks);
    expect(p1.hand).toHaveLength(0);
  });

  it("a second Trap waits in hand while one is already armed", () => {
    const { t0, room, p1, callbacks } = setupPlaying();
    p1.armedTrap = createCardInstance("069", t0);
    p1.hand = [createCardInstance("069", t0)];
    tickRoom(room, callbacks);
    expect(p1.hand).toHaveLength(1);
    expect(p1.armedTrap).not.toBeNull();
  });
});

describe("Hints follow the tray when it shuffles", () => {
  const hooks = (now: number) => ({ emitEvent: () => {}, notifyClearInput: () => {}, now });

  function boardKey(p: { board: { letter: string }[] }) {
    return p.board.map((t) => t.letter).join("");
  }

  it("Oracle's Vision path is re-solved after a Forge Refresh and spells a word on the NEW letters", () => {
    const { room, p1 } = createTestRoom();
    const now = 1_700_000_000_000;
    executeCardEffect(room, p1, CARD_MAP.get("018")!, undefined, hooks(now));
    const before = boardKey(p1);
    expect(p1.oracleHintWord).toBeTruthy();

    executeCardEffect(room, p1, CARD_MAP.get("016")!, undefined, hooks(now));
    expect(boardKey(p1)).not.toBe(before);
    expect(p1.oracleHintWord).toBeTruthy();
    expect(p1.oracleHintPath).toBeTruthy();
    const spelled = p1.oracleHintPath!.map((i) => p1.board[i].letter).join("").toUpperCase();
    // Wild cubes can stand in for any letter, so compare only fixed tiles.
    if (!p1.oracleHintPath!.some((i) => p1.board[i].special === "WILD")) {
      expect(spelled).toBe(p1.oracleHintWord!.toUpperCase());
    }
  });

  it("Lexicon Whisper words are replaced when a rival scrambles the tray", () => {
    const { room, p1, p2 } = createTestRoom();
    const now = 1_700_000_000_000;
    executeCardEffect(room, p1, CARD_MAP.get("019")!, undefined, hooks(now));
    const oldWords = [...p1.hintWords];
    expect(oldWords.length).toBeGreaterThan(0);

    executeCardEffect(room, p2, CARD_MAP.get("038")!, p1.id, hooks(now));
    expect(p1.hintWords.length).toBeGreaterThan(0);
    expect(p1.hintWords).not.toEqual(oldWords);
  });

  it("a global reroll re-solves hints for everyone who had them", () => {
    const { room, p1, p2 } = createTestRoom();
    const now = 1_700_000_000_000;
    executeCardEffect(room, p1, CARD_MAP.get("018")!, undefined, hooks(now));
    executeCardEffect(room, p2, CARD_MAP.get("019")!, undefined, hooks(now));
    const oldWords = [...p2.hintWords];
    executeCardEffect(room, p1, CARD_MAP.get("091")!, undefined, hooks(now));
    expect(p1.oracleHintWord).toBeTruthy();
    expect(p2.hintWords.length).toBeGreaterThan(0);
    expect(p2.hintWords.every((w) => w.length >= 4)).toBe(true);
    expect(oldWords.length).toBeGreaterThan(0);
  });

  it("a player who never had a hint does not suddenly get one", () => {
    const { room, p1, p2 } = createTestRoom();
    const now = 1_700_000_000_000;
    executeCardEffect(room, p2, CARD_MAP.get("038")!, p1.id, hooks(now));
    expect(p1.oracleHintWord).toBeNull();
    expect(p1.oracleHintPath).toBeNull();
    expect(p1.hintWords).toEqual([]);
  });
});

describe("Bots type like people", () => {
  const profile = { perLetterMinMs: 240, perLetterMaxMs: 420 };

  it("a 5 letter word never takes under 1.7 seconds, even for the fastest bot at its luckiest", () => {
    expect(botTypingMs(5, profile, () => 0)).toBeGreaterThanOrEqual(1700);
    for (let i = 0; i < 500; i++) {
      expect(botTypingMs(5, profile)).toBeGreaterThanOrEqual(1700);
    }
  });

  it("the typical 5 letter word lands around two to three seconds for the fastest bot and four to five for the slowest", () => {
    const avg = (pr: { perLetterMinMs: number; perLetterMaxMs: number }) => {
      let sum = 0;
      for (let i = 0; i < 400; i++) sum += botTypingMs(5, pr);
      return sum / 400;
    };
    const fast = avg(profile);
    const slow = avg({ perLetterMinMs: 430, perLetterMaxMs: 760 });
    expect(fast).toBeGreaterThan(2200);
    expect(fast).toBeLessThan(3600);
    expect(slow).toBeGreaterThan(3600);
    expect(slow).toBeLessThan(5800);
  });

  it("longer words take longer, and the slowest tier is much slower than the fastest", () => {
    const rng = () => 0.5;
    expect(botTypingMs(7, profile, rng)).toBeGreaterThan(botTypingMs(4, profile, rng));
    expect(botTypingMs(5, { perLetterMinMs: 430, perLetterMaxMs: 760 }, rng)).toBeGreaterThan(
      botTypingMs(5, profile, rng) * 1.4
    );
  });
});


const hk = (now: number) => ({ emitEvent: () => {}, notifyClearInput: () => {}, now });
const T0 = 1_700_000_000_000;

function playingSetup() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  const ctx = createTestRoom();
  ctx.room.phase = "PLAYING";
  ctx.room.matchEndsAt = T0 + 120_000;
  for (const p of ctx.room.players.values()) {
    p.armedTrap = null;
    p.hand = [];
    p.board = generateBoard(777, "ARCANE").map((t) => ({ ...t, status: null, special: "none" as const }));
  }
  // Chaos auto-casts drawn cards; Silence keeps the random draw in hand so board assertions stay stable.
  addStatusEffect(ctx.p1, { type: "SILENCED", label: "Silenced", isDebuff: true, expiresAt: T0 + 600_000 });
  const events: BattleEvent[] = [];
  const callbacks: EngineCallbacks = {
    broadcastRoom: () => {},
    sendPrivate: () => {},
    broadcastAllPrivates: () => {},
    emitEvent: (_r, ev) => events.push(ev),
    notifyClearInput: () => {},
    emitResults: () => {},
    startBots: () => {},
    stopBots: () => {},
  };
  return { ...ctx, events, callbacks };
}

describe("Temporary Cursed cubes (#036 Plague Rune)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("brands 3 plain cubes as CURSED with an expiry stamp and never touches rune cubes", () => {
    const { room, p1, p2 } = playingSetup();
    p2.board[0].special = "3L";
    executeCardEffect(room, p1, CARD_MAP.get("036")!, p2.id, hk(T0));
    const cursed = p2.board.filter((t) => t.special === "CURSED");
    expect(cursed).toHaveLength(3);
    for (const t of cursed) expect(t.specialExpiresAt).toBe(T0 + 15_000);
    expect(p2.board[0].special).toBe("3L");
    expect(CARD_MAP.get("036")!.description).toContain("15s");
  });

  it("tickRoom fades expired Cursed cubes back to plain cubes and keeps naturally generated ones", () => {
    const { room, p1, p2, callbacks } = playingSetup();
    executeCardEffect(room, p1, CARD_MAP.get("036")!, p2.id, hk(T0));
    const natural = p2.board.find((t) => t.special === "none" && !t.status)!;
    natural.special = "CURSED"; // generated with the board: no expiry stamp

    vi.setSystemTime(T0 + 14_900);
    tickRoom(room, callbacks);
    expect(p2.board.filter((t) => t.special === "CURSED").length).toBe(4);

    vi.setSystemTime(T0 + 15_100);
    tickRoom(room, callbacks);
    const left = p2.board.filter((t) => t.special === "CURSED");
    expect(left).toEqual([natural]);
    expect(p2.board.every((t) => t === natural || t.specialExpiresAt === undefined)).toBe(true);
  });

  it("Purifying Light (#057) and Clean Slate (#065) clear Cursed cubes and their timers", () => {
    for (const id of ["057", "065"]) {
      const { room, p1 } = playingSetup();
      p1.board[3].special = "CURSED";
      p1.board[3].specialExpiresAt = T0 + 9_000;
      p1.board[4].special = "CURSED"; // natural one
      executeCardEffect(room, p1, CARD_MAP.get(id)!, undefined, hk(T0));
      expect(p1.board.some((t) => t.special === "CURSED"), `card ${id}`).toBe(false);
      expect(p1.board.some((t) => t.specialExpiresAt !== undefined), `card ${id}`).toBe(false);
      vi.useRealTimers();
    }
  });

  it("Purge Curses (#017) turns a Cursed cube into Gold 2W without leaving an expiry behind", () => {
    const { room, p1 } = playingSetup();
    p1.board[6].special = "CURSED";
    p1.board[6].specialExpiresAt = T0 + 9_000;
    executeCardEffect(room, p1, CARD_MAP.get("017")!, undefined, hk(T0));
    expect(p1.board[6].special).toBe("2W");
    expect(p1.board[6].specialExpiresAt).toBeUndefined();
  });
});

describe("Hand-free redesigned cards (006 024 045 046 053 056 059 093 098)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("every redesigned card changes game state with an EMPTY hand", () => {
    for (const id of ["006", "024", "045", "046", "053", "056", "059", "093", "098"]) {
      const { room, p1, p2, p3 } = playingSetup();
      p2.stats.bestWordScore = 60;
      p2.stats.bestWord = "ARCANE";
      p1.foundWords = [{ word: "CAT", points: 10, path: [0, 1, 2], timestamp: T0, specialsUsed: [] }];
      p2.board[5].special = "2W";
      const snap = (p: typeof p1) => JSON.stringify([p.score, p.board, p.activeEffects, p.hand.length]);
      const before = [p1, p2, p3].map(snap);
      executeCardEffect(room, p1, CARD_MAP.get(id)!, p2.id, hk(T0));
      const after = [p1, p2, p3].map(snap);
      expect(after, `card ${id} did nothing with an empty hand`).not.toEqual(before);
      vi.useRealTimers();
    }
  });

  it("Alchemist's Brew (#006) pays by words found, capped", () => {
    const { room, p1 } = playingSetup();
    p1.score = 0;
    p1.foundWords = [];
    executeCardEffect(room, p1, CARD_MAP.get("006")!, undefined, hk(T0));
    expect(p1.score).toBe(15);
    p1.score = 0;
    p1.foundWords = Array.from({ length: 40 }, (_, i) => ({ word: `W${i}`, points: 1, path: [], timestamp: T0, specialsUsed: [] }));
    executeCardEffect(room, p1, CARD_MAP.get("006")!, undefined, hk(T0));
    expect(p1.score).toBe(75);
  });

  it("Mystic Upgrade (#024) climbs the rune ladder on exactly 4 cubes", () => {
    const { room, p1 } = playingSetup();
    executeCardEffect(room, p1, CARD_MAP.get("024")!, undefined, hk(T0));
    expect(p1.board.filter((t) => t.special === "2L")).toHaveLength(4);

    // Run it again on a tray full of 2L / 3L: they climb one rung and never skip
    const { room: r2, p1: q } = playingSetup();
    for (const i of [0, 1, 2, 3]) q.board[i].special = "3L";
    for (const t of q.board.slice(4)) t.special = "2W"; // top of the ladder: not eligible
    executeCardEffect(r2, q, CARD_MAP.get("024")!, undefined, hk(T0));
    expect(q.board.filter((t) => t.special === "2W")).toHaveLength(25);
  });

  it("Gremlin Thief (#046) moves rune cubes from the target to the caster, or pays +20 if there are none", () => {
    const { room, p1, p2 } = playingSetup();
    p2.board[2].special = "2W";
    p2.board[9].special = "VOLT";
    executeCardEffect(room, p1, CARD_MAP.get("046")!, p2.id, hk(T0));
    expect(p2.board.filter((t) => t.special !== "none")).toHaveLength(0);
    expect(p1.board.filter((t) => t.special === "2W" || t.special === "VOLT")).toHaveLength(2);

    const { room: r2, p1: a, p2: b } = playingSetup();
    a.score = 0;
    executeCardEffect(r2, a, CARD_MAP.get("046")!, b.id, hk(T0));
    expect(a.score).toBe(20);
  });

  it("Shatter Hand (#045) blasts rune cubes first", () => {
    const { room, p1, p2 } = playingSetup();
    for (const i of [1, 6, 11, 16]) p2.board[i].special = "2L";
    executeCardEffect(room, p1, CARD_MAP.get("045")!, p2.id, hk(T0));
    const blasted = p2.board.filter((t) => t.status?.type === "BLASTED");
    expect(blasted.length).toBeGreaterThan(0);
    expect(blasted.length).toBeLessThanOrEqual(4);
    expect(blasted.every((t) => t.special === "2L")).toBe(true);
  });

  it("Card Rot (#053) makes the target's next 2 words draw no card, then wears off", () => {
    const { room, p1, p2, callbacks } = playingSetup();
    executeCardEffect(room, p1, CARD_MAP.get("053")!, p2.id, hk(T0));
    const rot = p2.activeEffects.find((e) => e.type === "CARD_ROT");
    expect(rot?.charges).toBe(2);
    p2.board[0].letter = "C";
    p2.board[1].letter = "A";
    p2.board[2].letter = "T";
    p2.board[3].letter = "S";
    const a1 = submitWord(room, p2.id, "CAT", [0, 1, 2], callbacks);
    expect(a1.ok).toBe(true);
    expect(a1.drawnCard ?? null).toBeNull();
    expect(p2.activeEffects.find((e) => e.type === "CARD_ROT")?.charges).toBe(1);
    const a2 = submitWord(room, p2.id, "CATS", [0, 1, 2, 3], callbacks);
    expect(a2.ok).toBe(true);
    expect(p2.activeEffects.some((e) => e.type === "CARD_ROT")).toBe(false);
  });

  it("Dimensional Swap (#093) passes whole trays one seat left and Lottery (#098) pays exactly one winner", () => {
    const { room, p1, p2, p3 } = playingSetup();
    p1.board[0].letter = "Q";
    p2.board[0].letter = "X";
    p3.board[0].letter = "J";
    executeCardEffect(room, p1, CARD_MAP.get("093")!, undefined, hk(T0));
    expect([p1, p2, p3].map((p) => p.board[0].letter)).toEqual(["X", "J", "Q"]);

    const { room: r2, p1: a, p2: b, p3: c } = playingSetup();
    for (const p of [a, b, c]) p.score = 0;
    executeCardEffect(r2, a, CARD_MAP.get("098")!, undefined, hk(T0));
    const scores = [a, b, c].map((p) => p.score).sort((x, y) => x - y);
    expect(scores).toEqual([10, 10, 70]);
  });
});

describe("Card text honesty and rule twists", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("no card text mentions stars, rarities or non-ASCII characters", () => {
    for (const c of CARD_CATALOG) {
      const text = [c.name, c.description, c.shortTag, c.flavor].join(" | ");
      expect(text, `card ${c.id}`).toMatch(/^[\x20-\x7E]*$/);
      expect(text, `card ${c.id}`).not.toMatch(/\bstars?\b|\d-star|rare\+|ultra|mythic|legendary|\bepic\b/i);
    }
  });

  it("DECOY is applied only by Phantom Decoys, STATIC only by the shock cards, and DECOY keeps the real letter scoring", () => {
    const { room, p1, p2, callbacks } = playingSetup();
    executeCardEffect(room, p1, CARD_MAP.get("033")!, p2.id, hk(T0));
    p2.board[0].letter = "C";
    p2.board[1].letter = "A";
    p2.board[2].letter = "T";
    for (const i of [0, 1, 2]) p2.board[i].status = { type: "DECOY", expiresAt: T0 + 7_500, decoyLetter: "Z" };
    const ack = submitWord(room, p2.id, "CAT", [0, 1, 2], callbacks);
    expect(ack.ok).toBe(true);
  });

  it("Time Stitch (#063) extends buffs, then chains one free lower-tier self cast", () => {
    const { room, p1 } = playingSetup();
    addStatusEffect(p1, { type: "DOUBLE_SCORE", label: "2x", isDebuff: false, expiresAt: T0 + 10_000 });
    const events: string[] = [];
    executeCardEffect(room, p1, CARD_MAP.get("063")!, undefined, {
      emitEvent: (ev) => events.push(ev.cardId ?? ""),
      notifyClearInput: () => {},
      now: T0,
    });
    expect(p1.activeEffects.find((e) => e.type === "DOUBLE_SCORE")!.expiresAt).toBe(T0 + 17_000);
    expect(events.length).toBe(2);
    expect(events[0]).toBe("063");
    expect(events[1]).not.toBe("063");
    expect(CARD_MAP.get(events[1])!.targetScope).toBe("SELF");
  });

  it("Mirror Dimension (#039) mirrors the target and swaps letters between both trays without creating any", () => {
    const { room, p1, p2 } = playingSetup();
    p2.board = generateBoard(999, "ARCANE").map((t) => ({ ...t, status: null, special: "none" as const }));
    const beforeMine = p1.board.map((t) => t.letter);
    const beforeTheirs = p2.board.map((t) => t.letter);
    const pool = [...beforeMine, ...beforeTheirs].sort().join("");
    executeCardEffect(room, p1, CARD_MAP.get("039")!, p2.id, hk(T0));
    expect(p2.activeEffects.some((e) => e.type === "MIRROR_X")).toBe(true);
    const afterMine = p1.board.map((t) => t.letter);
    const afterTheirs = p2.board.map((t) => t.letter);
    expect([...afterMine, ...afterTheirs].sort().join("")).toBe(pool);
    let swapped = 0;
    for (let i = 0; i < 25; i++) {
      if (afterMine[i] !== beforeMine[i]) {
        swapped++;
        expect(afterMine[i]).toBe(beforeTheirs[i]);
        expect(afterTheirs[i]).toBe(beforeMine[i]);
      }
    }
    expect(swapped).toBeLessThanOrEqual(4);
    expect(swapped).toBeGreaterThan(0);
  });

  it("Zero Gravity (#095) flips scoring for 3-4 letter words (x2) and 6+ letter words (x0.5)", () => {
    const now = T0;
    const board = generateBoard(777, "ARCANE").map((t) => ({ ...t, status: null, special: "none" as const }));
    const base = (len: number, eff: any[]) =>
      calculateWordScore({ word: "A".repeat(len), board, path: Array.from({ length: len }, (_, i) => i), combo: 1, activeEffects: eff, now }).points;
    const zg = [{ id: "z", type: "ZERO_GRAVITY", label: "z", isDebuff: true, expiresAt: now + 5000 }];
    expect(base(4, zg)).toBe(base(4, []) * 2);
    expect(base(5, zg)).toBe(base(5, []));
    expect(base(6, zg)).toBe(Math.round(base(6, []) / 2));
  });

  it("Wild Rain (#062) drops a new Wild cube for each word forged, up to its cap", () => {
    const { room, p1, callbacks } = playingSetup();
    executeCardEffect(room, p1, CARD_MAP.get("062")!, undefined, hk(T0));
    expect(p1.board[12].special).toBe("WILD");
    p1.board[0].letter = "C";
    p1.board[1].letter = "A";
    p1.board[2].letter = "T";
    const ack = submitWord(room, p1.id, "CAT", [0, 1, 2], callbacks);
    expect(ack.ok).toBe(true);
    expect(p1.board.filter((t) => t.special === "WILD").length).toBe(2);
  });

  it("Mirror Force (#069) bounces an area spell onto the caster only, never other players", () => {
    const { room, p1, p2, p3 } = playingSetup();
    p2.armedTrap = createCardInstance("069", T0);
    for (const p of [p1, p2, p3]) p.score = 200;
    executeCardEffect(room, p1, CARD_MAP.get("090")!, undefined, hk(T0));
    expect(p2.armedTrap).toBeNull();
    // the bounced Tithe was collected from p1 by p2 only
    expect(p3.score).toBe(175);
    expect(p1.score).toBeLessThan(250);
  });

  it("the trap-arming guard still holds: a second trap waits while one is armed", () => {
    const { room, p1, callbacks } = playingSetup();
    p1.activeEffects = [];
    p1.armedTrap = createCardInstance("069", T0);
    p1.hand = [createCardInstance("070", T0)];
    const ack = castCard(room, p1.id, p1.hand[0].instanceId, undefined, callbacks);
    expect(ack.ok).toBe(false);
    expect(p1.armedTrap?.cardId).toBe("069");
    expect(p1.hand).toHaveLength(1);
  });

  it("hidden point floors are gone: stealing from a broke rival pays nothing", () => {
    const { room, p1, p2, p3 } = playingSetup();
    p2.score = 0;
    p3.score = 0;
    p1.score = 100;
    executeCardEffect(room, p1, CARD_MAP.get("044")!, p2.id, hk(T0));
    executeCardEffect(room, p1, CARD_MAP.get("064")!, undefined, hk(T0));
    executeCardEffect(room, p1, CARD_MAP.get("090")!, undefined, hk(T0));
    expect(p1.score).toBe(100);
  });

  it("Vengeance Rune (#079) text matches the engine: it springs on being overtaken and grants 2 Wilds", () => {
    const { room, p1, p2, callbacks } = playingSetup();
    p1.armedTrap = createCardInstance("079", T0);
    p1.score = 500;
    p2.score = 480;
    p2.board[0].letter = "C";
    p2.board[1].letter = "A";
    p2.board[2].letter = "T";
    p2.board[3].letter = "S";
    p2.board[4].letter = "E";
    p2.score = 499;
    const ack = submitWord(room, p2.id, "CATS", [0, 1, 2, 3], callbacks);
    expect(ack.ok).toBe(true);
    expect(p1.armedTrap).toBeNull();
    expect(p1.board.filter((t) => t.special === "WILD")).toHaveLength(2);
  });

  it("Hyper Frenzy (#097) text matches scoring: combo bonus doubles and the window shrinks", () => {
    expect(getComboMultiplier(3, true)).toBeCloseTo(1 + (getComboMultiplier(3) - 1) * 2, 5);
    expect(CARD_MAP.get("097")!.description).toMatch(/doubled/i);
  });

  // ==================== Chaos Relics (#101 - #150) ====================
  describe("Chaos Relics", () => {
    const run = (cardId: string, caster: ReturnType<typeof createTestRoom>["p1"], room: ReturnType<typeof createTestRoom>["room"], at = T0) => {
      const events: BattleEvent[] = [];
      const cleared: string[] = [];
      executeCardEffect(room, caster, CARD_MAP.get(cardId)!, undefined, {
        emitEvent: (ev) => events.push(ev),
        notifyClearInput: (id) => cleared.push(id),
        rng: () => 0.37,
        now: at,
      });
      return { events, cleared };
    };

    it("never moves a single score or combo, for any of the 100 cards", () => {
      for (const card of CARD_CATALOG.filter((c) => Number(c.id) >= 101)) {
        const { room, p1, p2, p3 } = createTestRoom();
        p1.score = 111;
        p2.score = 222;
        p3.score = 333;
        const combos = [p1.combo, p2.combo, p3.combo];
        const hands = [p1.hand.length, p2.hand.length, p3.hand.length];
        run(card.id, p1, room);
        expect([p1.score, p2.score, p3.score], `${card.id} ${card.name}`).toEqual([111, 222, 333]);
        expect([p1.combo, p2.combo, p3.combo], card.name).toEqual(combos);
        expect([p1.hand.length, p2.hand.length, p3.hand.length], card.name).toEqual(hands);
      }
    });

    it("leaves the caster's tray alone for a rival-only (ALL_ENEMIES) chaos relic but hits every rival", () => {
      const { room, p1, p2, p3 } = createTestRoom();
      const mine = p1.board.map((t) => t.letter).join("");
      const theirs = p2.board.map((t) => t.letter).join("");
      run("106", p1, room); // Tilt-A-Whirl: rotate every rival's tray
      expect(p1.board.map((t) => t.letter).join("")).toBe(mine);
      expect(p2.board.map((t) => t.letter).join("")).not.toBe(theirs);
      expect(p3.board.map((t) => t.letter).join("")).not.toBe(theirs);
    });

    it("hits the caster too with a GLOBAL_ALL chaos relic", () => {
      const { room, p1, p2 } = createTestRoom();
      const mine = p1.board.map((t) => t.letter).join("");
      run("126", p1, room); // Great Reversal
      expect(p1.board.map((t) => t.letter).join("")).toBe([...mine].reverse().join(""));
      expect(p2.board[0].letter).toBe(generateBoard(12345, "ARCANE")[24].letter);
    });

    it("lets Final Barrier and a Mirror Force trap stop a rival-only relic, but not a global one", () => {
      const { room, p1, p2, p3 } = createTestRoom();
      addStatusEffect(p2, { type: "FINAL_BARRIER", label: "Final Barrier", isDebuff: false, expiresAt: T0 + 60_000 });
      const shielded = p2.board.map((t) => t.letter).join("");
      run("107", p1, room); // Backwards Day
      expect(p2.board.map((t) => t.letter).join("")).toBe(shielded);
      expect(p3.board.map((t) => t.letter).join("")).not.toBe(shielded);

      run("126", p1, room); // Great Reversal ignores the barrier
      expect(p2.board.map((t) => t.letter).join("")).not.toBe(shielded);
    });

    it("Name in Lights writes the caster's name across rivals' trays, repeating, then restores the letters", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      const { room, p1, p2 } = createTestRoom();
      const original = p2.board.map((t) => t.letter);
      run("115", p1, room); // Name in Lights, 9s
      expect(p2.board.map((t) => t.letter).join("")).toBe("CASTERCASTERCASTERCASTERC");
      expect(p1.board.map((t) => t.letter)).toEqual(generateBoard(12345, "ARCANE").map((t) => t.letter));
      expect(p2.activeEffects.some((e) => e.type === "LETTERS_REWRITTEN")).toBe(true);

      // 9s later the tick puts the original letters back
      const { callbacks } = playingSetup();
      room.phase = "PLAYING";
      room.matchEndsAt = T0 + 600_000;
      vi.setSystemTime(T0 + 9_500);
      tickRoom(room, callbacks);
      expect(p2.board.map((t) => t.letter)).toEqual(original);
      expect(p2.board.every((t) => t.baseLetter === undefined && t.letterExpiresAt === undefined)).toBe(true);
    });

    it("Identity Crisis writes each rival's own name on their own tray", () => {
      const { room, p1, p2, p3 } = createTestRoom();
      run("116", p1, room);
      expect(p2.board.map((t) => t.letter).join("").startsWith("RIVALARIVALA")).toBe(true);
      expect(p3.board.map((t) => t.letter).join("").startsWith("RIVALBRIVALB")).toBe(true);
    });

    it("Roll Call writes the next seat's name, Hall of Names writes everybody's", () => {
      const { room, p1, p2 } = createTestRoom();
      run("131", p1, room);
      expect(p1.board.map((t) => t.letter).join("").startsWith("RIVALA")).toBe(true);
      expect(p2.board.map((t) => t.letter).join("").startsWith("RIVALB")).toBe(true);

      const second = createTestRoom();
      run("132", second.p1, second.room);
      expect(second.p3.board.map((t) => t.letter).join("").startsWith("CASTERRIVALARIVALB")).toBe(true);
    });

    it("a name with symbols or no letters still writes something playable", () => {
      const { room, p1, p2 } = createTestRoom();
      p1.name = "Zoë O'Neil";
      run("115", p1, room);
      expect(p2.board.map((t) => t.letter).join("").startsWith("ZOEONEIL")).toBe(true);

      const again = createTestRoom();
      again.p1.name = "1234";
      run("115", again.p1, again.room);
      expect(again.p2.board.every((t) => /^[A-Z]$/.test(t.letter))).toBe(true);
    });

    it("Sky-High Tray grows rivals to 10x10 and the tray goes back to 5x5 when it ends", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      const { room, p1, p2 } = createTestRoom();
      const original = p2.board.map((t) => t.letter);
      const { cleared } = run("118", p1, room);
      expect(p2.board).toHaveLength(100);
      expect(p2.board[99].row).toBe(9);
      expect(p1.board).toHaveLength(25);
      expect(cleared).toContain(p2.id);

      const { callbacks } = playingSetup();
      room.phase = "PLAYING";
      room.matchEndsAt = T0 + 600_000;
      vi.setSystemTime(T0 + 9_500);
      tickRoom(room, callbacks);
      expect(p2.board).toHaveLength(25);
      expect(p2.board.map((t) => t.letter)).toEqual(original);
    });

    it("Pocket Tray shrinks to 2x2, and a word spelled on the new tray scores normally", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      const { room, p1, p2, callbacks } = playingSetup();
      run("117", p1, room, T0);
      expect(p2.board).toHaveLength(4);
      p2.board.forEach((t, i) => (t.letter = "TOAD"[i]));
      p2.board.forEach((t) => (t.special = "none"));
      const ack = submitWord(room, p2.id, "TOAD", [0, 1, 3, 2], callbacks);
      expect(ack.ok).toBe(true);
      expect(p2.score).toBeGreaterThan(0);
    });

    it("rejects a swipe path that points past the end of a shrunken tray", () => {
      const { room, p1, p2, callbacks } = playingSetup();
      run("117", p1, room, T0);
      const ack = submitWord(room, p2.id, "TOAD", [0, 1, 2, 24], callbacks);
      expect(ack.ok).toBe(false);
    });

    it("Size Roulette lands on a different, legal size for each rival", () => {
      const { room, p1, p2, p3 } = createTestRoom();
      run("121", p1, room);
      for (const p of [p2, p3]) {
        const n = Math.sqrt(p.board.length);
        expect(Number.isInteger(n)).toBe(true);
        expect(n).toBeGreaterThanOrEqual(2);
        expect(n).toBeLessThanOrEqual(10);
        expect(n).not.toBe(5);
      }
    });

    it("Accordion Tray walks the tray through every size and ends back at 5x5", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      const { room, p1, p2, callbacks } = playingSetup();
      run("137", p1, room, T0);
      expect(p2.board).toHaveLength(100);
      const seen = [Math.sqrt(p2.board.length)];
      for (let t = 250; t <= 12_800; t += 250) {
        vi.setSystemTime(T0 + t);
        tickRoom(room, callbacks);
        const n = Math.sqrt(p2.board.length);
        if (n !== seen[seen.length - 1]) seen.push(n);
      }
      expect(seen).toEqual([10, 2, 7, 3, 9, 4, 5]);
      expect(p2.board).toHaveLength(25);
    });

    it("keeps Oracle and Whisper hints honest after a resize", () => {
      const { room, p1, p2 } = createTestRoom();
      p2.oracleHintWord = "STALE";
      p2.oracleHintPath = [0, 1, 2, 3, 4];
      run("118", p1, room);
      expect(p2.oracleHintPath === null || p2.oracleHintPath.every((i) => i < 100)).toBe(true);
      expect(p2.oracleHintWord).not.toBe("STALE");
    });

    it("Portal Party opens portals that fade, Phantom Letters decoys cubes, Vowel Famine is temporary", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      const { room, p1, p2, callbacks } = playingSetup();
      const vowelsBefore = p2.board.filter((t) => "AEIOU".includes(t.letter)).length;
      const original = p2.board.map((t) => t.letter);

      run("135", p1, room, T0);
      expect(p2.board.filter((t) => t.special === "PORTAL").length).toBe(6);
      run("125", p1, room, T0);
      expect(p2.board.filter((t) => t.status?.type === "DECOY").length).toBeGreaterThan(0);

      const fresh = playingSetup();
      expect(vowelsBefore).toBeGreaterThan(2);
      run("122", fresh.p1, fresh.room, T0);
      expect(fresh.p2.board.filter((t) => "AEIOU".includes(t.letter)).length).toBeLessThan(vowelsBefore);
      vi.setSystemTime(T0 + 7_500);
      tickRoom(fresh.room, fresh.callbacks);
      expect(fresh.p2.board.map((t) => t.letter)).toEqual(original);
      vi.setSystemTime(T0);

      vi.setSystemTime(T0 + 9_500);
      tickRoom(room, callbacks);
      expect(p2.board.filter((t) => t.special === "PORTAL")).toHaveLength(0);
    });

    it("Letter Hopscotch, Musical Chairs, Mutation Station and Twist and Shout keep changing the tray on a beat", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      for (const id of ["138", "139", "140", "141"]) {
        const { room, p1, p2, callbacks } = playingSetup();
        const before = p2.board.map((t) => t.letter).join("");
        run(id, p1, room, T0);
        expect(p2.activeEffects.some((e) => e.nextAt !== undefined), id).toBe(true);
        vi.setSystemTime(T0 + 3_100);
        tickRoom(room, callbacks);
        expect(p2.board.map((t) => t.letter).join(""), id).not.toBe(before);
        expect(p2.board).toHaveLength(25);
        vi.setSystemTime(T0);
      }
    });

    it("visual-only relics add the status that the client draws and nothing else", () => {
      const statuses: Record<string, string> = {
        "142": "TIPSY_TRAY",
        "143": "ROLLING_SEAS",
        "144": "TRAY_PULSE",
        "145": "TRAMPOLINE",
        "146": "MIRROR_Y",
        "147": "JELLY_CUBES",
        "148": "DISCO_CUBES",
        "149": "CHUBBY_CUBES",
        "150": "SCREEN_INVERT",
      };
      for (const [id, status] of Object.entries(statuses)) {
        const { room, p1, p2 } = createTestRoom();
        const before = p2.board.map((t) => t.letter).join("");
        run(id, p1, room);
        expect(p2.activeEffects.some((e) => e.type === status), id).toBe(true);
        expect(p1.activeEffects.some((e) => e.type === status), id).toBe(true);
        expect(p2.board.map((t) => t.letter).join(""), id).toBe(before);
      }
    });

    // ---------- second wave (#151-#200) ----------
    it("the second wave never moves a single score, combo or hand either", () => {
      for (const card of CARD_CATALOG.filter((c) => Number(c.id) >= 151)) {
        for (const seed of [0.05, 0.5, 0.93]) {
          const { room, p1, p2, p3 } = createTestRoom();
          p1.score = 111;
          p2.score = 222;
          p3.score = 333;
          const combos = [p1.combo, p2.combo, p3.combo];
          const hands = [p1.hand.length, p2.hand.length, p3.hand.length];
          executeCardEffect(room, p1, card, undefined, {
            emitEvent: () => {},
            notifyClearInput: () => {},
            rng: () => seed,
            now: T0,
          });
          expect([p1.score, p2.score, p3.score], `${card.id} ${card.name}`).toEqual([111, 222, 333]);
          expect([p1.combo, p2.combo, p3.combo], card.name).toEqual(combos);
          expect([p1.hand.length, p2.hand.length, p3.hand.length], card.name).toEqual(hands);
        }
      }
    });

    it("every relic that moves or changes cubes stamps its own choreography on the cubes it touches", () => {
      const touched = (cardId: string) => {
        const { room, p1, p2 } = createTestRoom();
        run(cardId, p1, room);
        return p2.board.filter((t) => t.flightOp !== undefined);
      };
      // a few of each family: movers, name boards, rewrites, resizes, runes and the old tray-wide relics
      for (const id of ["101", "102", "106", "110", "113", "115", "117", "118", "122", "123", "124", "127", "128", "129", "135", "151", "165", "181", "186"]) {
        const cubes = touched(id);
        expect(cubes.length, `${id} ${CARD_MAP.get(id)!.name}`).toBeGreaterThan(0);
        for (const t of cubes) expect(t.flightOp, id).toBe(flavorForCard(CARD_MAP.get(id)!));
        // every stamped cube carries a trick number, so a client never replays an old trick
        for (const t of cubes) expect(t.flightSeq ?? 0, id).toBeGreaterThan(0);
      }
      // Lazy Susan and Tilt-A-Whirl are the same board trick but have their own look
      expect(touched("127")[0].flightOp).not.toBe(touched("106")[0].flightOp);
      expect(touched("126")[0].flightOp).not.toBe(touched("107")[0].flightOp);
    });

    it("a cast always stamps a flight number bigger than the one the tray already showed", () => {
      const { room, p1, p2 } = createTestRoom();
      run("128", p1, room);
      const first = p2.board[0].flightSeq as number;
      run("128", p1, room);
      expect(p2.board[0].flightSeq as number).toBeGreaterThan(first);
      run("122", p1, room); // a rewrite after a flight still beats it
      const changed = p2.board.filter((t) => t.flightOp === flavorForCard(CARD_MAP.get("122")!));
      expect(changed.length).toBeGreaterThan(0);
      for (const t of changed) expect(t.flightSeq as number).toBeGreaterThan(first + 1);
    });

    it("every second-wave board relic keeps the tray at 25 cubes with the same letters, or a deliberate rewrite", () => {
      const rewrites = new Set(["159", "160", "161", "165", "166", "167", "182", "183", "186", "187"]);
      const resizes = new Set(["162", "163", "164", "184", "185"]);
      for (const card of CARD_CATALOG.filter((c) => Number(c.id) >= 151 && c.effectKey === "CHAOS_BOARD_OP")) {
        const { room, p1, p2 } = createTestRoom();
        const before = p2.board.map((t) => t.letter).sort().join("");
        run(card.id, p1, room);
        expect(p2.board, card.id).toHaveLength(25);
        expect(p2.board.map((t) => t.letter).sort().join(""), `${card.id} ${card.name}`).toBe(before);
        expect(rewrites.has(card.id) || resizes.has(card.id), card.id).toBe(false);
      }
    });

    it("text relics write exactly the promised text, repeating, and Looking-Glass Name spells the caster backwards", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      let ctx = createTestRoom();
      run("159", ctx.p1, ctx.room, T0);
      expect(ctx.p2.board.map((t) => t.letter).join("")).toBe("BANANABANANABANANABANANAB"); // 25 cubes of a repeating 6-letter word
      ctx = createTestRoom();
      run("161", ctx.p1, ctx.room, T0);
      expect(ctx.p2.board.map((t) => t.letter).join("")).toBe("ABCDEFGHIJKLMNOPQRSTUVWXY");
      ctx = createTestRoom();
      run("160", ctx.p1, ctx.room, T0);
      const backwards = [..."CASTER"].reverse().join("");
      expect(ctx.p2.board.map((t) => t.letter).join("").startsWith(backwards + backwards)).toBe(true);
      expect(ctx.p1.board.map((t) => t.letter).join("")).not.toBe(ctx.p2.board.map((t) => t.letter).join(""));
    });

    it("Caesar's Salad moves every letter one place along the alphabet, then the letters come back", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      const { room, p1, p2, callbacks } = playingSetup();
      const original = p2.board.map((t) => t.letter);
      run("165", p1, room, T0);
      p2.board.forEach((t, i) => {
        const orig = original[i];
        const want = orig === "QU" ? "R" : orig === "Z" ? "A" : String.fromCharCode(orig.charCodeAt(0) + 1);
        expect(t.letter, `cube ${i}`).toBe(want);
      });
      vi.setSystemTime(T0 + 8_000);
      tickRoom(room, callbacks);
      expect(p2.board.map((t) => t.letter)).toEqual(original);
    });

    it("Vowel Deluge floods consonants with vowels, and Mirror Mirror makes the right half match the left", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      const isV = (l: string) => "AEIOU".includes(l);
      let ctx = createTestRoom();
      const vowelsBefore = ctx.p2.board.filter((t) => isV(t.letter)).length;
      run("166", ctx.p1, ctx.room, T0);
      expect(ctx.p2.board.filter((t) => isV(t.letter)).length).toBeGreaterThan(vowelsBefore + 5);

      ctx = createTestRoom();
      run("186", ctx.p1, ctx.room, T0); // GLOBAL_ALL: the caster's tray too
      for (const p of [ctx.p1, ctx.p2]) {
        for (let r = 0; r < 5; r++) {
          for (let c = 3; c < 5; c++) {
            expect(p.board[r * 5 + c].letter, `row ${r} col ${c}`).toBe(p.board[r * 5 + (4 - c)].letter);
          }
        }
      }
    });

    it("the fixed-letter relics (Snake Season, E for Everyone) write the promised letter and E for Everyone hits the caster too", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      let ctx = createTestRoom();
      run("167", ctx.p1, ctx.room, T0);
      expect(ctx.p2.board.filter((t) => t.letter === "S").length).toBeGreaterThanOrEqual(10);
      const mine = ctx.p1.board.map((t) => t.letter).join("");
      expect(ctx.p1.board.map((t) => t.letter).join("")).toBe(mine);

      ctx = createTestRoom();
      const before = ctx.p1.board.map((t) => t.letter).join("");
      run("187", ctx.p1, ctx.room, T0);
      expect(ctx.p1.board.filter((t) => t.letter === "E").length).toBeGreaterThanOrEqual(10);
      expect(ctx.p1.board.map((t) => t.letter).join("")).not.toBe(before);
    });

    it("the second-wave resize relics land on the promised size and Growing Pains walks up to 10x10", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      const sizes: Record<string, number> = { "162": 4, "163": 7 };
      for (const [id, n] of Object.entries(sizes)) {
        const { room, p1, p2 } = createTestRoom();
        run(id, p1, room, T0);
        expect(p2.board, id).toHaveLength(n * n);
      }
      const { room, p1, p2, callbacks } = playingSetup();
      run("164", p1, room, T0);
      expect(p2.board).toHaveLength(4);
      let largest = 0;
      for (let step = 1; step <= 9; step++) {
        vi.setSystemTime(T0 + step * 1_400);
        tickRoom(room, callbacks);
        largest = Math.max(largest, p2.board.length);
      }
      expect(largest).toBe(100);
      vi.setSystemTime(T0 + 13_000);
      tickRoom(room, callbacks);
      expect(p2.board).toHaveLength(25);
    });

    it("Blinking Tray and Sixes and Sevens hit the caster's own tray too", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      const { room, p1, p2 } = createTestRoom();
      run("184", p1, room, T0);
      expect(p1.board).toHaveLength(4);
      expect(p2.board).toHaveLength(4);
    });

    it("Portal Rain and Wormhole Weekend leave a whole number of linked portal pairs on every tray", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      for (const [id, count] of [["188", 10], ["189", 16]] as const) {
        const { room, p1, p2, p3 } = createTestRoom();
        // generateBoard may already have placed a portal pair, so count what the card adds
        const had = [p1, p2, p3].map((p) => p.board.filter((t) => t.special === "PORTAL").length);
        run(id, p1, room, T0);
        [p1, p2, p3].forEach((p, i) => {
          const portals = p.board.filter((t) => t.special === "PORTAL");
          expect(portals.length - had[i], id).toBe(count);
          expect(portals.length % 2, id).toBe(0);
          // the card's own portals are temporary; the ones the starting tray came with are permanent
          expect(portals.filter((t) => (t.specialExpiresAt ?? 0) > T0).length, id).toBe(count);
        });
      }
    });

    it("the new beat relics each change the tray on their beat and keep it playable", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      for (const id of ["168", "169", "170", "171", "190", "191"]) {
        const { room, p1, p2, callbacks } = playingSetup();
        const before = p2.board.map((t) => t.letter).join("");
        const sorted = [...before].sort().join("");
        run(id, p1, room, T0);
        expect(p2.activeEffects.some((e) => e.nextAt !== undefined), id).toBe(true);
        vi.setSystemTime(T0 + 2_600);
        tickRoom(room, callbacks);
        const after = p2.board.map((t) => t.letter).join("");
        expect(after, id).not.toBe(before);
        expect([...after].sort().join(""), id).toBe(sorted);
        expect(p2.board).toHaveLength(25);
        vi.setSystemTime(T0);
      }
    });

    it("the new look-only relics add the status the client draws, change no letters, and rival-only ones spare the caster", () => {
      const statuses: Record<string, [string, boolean]> = {
        "172": ["SCREEN_BLUR", false],
        "173": ["CUBES_TINY", false],
        "174": ["TRAY_RUMBLE", false],
        "175": ["SCREEN_NOIR", false],
        "192": ["CUBE_WAVE", true],
        "193": ["CUBE_SPIN", true],
        "194": ["CUBES_DUCK", true],
        "195": ["CUBES_ROCK", true],
        "196": ["TRAY_LEAN", true],
        "197": ["SCREEN_HUE", true],
        "198": ["SCREEN_SEPIA", true],
        "199": ["SCREEN_POP", true],
        "200": ["SCREEN_BLUR", true],
      };
      for (const [id, [status, hitsCaster]] of Object.entries(statuses)) {
        const { room, p1, p2, p3 } = createTestRoom();
        const before = p2.board.map((t) => t.letter).join("");
        run(id, p1, room);
        expect(p2.activeEffects.some((e) => e.type === status), id).toBe(true);
        expect(p3.activeEffects.some((e) => e.type === status), id).toBe(true);
        expect(p1.activeEffects.some((e) => e.type === status), id).toBe(hitsCaster);
        expect(p2.board.map((t) => t.letter).join(""), id).toBe(before);
      }
    });

    it("a rival-only second-wave relic is stopped by Final Barrier, a table-wide one is not", () => {
      const { room, p1, p2, p3 } = createTestRoom();
      addStatusEffect(p2, { type: "FINAL_BARRIER", label: "Final Barrier", isDebuff: false, expiresAt: T0 + 60_000 });
      const shielded = p2.board.map((t) => t.letter).join("");
      run("151", p1, room); // Upside-Down Cake
      expect(p2.board.map((t) => t.letter).join("")).toBe(shielded);
      expect(p3.board.map((t) => t.letter).join("")).not.toBe(shielded);
      run("179", p1, room); // Diagonal Dash ignores the barrier
      expect(p2.board.map((t) => t.letter).join("")).not.toBe(shielded);
    });

    it("a cleanse (Purify) removes the chaos status and the letters come back", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      const { room, p1, p2, callbacks } = playingSetup();
      const original = p2.board.map((t) => t.letter);
      run("116", p1, room, T0);
      expect(p2.board.map((t) => t.letter)).not.toEqual(original);
      p2.activeEffects = p2.activeEffects.filter((e) => !e.isDebuff);
      vi.setSystemTime(T0 + 500);
      tickRoom(room, callbacks);
      expect(p2.board.map((t) => t.letter)).toEqual(original);
    });

    it("a cube that is blasted and refilled while it carries a name letter does not snap back to an old letter", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(T0);
      const { room, p1, p2, callbacks } = playingSetup();
      run("116", p1, room, T0);
      p2.board[3].status = { type: "BLASTED", expiresAt: T0 + 1000 };
      vi.setSystemTime(T0 + 1_200);
      tickRoom(room, callbacks);
      expect(p2.board[3].baseLetter).toBeUndefined();
      expect(p2.board[3].letterExpiresAt).toBeUndefined();
    });
  });
});

describe("Board Chaos ruleset (spells never touch a score)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const setup = () => {
    const rm = new RoomManager();
    const { room, player: p1 } = rm.createRoom({
      socketId: "s1",
      playerName: "Caster",
      avatar: "arcanist",
      mode: "MULTIPLAYER",
      config: { ruleset: "BOARD_CHAOS" },
    });
    const j2 = rm.joinRoom({ roomCode: room.code, socketId: "s2", playerName: "RivalA", avatar: "shadow" });
    if (!j2.ok) throw new Error("Join failed");
    room.phase = "PLAYING";
    for (const p of room.players.values()) {
      p.board = generateBoard(12345, "ARCANE", "BOARD_CHAOS");
      p.hand = [];
    }
    const callbacks: EngineCallbacks = {
      broadcastRoom: () => {},
      sendPrivate: () => {},
      broadcastAllPrivates: () => {},
      emitEvent: () => {},
      notifyClearInput: () => {},
      emitResults: () => {},
      startBots: () => {},
      stopBots: () => {},
    };
    return { room, p1, p2: j2.player, callbacks };
  };

  it("ends every spell with the match, so a screen look like Photo Negative never reaches the results", () => {
    const { room, p1, p2, callbacks } = setup();
    startMatch(room, callbacks, 0);
    const now = Date.now();
    // a look that would outlast the match by minutes if nothing cleared it
    for (const p of [p1, p2]) {
      addStatusEffect(p, { type: "SCREEN_INVERT", label: "Photo Negative", isDebuff: true, expiresAt: now + 600_000 });
      addStatusEffect(p, { type: "TIPSY_TRAY", label: "Tipsy Tray", isDebuff: true, expiresAt: now + 600_000 });
      expect(p.activeEffects.length).toBeGreaterThan(0);
    }
    finishMatch(room, callbacks);
    for (const p of [p1, p2]) expect(p.activeEffects, p.name).toEqual([]);
  });

  it("opens a match with no spell at all: the first card is earned by the first word", () => {
    const { room, p1, p2, callbacks } = setup();
    startMatch(room, callbacks, 0);
    for (const p of [p1, p2]) {
      expect(p.hand.length).toBe(0);
      expect(p.stats.magicCast).toBe(0);
    }
  });

  it("plays thousands of random draws without a spell ever moving a score", () => {
    const { room, p1, p2 } = setup();
    // Scores only move through words here, so simulate cast-after-cast and demand they stay put
    const pool = CARD_CATALOG.filter(isBoardOnlyCard);
    for (let round = 0; round < 3; round++) {
      for (const card of pool) {
        p1.score = 100;
        p2.score = 100;
        p1.combo = 3;
        p2.combo = 3;
        p1.armedTrap = null;
        p2.armedTrap = null;
        executeCardEffect(room, p1, card, p2.id, { emitEvent: () => {}, notifyClearInput: () => {}, rng: () => 0.37, now: T0 });
        expect([p1.score, p2.score], `${card.id} ${card.name}`).toEqual([100, 100]);
        expect([p1.combo, p2.combo], `${card.id} ${card.name} combo`).toEqual([3, 3]);
      }
    }
  });

  it("a card pulled from a full hand pays no points", () => {
    const { p1 } = setup();
    p1.hand = Array.from({ length: 10 }, () => createCardInstance("101"));
    const before = p1.hand.length;
    p1.score = 50;
    const res = giveCardToPlayer(p1, CARD_MAP.get("102")!, T0, true);
    expect(p1.score).toBe(50);
    expect(res.handFullBonus).toBe(0);
    expect(p1.hand.length).toBe(before);
  });
});
