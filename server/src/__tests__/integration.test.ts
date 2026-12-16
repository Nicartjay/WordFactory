import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as clientIo, type Socket } from "socket.io-client";
import {
  CARD_MAP,
  solveBoardWords,
  type BattleEvent,
  type ClientToServerEvents,
  type MatchResults,
  type PlayerPrivateState,
  type ServerToClientEvents,
} from "@wordfactory/shared";
import { createWordFactoryServer } from "../index.js";
import { getDictionary } from "../dictionary.js";
import { finishMatch, startMatch } from "../gameEngine.js";

describe("Socket.IO Multiplayer Word Factory Integration", () => {
  const srv = createWordFactoryServer();
  let url = "";
  let c1: Socket<ServerToClientEvents, ClientToServerEvents>;
  let c2: Socket<ServerToClientEvents, ClientToServerEvents>;

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      srv.httpServer.listen(0, () => {
        const addr = srv.httpServer.address();
        const port = typeof addr === "object" && addr ? addr.port : 3001;
        url = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    c1 = clientIo(url, { transports: ["websocket"] });
    c2 = clientIo(url, { transports: ["websocket"] });
    await Promise.all([
      new Promise<void>((r) => c1.on("connect", () => r())),
      new Promise<void>((r) => c2.on("connect", () => r())),
    ]);
  });

  afterAll(async () => {
    c1?.disconnect();
    c2?.disconnect();
    await new Promise<void>((resolve) => srv.io.close(() => resolve()));
  });

  it("runs a full 2-player room flow: join, verify words, draw & cast card, finish with MVP awards", async () => {
    // 1. Player 1 creates room
    const createRes = await new Promise<{ ok: boolean; roomCode?: string; playerId?: string }>((resolve) => {
      c1.emit(
        "room:create",
        { playerName: "Alice", avatar: "arcanist", mode: "MULTIPLAYER" },
        resolve
      );
    });
    expect(createRes.ok).toBe(true);
    const code = createRes.roomCode!;

    // 2. Player 2 joins with 4-letter room code
    const joinRes = await new Promise<{ ok: boolean; playerId?: string }>((resolve) => {
      c2.emit(
        "room:join",
        { roomCode: code, playerName: "Bob", avatar: "shadow" },
        resolve
      );
    });
    expect(joinRes.ok).toBe(true);

    // Capture Player 1's private state when match begins
    let p1Priv: PlayerPrivateState | null = null;
    c1.on("player:private", (priv) => {
      p1Priv = priv;
    });

    const events: BattleEvent[] = [];
    c1.on("game:event", (ev) => events.push(ev));

    const room = srv.roomManager.getRoom(code)!;
    startMatch(room, srv.callbacks, 0); // 0ms countdown for fast test

    await new Promise((r) => setTimeout(r, 80));
    expect(p1Priv).not.toBeNull();

    // 3. Invalid gibberish rejected by dictionary
    const badRes = await new Promise<{ ok: boolean; reason?: string }>((resolve) => {
      c1.emit("game:submitWord", { word: "ZZZZZZ" }, resolve);
    });
    expect(badRes.ok).toBe(false);
    expect(badRes.reason).toBe("NOT_IN_DICTIONARY");

    // 4. Solve a real valid word on the generated 5x5 board and submit it!
    const dict = getDictionary();
    const solved = solveBoardWords(p1Priv!.board, dict.trie, {
      minLength: 3,
      maxResults: 5,
    });
    expect(solved.length).toBeGreaterThan(0);

    const goodWord = solved[0].word;
    const p1Server = room.players.get(createRes.playerId)!;
    const lettersBefore = p1Server.board.map((t) => t.letter).join("");
    const goodRes = await new Promise<{ ok: boolean; points?: number; drawnCard?: unknown }>((resolve) => {
      c1.emit("game:submitWord", { word: goodWord }, resolve);
    });
    expect(goodRes.ok).toBe(true);
    expect(goodRes.points).toBeGreaterThan(0);
    expect(goodRes.drawnCard).toBeDefined();

    // 5. Duplicate word rejected. A word can draw a random card that auto-casts: Deja Vu unlocks recent
    //    words on purpose, and a reroll or scramble swaps the tray, so the duplicate rule is only
    //    checkable while the word is still locked in and the same letters are on the board.
    await new Promise((r) => setTimeout(r, 30));
    const stillLocked =
      p1Server.board.map((t) => t.letter).join("") === lettersBefore &&
      p1Server.foundWordSet.has(goodWord);
    const dupRes = await new Promise<{ ok: boolean; reason?: string }>((resolve) => {
      c1.emit("game:submitWord", { word: goodWord }, resolve);
    });
    if (stillLocked) {
      expect(dupRes.ok).toBe(false);
      expect(dupRes.reason).toBe("ALREADY_FOUND");
    }

    // 6. Chaos: cards fire the moment they are received, so nothing waits in the hand
    //    (a second Trap is the one exception: it queues until the first one is used).
    await new Promise((r) => setTimeout(r, 60));
    const castEvents = events.filter((e) => e.type === "CARD_CAST" && e.actorId === createRes.playerId);
    expect(castEvents.length).toBeGreaterThan(0);
    const waiting = p1Priv!.hand.filter((h) => CARD_MAP.get(h.cardId)?.targetScope !== "TRAP");
    expect(waiting).toHaveLength(0);

    // 7. Finish match & verify MVP + Superlatives + Missed Words broadcast
    const resultsPromise = new Promise<MatchResults>((resolve) => {
      c1.once("match:results", resolve);
    });
    finishMatch(room, srv.callbacks);
    const results = await resultsPromise;

    // Chaos cards can swing points to either player (Lottery of Fate pays a random winner), so the order is not
    // fixed: check the table is complete, sorted best first, and that Alice's word is on the books.
    expect(results.rankings.map((r) => r.name).sort()).toEqual(["Alice", "Bob"]);
    expect(results.rankings[0].score).toBeGreaterThanOrEqual(results.rankings[1].score);
    expect(results.rankings[0].rank).toBe(1);
    expect(results.rankings.find((r) => r.name === "Alice")!.words.some((w) => w.word === goodWord)).toBe(true);
    expect(results.awards.some((a) => a.id === "mvp")).toBe(true);
    expect(results.missedWords.length).toBeGreaterThan(0);
  });
});
