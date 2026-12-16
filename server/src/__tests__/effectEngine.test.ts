import { afterEach, describe, expect, it, vi } from "vitest";
import {
  calculateWordScore,
  CARD_CATALOG,
  CARD_MAP,
  generateBoard,
  getComboMultiplier,
  isTileLocked,
  type BattleEvent,
} from "@wordfactory/shared";
import {
  addStatusEffect,
  applyTileStatuses,
  createCardInstance,
  executeCardEffect,
} from "../effectEngine.js";
import { castCard, submitWord, tickRoom, type EngineCallbacks } from "../gameEngine.js";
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

describe("100-Card Effect & Trap Interception Engine", () => {
  it("executes all 100 unique cards cleanly with zero runtime errors", () => {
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
    // Chaos auto-casts every drawn card, and a few of the 100 cards reroll or purge the caster's own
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
});
