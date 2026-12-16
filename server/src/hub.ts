import {
  MAX_WIRE_CHARS,
  decodeRequest,
  encodeMessage,
  type BotDifficulty,
  type ChaosLevel,
  type GameMode,
  type RoomConfig,
  type Ruleset,
  type WireRequest,
} from "@wordfactory/shared";
import { startRoomBots, stopRoomBots } from "./botEngine.js";
import {
  castCard,
  returnToLobby,
  startMatch,
  submitWord,
  toPrivatePlayer,
  toPublicRoom,
  type EngineCallbacks,
} from "./gameEngine.js";
import { RoomManager } from "./roomManager.js";
import { randomUUID } from "./ids.js";
import { appendRoomChat, type ServerRoom } from "./stateTypes.js";

/**
 * The game server without any network code. A host (the Node server, or the Cloudflare Durable
 * Object) opens a connection, feeds it the text frames it receives, and gives the hub a way to
 * send text back. Everything else, rooms, validation and broadcasting, lives here.
 */

export interface HubConnection {
  send(text: string): void;
  close(code?: number, reason?: string): void;
}

export interface GameHubOptions {
  /** Connections accepted at once. Each one costs a little memory, so the cap protects a small host. */
  maxConnections?: number;
  /** A connection that sends nothing (not even a ping) for this long is closed. */
  idleTimeoutMs?: number;
}

interface ConnState {
  conn: HubConnection;
  tokens: number;
  tokensAt: number;
  lastSeen: number;
  chatTimestamps: number[];
}

/**
 * Close codes. Browsers and Cloudflare only allow 1000 or 3000 to 4999 when a server closes a
 * socket on purpose, so the app codes live in the 4000s.
 */
export const CLOSE_IDLE = 4001;
export const CLOSE_FLOODING = 4008;
export const CLOSE_FULL = 4013;

const BUCKET_CAPACITY = 80;
const BUCKET_REFILL_PER_SECOND = 40;
const SWEEP_EVERY_MS = 15_000;
const CHAT_MAX_LEN = 200;
const CHAT_WINDOW_MS = 5_000;
const CHAT_MAX_PER_WINDOW = 8;

const MODES: readonly GameMode[] = ["SOLO_ARCADE", "SOLO_BOTS", "MULTIPLAYER"];
const DIFFICULTIES: readonly BotDifficulty[] = ["APPRENTICE", "ARCHMAGE", "CHAOS"];
const CHAOS_LEVELS: readonly ChaosLevel[] = ["CLASSIC", "ARCANE", "MAYHEM"];
const RULESETS: readonly Ruleset[] = ["CLASSIC", "MAGIC", "BOARD_CHAOS"];
const DURATIONS: readonly RoomConfig["durationSeconds"][] = [90, 120, 180];
const MIN_LENGTHS: readonly RoomConfig["minWordLength"][] = [3, 4];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): string | null {
  return typeof value === "string" ? value.slice(0, max) : null;
}

function oneOf<T>(list: readonly T[], value: unknown): T | undefined {
  return list.find((item) => item === value);
}

/** Keeps only the room settings the lobby can change, and only legal values. */
function cleanConfig(raw: unknown): Partial<RoomConfig> {
  const out: Partial<RoomConfig> = {};
  if (!isRecord(raw)) return out;
  const duration = oneOf(DURATIONS, raw.durationSeconds);
  if (duration !== undefined) out.durationSeconds = duration;
  const minLen = oneOf(MIN_LENGTHS, raw.minWordLength);
  if (minLen !== undefined) out.minWordLength = minLen;
  const chaos = oneOf(CHAOS_LEVELS, raw.chaosLevel);
  if (chaos !== undefined) out.chaosLevel = chaos;
  const ruleset = oneOf(RULESETS, raw.ruleset);
  if (ruleset !== undefined) out.ruleset = ruleset;
  return out;
}

/** The biggest tray a chaos card can build is 10 x 10; the engine checks the path against the real board. */
const MAX_TRAY_CUBES = 100;

function cleanPath(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw) || raw.length > 40) return undefined;
  const path: number[] = [];
  for (const n of raw) {
    if (!Number.isInteger(n) || n < 0 || n >= MAX_TRAY_CUBES) return undefined;
    path.push(n as number);
  }
  return path;
}

export function createGameHub(options: GameHubOptions = {}) {
  const maxConnections = options.maxConnections ?? 300;
  const idleTimeoutMs = options.idleTimeoutMs ?? 75_000;

  const roomManager = new RoomManager();
  const connections = new Map<string, ConnState>();
  let sweeper: ReturnType<typeof setInterval> | null = null;

  function sendTo(connId: string | null, frame: string): void {
    if (!connId) return;
    const state = connections.get(connId);
    if (!state) return;
    try {
      state.conn.send(frame);
    } catch {
      // The socket is already gone; its close event cleans up.
    }
  }

  function sendToRoom(room: ServerRoom, frame: string): void {
    for (const player of room.players.values()) sendTo(player.socketId, frame);
  }

  const callbacks: EngineCallbacks = {
    broadcastRoom(room) {
      sendToRoom(room, encodeMessage({ e: "room:state", d: toPublicRoom(room) }));
    },
    sendPrivate(_room, player) {
      sendTo(player.socketId, encodeMessage({ e: "player:private", d: toPrivatePlayer(player) }));
    },
    broadcastAllPrivates(room) {
      for (const p of room.players.values()) {
        sendTo(p.socketId, encodeMessage({ e: "player:private", d: toPrivatePlayer(p) }));
      }
    },
    emitEvent(room, event) {
      sendToRoom(room, encodeMessage({ e: "game:event", d: event }));
    },
    emitChat(room, message) {
      sendToRoom(room, encodeMessage({ e: "room:chat", d: message }));
    },
    notifyClearInput(room, playerId, reason) {
      const target = room.players.get(playerId);
      sendTo(target?.socketId ?? null, encodeMessage({ e: "game:clearInput", d: { reason } }));
    },
    emitResults(room, results) {
      sendToRoom(room, encodeMessage({ e: "match:results", d: results }));
    },
    startBots(room) {
      startRoomBots(room, callbacks);
    },
    stopBots(room) {
      stopRoomBots(room);
    },
  };

  function sendChatHistory(connId: string, room: ServerRoom): void {
    sendTo(connId, encodeMessage({ e: "room:chatHistory", d: { messages: room.chatMessages } }));
  }

  function postSystemChat(room: ServerRoom, messageText: string): void {
    const msg = appendRoomChat(room, {
      id: randomUUID().slice(0, 10),
      kind: "SYSTEM",
      text: messageText,
      timestamp: Date.now(),
    });
    callbacks.emitChat?.(room, msg);
  }

  function leaveCurrentRoom(connId: string): void {
    const leaving = roomManager.getPlayerContext(connId);
    const prev = roomManager.leaveSocket(connId, callbacks);
    if (prev) {
      callbacks.broadcastRoom(prev);
      if (leaving && prev.config.mode === "MULTIPLAYER") {
        postSystemChat(prev, `${leaving.player.name} left the room.`);
      }
    }
  }

  function handle(connId: string, req: WireRequest): void {
    const reply = (data: unknown) => {
      if (req.i !== undefined) sendTo(connId, encodeMessage({ a: req.i, d: data }));
    };
    const payload = isRecord(req.d) ? req.d : {};

    switch (req.e) {
      case "ping": {
        sendTo(connId, encodeMessage({ e: "pong" }));
        return;
      }

      case "room:create": {
        const playerName = text(payload.playerName, 40);
        const mode = oneOf(MODES, payload.mode);
        if (playerName === null || mode === undefined) {
          reply({ ok: false, error: "Could not create the room." });
          return;
        }
        leaveCurrentRoom(connId);
        const { room, player } = roomManager.createRoom({
          socketId: connId,
          playerName,
          avatar: text(payload.avatar, 30) ?? "",
          mode,
          botCount: Number.isInteger(payload.botCount) ? (payload.botCount as number) : undefined,
          botDifficulty: oneOf(DIFFICULTIES, payload.botDifficulty),
          config: cleanConfig(payload.config),
        });
        reply({ ok: true, roomCode: room.code, playerId: player.id });
        callbacks.broadcastRoom(room);
        callbacks.sendPrivate(room, player);
        sendChatHistory(connId, room);
        return;
      }

      case "room:join": {
        const roomCode = text(payload.roomCode, 12);
        const playerName = text(payload.playerName, 40);
        if (roomCode === null || playerName === null) {
          reply({ ok: false, error: "Could not join the room." });
          return;
        }
        leaveCurrentRoom(connId);
        const result = roomManager.joinRoom({
          roomCode,
          socketId: connId,
          playerName,
          avatar: text(payload.avatar, 30) ?? "",
        });
        if (!result.ok) {
          reply({ ok: false, error: result.error });
          return;
        }
        reply({ ok: true, roomCode: result.room.code, playerId: result.player.id });
        callbacks.broadcastRoom(result.room);
        callbacks.sendPrivate(result.room, result.player);
        sendChatHistory(connId, result.room);
        if (result.room.config.mode === "MULTIPLAYER") {
          postSystemChat(result.room, `${result.player.name} joined the room.`);
        }
        return;
      }

      case "room:updateConfig": {
        const ctx = roomManager.getPlayerContext(connId);
        if (!ctx || !ctx.player.isHost || ctx.room.phase !== "LOBBY") return;
        ctx.room.config = { ...ctx.room.config, ...cleanConfig(payload) };
        callbacks.broadcastRoom(ctx.room);
        return;
      }

      case "room:addBot": {
        const difficulty = oneOf(DIFFICULTIES, payload.difficulty);
        const ctx = roomManager.getPlayerContext(connId);
        if (difficulty === undefined || !ctx || !ctx.player.isHost || ctx.room.phase !== "LOBBY") return;
        roomManager.addBot(ctx.room, difficulty);
        callbacks.broadcastRoom(ctx.room);
        return;
      }

      case "room:removeBot": {
        const botId = text(payload.botId, 40);
        const ctx = roomManager.getPlayerContext(connId);
        if (botId === null || !ctx || !ctx.player.isHost || ctx.room.phase !== "LOBBY") return;
        roomManager.removeBot(ctx.room, botId);
        callbacks.broadcastRoom(ctx.room);
        return;
      }

      case "room:start": {
        const ctx = roomManager.getPlayerContext(connId);
        if (!ctx || !ctx.player.isHost) return;
        if (ctx.room.phase !== "LOBBY" && ctx.room.phase !== "FINISHED") return;
        startMatch(ctx.room, callbacks);
        return;
      }

      case "room:rematch": {
        const ctx = roomManager.getPlayerContext(connId);
        if (!ctx || !ctx.player.isHost) return;
        startMatch(ctx.room, callbacks);
        return;
      }

      case "room:returnToLobby": {
        const ctx = roomManager.getPlayerContext(connId);
        if (!ctx) {
          reply({ ok: false, error: "Not in a room." });
          return;
        }
        reply(returnToLobby(ctx.room, ctx.player.id, callbacks));
        return;
      }

      case "room:sendChat": {
        const ctx = roomManager.getPlayerContext(connId);
        if (!ctx) {
          reply({ ok: false, error: "Not in a room." });
          return;
        }
        if (typeof payload.text !== "string") {
          reply({ ok: false, error: "Invalid message." });
          return;
        }
        const cleaned = payload.text
          .replace(/[\r\n\t]+/g, " ")
          .replace(/[\u0000-\u001f\u007f]/g, "")
          .trim()
          .slice(0, CHAT_MAX_LEN);
        if (!cleaned) {
          reply({ ok: false, error: "Message cannot be empty." });
          return;
        }
        const state = connections.get(connId);
        const now = Date.now();
        if (state) {
          state.chatTimestamps = state.chatTimestamps.filter((t) => now - t < CHAT_WINDOW_MS);
          if (state.chatTimestamps.length >= CHAT_MAX_PER_WINDOW) {
            reply({ ok: false, error: "Slow down — sending messages too fast." });
            return;
          }
          state.chatTimestamps.push(now);
        }
        const msg = appendRoomChat(ctx.room, {
          id: randomUUID().slice(0, 10),
          kind: "USER",
          playerId: ctx.player.id,
          playerName: ctx.player.name,
          avatar: ctx.player.avatar,
          text: cleaned,
          timestamp: now,
        });
        callbacks.emitChat?.(ctx.room, msg);
        reply({ ok: true });
        return;
      }

      case "room:leave": {
        leaveCurrentRoom(connId);
        return;
      }

      case "game:submitWord": {
        const word = text(payload.word, 40);
        const ctx = roomManager.getPlayerContext(connId);
        if (word === null) {
          reply({ ok: false, reason: "INVALID" });
          return;
        }
        if (!ctx) {
          reply({ ok: false, reason: "NOT_PLAYING" });
          return;
        }
        reply(submitWord(ctx.room, ctx.player.id, word, cleanPath(payload.explicitPath), callbacks));
        return;
      }

      case "game:castCard": {
        const instanceId = text(payload.instanceId, 40);
        const ctx = roomManager.getPlayerContext(connId);
        if (instanceId === null || !ctx) {
          reply({ ok: false, reason: "Not in a room." });
          return;
        }
        reply(
          castCard(
            ctx.room,
            ctx.player.id,
            instanceId,
            text(payload.targetPlayerId, 40) ?? undefined,
            callbacks
          )
        );
        return;
      }

      default:
        // Unknown events are ignored, like the old Socket.IO server did.
        return;
    }
  }

  function sweepIdle(now = Date.now()): void {
    for (const [id, state] of connections) {
      if (now - state.lastSeen > idleTimeoutMs) {
        try {
          state.conn.close(CLOSE_IDLE, "Idle");
        } catch {
          /* already closed */
        }
        close(id);
      }
    }
  }

  function close(connId: string): void {
    if (!connections.delete(connId)) return;
    const leaving = roomManager.getPlayerContext(connId);
    const room = roomManager.leaveSocket(connId, callbacks);
    if (room) {
      callbacks.broadcastRoom(room);
      if (leaving && room.config.mode === "MULTIPLAYER") {
        postSystemChat(room, `${leaving.player.name} left the room.`);
      }
    }
    if (connections.size === 0 && sweeper !== null) {
      clearInterval(sweeper);
      sweeper = null;
    }
  }

  return {
    roomManager,
    callbacks,

    get connectionCount(): number {
      return connections.size;
    },

    /** Registers a new connection. Returns its id, or null when the server is full. */
    open(conn: HubConnection): string | null {
      if (connections.size >= maxConnections) {
        try {
          conn.close(CLOSE_FULL, "Server is full");
        } catch {
          /* already closed */
        }
        return null;
      }
      const id = randomUUID();
      const now = Date.now();
      connections.set(id, {
        conn,
        tokens: BUCKET_CAPACITY,
        tokensAt: now,
        lastSeen: now,
        chatTimestamps: [],
      });
      if (sweeper === null) {
        sweeper = setInterval(() => sweepIdle(), SWEEP_EVERY_MS);
        (sweeper as { unref?: () => void }).unref?.();
      }
      return id;
    },

    /** Handles one text frame from a connection. Never throws. */
    message(connId: string, raw: unknown): void {
      const state = connections.get(connId);
      if (!state) return;
      const now = Date.now();
      state.lastSeen = now;

      state.tokens = Math.min(
        BUCKET_CAPACITY,
        state.tokens + ((now - state.tokensAt) / 1000) * BUCKET_REFILL_PER_SECOND
      );
      state.tokensAt = now;
      if (state.tokens < 1) {
        try {
          state.conn.close(CLOSE_FLOODING, "Too many messages");
        } catch {
          /* already closed */
        }
        close(connId);
        return;
      }
      state.tokens -= 1;

      if (typeof raw === "string" && raw.length > MAX_WIRE_CHARS) return;
      const req = decodeRequest(raw);
      if (!req) return;
      try {
        handle(connId, req);
      } catch (error) {
        console.error("[hub] handler failed for", req.e, error);
      }
    },

    close,
    sweepIdle,
  };
}

export type GameHub = ReturnType<typeof createGameHub>;
