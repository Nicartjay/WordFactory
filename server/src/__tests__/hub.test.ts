import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeServerMessage, encodeMessage } from "@wordfactory/shared";
import { CLOSE_FLOODING, CLOSE_FULL, CLOSE_IDLE, createGameHub, type GameHub } from "../hub.js";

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
});
