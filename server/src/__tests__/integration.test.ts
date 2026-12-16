import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import {
  CARD_MAP,
  solveBoardWords,
  decodeServerMessage,
  encodeMessage,
  type BattleEvent,
  type MatchResults,
  type PlayerPrivateState,
  type RoomChatMessage,
} from "@wordfactory/shared";
import { createWordFactoryServer } from "../index.js";
import { getDictionary } from "../dictionary.js";
import { finishMatch, startMatch } from "../gameEngine.js";

/** A tiny test client for the game's WebSocket protocol. */
class TestClient {
  private nextId = 1;
  private readonly acks = new Map<number, (data: unknown) => void>();
  private readonly listeners = new Map<string, Array<(data: unknown) => void>>();

  private constructor(private readonly ws: WebSocket) {
    ws.on("message", (raw) => {
      const msg = decodeServerMessage(raw.toString());
      if (!msg) return;
      if ("a" in msg) {
        const ack = this.acks.get(msg.a);
        this.acks.delete(msg.a);
        ack?.(msg.d);
        return;
      }
      for (const fn of this.listeners.get(msg.e) ?? []) fn(msg.d);
    });
  }

  static connect(url: string): Promise<TestClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.once("open", () => resolve(new TestClient(ws)));
      ws.once("error", reject);
    });
  }

  on(event: string, fn: (data: any) => void): void {
    const list = this.listeners.get(event) ?? [];
    list.push(fn);
    this.listeners.set(event, list);
  }

  once<T = any>(event: string): Promise<T> {
    return new Promise((resolve) => {
      const fn = (data: unknown) => {
        const list = this.listeners.get(event) ?? [];
        this.listeners.set(event, list.filter((f) => f !== fn));
        resolve(data as T);
      };
      this.on(event, fn);
    });
  }

  /** Sends an event and resolves with the server's answer. */
  request<T = any>(event: string, data?: unknown): Promise<T> {
    return new Promise((resolve) => {
      const id = this.nextId++;
      this.acks.set(id, (d) => resolve(d as T));
      this.ws.send(encodeMessage({ e: event, d: data, i: id }));
    });
  }

  close(): void {
    this.ws.close();
  }
}

describe("WebSocket Multiplayer Word Factory Integration", () => {
  const srv = createWordFactoryServer();
  let url = "";
  let c1: TestClient;
  let c2: TestClient;

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      srv.httpServer.listen(0, () => {
        const addr = srv.httpServer.address();
        const port = typeof addr === "object" && addr ? addr.port : 3001;
        url = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    const wsUrl = url.replace("http://", "ws://") + "/ws";
    [c1, c2] = await Promise.all([TestClient.connect(wsUrl), TestClient.connect(wsUrl)]);
  });

  afterAll(async () => {
    c1?.close();
    c2?.close();
    await srv.closeSockets();
    await new Promise<void>((resolve) => srv.httpServer.close(() => resolve()));
  });

  it("runs a full 2-player room flow: join, verify words, draw & cast card, finish with MVP awards", async () => {
    // 1. Player 1 creates room
    const createRes = await c1.request<{ ok: boolean; roomCode?: string; playerId?: string }>("room:create", {
      playerName: "Alice",
      avatar: "arcanist",
      mode: "MULTIPLAYER",
    });
    expect(createRes.ok).toBe(true);
    const code = createRes.roomCode!;

    // 2. Player 2 joins with 4-letter room code
    const joinRes = await c2.request<{ ok: boolean; playerId?: string }>("room:join", {
      roomCode: code,
      playerName: "Bob",
      avatar: "shadow",
    });
    expect(joinRes.ok).toBe(true);

    // Capture Player 1's private state when match begins
    let p1Priv: PlayerPrivateState | null = null;
    c1.on("player:private", (priv: PlayerPrivateState) => {
      p1Priv = priv;
    });

    const events: BattleEvent[] = [];
    c1.on("game:event", (ev: BattleEvent) => events.push(ev));

    const room = srv.roomManager.getRoom(code)!;
    startMatch(room, srv.callbacks, 0); // 0ms countdown for fast test

    await new Promise((r) => setTimeout(r, 80));
    expect(p1Priv).not.toBeNull();

    // 3. Invalid gibberish rejected by dictionary
    const badRes = await c1.request<{ ok: boolean; reason?: string }>("game:submitWord", { word: "ZZZZZZ" });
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
    const goodRes = await c1.request<{ ok: boolean; points?: number; drawnCard?: unknown }>("game:submitWord", {
      word: goodWord,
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
    const dupRes = await c1.request<{ ok: boolean; reason?: string }>("game:submitWord", { word: goodWord });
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
    const resultsPromise = c1.once<MatchResults>("match:results");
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

    // 8. Return to room, chat with friend, and continue into a second match
    const returnRes = await c2.request<{ ok: boolean }>("room:returnToLobby");
    expect(returnRes.ok).toBe(true);
    expect(room.phase).toBe("LOBBY");

    const chatPromise = c1.once<RoomChatMessage>("room:chat");
    const chatAck = await c2.request<{ ok: boolean }>("room:sendChat", { text: "GG! One more!" });
    expect(chatAck.ok).toBe(true);
    const receivedChat = await chatPromise;
    expect(receivedChat.playerName).toBe("Bob");
    expect(receivedChat.text).toBe("GG! One more!");

    // Start round 2 from the room lobby
    startMatch(room, srv.callbacks, 0);
    expect(room.phase).toBe("PLAYING");
  });
});
