import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CARD_MAP,
  decodeServerMessage,
  encodeMessage,
  MAX_WIRE_CHARS,
  resizeBoard,
  solveBoardWords,
} from "@wordfactory/shared";
import { CLOSE_FLOODING, CLOSE_FULL, CLOSE_IDLE, createGameHub, type GameHub } from "../hub.js";
import { getDictionary } from "../dictionary.js";
import { executeCardEffect } from "../effectEngine.js";
import { finishMatch, startMatch } from "../gameEngine.js";

/** A fake connection that records what the hub sends and closes. */
function fakeConn() {
  const frames: any[] = [];
  const closes: Array<{ code?: number; reason?: string }> = [];
  return {
    frames,
    closes,
    conn: {
      send: (text: string) => frames.push(decodeServerMessage(text)),
      close: (code?: number, reason?: string) => closes.push({ code, reason }),
    },
    acks: () => frames.filter((f) => f && "a" in f),
    events: (name: string) => frames.filter((f) => f && f.e === name),
  };
}

function connect(hub: GameHub) {
  const c = fakeConn();
  const id = hub.open(c.conn)!;
  const send = (e: string, d?: unknown, i?: number) => hub.message(id, encodeMessage({ e, d, i }));
  return { ...c, id, send };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("game hub", () => {
  it("creates and joins a room, and fans room state out to both players", () => {
    const hub = createGameHub();
    const a = connect(hub);
    const b = connect(hub);
    a.send("room:create", { playerName: "Alice", avatar: "arcanist", mode: "MULTIPLAYER" }, 1);
    const created = a.acks()[0].d;
    expect(created.ok).toBe(true);
    expect(created.roomCode).toMatch(/^[A-Z]{4}$/);

    b.send("room:join", { roomCode: created.roomCode, playerName: "Bob", avatar: "shadow" }, 1);
    expect(b.acks()[0].d.ok).toBe(true);
    const lastA = a.events("room:state").at(-1).d;
    expect(lastA.players.map((p: any) => p.name)).toEqual(["Alice", "Bob"]);
    expect(b.events("player:private")).toHaveLength(1);
    expect(hub.connectionCount).toBe(2);
  });

  it("answers a join for an unknown room with an error and no crash", () => {
    const hub = createGameHub();
    const a = connect(hub);
    a.send("room:join", { roomCode: "ZZZZ", playerName: "Al", avatar: "x" }, 5);
    expect(a.acks()[0]).toEqual({ a: 5, d: { ok: false, error: expect.any(String) } });
  });

  it("ignores junk: bad JSON, unknown events, wrong types, oversized frames", () => {
    const hub = createGameHub();
    const a = connect(hub);
    const before = a.frames.length;
    for (const raw of ["", "{", "[]", "null", '{"e":"nope"}', '{"e":"room:create","d":5,"i":1}', "x".repeat(70_000)]) {
      hub.message(a.id, raw);
    }
    hub.message(a.id, undefined);
    hub.message(a.id, new ArrayBuffer(8));
    // the malformed create gets a polite failure, everything else is dropped
    expect(a.frames.slice(before)).toEqual([{ a: 1, d: { ok: false, error: "Could not create the room." } }]);
    expect(hub.connectionCount).toBe(1);
  });

  it("clamps config and refuses values the lobby never offers", () => {
    const hub = createGameHub();
    const a = connect(hub);
    a.send(
      "room:create",
      {
        playerName: "Alice",
        avatar: "arcanist",
        mode: "MULTIPLAYER",
        config: { durationSeconds: 9999, minWordLength: 1, chaosLevel: "NOPE" },
      },
      1
    );
    const cfg = a.events("room:state").at(-1).d.config;
    expect(cfg).toMatchObject({ durationSeconds: 120, minWordLength: 3, chaosLevel: "ARCANE" });
    a.send("room:updateConfig", { durationSeconds: 90, chaosLevel: "MAYHEM", mode: "SOLO_ARCADE", evil: 1 });
    const next = a.events("room:state").at(-1).d.config;
    expect(next).toMatchObject({ durationSeconds: 90, chaosLevel: "MAYHEM", mode: "MULTIPLAYER" });
    expect(next).not.toHaveProperty("evil");
  });

  it("only lets the host start, and rejects out of range paths", () => {
    const hub = createGameHub();
    const a = connect(hub);
    const b = connect(hub);
    a.send("room:create", { playerName: "Alice", avatar: "x", mode: "MULTIPLAYER" }, 1);
    const code = a.acks()[0].d.roomCode;
    b.send("room:join", { roomCode: code, playerName: "Bob", avatar: "y" }, 1);
    b.send("room:start");
    expect(hub.roomManager.getRoom(code)!.phase).toBe("LOBBY");
    a.send("game:submitWord", { word: "CAT", explicitPath: [99] }, 2);
    expect(a.acks().at(-1)!.d.ok).toBe(false);
    a.send("room:start");
    expect(hub.roomManager.getRoom(code)!.phase).toBe("COUNTDOWN");
    a.send("room:leave");
    b.send("room:leave");
    hub.close(a.id);
    hub.close(b.id);
  });

  it("carries a resized tray over the wire and accepts a swipe on a cube past the old 5x5 range", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const hub = createGameHub();
    const a = connect(hub);
    a.send("room:create", { playerName: "Alice", avatar: "x", mode: "SOLO_ARCADE" }, 1);
    const code = a.acks()[0].d.roomCode;
    const room = hub.roomManager.getRoom(code)!;
    startMatch(room, hub.callbacks, 0);
    const me = [...room.players.values()][0];

    // A 10x10 tray from Growth Spurt (#134): 100 cubes reach the client in one private frame
    const grow = CARD_MAP.get("134")!;
    executeCardEffect(room, me, grow, undefined, {
      emitEvent: () => {},
      notifyClearInput: () => {},
      now: Date.now(),
    });
    hub.callbacks.broadcastAllPrivates(room);
    const priv = a.events("player:private").at(-1).d;
    expect(priv.board).toHaveLength(100);
    expect(priv.board[99]).toMatchObject({ index: 99, row: 9, col: 9 });
    expect(JSON.stringify(a.events("player:private").at(-1)).length).toBeLessThan(MAX_WIRE_CHARS);

    // Spell a real word along the bottom-right corner of the big tray (cube indices 88..99 are not in 0..24)
    const word = solveBoardWords(me.board, getDictionary().trie, { minLength: 3, maxResults: 200 }).find((w) =>
      w.path.some((i) => i > 24)
    );
    expect(word, "a 10x10 tray always has a word that uses a cube past index 24").toBeDefined();
    a.send("game:submitWord", { word: word!.word, explicitPath: word!.path }, 9);
    expect(a.acks().at(-1)!.d.ok).toBe(true);

    // Once the tray has shrunk back, a swipe that points past its end is never followed. The server either
    // refuses the word or, when the word happens to be spellable on the 5x5 tray, spells it along its own
    // in-range path (about 1 random board in 50 holds AGAIN), so the check is on the path, not on ok.
    me.activeEffects = me.activeEffects.filter((e) => e.type !== "BOARD_RESIZED");
    me.board = resizeBoard(me.board, 5, () => 0.4);
    const stale = [30, 31, 32, 33, 34];
    a.send("game:submitWord", { word: "AGAIN", explicitPath: stale }, 10);
    const late = a.acks().at(-1)!.d;
    if (late.ok) {
      expect(late.path).not.toEqual(stale);
      expect((late.path as number[]).every((i) => i >= 0 && i < 25)).toBe(true);
    } else {
      expect(late.ok).toBe(false);
    }
    hub.close(a.id);
  });

  it("removes a player's room state when the connection closes", () => {
    const hub = createGameHub();
    const a = connect(hub);
    a.send("room:create", { playerName: "Alice", avatar: "x", mode: "SOLO_ARCADE" }, 1);
    const code = a.acks()[0].d.roomCode;
    expect(hub.roomManager.getRoom(code)).toBeDefined();
    hub.close(a.id);
    expect(hub.roomManager.getRoom(code)).toBeUndefined();
    expect(hub.connectionCount).toBe(0);
    a.send("ping"); // a closed connection is ignored
  });

  it("answers ping with pong", () => {
    const hub = createGameHub();
    const a = connect(hub);
    a.send("ping");
    expect(a.frames.at(-1)).toEqual({ e: "pong", d: undefined });
  });

  it("refuses connections beyond the cap", () => {
    const hub = createGameHub({ maxConnections: 2 });
    connect(hub);
    connect(hub);
    const extra = fakeConn();
    expect(hub.open(extra.conn)).toBeNull();
    expect(extra.closes).toEqual([{ code: CLOSE_FULL, reason: "Server is full" }]);
  });

  it("closes a connection that floods it", () => {
    const hub = createGameHub();
    const a = connect(hub);
    for (let i = 0; i < 300; i++) a.send("ping");
    expect(a.closes[0]?.code).toBe(CLOSE_FLOODING);
    expect(hub.connectionCount).toBe(0);
  });

  it("closes idle connections but keeps ones that ping", () => {
    vi.useFakeTimers();
    const hub = createGameHub({ idleTimeoutMs: 60_000 });
    const quiet = connect(hub);
    const chatty = connect(hub);
    vi.advanceTimersByTime(45_000);
    chatty.send("ping");
    vi.advanceTimersByTime(30_000); // quiet: 75s idle, chatty: 30s
    expect(quiet.closes[0]?.code).toBe(CLOSE_IDLE);
    expect(chatty.closes).toHaveLength(0);
    expect(hub.connectionCount).toBe(1);
    hub.close(chatty.id);
  });

  it("uses the chosen character name when playerName is left blank", () => {
    const hub = createGameHub();
    const a = connect(hub);
    const b = connect(hub);
    a.send("room:create", { playerName: "   ", avatar: "dragonlord", mode: "MULTIPLAYER" }, 1);
    const code = a.acks()[0].d.roomCode;
    b.send("room:join", { roomCode: code, playerName: "", avatar: "shadow" }, 1);

    const lastRoom = a.events("room:state").at(-1).d;
    expect(lastRoom.players.map((p: any) => p.name)).toEqual(["Wyrm", "Trickster"]);
    hub.close(a.id);
    hub.close(b.id);
  });

  it("broadcasts room chat, sends history to late joiners, sanitizes and rate-limits messages", () => {
    const hub = createGameHub();
    const a = connect(hub);
    const b = connect(hub);
    const c = connect(hub);

    a.send("room:create", { playerName: "Alice", avatar: "arcanist", mode: "MULTIPLAYER" }, 1);
    const code = a.acks()[0].d.roomCode;
    b.send("room:join", { roomCode: code, playerName: "Bob", avatar: "shadow" }, 1);

    // Reject empty / whitespace messages
    a.send("room:sendChat", { text: "   \n\t  " }, 2);
    expect(a.acks().at(-1)!.d.ok).toBe(false);

    // Send valid message with newlines -> normalized to single-line spaces and broadcast to room
    a.send("room:sendChat", { text: "Hello\nworld!" }, 3);
    expect(a.acks().at(-1)!.d.ok).toBe(true);
    const bChat = b.events("room:chat").at(-1).d;
    expect(bChat).toMatchObject({
      kind: "USER",
      playerName: "Alice",
      avatar: "arcanist",
      text: "Hello world!",
    });

    // Late joiner receives prior history (join system message + Alice's chat) and triggers their own join notice
    c.send("room:join", { roomCode: code, playerName: "Carol", avatar: "phoenix" }, 1);
    const history = c.events("room:chatHistory").at(-1).d.messages;
    expect(history.some((m: any) => m.kind === "USER" && m.text === "Hello world!")).toBe(true);
    expect(a.events("room:chat").at(-1).d).toMatchObject({
      kind: "SYSTEM",
      text: "Carol joined the room.",
    });

    // Rate limiting protects against chat spam (>8 messages in 5s)
    let rejected = false;
    for (let i = 0; i < 10; i++) {
      b.send("room:sendChat", { text: `msg ${i}` }, 10 + i);
      if (b.acks().at(-1)!.d.ok === false) rejected = true;
    }
    expect(rejected).toBe(true);

    // Leaving posts a system leave message to remaining players
    c.send("room:leave");
    expect(a.events("room:chat").at(-1).d).toMatchObject({
      kind: "SYSTEM",
      text: "Carol left the room.",
    });

    hub.close(a.id);
    hub.close(b.id);
    hub.close(c.id);
  });

  it("returns multiplayer rooms to LOBBY after match end, preserves chat, and allows continuing", () => {
    const hub = createGameHub();
    const a = connect(hub);
    const b = connect(hub);

    a.send("room:create", { playerName: "Alice", avatar: "arcanist", mode: "MULTIPLAYER" }, 1);
    const code = a.acks()[0].d.roomCode;
    b.send("room:join", { roomCode: code, playerName: "Bob", avatar: "shadow" }, 1);
    a.send("room:sendChat", { text: "Ready for round 1?" }, 2);

    const room = hub.roomManager.getRoom(code)!;
    startMatch(room, hub.callbacks, 0);

    // Cannot return to lobby mid-match
    b.send("room:returnToLobby", undefined, 2);
    expect(b.acks().at(-1)!.d.ok).toBe(false);
    expect(room.phase).toBe("PLAYING");

    // Finish match: players marked viewingResults and summary posted to room chat
    finishMatch(room, hub.callbacks);
    expect(room.phase).toBe("FINISHED");
    const afterFinish = a.events("room:state").at(-1).d;
    expect(afterFinish.players.every((p: any) => p.viewingResults === true)).toBe(true);
    expect(a.events("room:chat").at(-1).d.kind).toBe("SYSTEM");

    // Bob returns to room first: room moves to LOBBY while Alice is still viewingResults
    b.send("room:returnToLobby", undefined, 3);
    expect(b.acks().at(-1)!.d.ok).toBe(true);
    expect(room.phase).toBe("LOBBY");
    const stateAfterBob = a.events("room:state").at(-1).d;
    expect(stateAfterBob.players.find((p: any) => p.name === "Bob").viewingResults).toBe(false);
    expect(stateAfterBob.players.find((p: any) => p.name === "Alice").viewingResults).toBe(true);

    // Alice returns to room, updates config, and starts round 2
    a.send("room:returnToLobby", undefined, 3);
    expect(a.acks().at(-1)!.d.ok).toBe(true);
    const stateAfterAlice = a.events("room:state").at(-1).d;
    expect(stateAfterAlice.players.every((p: any) => p.viewingResults === false)).toBe(true);

    // Chat history persisted across the round
    expect(room.chatMessages.some((m) => m.text === "Ready for round 1?")).toBe(true);

    // Host can change rules and start another match cleanly
    a.send("room:updateConfig", { chaosLevel: "MAYHEM" });
    expect(room.config.chaosLevel).toBe("MAYHEM");
    a.send("room:start");
    expect(room.phase).toBe("COUNTDOWN");

    hub.close(a.id);
    hub.close(b.id);
  });

  it("rejects room:returnToLobby for solo modes", () => {
    const hub = createGameHub();
    const a = connect(hub);
    a.send("room:create", { playerName: "Solo", avatar: "arcanist", mode: "SOLO_ARCADE" }, 1);
    const code = a.acks()[0].d.roomCode;
    const room = hub.roomManager.getRoom(code)!;
    startMatch(room, hub.callbacks, 0);
    finishMatch(room, hub.callbacks);

    a.send("room:returnToLobby", undefined, 2);
    expect(a.acks().at(-1)!.d.ok).toBe(false);
    expect(room.phase).toBe("FINISHED");

    hub.close(a.id);
  });

  it("supports CLASSIC mode: plain cubes, normal word scoring, no cards, no surge, no spells", () => {
    const hub = createGameHub();
    const a = connect(hub);
    const b = connect(hub);

    a.send(
      "room:create",
      {
        playerName: "Alice",
        avatar: "arcanist",
        mode: "MULTIPLAYER",
        config: { ruleset: "CLASSIC", chaosLevel: "MAYHEM" },
      },
      1
    );
    const code = a.acks()[0].d.roomCode;
    b.send("room:join", { roomCode: code, playerName: "Bob", avatar: "shadow" }, 1);

    const room = hub.roomManager.getRoom(code)!;
    expect(room.config.ruleset).toBe("CLASSIC");
    expect(room.initialBoard.every((t) => t.special === "none")).toBe(true);

    // Host can toggle back and forth in lobby, invalid values ignored
    a.send("room:updateConfig", { ruleset: "MAGIC" });
    expect(room.config.ruleset).toBe("MAGIC");
    a.send("room:updateConfig", { ruleset: "BOGUS" });
    expect(room.config.ruleset).toBe("MAGIC");
    a.send("room:updateConfig", { ruleset: "CLASSIC" });
    expect(room.config.ruleset).toBe("CLASSIC");

    startMatch(room, hub.callbacks, 0);
    const alice = Array.from(room.players.values()).find((p) => p.name === "Alice")!;
    expect(alice.board.every((t) => t.special === "none")).toBe(true);
    expect(alice.hand).toHaveLength(0);

    // Submit several real words: scores normally, builds combo, draws NO cards, builds NO surge, emits NO spell events
    const dict = getDictionary();
    const solved = solveBoardWords(alice.board, dict.trie, { minLength: 3, maxResults: 8 });
    expect(solved.length).toBeGreaterThanOrEqual(4);

    for (let i = 0; i < 4; i++) {
      a.send("game:submitWord", { word: solved[i].word }, 10 + i);
      const ack = a.acks().at(-1)!.d;
      expect(ack.ok).toBe(true);
      expect(ack.points).toBeGreaterThan(0);
      expect(ack.drawnCard).toBeNull();
    }

    expect(alice.hand).toHaveLength(0);
    expect(alice.surgeMeter).toBe(0);
    expect(alice.stats.magicCast).toBe(0);
    expect(alice.stats.distractionsSent).toBe(0);
    expect(a.events("game:event")).toHaveLength(0);

    // Casting a card directly is rejected in Classic mode
    a.send("game:castCard", { instanceId: "fake" }, 20);
    expect(a.acks().at(-1)!.d).toEqual({
      ok: false,
      reason: "Spells are disabled in Classic mode.",
    });

    // Finish match: no magic-specific awards
    const results = finishMatch(room, hub.callbacks);
    const awardIds = results.awards.map((aw) => aw.id);
    expect(awardIds).toContain("mvp");
    expect(awardIds).not.toContain("archmage");
    expect(awardIds).not.toContain("saboteur");
    expect(awardIds).not.toContain("untouchable");

    hub.close(a.id);
    hub.close(b.id);
  });
});
